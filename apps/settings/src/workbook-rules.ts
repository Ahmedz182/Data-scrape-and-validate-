import rules from '../../../fixtures/domain/workbook-rules.json' with {type:'json'};
import {validCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import {timeslotsSchema} from '../../../packages/contracts/src/structured-values.js';
import type {CatalogPlan,CatalogProposal} from './catalog-autoplan.js';

export const workbook=rules;
export const categoryGroups:Record<string,string[]>={};
for(const c of rules.categories)(categoryGroups[c.activity]??=[]).push(c.id);
export const optionsFor=(activity:string,category:string)=>category==='party_rental'&&activity==='parties'?rules.rentals:
 rules.subcategories.filter(s=>s.activity===activity&&s.category===category).map(s=>s.name);
export const taxonomy=rules.categories.map(c=>({...c,choices:optionsFor(c.activity,c.id)}));
export const object=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
const aliases:Record<string,string>={'identity.name':'name','identity.websiteUrl':'website_url','identity.parentName':'parent_company_name','identity.parentUrl':'parent_company_url','identity.externalLogoUrl':'logo_url','identity.accreditation[]':'accreditation','identity.foundedYear':'founded_year','subcategory':'subcategories','tags[]':'tag_names','kind(PHYSICAL).coordinates.latitude':'latitude','kind(PHYSICAL).coordinates.longitude':'longitude','kind(PHYSICAL).address.placeId':'place_id'};
export const priorities:Record<string,Record<string,string>>={};
for(const field of rules.fields){
 if(!field.importance||field.note)continue;
 const path=field.path.replace(/^pricing\.registration\./,'registration.');
 const key=aliases[path]??path.split(/[.(\[]/)[0]!.replace(/[A-Z]/g,x=>'_'+x.toLowerCase());
 const group=priorities[field.sheet.toLowerCase()]??={};
 const weights=['H','M/H','NA/H','M','NA/M','L','NA/L','N/A'];
 if(!group[key]||weights.indexOf(field.importance)<weights.indexOf(group[key]!))group[key]=field.importance;
}
// Resolve the local field names used by the catalog, leaving workflow and IDs alone.
const checks = rules.fields.filter(row=>!row.note && (row.required==='Y' || row.importance==='N/A'));
export function workbookFindings(kind:string, fields:Record<string,unknown>){
 const findings:{field:string;code:string;message:string}[]=[];
 const seen=new Set<string>();
 for(const row of checks){
  if(row.sheet.toLowerCase()!==kind)continue;
  const path=row.path;
  if(path.startsWith('kind(PHYSICAL)') && object(fields.kind).kind==='MOBILE')continue;
  // Dedicated validators cover these structures and relationships.
  if(/^(timeslots|id$|providerId$|locationId$|offeringId$|workflow|audit|name$|activity$|identity\.name$|identity\.websiteUrl$)/.test(path))continue;
  const key=aliases[path]??path.replace('kind(PHYSICAL)','kind').replaceAll('[]','')
   .replace(/^ageRange/,'age_range').replace(/^pricing\.baseCost\.includes$/,'pricing.includes');
  let values:unknown[]=[fields];
  for(const part of key.split('.')){
   values=values.flatMap(value=>{
    const parent=object(value);
    const child=parent[part]??(part==='stateOrRegion'?parent.state:part==='postalCode'?parent.zip:undefined);
    return Array.isArray(child)?child:[child];
   });
  }
  const absent=values.every(value=>value==null || typeof value==='string'&&!value.trim());
  const unused=row.importance==='N/A';
  if(unused===absent)continue;
  const field=key;
  const group=field.startsWith('pricing.fees.')?'pricing.fees':field.startsWith('pricing.discounts.')?'pricing.discounts':field;
  if(seen.has(group))continue;
  seen.add(group);
  findings.push({field:group,code:unused?'workbook_not_applicable':'workbook_required',
    message:row.sheet+' row '+row.row+' · '+(unused?'Review populated data marked N/A in the workbook.':'Check the source for '+path+'.')});
 }
 return findings;
}
export function gradeCode(value:unknown,rising=false){
 const v=String(value??'').trim().toLowerCase().replace(/[\s-]/g,'');
 const g=rules.grades.findIndex(x=>x.code&&(x.code.toLowerCase()===v||x.grade.toLowerCase().replace(/[\s-]/g,'')===v));
 return g<1?undefined:rules.grades[g+Number(rising)]?.code;
}
export function agesFromGrades(input:unknown){
 const grades=object(input),min=rules.grades.find(x=>x.code===gradeCode(grades.min)),max=rules.grades.find(x=>x.code===gradeCode(grades.max));
 if(!min&&!max||min&&max&&min.row>max.row)return;
 return {minMonths:min?min.min*12:null,maxMonths:max?max.max*12:null};
}
export function ageFromText(text:string,childrenOnly=false){
 const age=text.match(/\bages?\s+(\d{1,2})\s*(?:-|–|to|through)\s*(\d{1,2})\b/i);
 if(age&&Number(age[1])<=Number(age[2]))return {minMonths:Number(age[1])*12,maxMonths:Number(age[2])*12};
 const up=text.match(/\bup to age\s+(\d{1,2})\b/i),plus=text.match(/\bages?\s+(\d{1,2})\s*\+/i);
 if(up)return {minMonths:0,maxMonths:Number(up[1])*12};
 if(plus)return {minMonths:Number(plus[1])*12,maxMonths:childrenOnly?216:null};
 if(/\btweens?\b/i.test(text))return {minMonths:120,maxMonths:144};
 if(/\bteens?\b/i.test(text))return {minMonths:156,maxMonths:216};
}
export function eligibility(inputs:{source:'website'|'booking';minMonths?:number|null;maxMonths?:number|null}[]){
 const values=(key:'minMonths'|'maxMonths')=>{
  const known=inputs.filter(x=>typeof x[key]==='number'&&Number.isSafeInteger(x[key])&&Number(x[key])>=0);
  return known.filter(x=>x.source==='booking'||!known.some(y=>y.source==='booking')).map(x=>Number(x[key]));
 };
 const lo=values('minMonths'),hi=values('maxMonths');
 return {minMonths:lo.length?Math.min(...lo):null,maxMonths:hi.length?Math.max(...hi):null};
}
const cue:Record<string,RegExp>={
 camp_stem_and_academic:/\b(stem|steam|science|chess|math|academic|engineering|coding|robotics|game design|programming|business|technology)\b/i,
 camp_arts:/\b(arts?|ballet|dance|music|theat(?:re|er)|crafts?|cooking|fashion|painting|drama|culinary|creative writing)\b/i,
 camp_leadership_and_service:/\b(leadership|volunteer|service|counselors? in training|cit)\b/i,
 camp_outdoor_adventure:/\b(outdoor adventure|wildlife|hiking|nature|wilderness|kayaking|climbing)\b/i,
 camp_sports:/\b(sports?|swim(?:ming)?|athletics?|tennis|soccer|basketball|gymnastics|golf|baseball|lacrosse|martial arts|football)\b/i,
 camp_traditional:/\b(day camp|traditional|general camp|summer camp|field trips?)\b/i,
 party_entertainer:/\b(magician|magic|performer|entertainers?|face paint(?:ing)?|balloon artist|puppet)\b/i,
 party_rental:/\b(rentals?|rent a|bounce house rental)\b/i,party_venue:/\b(venue|party room|indoor play|trampoline park)\b/i,
 photo_newborn:/\b(newborn|fresh 48|birth photography)\b/i,photo_baby_and_milestones:/\b(cake smash|sitter|baby milestone)\b/i,
 photo_children_and_family:/\b(family|child|pet|senior) portraits?\b/i,
 photo_life_events_and_celebrations:/\b(birthday|holiday|religious)\b/i,
 aquatics_swimming:/\b(swim(?:ming)?|diving|aquatics)\b/i,performing_arts:/\b(acting|drama|theater|theatre)\b/i,
 music:/\b(piano|guitar|violin|singing|music)\b/i,dance:/\b(dance|ballet|jazz|hip hop)\b/i,
 visual_arts:/\b(painting|drawing|pottery|visual arts|photography)\b/i,culinary_arts:/\b(baking|cooking|culinary)\b/i
};
const terms:Record<string,RegExp>={'Games':/\b(chess|board games?)\b/i,'Coding & Game Design':/\b(coding|game design|programming|roblox|minecraft|mods|mobile apps?|app (?:development|creation|design))\b/i,'Robotics & Engineering':/\b(robotics|engineering)\b/i,'Magicians & Performers':/\b(magic|magician|performers?)\b/i,'Leadership':/\b(cit|counselors? in training|leadership|internships?)\b/i,'Service':/\bvolunteer/i,'Piano & Keyboard':/\b(piano|keyboard)\b/i,'Tennis & Racket Sports':/\b(tennis|pickleball)\b/i,'Visual Art':/\b(art|painting|drawing)\b/i,'Fine Arts':/\b(painting|drawing)\b/i};
const words=(text:string)=>' '+text.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()+' ';
function mentions(text:string,name:string){return name!=='Other'&&words(text).includes(words(name));}
export function classify(activity:string,text:string,existing?:string){
 const categories=taxonomy.filter(c=>c.activity===activity);
 const matches=categories.filter(c=>mentions(text,c.name)||cue[c.id]?.test(text)||c.choices.some(s=>mentions(text,s)||terms[s]?.test(text))).sort((a,b)=>a.rank-b.rank);
 const c=existing?categories.find(x=>x.id===existing):matches[0];
 if(!c)return;
 const subs=rules.subcategories.filter(s=>s.activity===activity&&s.category===c.id);
 // A subcategory named in the first line (the offering name) beats one only the description mentions.
 const title=text.split('\n')[0]!,hit=(t:string,s:{name:string})=>mentions(t,s.name)||Boolean(terms[s.name]?.test(t));
 const candidates=subs.filter(s=>hit(text,s)).sort((a,b)=>Number(!hit(title,a))-Number(!hit(title,b))||(a.rank??Infinity)-(b.rank??Infinity));
 const other=c.choices.find(n=>n==='Other');
 const fallback=c.id==='camp_traditional'?'Traditional':c.id==='camp_stem_and_academic'&&(existing==='camp_stem_and_academic'||/\b(stem|steam)\b/i.test(text))?'Other STEM':c.id==='camp_sports'&&/\b(multi[ -]?sports?|swimming|football)\b/i.test(text)?'Other':undefined;
 // One subcategory named in the offering name is chosen outright, before the 'three or more → Other' rule;
 // a name listing several ("Soccer, basketball and golf") is still a multi-topic camp.
 const inTitle=candidates.filter(s=>hit(title,s));
 const choice=inTitle.length===1?inTitle[0]!.name:candidates.length>=3&&other?other:candidates[0]?.name??(c.choices.length===1?c.choices[0]:c.id==='party_rental'?c.choices.find(x=>mentions(text,x)):fallback);
 return {category:c.id,subcategory:choice,rank:c.rank};
}
const tagCues:Record<string,RegExp>={
 'Financial Aid Available':/\b(scholarships? available|financial aid available|need.based aid available)\b/i,
 'Single Day Available':/\b(single.day registration|register for individual days)\b/i,
 'Early Care':/\b(early care|before care|early drop.off)\b/i,'After Care':/\b(after care|extended day|late pickup)\b/i,
 'Bus Available':/\b(bus service|bus transportation|shuttle available)\b/i,'Lunch Available':/\blunch (included|provided|available)\b/i,
 'Swim Lessons':/\b(instructional swimming|swim lessons|learn to swim)\b/i,'Overnight':/\b(overnight camp|sleepaway)\b/i,
 'Sibling Discount Available':/\bsibling discounts?\b/i,'Multi-Week Discount Available':/\bmulti.week discounts?\b/i,
 'Indoor Only':/\b(indoors? only|entirely indoors)\b/i,'Outdoor Only':/\b(outdoors? only|entirely outdoors)\b/i,'Both':/\b(indoors? and outdoors?|outdoors? and indoors?)\b/i,
 'Trial Class Available':/\btrial class(es)? (available|offered)\b/i,'Audition Required':/\b(audition|assessment|tryout) required\b/i,
 'Tryout Required':/\b(tryout|evaluation|assessment) required\b/i,'Parent Participation Required':/\b(parent|caregiver) participation required\b/i,
 'Mini':/\bmini sessions?\b/i,'Bundle':/\b(bundle|session package)\b/i
};
export function tagsFor(activity:string,text:string,periods:string[]){
 const tags=rules.tags.filter(t=>t.activity===activity&&text.split(/[.!?\n]/).some(s=>!/\b(no|not|without|unavailable|never)\b/i.test(s)&&tagCues[t.name]?.test(s))).map(t=>t.name);
 if(['sports','camps'].includes(activity))tags.push(/\bgirls? only\b/i.test(text)?'Girl Only':/\bboys? only\b/i.test(text)?'Boy Only':'All');
 if(activity==='camps')tags.push(...periods);
 return [...new Set(tags)];
}
export function eventSlots(start:unknown,end:unknown){
 const split=(v:unknown)=>typeof v==='string'?v.match(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(:\d\d)?(?:\.\d+)?(Z|[+-]\d\d:\d\d)?$/):null;
 const a=split(start),b=split(end);
 if(!a||!b||!validCalendarDate(a[1])||!validCalendarDate(b[1])||a[4]!==b[4])return;
 const delta=Date.parse(b[1])-Date.parse(a[1]),startTime=a[2]+(a[3]??':00'),endTime=b[2]+(b[3]??':00');
 if(!(delta===0&&endTime>startTime||delta===86400000&&endTime<startTime))return;
 const dayOfWeek=['SUNDAY','MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY'][new Date(a[1]).getUTCDay()];
 const checked=timeslotsSchema.safeParse({kind:'WEEKLY',slots:[{dayOfWeek,startTime,endTime,crossesMidnight:delta>0}],attendance:{kind:'ALL'}});
 return checked.success?checked.data:undefined;
}
export function duration(slot:Record<string,unknown>){
 const minutes=(v:unknown)=>typeof v==='string'&&/^\d\d:\d\d/.test(v)?Number(v.slice(0,2))*60+Number(v.slice(3,5)):NaN;
 return minutes(slot.endTime)-minutes(slot.startTime)+(slot.crossesMidnight===true?1440:0);
}
export function normalizeRegistration(reg:Record<string,unknown>,activity:string,dates:string[],scraped:string){
 const type=activity==='parties'?'rolling':activity==='camps'?'fixed':reg.type;
 if(type==='rolling')return {...reg,type,openDateTime:null,closeDateTime:null};
 if(type!=='fixed')return reg;
 const stamp=(v:unknown,time:string)=>validCalendarDate(v)?v+'T'+time:v;
 const start=dates.filter(validCalendarDate).sort();
 const open=reg.openDateTime??(reg.status==='open'?[start[0]??scraped,scraped].sort()[0]:null);
 const close=reg.closeDateTime??(reg.status==='closed'?[start.at(-1)??scraped,scraped].sort()[0]:null);
 return {...reg,type,openDateTime:stamp(open,'00:01:00'),closeDateTime:stamp(close,'23:59:00')};
}
export function normalizePrice(value:unknown,minimum?:unknown){
 const p={...object(value)};
 if(typeof p.baseCost==='number'){
  if(p.unit==='PER_CHILD'&&Number.isSafeInteger(minimum)&&Number(minimum)>0){p.baseCost=Math.round(p.baseCost*Number(minimum)*100)/100;p.unit='PER_PARTY';}
  if(typeof p.depositPercent==='number'&&p.depositPercent>=0&&p.depositPercent<=100&&p.registrationDeposit==null)p.registrationDeposit=Math.round(Number(p.baseCost)*p.depositPercent)/100;
 }
 if(Array.isArray(p.fees))p.fees=p.fees.filter(x=>!/\b(processing|late|change|penalty|punitive|cancellation) fees?\b/i.test(String(object(x).title)));
 return p;
}

export function prepareCatalog(plan:CatalogPlan,asOf:string):CatalogPlan{
 const warnings=[...plan.warnings],proposals:CatalogProposal[]=[],eligible=new Map<string,CatalogProposal[]>();
 const offerings=new Map(plan.proposals.filter(p=>p.kind==='offering').map(p=>[p.key,p]));
 const seen=new Set<string>();
 for(const p of plan.proposals){
  if(p.kind!=='session')continue;
  const parent=offerings.get(p.parentOffering??'');if(!parent)continue;
  const f=p.fields,activity=String(parent.fields.activity),slots=timeslotsSchema.safeParse(f.timeslots);
  const dates=f.is_perpetual===true ? f.start_date==null && f.end_date==null :
   validCalendarDate(f.start_date)&&validCalendarDate(f.end_date)&&f.end_date>=f.start_date&&f.end_date>=asOf;
  const invalid=!slots.success||(slots.data.kind==='WEEKLY'&&slots.data.slots.some(s=>duration(s)<=0||duration(s)>1440));
  if(!dates||invalid||/^(contact (the )?provider|inquire|call to book)$/i.test(String(f.name))||
    activity==='parties'&&(!validCalendarDate(f.start_date)||Date.parse(f.start_date)-Date.parse(asOf)>=90*86400000)){
   warnings.push('Session '+f.name+' skipped. Verify fixed dates or an ongoing schedule, day and times, and the 90-day party window.');continue;
  }
  const identity=JSON.stringify([parent.key,p.parentLocation,f.start_date,f.end_date,f.timeslots,f.grades,f.age_range,f.name]);
  if(seen.has(identity))continue;seen.add(identity);
  const tags:string[]=[];
  if(slots.data.kind==='WEEKLY'){
   const minutes=slots.data.slots.map(duration);
   f.duration_minutes=Math.min(...minutes);
   for(const slot of slots.data.slots){
    if(slot.startTime>='12:00:00')tags.push('Half Day: PM');
    else if(slot.endTime<='12:00:00'||slot.endTime<='13:00:00'&&duration(slot)<=240)tags.push('Half Day: AM');
    else if(duration(slot)>=300)tags.push('Full Day');
   }
  }
  if(f.pricing)f.pricing=normalizePrice(f.pricing);
  if(f.availability==null){f.availability={status:'AVAILABLE',count:null};p.observations={...p.observations,availabilityBasis:'Workbook default. Availability has not been verified.'};}
  else if(object(f.availability).count===0&&object(f.availability).status!=='WAITLIST_ONLY')f.availability={...object(f.availability),status:'SOLD_OUT'};
  if(f.grades){
   const grades=object(f.grades);
   const completed=activity==='camps' && /\bcompleted grades?\b/i.test([f.name,f.description,object(parent.fields.description).overview].join(' '));
   f.grades={...grades,...Object.fromEntries(['min','max'].filter(k=>gradeCode(grades[k],completed)).map(k=>[k,gradeCode(grades[k],completed)]))};
  }
  // Camps too: grade-to-age conversion is approved for all camp providers (data-quality rules §16.2).
  if(f.age_range==null&&f.grades)f.age_range=agesFromGrades(f.grades)??null;
  if(Number(object(f.age_range).minMonths)>=228){warnings.push('Adult-only session skipped: '+f.name);continue;}
  p.observations={...p.observations,workbookHash:rules.hash,sessionPeriods:[...new Set(tags)].join('|')};
  const group=eligible.get(parent.key)??[];group.push(p);eligible.set(parent.key,group);
 }
 for(const p of plan.proposals){
  if(p.kind==='location'){proposals.push(p);continue;}
  if(p.kind!=='offering')continue;
  const f=p.fields,activity=String(f.activity),sessions=eligible.get(p.key)??[];
  if(!sessions.length&&['sports','classes','camps'].includes(activity)){warnings.push('Offering '+f.name+' skipped. No verified current session with timeslots.');continue;}
  const text=[f.name,object(f.description).overview,p.observations?.audienceText].filter(Boolean).join('\n');
  const completed=activity==='camps'&&/\bcompleted (?:grade|grades)\b/i.test(text);
  const grades=object(f.grades);
  if(f.grades)f.grades={...grades,...Object.fromEntries(['min','max'].filter(k=>gradeCode(grades[k],completed)).map(k=>[k,gradeCode(grades[k],completed)]))};
  if(!f.age_range){
   const ranges=text.split('\n').map(line=>ageFromText(line,/\b(?:kids|children) only\b/i.test(text)));
   const age=ranges.some(Boolean)?eligibility(ranges.flatMap(range=>range?[{source:'website',...range}]:[])):agesFromGrades(f.grades);
   if(age)f.age_range=age;
  }
  if(Number(object(f.age_range).minMonths)>=228||/\badults? only\b/i.test(String(f.name))){warnings.push('Adult-only offering skipped: '+f.name);continue;}
  // The name decides the category when it can; the description then picks the subcategory the name alone could not.
  const byName=classify(activity,String(f.name),f.category?String(f.category):undefined);
  const classified=classify(activity,String(f.name)+'\n'+text,byName?.category??(f.category?String(f.category):undefined))??byName;
  if(classified){
   f.category??=classified.category;
   if(classified.subcategory&&f.category===classified.category&&!f.subcategories)f.subcategories=[classified.subcategory];
  }
  const periods=sessions.flatMap(s=>s.observations?.sessionPeriods?.split('|').filter(Boolean)??[]);
  if(!f.tag_names){
   const pricing=object(f.pricing);
   const cues=[text,object(f.camp_logistics).afterCareDetails?'After care':'',
     Array.isArray(pricing.discounts)&&pricing.discounts.some(d=>object(d).type==='SIBLINGS')?'Sibling discount':'',
     Array.isArray(pricing.packages)&&pricing.packages.some(b=>Array.isArray(object(b).rates))?'Single day registration':''];
   f.tag_names=tagsFor(activity,cues.join('\n'),periods);
  }
  if(activity==='camps' && periods.includes('Full Day') && periods.some(t=>t.startsWith('Half Day')))
   p.gaps.push('Check separate full-day and half-day offerings before approval.');
  f.offering_url??=p.sources[0]?.sourceUrl??null;f.booking_url??=f.offering_url;
  const times=sessions.map(x=>x.fields.duration_minutes).filter((n):n is number=>typeof n==='number');
  if(times.length)f.duration_minutes=Math.min(...times);
  const prices=sessions.map(x=>object(x.fields.pricing)).filter(x=>typeof x.baseCost==='number').sort((a,b)=>Number(a.baseCost)-Number(b.baseCost));
  const price=normalizePrice(f.pricing,object(f.party_details).minAttendees);
  if(prices.length&&new Set(prices.map(x=>JSON.stringify([x.currency,x.unit]))).size===1){
   const low=prices[0]!;price.baseCost=low.baseCost;
   for(const k of ['unit','currency'])if(low[k])price[k]=low[k];
   const cheapest=sessions.find(s=>object(s.fields.pricing).baseCost===low.baseCost)!;
   for(const src of cheapest.sources)if(!p.sources.includes(src))p.sources.push(src);
   p.evidence.push(...cheapest.evidence.filter(e=>e.field.includes('pricing')));
  }
  if(Object.keys(price).length)f.pricing=price;
  const dates=sessions.flatMap(s=>[s.fields.start_date,s.fields.end_date]).filter(validCalendarDate);
  const registration=normalizeRegistration(object(f.registration),activity,dates,asOf);
  if(Object.keys(registration).length)f.registration=registration;
  p.observations={...p.observations,workbookHash:rules.hash,derivedFields:'Review classification, tags, duration, registration defaults and minimum comparable session pricing.'};
  proposals.push(p,...sessions);
 }
 return {...plan,proposals,warnings};
}
