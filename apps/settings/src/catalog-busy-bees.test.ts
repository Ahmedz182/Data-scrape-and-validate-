import {chromium} from 'playwright';
import {expect,it} from 'vitest';
import {buildAutomaticCatalog,type CatalogCapture} from './catalog-autoplan.js';
import {prepareCatalog} from './workbook-rules.js';
import {workspaceFixture} from './workspace-fixture.js';

const page=(path:string,html:string):CatalogCapture=>({sourceUrl:'https://dcbusybees.co/'+path,pageVersionId:path,snapshotHash:'a'.repeat(64),observedAt:1,html:'<html><body>'+html+'</body></html>'});
const contact=page('contact-us/','Busy Bees 123 Sample Ave SE, Washington, DC 20003 202.555.0100 hello@example.com');
const form=(...labels:string[])=>'<form>'+labels.map(label=>'<label><input type="checkbox">'+label+'</label>').join('')+'</form>';
const asOf='2026-12-16';
const summer=page('summer-camp/','Pricing: Half day $85<br>Full day $140 Register Now!'+form('Week 1: June 21st - June 25th','Half Day - Mornings (9a-1p)','Full Day (9a-5p)'));
it('keeps explicit past dates out and drafts yearless options with visible evidence',()=>{
 const home=page('','2026 Registration is Here!');
 const spring=page('spring-break-camp/','From April 13th to April 17th, 2026'+form('April 13th','April 14th','Full Day (9a-5p)'));
 const day=page('dcps-day-off-camp/',form('October. 10th, 2025','April 6th, 2026','Full Day (9a-5p)'));
 const transition=page('transition-week/',form('August 23rd','Half Day AM(9a-1p)'));
 const plan=prepareCatalog(buildAutomaticCatalog([home,contact,day,spring,summer,transition],asOf),asOf);
 const sessions=plan.proposals.filter(p=>p.kind==='session');
 expect(sessions.map(s=>s.fields.start_date)).toEqual(['2027-06-21','2027-06-21','2027-08-23']);
 expect(sessions.every(s=>s.observations?.yearBasis==='inferred')).toBe(true);
 expect(sessions[0]?.gaps[0]).toContain('homepage advertises 2026');
 expect(plan.proposals.filter(p=>p.kind==='offering')).toHaveLength(3);
 expect(plan.scheduleReview).toHaveLength(4);
 expect(plan.scheduleReview?.[0]?.reason).toContain('2 past dates');
 expect(plan.scheduleReview?.[1]?.reason).toContain('2026-04-14');
 expect(plan.scheduleReview?.[2]).toMatchObject({pricing:'Half day $85 Full day $140',options:['Half Day - Mornings (9a-1p)','Full Day (9a-5p)']});
 expect(plan.scheduleReview?.[3]?.reason).toContain('Year inferred · 2027');
});
it('uses the explicit season when available',()=>{
 const future={...summer,html:summer.html.replace('Pricing:', 'Summer Camp 2027 Pricing:')};
 const plan=prepareCatalog(buildAutomaticCatalog([contact,future],asOf),asOf);
 expect(plan.proposals.filter(p=>p.kind==='offering')).toHaveLength(2);
 const sessions=plan.proposals.filter(p=>p.kind==='session');
 expect(sessions).toHaveLength(2);
 expect(sessions[0]?.fields).toMatchObject({start_date:'2027-06-21',end_date:'2027-06-25',duration_minutes:240});
 expect(sessions[1]?.fields.duration_minutes).toBe(480);
 expect(sessions[0]?.observations?.yearBasis).toBe('published');
});
it('enriches only the initial placeholder and preserves edits on re-extraction',async()=>{
 const env=await workspaceFixture();
 try {
  const providerId=env.db.saveCatalogRecord({kind:'provider',fields:{name:'dcbusybees.co',website_url:'https://dcbusybees.co'},expectedVersion:null}).id;
  for(const source of [contact,summer])await env.call('sources','POST',{providerId,url:source.sourceUrl,html:source.html});
  const run=()=>env.call('catalog/extract','POST',{providerId,consent:true});
  expect((await run()).data).toMatchObject({created:5,quality:{state:'completed',errors:0}});
  const record=env.db.listCatalogRecords(providerId).find(r=>r.kind==='provider')!;
  expect(record.fields).toMatchObject({name:'Busy Bees',contact:{email:'hello@example.com'}});
  env.db.saveCatalogRecord({id:providerId,kind:'provider',fields:{...record.fields,name:'Edited name'},expectedVersion:record.version});
  expect((await run()).data).toMatchObject({created:0,reused:5});
  expect(env.db.getProvider(providerId)?.name).toBe('Edited name');
  expect((await env.call('catalog/schedule-review?providerId='+providerId)).data.programs).toHaveLength(1);
 }finally{await env.close();}
});

