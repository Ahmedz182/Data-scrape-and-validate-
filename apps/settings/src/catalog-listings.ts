import {load} from 'cheerio';
import {validCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import {eventSlots} from './workbook-rules.js';
import {tidyText} from './catalog-enrichment.js';
import type {CatalogCapture,CatalogPlan,CatalogProposal} from './catalog-autoplan.js';

function one(items:string[],pattern:RegExp){
  const matches=items.flatMap(item=>item.match(pattern)??[]);
  return matches.length===1?matches[0]:undefined;
}

function readDate(label:string,asOf:string){
  const value=label.replace(/^date\s*:\s*/i,'');
  if(/^\d{4}-/.test(value) && validCalendarDate(value))return {date:value,inferred:false};
  const parts=value.match(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?:,? (20\d\d))?$/i);
  if(!parts)return;
  const month='january february march april may june july august september october november december'
    .split(' ').indexOf(parts[1]!.toLowerCase())+1;
  const suffix='-'+String(month).padStart(2,'0')+'-'+parts[2]!.padStart(2,'0');
  const year=Number(asOf.slice(0,4));
  const date=parts[3]?parts[3]+suffix:(year+Number(year+suffix<asOf))+suffix;
  if(validCalendarDate(date))return {date,inferred:!parts[3]};
}

export function readHours(label:string){
  const m=label.match(/^(?:time|hours)\s*:\s*(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\s*(?:[-–—]|to)\s*(\d{1,2})(?::([0-5]\d))?\s*(am|pm)$/i);
  if(!m||[1,4].some(i=>Number(m[i])<1||Number(m[i])>12))return;
  const time=(i:number)=>String(Number(m[i])%12+(m[i+2]!.toLowerCase()==='pm'?12:0)).padStart(2,'0')+':'+(m[i+1]??'00');
  return {start:time(1),end:time(4)};
}

// Only join facts that appear in the same listing. A footer address or
// neighboring card cannot supply a venue, date, schedule or price.
export function listingPlan(captures:CatalogCapture[],asOf:string):CatalogPlan {
  const records=new Map<string,CatalogProposal>();
  const warnings:string[]=[];
  for(const page of captures){
    if(page.document || !/(?:location|venue)\s*:/i.test(page.html))continue;
    const $=load(page.html);
    $('script,style,nav,footer,form,template,noscript,[hidden]').remove();
    for(const elem of $('article,section,.program-card,.camp-card,.event-card').slice(0,250).toArray()){
      const card=$(elem),heading=card.find('h1,h2,h3,h4');
      const name=tidyText(heading.text());
      if(heading.length!==1||name.length>150||card.text().length>5000)continue;
      const activity=/\bcamp\b/i.test(name)?'camps':/\b(?:class|workshop|lesson)\b/i.test(name)?'classes':undefined;
      if(!activity)continue;
      const rows=card.find('p,li,div,span,time').toArray()
        .filter(el=>!$(el).find('p,li,div').length)
        .map(el=>tidyText($(el).text())).filter(s=>s.length>0&&s.length<=300);
      const venue=one(rows,/^(?:venue|location)\s*:\s*.{2,150}$/i);
      const dateLabel=one(rows,/^date\s*:.+$/i);
      const timeLabel=one(rows,/^(?:time|hours)\s*:.+$/i);
      if(!venue||!dateLabel||!timeLabel)continue;
      const location=venue.replace(/^[^:]+:\s*/,'');
      if(/^(?:TBD|TBA|varies|to be announced|online)$/i.test(location))continue;
      const day=readDate(dateLabel,asOf),hours=readHours(timeLabel);
      if(!day||!hours)continue;
      if(day.inferred&&/\b20\d\d\b/.test(card.text()))continue;
      const slots=eventSlots(day.date+'T'+hours.start,day.date+'T'+hours.end);
      if(!slots)continue;
      const locKey=JSON.stringify(['venue',location]),offKey=JSON.stringify([locKey,name]);
      const key=JSON.stringify([offKey,day.date,hours.start,hours.end]);
      if(records.has(key))continue;
      const evidence=(field:string,snippet:string)=>({field,source:page,snippet});
      if(!records.has(locKey))records.set(locKey,{
        key:locKey,kind:'location',fields:{name:location},sources:[page],
        evidence:[evidence('name',venue)],gaps:['Confirm the address for this venue.']
      });
      if(!records.has(offKey))records.set(offKey,{
        key:offKey,kind:'offering',parentLocation:locKey,fields:{name,activity,offering_url:page.sourceUrl},
        sources:[page],evidence:[evidence('name',name)],gaps:['Check the program category and booking details.']
      });
      const gaps=['Confirm availability before approval.'];
      if(day.inferred)gaps.push('Year inferred from '+dateLabel+'. Confirm '+day.date+' before approval.');
      const description=card.find('p,[itemprop="description"]').toArray()
        .filter(el=>!$(el).find('a,button,input,p').length)
        .map(el=>tidyText($(el).text()))
        .filter(line=>line.length>=25 && line.length<=500 && /[.!?]$/.test(line) &&
          !/^(?:ages?|date|venue|time|hours|location|phone|email|price|rate|tuition|cost|register|sign up|book now)\b|[$@]|\bregistration\b/i.test(line))
        .slice(0,2);
      const listingDetails=rows.filter(r=>/^(?:ages?|tuition|price|cost|rate)\b/i.test(r)).join('\n');
      records.set(key,{
        key,kind:'session',parentLocation:locKey,parentOffering:offKey,sources:[page],gaps,
        observations:{yearBasis:day.inferred?'inferred':'published',dateLabel,listingDetails},
        fields:{name:name+' · '+day.date+' · '+hours.start,start_date:day.date,end_date:day.date,
          timeslots:slots,...(description.length?{description:description.join(' ')}:{})},
        evidence:[evidence('name',name),evidence('start_date/end_date',dateLabel),evidence('timeslots',timeLabel),...description.map(line=>evidence('description',line))]
      });
    }
  }
  return {method:'labelled-listings-v1',proposals:[...records.values()],warnings};
}
