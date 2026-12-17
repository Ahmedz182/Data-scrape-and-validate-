import {createHash} from 'node:crypto';
import {zipSync} from 'fflate';
import {load} from 'cheerio';
import type {openSnapshots,openStorage} from '../../../packages/storage/src/index.js';
import {collectionLimits} from '../../../packages/contracts/src/collection-limits.js';
import {auditCatalog} from './catalog-quality.js';
import {object} from './workbook-rules.js';

type Storage=ReturnType<typeof openStorage>;
type Records=ReturnType<Storage['listCatalogRecords']>;
const escapeHtml=(value:unknown)=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const csvCell=(value:unknown)=>{
  const text=value==null?'':typeof value==='object'?JSON.stringify(value):String(value);
  const safe=/^\s*[=+\-@]/.test(text)?"'"+text:text;
  return '"'+safe.replaceAll('"','""')+'"';
};
const list=(v:unknown):unknown[]=>Array.isArray(v)?v:[];

// Only catalog fields, review results and public page text go into the archive.
// Never serialize a storage row (it can contain temporary Google coordinates).
export async function buildReviewZip(db:Storage,snapshots:ReturnType<typeof openSnapshots>|undefined,
  records:Records,providerId:string,catalog:string){
  const files:Record<string,Uint8Array>={};
  const put=(name:string,contents:string)=>{files[name]=Buffer.from(contents);};
  const json=(name:string,value:unknown)=>put(name,JSON.stringify(value,null,2)+'\n');
  const table=(name:string,headers:string[],rows:unknown[][])=>
    put('tables/'+name+'.csv','\ufeff'+[headers,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n');
  const byId=new Map(records.map(r=>[r.id,r]));
  const provider=byId.get(providerId)!;
  const offerings=records.filter(r=>r.kind==='offering');
  const sessions=records.filter(r=>r.kind==='session');
  const quality=auditCatalog(records,provider.asOfDate);
  const report=db.latestCatalogExtraction(providerId);
  put('catalog.json',catalog);
  json('reports/quality.json',{...quality,providerId,checkedAt:Date.now(),asOfDate:provider.asOfDate,
    recordVersions:records.map(({id,version})=>({id,version}))});
  if(report)json('reports/extraction.json',report);
  table('quality',['Record','Severity','Code','Field','Finding','Record ID'],quality.issues.map(i=>
    [byId.get(i.recordId)?.fields.name,i.severity,i.code,i.field,i.message,i.recordId]));
  table('programs',['Program','Review reason','Date labels','Options','Published prices','Page','Description'],
    list(report?.scheduleReview).map(entry=>{
      const r=object(entry);
      return [r.name,r.reason,r.dates,r.options,r.pricing,r.sourceUrl,r.description];
    }));
  const description=(value:unknown)=>typeof value==='string'?value:object(value).overview;
  const packages:unknown[][]=[];
  const html:string[]=[];
  const offeringRows=offerings.map(o=>{
    const f=o.fields,price=object(f.pricing);
    for(const band of list(price.packages)){
      for(const rate of list(object(band).rates)){
        packages.push([f.name,object(band).ages,object(rate).days,object(rate).amount,price.currency,o.id]);
      }
    }
    const children=sessions.filter(s=>s.offeringId===o.id).sort((a,b)=>String(a.fields.start_date).localeCompare(String(b.fields.start_date)));
    const rows=children.map(s=>{
      const info=s.fields,pricing=object(info.pricing),observed=object(object(info.raw_extraction).observations);
      const values=[info.name,info.start_date,info.end_date,observed.yearBasis,pricing.baseCost,pricing.currency,pricing.unit];
      return '<tr>'+values.map(v=>'<td>'+escapeHtml(v)+'</td>').join('')+'</tr>'+
        (info.description?'<tr><td colspan="7">'+escapeHtml(description(info.description))+'</td></tr>':'');
    });
    html.push('<details><summary>'+escapeHtml(f.name)+' · '+children.length+' sessions</summary>'+
      '<p>'+escapeHtml(description(f.description))+'</p>'+
      (price.registrationDeposit!=null?'<p>Deposit · '+escapeHtml(price.registrationDeposit)+' '+escapeHtml(price.currency)+' · '+escapeHtml(price.registrationDepositDescription)+'</p>':'')+
      list(object(f.raw_extraction).gaps).map(gap=>'<p>'+escapeHtml(gap)+'</p>').join('')+
      '<table><thead><tr><th>Session</th><th>Start</th><th>End</th><th>Year basis</th><th>Price</th><th>Currency</th><th>Unit</th></tr></thead><tbody>'+
      rows.join('')+'</tbody></table></details>');
    return [f.name,children.length,price.baseCost,price.currency,price.unit,price.multiDayRate,price.registrationDeposit,
      price.fees,price.discounts,f.age_range,f.grades,f.duration_minutes,f.category,f.tag_names,description(f.description),f.theme_name,
      f.camp_logistics,f.booking_url,o.effectiveHold,o.id,o.locationId,providerId];
  });
  table('offerings',['Offering','Sessions','Base price','Currency','Unit','Multi-day rate','Deposit','Fees','Discounts',
    'Age range','Grades','Minutes','Category','Tags','Description','Themes','Logistics','Booking URL','On hold','Offering ID','Location ID','Provider ID'],offeringRows);
  table('packages',['Offering','Age band','Days','Amount','Currency','Offering ID'],packages);
  table('sessions',['Offering','Session','Source date','Start','End','Year basis','Schedule','Minutes','Age range','Grades',
    'Price','Currency','Unit','Description','Availability','On hold','Source URL','Session ID','Offering ID','Location ID','Provider ID'],
    sessions.map(s=>{
      const f=s.fields,observed=object(object(f.raw_extraction).observations),pricing=object(f.pricing);
      return [byId.get(s.offeringId!)?.fields.name,f.name,observed.dateLabel,f.start_date,f.end_date,observed.yearBasis,
        f.timeslots,f.duration_minutes,f.age_range,f.grades,pricing.baseCost,pricing.currency,pricing.unit,f.description,
        observed.availabilityBasis?'Unverified':f.availability,s.effectiveHold,f.source_url,s.id,s.offeringId,s.locationId,providerId];
    }));
  const pages=db.listPages(providerId);
  const index=[];
  let remaining=collectionLimits.sourceBytes;
  for(const page of pages.slice(0,collectionLimits.savedSources)){
    const url=new URL(String(page.finalUrl));
    url.search='';url.hash='';url.username='';url.password='';
    const entry={url:url.href,id:page.id,hash:page.hash,savedAt:page.observedAt,file:null as string|null};
    index.push(entry);
    if(!snapshots||remaining<=0||page.sourceKind==='manual_upload')continue;
    try{
      const bytes=await snapshots.read(String(page.hash),Math.min(5_000_000,remaining));
      remaining-=bytes.length;
      const $=load(bytes.toString('utf8'));
      $('script,style,noscript,template,svg,input,textarea,select,button,[hidden]').remove();
      $('br,p,div,section,li,tr,h1,h2,h3,label').after('\n');
      entry.file='sources/page-'+index.length+'.txt';
      put(entry.file,$('body').text().split('\n').map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean).join('\n'));
    }catch{ /* The index records omitted files without leaking local error paths. */ }
  }
  json('sources/index.json',index);
  const summary=offerings.length+' offerings · '+sessions.length+' sessions · '+quality.errors+' errors · '+quality.reviewItems+' review items';
  const notes='Includes held drafts. Confirm inferred dates and availability before use. Quality was checked at download. The last scan report can predate edits. '+
    index.filter(e=>e.file).length+' of '+pages.length+' saved pages have text copies. Manual uploads, unreadable or oversized pages, and temporary Google coordinates are excluded from text copies. Check all files before sharing.';
  put('README.md','# Provider review\n\n'+summary+'\n\n'+notes+'\n\nOpen Review.html. See catalog.json for the hierarchy, tables for spreadsheet files, reports for checks and sources for page text. SHA256SUMS lists the file checksums.\n');
  put('Review.html','<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>Provider review</title><style>body{font:16px/1.55 system-ui;max-width:1000px;margin:4vh auto;padding:1em;color:#193b33}details{overflow:auto;border-bottom:1px solid #ddd}summary{cursor:pointer;font-weight:600;padding:1em 0}th,td{font-size:14px;padding:10px;text-align:left;vertical-align:top}a{color:#165e52}</style>'+
    '<h1>'+escapeHtml(provider.fields.name)+'</h1><p>'+escapeHtml(description(provider.fields.description))+'</p><p>'+summary+'</p><p>'+notes+'</p>'+
    '<a href="tables/quality.csv">Quality findings</a> · <a href="tables/offerings.csv">Offerings</a> · <a href="tables/sessions.csv">Sessions</a>'+html.join(''));
  put('SHA256SUMS',Object.entries(files).map(([name,bytes])=>createHash('sha256').update(bytes).digest('hex')+'  '+name+'\n').join(''));
  return Buffer.from(zipSync(files,{level:3}));
}