it.skipIf(process.env.RUN_SETTINGS_BROWSER_TESTS!=='1')('shows inferred dates, source dates and rates on the provider screen',async()=>{
 const env=await workspaceFixture();
 const browser=await chromium.launch({headless:true,chromiumSandbox:true});
 try{
  const providerId=env.db.saveCatalogRecord({kind:'provider',fields:{name:'dcbusybees.co',website_url:'https://dcbusybees.co'},expectedVersion:null}).id;
  for(const source of [contact,summer])await env.call('sources','POST',{providerId,url:source.sourceUrl,html:source.html});
  await env.call('catalog/extract','POST',{providerId,consent:true});
  const context=await browser.newContext();
  await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);
  const tab=await context.newPage();
  tab.setDefaultTimeout(5000);
  await tab.goto(env.address.origin+'/#catalog/provider/'+providerId);
  await tab.getByText(/Summer Camp · Year inferred/).click();
  await tab.getByText('Week 1: June 21st - June 25th',{exact:true}).waitFor();
  await tab.getByText('Half day $85 Full day $140',{exact:true}).waitFor();
  expect(await tab.getByRole('link',{name:'View registration page'}).getAttribute('href')).toBe(summer.sourceUrl);
 }finally{await browser.close();await env.close();}
},20000);

it('keeps ranges together and never rolls an explicit past or impossible date forward',()=>{
 const mixed=page('transition-week/',form('December 28th - January 1st','January 1st, 2025','February 30th','January 4th','Full Day (9a-5p)'));
 const plan=buildAutomaticCatalog([contact,mixed],'2026-12-30');
 expect(plan.proposals.filter(p=>p.kind==='session').map(s=>[s.fields.start_date,s.fields.end_date]))
   .toEqual([['2026-12-28','2027-01-01'],['2027-01-04','2027-01-04']]);
});
it('automatically extracts yearless forms after a URL crawl and runs quality without a manual request',async()=>{
 const env=await workspaceFixture(async url=>{
  if(url.endsWith('/robots.txt'))return new Response('User-agent: *\\nAllow: /');
  return new Response(url.endsWith('/summer-camp/')?summer.html:contact.html.replace('</body>','<a href="/summer-camp/">Summer</a></body>'),{headers:{'content-type':'text/html'}});
 });
 try{
  const {providerId,id}=(await env.call('collect','POST',{url:'https://dcbusybees.co/',maxPages:2,maxDepth:1,consent:true})).data;
  await expect.poll(()=>env.db.latestCatalogExtraction(providerId)?.quality.state,{timeout:8000}).toBe('completed');
  expect(env.db.latestCatalogExtraction(providerId)).toMatchObject({crawlRunId:id,created:5,sourcesRead:2});
  const sessions=env.db.listCatalogRecords(providerId).filter(r=>r.kind==='session');
  expect(sessions).toHaveLength(2);
  for(const session of sessions)expect(session).toMatchObject({onHold:true,fields:{raw_extraction:{observations:{yearBasis:'inferred'}}}});
  expect(env.calls()).toBe(0);
 }finally{await env.close();}
},12000);

