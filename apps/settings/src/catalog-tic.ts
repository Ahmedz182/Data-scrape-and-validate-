// TIC Summer Camp (ticcamp.com). Campers pick one technology option per two-week session,
// so each option is its own offering at each campus (data-quality rules §7), with the
// campus's four sessions under it, each at its own published price. Courses, add-on fees,
// the deposit and discounts live on separate pages and are joined here. Every value is
// quoted from a single line of the page it came from.
import {validCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import type {CatalogCapture,CatalogPlan,CatalogProposal} from './catalog-autoplan.js';
import {pageText} from './catalog-recipe.js';

type Region='DC'|'MD'|'VA';
type Line={text:string;source:CatalogCapture};
const MONTHS='january february march april may june july august september october november december'.split(' ');
const money=(s:string)=>{const m=s.match(/\$\s?([\d,]+)/);return m?Number(m[1]!.replaceAll(',','')):null;};
const weekdays=['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY'];

function dateRange(label:string,year:string){
  const m=label.match(/^([A-Za-z]+)\s+(\d{1,2})\s*[-–—]\s*(?:([A-Za-z]+)\s+)?(\d{1,2})$/);
  const month=(name:string)=>MONTHS.findIndex(x=>x.startsWith(name.toLowerCase().slice(0,3)))+1;
  if(!m||!month(m[1]!)||m[3]&&!month(m[3]))return;
  const start=year+'-'+String(month(m[1]!)).padStart(2,'0')+'-'+m[2]!.padStart(2,'0');
  const end=year+'-'+String(month(m[3]??m[1]!)).padStart(2,'0')+'-'+m[4]!.padStart(2,'0');
  return validCalendarDate(start)&&validCalendarDate(end)&&end>=start?{start,end}:undefined;
}
// "Dropoff: 8-8:30am; Pick up: 3pm" → camp day 08:30 to 15:00.
function campDay(when:string){
  const drop=when.match(/Drop\s*-?off:\s*\d{1,2}(?::\d\d)?\s*[-–]\s*(\d{1,2})(?::(\d\d))?\s*(am|pm)/i),pick=when.match(/Pick\s*-?up:\s*(\d{1,2})(?::(\d\d))?\s*(am|pm)/i);
  if(!drop||!pick)return;
  const at=(h:string,m:string|undefined,ap:string)=>String(Number(h)%12+(ap.toLowerCase()==='pm'?12:0)).padStart(2,'0')+':'+(m??'00')+':00';
  return {start:at(drop[1]!,drop[2],drop[3]!),end:at(pick[1]!,pick[2],pick[3]!)};
}
const gradeRange=(text:string)=>{const g=text.match(/(\d{1,2})(?:st|nd|rd|th)\s*[-–]\s*(\d{1,2})(?:st|nd|rd|th)\s+graders/gi);
  if(!g)return;const nums=g.flatMap(x=>x.match(/\d{1,2}/g)!.map(Number));return {min:String(Math.min(...nums)),max:String(Math.max(...nums))};};

export function ticPlan(captures:CatalogCapture[]):CatalogPlan{
  const proposals:CatalogProposal[]=[],warnings:string[]=[];
  const pages=captures.filter(c=>!c.document).map(c=>({source:c,lines:pageText(c.html).split('\n')}));
  const find=(test:RegExp)=>{for(const p of pages){const text=p.lines.find(l=>test.test(l));if(text)return {text,source:p.source} as Line;}};
  const findAll=(test:RegExp)=>{const out:Line[]=[];for(const p of pages)for(const text of p.lines)if(test.test(text)&&!out.some(x=>x.text===text))out.push({text,source:p.source});return out;};

  // Technology options: a title line followed by its description ending in "More information."
  const courses:{name:string;title:Line;about:Line;regions:Region[]|null;seniors:boolean;minGrade:number|null}[]=[];
  // Only entries under the "Technology options" heading; location blurbs elsewhere end the same way.
  for(const p of pages)for(const [i,line] of p.lines.entries()){
    const about=p.lines[i+1],start=p.lines.indexOf('Technology options');
    const name=line.replace(/\s*\(NEW!?\)\s*$/i,'');
    if(start<0||i<=start||!about||!/More information\.$/.test(about)||line.length>60||courses.some(c=>c.name===name))continue;
    const note=about.match(/^\*([^*]+)\*/)?.[1]??'';
    const named=(['DC','MD','VA'] as Region[]).filter(r=>new RegExp('\\b'+r+'\\b').test(note));
    // "*DC and VA only*" limits campuses; an "only" note naming no campus (e.g. "Seniors only") does not.
    const regions=/\bonly\b/i.test(note)&&named.length?named:null;
    courses.push({name,title:{text:line,source:p.source},about:{text:about,source:p.source},regions,
      seniors:/senior campers/i.test(note),minGrade:Number(note.match(/entering (\d{1,2})(?:st|nd|rd|th) grade and up/i)?.[1])||null});
  }

  // Shared add-ons, deposit and discounts (register, Extended Day, athletics, shuttle pages).
  const extended=find(/^Full Session:\s*\$[\d,]+ per camper, per session/i);
  const specialsWhere=find(/^\*Available in [A-Z]{2}( and [A-Z]{2})* only\*/);
  const specials=findAll(/^The fee for adding .+ is \$[\d,]+\/session\.$/);
  const shuttle=find(/^AM Shuttle:\s*\$[\d,]+ per camper, per session/i);
  const deposit=find(/^A \$[\d,]+ nonrefundable deposit \(per camper\/per session\)/i);
  const sibling=find(/^Sibling Discount:\s*\$[\d,]+/i),multi=find(/^\$[\d,]+ for two sessions/i),early=find(/^Early Bird Discount:\s*\$[\d,]+/i);
  const csiHead=find(/^CSI Tuition \(per session\):$/),csiAbout=find(/Camp Support Internship \(CSI\)\. CS Interns/);
  const csiRows=findAll(/^(DC|MD|VA):\s*\$[\d,]+$/);
  const lunch=find(/partners? with My Hot Lunchbox/i);
  const extendedHours=find(/^Extended Day begins after carpool ends/i);
  const fee=(title:string,line:Line)=>({title,amount:money(line.text),required:false,is_inquire:false,recurrence:'PER_SESSION' as const,description:line.text});
  const feesFor=(region:Region,campusLines:string[])=>[
    ...(extended?[fee('Extended Day',extended)]:[]),
    // Lunch is ordered from a partner at restaurant prices: an inquire fee, never an amount.
    ...(lunch?[{title:'Lunch',amount:null,required:false,is_inquire:true,recurrence:null,description:lunch.text}]:[]),
    // Athletics specials are only offered where the page says ("*Available in DC and VA only*").
    ...(specialsWhere&&new RegExp('\\b'+region+'\\b').test(specialsWhere.text)?specials.map(s=>fee(s.text.match(/adding (.+?) is/)![1]!,s)):[]),
    ...(shuttle&&campusLines.includes('Shuttle Bus')?[fee('Shuttle Bus',shuttle)]:[])];
  const discount=(type:'SIBLINGS'|'MULTI_WEEK'|'EARLY_BIRD',title:string,line:Line)=>({type,title,amount:money(line.text),fraction:null,description:line.text,other:null});
  const discounts=[...(sibling?[discount('SIBLINGS','Sibling Discount',sibling)]:[]),...(multi?[discount('MULTI_WEEK','Multi-Session Discount',multi)]:[]),...(early?[discount('EARLY_BIRD','Early Bird Discount',early)]:[])];
  const shared=(region:Region,campusLines:string[])=>[extended,extendedHours,lunch,deposit,sibling,multi,early,...(shuttle&&campusLines.includes('Shuttle Bus')?[shuttle]:[]),
    ...(specialsWhere&&new RegExp('\\b'+region+'\\b').test(specialsWhere.text)?[specialsWhere,...specials]:[])].filter((x):x is Line=>Boolean(x));

  for(const p of pages){
    const heading=p.lines.find(l=>/^20\d\d TIC-(DC|MD|VA) Dates/.test(l));
    if(!heading||proposals.some(x=>x.key==='tic:'+heading.match(/TIC-(DC|MD|VA)/)![1]))continue;
    const region=heading.match(/TIC-(DC|MD|VA)/)![1] as Region,year=heading.slice(0,4),source=p.source;
    const venue=p.lines.find(l=>/^.+?, \d+ [^,]+(?:, [NS][EW])?, [^,]+, [A-Z]{2}\s+\d{5}$/.test(l));
    const address=venue?.match(/^(.+?), (\d+ [^,]+(?:, [NS][EW])?), ([^,]+), ([A-Z]{2})\s+(\d{5})$/);
    const who=p.lines.find(l=>/^Who:/.test(l)),when=p.lines.find(l=>/^When:/.test(l));
    if(!address||!who){warnings.push('TIC '+region+' page is missing its venue address or audience line: '+source.sourceUrl);continue;}
    const loc='tic:'+region;
    // "Session 1" / "June 21 - July 2" / "$1,460"
    const sessions=p.lines.flatMap((l,i)=>{const range=/^Session \d+$/.test(l)?dateRange(p.lines[i+1]??'',year):undefined,price=p.lines[i+2]??'';
      return range&&/^\$[\d,]+$/.test(price)?[{name:l,range,label:p.lines[i+1]!,price}]:[];}).filter((s,i,all)=>all.findIndex(x=>x.range.start===s.range.start)===i);
    if(!sessions.length){warnings.push('No TIC '+region+' session dates and rates were read: '+source.sourceUrl);continue;}
    // The campus is only claimed once its session list is read, so a page without one cannot block the real campus page.
    proposals.push({key:loc,kind:'location',fields:{name:address[1],type:'PRIMARY',kind:{kind:'PHYSICAL',address:{line1:address[2],city:address[3],state:address[4],zip:address[5],country:'US'}}},sources:[source],evidence:[{field:'kind.address',source,snippet:venue!}],gaps:['Venue accessibility and geocoding are not confirmed.']});
    const day=when?campDay(when):undefined,grades=gradeRange(who),own=shared(region,p.lines);
    const register=find(/^Register for Summer 20\d\d!?$/);
    const offering=(key:string,category:string,name:string,overview:string,g:{min:string;max:string}|undefined,prices:Line[],evidence:CatalogProposal['evidence'])=>{
      const low=Math.min(...prices.map(x=>money(x.text)!));
      const all=[...evidence,{field:'eligibility',source,snippet:who},...prices.map(x=>({field:'pricing.baseCost',source:x.source,snippet:x.text})),...own.map(x=>({field:'pricing',source:x.source,snippet:x.text})),...(when?[{field:'camp_logistics',source,snippet:when}]:[])];
      proposals.push({key,kind:'offering',parentLocation:loc,fields:{name,activity:'camps',category,description:{overview},...(g?{grades:g}:{}),
        program_url:source.sourceUrl,offering_url:source.sourceUrl,booking_url:register?'https://ticcamp.com/register':null,camp_logistics:when?{notes:when,...(lunch?{lunch:lunch.text}:{}),...(extended&&extendedHours?{afterCareDetails:{cost:money(extended.text),notes:extended.text+' '+extendedHours.text}}:{})}:null,
        pricing:{baseCost:low,unit:'PER_SESSION',fees:feesFor(region,p.lines),discounts,...(deposit?{registrationDeposit:money(deposit.text),registrationDepositDescription:deposit.text}:{})}},
        sources:[...new Set(all.map(e=>e.source))],evidence:all,
        gaps:['Lunch is ordered through the provider\'s lunch partner and has no fixed price.']});
      return key;
    };
    const addSessions=(parent:string,g:{min:string;max:string}|undefined,priceFor:(s:typeof sessions[number])=>Line)=>{
      for(const s of sessions){
        const price=priceFor(s);
        proposals.push({key:parent+':'+s.range.start,kind:'session',parentLocation:loc,parentOffering:parent,fields:{
          name:s.name+' ('+s.label+')',start_date:s.range.start,end_date:s.range.end,is_perpetual:false,pricing:{baseCost:money(price.text),unit:'PER_SESSION'},...(g?{grades:g}:{}),
          timeslots:day?{kind:'WEEKLY',slots:weekdays.map(dayOfWeek=>({dayOfWeek,startTime:day.start,endTime:day.end})),attendance:{kind:'ALL'}}:null},
          sources:[...new Set([source,price.source])],evidence:[{field:'name/start_date/end_date',source,snippet:s.label},{field:'pricing.baseCost',source:price.source,snippet:price.text},...(when?[{field:'timeslots',source,snippet:when}]:[])],
          gaps:['Availability has not been confirmed.',...(day?[]:['Daily hours were not read.'])]});
      }
    };
    for(const c of courses){
      if(c.regions&&!c.regions.includes(region))continue;
      const g=grades?{min:String(Math.max(Number(grades.min),c.seniors?6:0,c.minGrade??0)),max:grades.max}:undefined;
      // The site lists these as its Technology options, so they are STEM camps.
      const key=offering('tic:'+region+':'+c.name.toLowerCase(),'camp_stem_and_academic',c.name,c.about.text.replace(/^\*[^*]+\*\s*/,'').replace(/\s*More information\.$/,''),g,sessions.map(s=>({text:s.price,source})),
        [{field:'name',source:c.title.source,snippet:c.title.text},{field:'description',source:c.about.source,snippet:c.about.text}]);
      addSessions(key,g,s=>({text:s.price,source}));
    }
    // Camp Support Internship: rising 10th graders, with its own per-session tuition by campus.
    const csi=csiRows.find(r=>r.text.startsWith(region+':'));
    if(csi&&csiHead&&csiAbout){
      const g={min:'10',max:'10'};
      const key=offering('tic:'+region+':csi','camp_leadership_and_service','Camp Support Internship',csiAbout.text,g,[csi],[{field:'name',source:csiAbout.source,snippet:csiAbout.text},{field:'pricing',source:csiHead.source,snippet:csiHead.text}]);
      addSessions(key,g,()=>csi);
    }
  }
  if(!courses.length)warnings.push('TIC technology options were not captured; collect the Technology page.');
  if(!proposals.some(p=>p.kind==='session'))warnings.push('TIC location pages and date/rate lists were not captured.');
  return {method:'tic-layout-v2',providerName:'TIC Summer Camp',proposals,warnings};
}
