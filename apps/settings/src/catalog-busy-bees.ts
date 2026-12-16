import {load} from 'cheerio';
import {validCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import type {CatalogCapture, CatalogPlan, CatalogProposal} from './catalog-autoplan.js';

const months = 'January February March April May June July August September October November December'.split(' ');
const days = 'SUNDAY MONDAY TUESDAY WEDNESDAY THURSDAY FRIDAY SATURDAY'.split(' ');
const tidy = (value:string)=>value.replace(/\s+/g,' ').trim();
const pad = (v:number)=>String(v).padStart(2,'0');
const datePattern = /\b([A-Z][a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d\d))?\b/g;

function dates(label:string, asOf:string, season?:string) {
  const dateText=label.replace(/^Week \d+:\s*/i,'').split(/no camp/i)[0]!.trim();
  const [start,end,extra]=[...dateText.matchAll(datePattern)];
  if(!start||extra||start.index!==0||!dateText.endsWith((end??start)[0]))return;
  if(end && !/^\s*(?:[-–—]|to)\s*$/i.test(dateText.slice(start[0].length,end.index)))return;
  const monthDay=(match:RegExpMatchArray)=>pad(months.indexOf(match[1]!)+1)+'-'+pad(Number(match[2]));
  const from=monthDay(start),to=monthDay(end??start);
  const rollover=Number(from.startsWith('12-')&&to.startsWith('01-'));
  const inferred=!(start[3]||end?.[3]||season);
  // Keep the whole range together, including an in-progress or New Year week.
  const year=Number(asOf.slice(0,4));
  const candidates=inferred ? [year-rollover,year,year+1] :
    [start[3]?Number(start[3]):end?.[3]?Number(end[3])-rollover:Number(season)];
  for(const y of new Set(candidates)){
    const first=y+'-'+from,last=(end?.[3]??y+rollover)+'-'+to;
    if(!validCalendarDate(first)||!validCalendarDate(last)||last<first||
       Date.parse(last)-Date.parse(first)>6*86400000)continue;
    if(inferred && last<asOf)continue;
    return {first,last,inferred};
  }
}

function hours(label:string) {
  const parts=label.match(/^((?:Half|Partial|Full) Day[^()]*)\(\s*(\d{1,2})(?::(\d\d))?([ap])m?\s*[-–]\s*(\d{1,2})(?::(\d\d))?([ap])m?\s*\)$/i);
  if(!parts) return;
  const clock=(i:number)=>pad(Number(parts[i])%12+(parts[i+2]!.toLowerCase()==='p'?12:0))+':'+(parts[i+1]??'00')+':00';
  const startTime=clock(2),endTime=clock(5);
  if([2,5].some(i=>Number(parts[i])<1||Number(parts[i])>12||Number(parts[i+1]??0)>59)||startTime>=endTime)return;
  return {name:parts[1]!.trim(),startTime,endTime,label};
}

export function busyBeesPlan(captures:CatalogCapture[],asOf:string):CatalogPlan|null {
  const pages = new Map<string,CatalogCapture>();
  for(const capture of captures){
    const url=new URL(capture.sourceUrl);
    if(url.protocol!=='https:'||!['www.dcbusybees.co','dcbusybees.co'].includes(url.hostname)||capture.document)continue;
    const path=url.pathname.replace(/\/$/,'');
    if(!pages.has(path))pages.set(path,capture);
  }
  const site=pages.get('/contact-us')??pages.get('');
  if(!site)return null;
  const visible=(page:CatalogCapture)=>{
    const $=load(page.html);
    $('script,style,noscript,template,svg').remove();
    return {$,text:tidy($('body').text())};
  };
  const {text}=visible(site);
  const address=text.match(/\b(\d+ [A-Za-z .]+ (?:NE|SE|NW|SW)),?\s+Washington,\s*DC\s+(\d{5})\b/);
  if(!address||!text.includes('Busy Bees'))return null;
  const email=text.match(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i)?.[0];
  const phone=text.match(/\b\d{3}[. -]\d{3}[. -]\d{4}\b/)?.[0];
  const contact={...(email?{email}:{}),...(phone?{phone}:{})};
  const location='busy-bees:primary';
  const venue:CatalogProposal={
    key:location,kind:'location',sources:[site],gaps:['Confirm camp drop-off at the listed contact address.'],
    fields:{name:'Busy Bees',type:'PRIMARY',contact_override:contact,kind:{kind:'PHYSICAL',address:{line1:address[1],city:'Washington',state:'DC',zip:address[2],country:'US'}}},
    evidence:[{field:'name',source:site,snippet:'Busy Bees'},{field:'kind.address',source:site,snippet:address[0]},
      ...Object.entries(contact).map(([key,snippet])=>({field:'contact.'+key,source:site,snippet}))]
  };
  const plan:CatalogPlan={method:'busy-bees-forms-v2',providerName:'Busy Bees',providerContact:contact,
    warnings:[],proposals:[venue],scheduleReview:[]};
  const home=pages.get('');
  const advertised=home && visible(home).text.match(/\b(20\d\d) Registration is Here/i)?.[1];
  for(const [path,name] of Object.entries({'/dcps-day-off-camp':'DCPS Day Off Camp','/spring-break-camp':'Spring Break Camp','/summer-camp':'Summer Camp','/transition-week':'Transition Week'})){
    const page=pages.get(path);
    if(!page)continue;
    const {$}=visible(page);
    // Read published option labels only. Never collect entered registration values.
    const labels=$('form label:has(input[type=checkbox]),form label:has(input[type=radio])').toArray().map(el=>tidy($(el).text()));
    const options=labels.filter(s=>s.length<150 && /^(?:Week \d+: )?[A-Z][a-z]+\.? \d{1,2}(?:st|nd|rd|th)?\b/.test(s)).slice(0,100);
    const times=labels.filter(s=>s.length<100).flatMap(s=>hours(s)??[]).slice(0,10);
    $('form').remove();
    const body=tidy($('body').text());
    const season=body.match(/\b(?:Summer Camp|Spring Break Camp|Transition Week)\s+(20\d\d)\b/i)
      ??body.match(/\bFrom [A-Z][a-z]+ \d+(?:st|nd|rd|th)? to [A-Z][a-z]+ \d+(?:st|nd|rd|th)?, (20\d\d)\b/);
    const datesFound=options.flatMap(label=>{
      const range=dates(label,asOf,season?.[1]);
      return range?[{...range,label}]:[];
    });
    const current=datesFound.filter(d=>d.last>=asOf);
    const expired=datesFound.length-current.length;
    const uncertain=options.length-datesFound.length;
    const inferred=current.filter(d=>d.inferred);
    const years=[...new Set(inferred.map(d=>d.first.slice(0,4)))].join(', ');
    const reasons=[];
    if(expired)reasons.push(expired+(expired===1?' past date.':' past dates.')+' Last end date '+datesFound.filter(d=>d.last<asOf).map(d=>d.last).sort().at(-1)+'.');
    if(uncertain)reasons.push(uncertain+(uncertain===1?' option':' options')+' without a verified date or year.'+(advertised?' The homepage advertises '+advertised+' registration.':''));
    if(!options.length||!times.length)reasons.push('No complete registration schedule found.');
    if(inferred.length&&times.length)reasons.push('Year inferred · '+years+' for '+inferred.length+' date '+(inferred.length===1?'option':'options')+'. Confirm before approval.'+(advertised?' The homepage advertises '+advertised+' registration.':''));
    if(reasons.length){
      $('br').replaceWith(' ');
      const pricing=tidy($('body').text()).split(/(?:Pricing\*?|Camp Fees):/i)[1]?.split(/Register Now|Busy Bees is dedicated|Contact Us/i)[0]?.trim().slice(0,1400)??'';
      plan.scheduleReview!.push({name,pricing,sourceUrl:page.sourceUrl,reason:reasons.join(' '),dates:options,options:times.map(t=>t.label)});
      plan.warnings.push(name+' · '+reasons.join(' '));
    }
    if(!current.length)continue;
    for(const time of times){
      const key=path+':'+time.startTime+':'+time.endTime;
      const offering:CatalogProposal={key,kind:'offering',parentLocation:location,sources:[page],
        fields:{name:name+' · '+time.name,activity:'camps',category:'camp_traditional',subcategories:['Traditional'],
          booking_url:page.sourceUrl,offering_url:page.sourceUrl},
        evidence:[{field:'name',source:page,snippet:time.label}],
        gaps:['Verify age bands, package prices and any additional fees before approval.']};
      const sessions:CatalogProposal[]=[];
      for(const range of current){
        const yearNote='Year inferred from the next occurrence of '+range.label+'. Confirm '+range.first+' before approval.'+(advertised?' The homepage advertises '+advertised+' registration.':'');
        const slots=[];
        for(let ms=Date.parse(range.first);ms<=Date.parse(range.last);ms+=86400000){
          const day=new Date(ms);
          if(range.first!==range.last && [0,6].includes(day.getUTCDay()))continue;
          const excluded=range.label.split(/no camp/i)[1]?.match(/([A-Za-z]+)\s+(\d{1,2})/);
          if(excluded && excluded[1]!.toLowerCase()===months[day.getUTCMonth()]!.toLowerCase() && Number(excluded[2])===day.getUTCDate())continue;
          slots.push({dayOfWeek:days[day.getUTCDay()],startTime:time.startTime,endTime:time.endTime});
        }
        if(!slots.length)continue;
        sessions.push({key:key+':'+range.first+':'+range.last,kind:'session',parentOffering:key,parentLocation:location,
          observations:range.inferred?{yearBasis:'inferred',dateLabel:range.label,asOf}:{yearBasis:'published'},
          fields:{name:name+' · '+time.name+' · '+range.first,start_date:range.first,end_date:range.last,is_perpetual:false,
            timeslots:{kind:'WEEKLY',slots,attendance:{kind:'ALL'}}},sources:[page],
          evidence:[{field:'start_date/end_date',source:page,snippet:range.label},{field:'timeslots',source:page,snippet:time.label},
            ...(season?[{field:'season',source:page,snippet:season[0]}]:[])],
          gaps:[...(range.inferred?[yearNote]:[]),'Confirm schedule and availability before approval.']});
      }
      if(sessions.some(session=>session.observations?.yearBasis==='inferred')){
        offering.gaps.push('The registration form omits the year. Confirm inferred session dates before approval.');
      }
      if(sessions.length)plan.proposals.push(offering,...sessions);
    }
  }
  return plan;
}