it('separates published age prices and protects human corrections when a scan is repeated',async()=>{
 const env=await workspaceFixture();
 try{
  const providerId=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Local bees',website_url:'https://dcbusybees.co'},expectedVersion:null}).id;
  const updated=summer.html.replace('Half day $85<br>Full day $140','Full Day Ages 2-4 years 1-day week – $140 2-day week – $265 Ages 5-8 years 1-day week – $135 Aftercare')
    .replace('Pricing:', 'Busy Bees for ages 24-48 months, Buzzing Bees for ages 4-5.5 years, and Bumbling Bees for ages 5.5-7 years. Pricing:');
  const save=(html:string)=>env.call('sources','POST',{providerId,url:summer.sourceUrl,html});
  await env.call('sources','POST',{providerId,url:contact.sourceUrl,html:contact.html});
  await save(summer.html);
  const run=async()=> (await env.call('catalog/extract','POST',{providerId,consent:true})).data;
  expect(await run()).toMatchObject({created:5});
  const records=()=>env.db.listCatalogRecords(providerId);
  const manual=records().find(r=>r.kind==='session'&&String(r.fields.name).includes('Half Day'))!;
  env.db.saveCatalogRecord({id:manual.id,kind:"session",providerId,locationId:manual.locationId,offeringId:manual.offeringId,fields:{...manual.fields,name:'Confirmed half day'},expectedVersion:manual.version,reason:'Checked with staff'});
  await save(updated);
  const report=await run();
  expect(report.created).toBe(2);
  expect(report.updated).toBeGreaterThan(0);
  const full=records().filter(r=>r.kind==='session'&&String(r.fields.name).includes('Full Day'));
  expect(full.map(r=>r.fields)).toEqual(expect.arrayContaining([
    expect.objectContaining({age_range:{minMonths:24,maxMonths:59},pricing:expect.objectContaining({baseCost:140})}),
    expect.objectContaining({age_range:{minMonths:60,maxMonths:84},pricing:expect.objectContaining({baseCost:135})})
  ]));
  expect(records().find(r=>r.id===manual.id)?.fields.name).toBe('Confirmed half day');
  expect(await run()).toMatchObject({created:0,updated:0});
  expect(records().filter(r=>r.kind==='session')).toHaveLength(4);
 }finally{await env.close();}
});

it('uses the camp directory, quoted activities and actual hours instead of the playgroup introduction',()=>{
 const about=page('about-us/','Busy Bees Music & Arts Playgroup is a different program.');
 const directory=page('our-camps/','<h2>Summer Camp</h2><h2>DCPS Transition Week</h2>');
 const camp=page('summer-camp/','There will be daily music classes and an art project, visits to playgrounds and field trips (weather and age permitting). '+
   'Registration opens November 16, 2026. '+form('June 21st','Half Day - Mornings (9a-1p)','Full Day (9a-5p)'));
 const plan=prepareCatalog(buildAutomaticCatalog([contact,about,directory,camp],asOf),asOf);
 expect(plan.providerDescription).toContain('Summer Camp');
 expect(plan.providerDescription).not.toContain('Playgroup');
 const offers=plan.proposals.filter(p=>p.kind==='offering');
 expect(offers[0]?.fields).toMatchObject({description:{overview:expect.stringContaining('9 a.m. to 1 p.m.')},
   registration:{openDateTime:'2026-11-16T00:01:00'}});
 expect(offers[1]?.fields.description).toMatchObject({overview:expect.stringContaining('9 a.m. to 5 p.m.')});
 expect(offers[1]?.evidence.some(e=>e.field==='description.overview'&&e.snippet.includes('music classes'))).toBe(true);
});

it('keeps the consistent transition deposit and flags invalid quantities and takes ages only from the published grade',()=>{
 const date=(label:string,n:number)=>'<label><input type="checkbox" name="checkbox-1[]" data-calculation="'+n+'">'+label+'</label>';
 const radio=(label:string)=>'<label><input type="radio" name="radio-3" data-calculation="25">'+label+'</label>';
 const transition=page('transition-week/','DCPS Preschool Transition Week Camp. Our camp offers a structured curriculum for young learners.'+
   '<form>Deposit Amount'+date('August 23rd',-13)+date('August 24th',1)+date('August 25th',1)+radio('Full Day (9a-5p)')+
   radio('Half Day PM (1p-5p)')+'<input data-formula="{checkbox-1}*{radio-3}"></form>');
 const plan=prepareCatalog(buildAutomaticCatalog([contact,transition],asOf),asOf);
 const offers=plan.proposals.filter(p=>p.kind==='offering');
 expect(offers).toHaveLength(2);
 for(const offer of offers){
   expect(offer.fields.pricing).toMatchObject({registrationDeposit:25,registrationDepositDescription:'Per selected day'});
   expect(offer.gaps.join(' ')).toContain('invalid multiplier');
   expect(offer.fields.registration).toMatchObject({openDateTime:null});
 }
 const sessions=plan.proposals.filter(p=>p.kind==='session');
 expect(sessions).toHaveLength(6);
 // Camp ages come from the published grade through the review key's grade table (data-quality rules §16.2).
 expect(sessions.every(s=>JSON.stringify(s.fields.grades)==='{"min":"PS","max":"PS"}'&&JSON.stringify(s.fields.age_range)==='{"minMonths":24,"maxMonths":48}')).toBe(true);
});
