import {bwrcPlan} from './catalog-bwrc.js';
import {listingPlan} from './catalog-listings.js';
import {busyBeesPlan} from './catalog-busy-bees.js';
import {eventSlots} from './workbook-rules.js';
import {npsPlan} from './catalog-nps.js';
import {localCalendarDate,creationDateBlock,publishedCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import {load} from 'cheerio';
import {discoverStructuredData} from '../../../packages/crawler/src/structured-discovery.js';
export interface CatalogCapture {pageVersionId:string;sourceUrl:string;snapshotHash:string;observedAt:number;html:string;document?:unknown;}
export interface CatalogProposal {key:string;kind:'location'|'offering'|'session';parentLocation?:string;parentOffering?:string;fields:Record<string,unknown>;sources:CatalogCapture[];evidence:{field:string;source:CatalogCapture;snippet:string}[];gaps:string[];observations?:Record<string,string>;}
export interface CatalogPlan {method:string;proposals:CatalogProposal[];warnings:string[];providerName?:string;providerDescription?:string;providerLogo?:string;providerContact?:{email?:string;phone?:string};scheduleReview?:{name:string;description?:string;pricing:string;sourceUrl:string;reason:string;dates:string[];options:string[]}[];expiredSessionsSkipped?:number;expiredOfferingsSkipped?:number;}
const normalize=(s:string)=>s.replace(/\s+/g,' ').trim();
const money=(s:string)=>{const m=s.match(/\$([\d,]+(?:\.\d{2})?)/);return m?Number(m[1]!.replaceAll(',','')):/^free!?$/i.test(s.trim())?0:null;};
const text=(capture:CatalogCapture)=>{const $=load(capture.html);$('script,style,nav,header,footer,noscript,template').remove();return normalize($('body').text());};
const safeLink=(href:string|undefined,base:string)=>{if(!href?.trim())return null;try{const u=new URL(href??'',base);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}};
function root(c:CatalogCapture){const $=load(c.html);$('script,style,nav,header,footer,noscript,template').remove();return $;}
const ref=(c:CatalogCapture)=>({pageVersionId:c.pageVersionId,sourceUrl:c.sourceUrl,snapshotHash:c.snapshotHash,observedAt:c.observedAt});
export function proposalFields(p:CatalogProposal,method:string):Record<string,unknown>{return {...p.fields,source_url:p.sources[0]!.sourceUrl,raw_extraction:{method,sources:p.sources.map(ref),evidence:p.evidence.map(e=>({field:e.field,...ref(e.source),snippet:e.snippet})),gaps:p.gaps,observations:p.observations??{}}};}
export function buildAutomaticCatalog(captures:CatalogCapture[],asOfDate=localCalendarDate()):CatalogPlan{
 const host=captures[0]?new URL(captures[0].sourceUrl).hostname.replace(/^www\./,''):'';
 const bwrc=host==='bwrc.org'?bwrcPlan(captures,asOfDate):undefined;
 let plan:CatalogPlan;
 if(bwrc?.proposals.some(p=>p.kind==='offering'))plan=bwrc;
 else if(host==='dcbusybees.co')plan=busyBeesPlan(captures,asOfDate)??structuredPlan(captures);
 else if(host==='nps-dc.org')plan=npsPlan(captures,asOfDate)??structuredPlan(captures);
 else if(host==='summeratsandyspring.org')plan=sandyPlan(captures);
 else if(host==='ticcamp.com')plan=ticPlan(captures);
 else if(host==='abracadabraalex.com')plan=alexPlan(captures);
 else plan=structuredPlan(captures);
 if(plan.method==='structured-auto-v1'&&!plan.proposals.some(p=>p.kind==='offering')){
  const listings=listingPlan(captures,asOfDate);
  if(listings.proposals.length){
   const locations=plan.proposals.filter(p=>p.kind==='location');
   const existing=new Map(locations.map(p=>[p.fields.name,p]));
   for(const p of listings.proposals){
    const prior=existing.get(p.fields.name);
    if(p.kind!=='location'||!prior||locations.filter(l=>l.fields.name===p.fields.name).length!==1)continue;
    p.fields={...prior.fields,...p.fields};
    p.sources.push(...prior.sources);
    p.evidence.push(...prior.evidence);
    locations.splice(locations.indexOf(prior),1);
   }
   plan={...listings,proposals:[...locations,...listings.proposals]};
  }
 }
 if(bwrc && plan!==bwrc){
  if(!plan.proposals.length)plan=bwrc;
  else if(bwrc.scheduleReview?.length)plan.scheduleReview=bwrc.scheduleReview;
 }
 return skipExpired(plan,asOfDate);
}
// Drops past sessions, and camps whose sessions are all past, from any plan.
export function skipExpired(plan:CatalogPlan,asOfDate:string):CatalogPlan{
 const blockedSessions=new Set<string>(),blockedOfferings=new Set<string>();
 const children=new Map<string,CatalogProposal[]>();
 for(const p of plan.proposals){
  if(p.kind!=='session')continue;
  if(creationDateBlock(p.fields,asOfDate,p.observations))blockedSessions.add(p.key);
  if(p.parentOffering){
   const group=children.get(p.parentOffering)??[];
   group.push(p);children.set(p.parentOffering,group);
  }
 }
 for(const p of plan.proposals){
  if(p.kind!=='offering')continue;
  const group=children.get(p.key)??[];
  if(creationDateBlock(p.fields,asOfDate,p.observations)||(group.length&&group.every(c=>blockedSessions.has(c.key)))){
   blockedOfferings.add(p.key);
   for(const child of group)blockedSessions.add(child.key);
  }
 }
 const warnings=[...plan.warnings];
 if(blockedSessions.size||blockedOfferings.size)warnings.push(blockedSessions.size+' sessions and '+blockedOfferings.size+' camps or offerings skipped as of '+asOfDate+'. Past dates or a past start without a confirmed end prevent creation.');
 return {...plan,proposals:plan.proposals.filter(p=>!blockedSessions.has(p.key)&&!blockedOfferings.has(p.key)),expiredSessionsSkipped:blockedSessions.size,expiredOfferingsSkipped:blockedOfferings.size,warnings};
}

function sandyPlan(captures:CatalogCapture[]):CatalogPlan{
 const find=(path:string)=>captures.find(c=>new URL(c.sourceUrl).pathname.replace(/\/$/,'')===path.replace(/\/$/,''));
 const rates=find('/camp-experience/dates-rates/'),campus=find('/camp-experience/campus/');
 const proposals:CatalogProposal[]=[],warnings:string[]=[];
 if(!rates||!campus)return{method:'sandy-spring-v1',proposals,warnings:['Campus and dates/rates captures are required before catalog creation. Increase the crawl budget or collect those linked pages.']};
 const $r=root(rates),$c=root(campus),ratesText=text(rates),campusText=text(campus),year=$r('h1').first().text().match(/\b(20\d{2})\b/)?.[1];
 const address=campusText.match(/(\d+\s+Norwood Road),\s*(Sandy Spring),\s*(MD)\s*(\d{5})/);
 if(!address||!year)return{method:'sandy-spring-v1',proposals,warnings:['Explicit campus address or season year could not be verified.']};
 const location='sandy-campus';
 proposals.push({key:location,kind:'location',fields:{name:'Sandy Spring Friends School',type:'PRIMARY',kind:{kind:'PHYSICAL',address:{line1:address[1],city:address[2],state:address[3],zip:address[4],country:'US'}},notes:'Camp campus; venue details require review.'},sources:[campus],evidence:[{field:'name',source:campus,snippet:'Sandy Spring Friends School'},{field:'kind.address',source:campus,snippet:address[0]}],gaps:['Venue accessibility and geocoding are not confirmed.']});
 const weeks:{name:string;start:string;end:string;theme:string;snippet:string}[]=[];
 const month:Record<string,string>={Jan:'01',Feb:'02',Mar:'03',Apr:'04',May:'05',Jun:'06',Jul:'07',Aug:'08',Sep:'09',Oct:'10',Nov:'11',Dec:'12'};
 $r('li').each((_,el)=>{const node=$r(el),time=node.find('time[datetime]').first(),start=time.attr('datetime'),snippet=normalize(node.text()),name=snippet.match(/^Week\s+(\d+)/)?.[0];if(!start||!name||!start.startsWith(year+'-'))return;const range=normalize(time.text()).match(/^[A-Za-z]+\s+\d{1,2}\s*[-–—]\s*(?:([A-Za-z]{3})\s*)?(\d{1,2})$/);if(!range)return;const end=year+'-'+(range[1]?month[range[1]]:start.slice(5,7))+'-'+range[2]!.padStart(2,'0');if(!Number.isFinite(Date.parse(end))||new Date(end).toISOString().slice(0,10)!==end||end<start||Date.parse(end)-Date.parse(start)>6*86400000)return;weeks.push({name,start,end,theme:normalize(node.find('h3').first().text()),snippet});});
 if(weeks.length!==7)warnings.push('Seven explicit season week cards were not verified; session creation will be limited to verified weeks.');
 const masterRates=new Map<string,{amount:number;snippet:string}>();
 $r('h3').each((_,el)=>{const node=$r(el).parent(),name=normalize($r(el).text()),amount=money(normalize(node.find('.price').first().text()));if(amount!==null)masterRates.set(name,{amount,snippet:normalize(node.text())});});
 const feesTable=$r('table').toArray().find(el=>normalize($r(el).text()).includes('Registration fee'));
 const feesRows=feesTable?$r(feesTable).find('tbody tr').toArray().map(el=>normalize($r(el).text())):[];
 const fee=feesRows.find(s=>s.startsWith('Registration fee')),deposit=feesRows.find(s=>s.startsWith('Deposit'));
 const registrationFee=fee?money(fee):null,depositCost=deposit?money(deposit):null;
 const policyLink=$r('a[href]').toArray().find(el=>/full refund policy/i.test($r(el).text()));
 const policiesUrl=policyLink?safeLink($r(policyLink).attr('href'),rates.sourceUrl):null;
 const booking=safeLink($r('a[data-cta]').first().attr('href'),rates.sourceUrl);
 const holiday=ratesText.includes('No camp on Monday, July 5.')?year+'-07-05':null;
 const commonEvidence=[...(fee?[{field:'pricing.fees',source:rates,snippet:fee}]:[]),...(deposit?[{field:'pricing.registrationDeposit',source:rates,snippet:deposit}]:[])];
 const addOnTable=$r('table').toArray().find(el=>/add-on rates/i.test(normalize($r(el).text())));
 const addOns=addOnTable?normalize($r(addOnTable).text()):'';
 const payment=feesTable?normalize($r(feesTable).text()):'';
 const discount=$r('p,li').toArray().map(el=>normalize($r(el).text())).find(t=>/military/i.test(t)&&/10%/.test(t))??'';
 const publishedDetails={...(addOns?{careAndTransportText:addOns}:{}),...(payment?{paymentAndRefundText:payment}:{}),...(discount?{discountText:discount}:{})};
 if(addOns)commonEvidence.push({field:'raw_extraction.observations.careAndTransportText',source:rates,snippet:addOns});
 if(payment)commonEvidence.push({field:'raw_extraction.observations.paymentAndRefundText',source:rates,snippet:payment});
 if(discount)commonEvidence.push({field:'raw_extraction.observations.discountText',source:rates,snippet:discount});
 const lunch=$r('p,li').toArray().map(el=>normalize($r(el).text())).find(t=>/lunch/i.test(t)&&/two snacks|2 snacks/i.test(t))??'';
 if(lunch)commonEvidence.push({field:'pricing.includes',source:rates,snippet:lunch});
 const priceFields=(amount:number|null,free:boolean)=>({baseCost:amount,unit:'PER_WEEK',...(!free&&registrationFee!==null?{fees:[{title:'Registration fee',amount:registrationFee,required:true,is_inquire:false,description:fee}]}:{}),...(!free&&depositCost!==null?{registrationDeposit:depositCost,registrationDepositDescription:deposit}:{}),...(!free&&lunch?{includes:lunch}:{})});
 const addSessions=(offeringKey:string,source:CatalogCapture,allowed:number,startTime:string,endTime:string)=>{
  const $source=root(source),dayQuote=normalize($source('.fact').filter((_,e)=>normalize($source(e).find('.k').text())==='Camp day').text())||'Every rate is per camper, per week, and covers the 9:00 am to 3:30 pm camp day.';
  for(const week of weeks.slice(0,allowed)){
   const slots=[];for(let day=Date.parse(week.start);day<=Date.parse(week.end);day+=86400000){const date=new Date(day),iso=date.toISOString().slice(0,10),weekday=date.getUTCDay();if(iso===holiday)continue;if(weekday>=1&&weekday<=5)slots.push({dayOfWeek:['SUNDAY','MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY'][weekday],startTime,endTime});}
   if(!slots.length)continue;
   const exceptional=holiday!==null&&week.start<=holiday&&week.end>=holiday;
   proposals.push({key:offeringKey+':'+week.start,kind:'session',parentLocation:location,parentOffering:offeringKey,fields:{name:week.name+(week.theme?' · '+week.theme:''),start_date:week.start,end_date:week.end,is_perpetual:false,description:week.snippet+(exceptional?' No camp on Monday, July 5.':''),timeslots:{kind:'WEEKLY',slots,attendance:{kind:'ALL'}}},sources:[rates,source],evidence:[{field:'name/start_date/end_date',source:rates,snippet:week.snippet},{field:'timeslots',source:source,snippet:dayQuote}],gaps:['Availability and remaining spaces have not been confirmed.',...(exceptional?['Published weekly window starts July 5, but camp is closed that Monday; Monday is excluded from the schedule.']:[])]});
  }
 };
 for(const page of captures.filter(c=>/^\/camps\/[^/]+\/?$/.test(new URL(c.sourceUrl).pathname))){
  const $=root(page),eyebrow=normalize($('h1').first().parent().find('.eyebrow').first().text()),name=eyebrow.split('·')[0]!.trim();if(!name||!$('.fact').length||!normalize($('.status').first().text()).includes(year))continue;
  const values=new Map<string,string>();$('.fact').each((_,el)=>{values.set(normalize($(el).find('.k').text()),normalize($(el).find('.v').text()));});
  const audience=values.get('Who it’s for')??'',weekText=values.get('Weeks')??'',day=values.get('Camp day')??'',priceText=values.get('Weekly rate')??'',amount=money(priceText),master=masterRates.get(name),conflict=master&&amount!==null&&master.amount!==amount;
  const key=new URL(page.sourceUrl).pathname.replace(/\/$/,''),volunteer=/volunteer/i.test(name),about=$('.about-copy'),paragraphs=about.find('p').toArray().map(el=>normalize($(el).text())).filter(Boolean),description=paragraphs.length?paragraphs.join('\n\n'):normalize(about.text()),inclusions=normalize($('.incl').text()),notes=normalize($('.good').text());
  const fields:Record<string,unknown>={name,activity:'camps',category:null,description:{overview:description||normalize($('h1').first().text())},pricing:priceFields(conflict?null:amount,volunteer),booking_url:booking,offering_url:page.sourceUrl,program_url:page.sourceUrl,policies_url:policiesUrl,camp_logistics:{lunch:inclusions.includes('lunch')?inclusions:null,notes:[day,notes,weekText].filter(Boolean).join('\n')},prerequisites:notes||null};
  const grade=audience.match(/(?:Entering\s+)?(Pre-K|\d+(?:st|nd|rd|th))(?:(?:\s*\(age \d+\))?\s+(?:to|through|and)\s+(\d+(?:st|nd|rd|th)))?\s+grade/);if(grade)fields.grades={min:grade[1]!.replace(/(?:st|nd|rd|th)$/,''),max:(grade[2]??grade[1])!.replace(/(?:st|nd|rd|th)$/,'')};
  const age=audience.match(/(?:Turning|Ages?)\s+(\d+)\s+(?:or|and|to)\s+(\d+)/i);if(age)fields.age_range={minMonths:Number(age[1])*12,maxMonths:Number(age[2])*12};else if(volunteer&&/at least 14/i.test(audience))fields.age_range={minMonths:168,maxMonths:null};
  const gaps=['Category needs taxonomy review.','An exact registration-opening timestamp and live availability are not published.'];if(conflict)gaps.push('Conflicting weekly prices: '+priceText+' on the program page versus $'+master!.amount+' on dates/rates. No price was selected.');if(volunteer)gaps.push('At least two volunteer weeks are required; specific placements are not published, so calendar sessions were not invented.','Whether general registration fees apply to the free volunteer program needs confirmation.');
  proposals.push({key,kind:'offering',parentLocation:location,fields,sources:[page,rates],evidence:[{field:'name',source:page,snippet:eyebrow},{field:'pricing.baseCost',source:page,snippet:priceText},{field:'eligibility',source:page,snippet:audience},...(paragraphs.length?paragraphs:description?[description]:[]).map(snippet=>({field:'description',source:page,snippet})),...(notes?[{field:'requirements',source:page,snippet:notes}]:[]),...commonEvidence,...(master?[{field:'pricing.baseCost',source:rates,snippet:master.snippet}]:[])],gaps,observations:{...(!volunteer?publishedDetails:{}),audienceText:audience,durationText:day,inclusionsText:inclusions,bookingMethod:normalize($('.status').first().text())}});
  if(!volunteer&&/any of 7 weeks/i.test(weekText)&&/9:00 am to 3:30 pm/.test(day))addSessions(key,page,7,'09:00:00','15:30:00');
 }
 const specialty=find('/specialty-camps/');if(specialty){
  const $=root(specialty),body=text(specialty),allWeeks=/Every camp runs all seven weeks, except Traveling Teens, which runs weeks 1 to 5/.test(body);
  const table=$r('table').toArray().find(el=>normalize($r(el).text()).includes('Specialty campGradesWeekly rate'));
  const rows=table?$r(table).find('tbody tr').toArray().map(el=>({name:normalize($r(el).find('th,td').eq(0).text()),snippet:normalize($r(el).text()),amount:money(normalize($r(el).find('td').last().text()))})):[];
  $('a.camp').each((_,el)=>{const card=$(el),name=normalize(card.find('b').text()),url=safeLink(card.attr('href'),specialty.sourceUrl);if(!name||!url)return;const key=new URL(url).pathname.replace(/\/$/,''),cardText=normalize(card.text()),amount=money(normalize(card.find('.c2').text())),prefix=name.replace(/ Camp$/i,'').split(' ')[0]!,row=rows.find(r=>r.name.startsWith(prefix)),conflict=row&&amount!==null&&row.amount!==null&&amount!==row.amount;
   if(proposals.some(p=>p.key===key))return;
   const gaps=['Category needs taxonomy review.','Detailed program page was not captured; verify requirements and program-specific exclusions.'];if(conflict)gaps.push('Conflicting weekly prices: $'+amount+' on specialty listing versus $'+row!.amount+' on dates/rates. No price was selected.');
   proposals.push({key,kind:'offering',parentLocation:location,fields:{name,activity:'camps',category:null,description:{overview:normalize(card.find('.line').text())},...(/6(?:th)?\s*(?:to|[-–—])\s*9(?:th)?/i.test(normalize(card.find('.c1').text()))?{grades:{min:'6',max:'9'}}:{}),pricing:priceFields(conflict?null:amount,false),booking_url:booking,program_url:url,offering_url:url,policies_url:policiesUrl,camp_logistics:{notes:'Full-week, all-day programs. '+normalize(card.find('.line').text())}},sources:[specialty,rates],evidence:[{field:'name/description/grades/pricing.baseCost',source:specialty,snippet:cardText},...(row?[{field:'pricing.baseCost',source:rates,snippet:row.snippet}]:[]),...commonEvidence],gaps,observations:publishedDetails});
   if(allWeeks)addSessions(key,rates,/Traveling Teens/.test(name)?5:7,'09:00:00','15:30:00');
  });
 }
 return{method:'sandy-spring-v1',providerName:'Summer at Sandy Spring',proposals,warnings};
}
function structuredPlan(captures:CatalogCapture[]):CatalogPlan{
 const proposals:CatalogProposal[]=[],warnings:string[]=[],entries=captures.flatMap(page=>discoverStructuredData(page.html,page.sourceUrl).candidates.map(candidate=>({page,candidate})));
 const evidenceFor=({candidate:c,page}:typeof entries[number])=>{
  const evidence=[{field:'name',source:page,snippet:c.name}];
  for(const [key,field] of [['priceText','pricing.baseCost'],['ageText','age_range'],['startDate','start_date'],['endDate','end_date']] as const){
   const value=c.observations[key];
   if(typeof value==='string'&&page.html.includes(value))evidence.push({field,source:page,snippet:value});
  }
  return evidence;
 };
 const identity=(e:typeof entries[number])=>e.candidate.identityUri??e.page.sourceUrl+'#'+e.candidate.pointer+':'+e.candidate.name;
 for(const entry of entries.filter(e=>e.candidate.kind==='location'))proposals.push({key:'jsonld:'+identity(entry),kind:'location',fields:entry.candidate.fields,sources:[entry.page],evidence:[{field:'name',source:entry.page,snippet:entry.candidate.name}],gaps:entry.candidate.identityUri?[]:['Source has no stable external ID; verify record identity.']});
 for(const entry of entries.filter(e=>e.candidate.kind==='offering')){
  const c=entry.candidate,location=typeof c.observations.locationId==='string'?'jsonld:'+c.observations.locationId:null;
  if(!location||!proposals.some(p=>p.kind==='location'&&p.key===location)){warnings.push('Unresolved venue for '+c.name+'; no parent was guessed.');continue;}
  const activity=typeof c.observations.activity==='string'?c.observations.activity:/camp/i.test(c.name)?'camps':null;
  if(!activity){warnings.push('Activity classification is missing for '+c.name+'; configure it before creating the offering.');continue;}
  proposals.push({key:'jsonld:'+identity(entry),kind:'offering',parentLocation:location,observations:Object.fromEntries(Object.entries(c.observations).filter((e):e is [string,string]=>['startDate','endDate'].includes(e[0])&&typeof e[1]==='string')),fields:{...c.fields,activity,category:null},sources:[entry.page],evidence:evidenceFor(entry),gaps:['Activity classification and category require review.','Verify pricing and schedule completeness against the original listing.']});
 }
 for(const entry of entries.filter(e=>e.candidate.kind==='session')){const c=entry.candidate,offering=typeof c.observations.offeringId==='string'?proposals.find(p=>p.key==='jsonld:'+c.observations.offeringId&&p.kind==='offering'):undefined;if(!offering){warnings.push('Unresolved offering for '+c.name+'; no session parent was guessed.');continue;}const fields:Record<string,unknown>={...c.fields};const schedule=eventSlots(c.observations.startDate,c.observations.endDate);if(schedule)fields.timeslots=schedule;for(const [from,to]of [['startDate','start_date'],['endDate','end_date']]as const){const value=c.observations[from];const date=publishedCalendarDate(value);if(date)fields[to]=date;}proposals.push({key:'jsonld:'+identity(entry),kind:'session',parentLocation:offering.parentLocation!,parentOffering:offering.key,fields,sources:[entry.page],evidence:evidenceFor(entry),gaps:['Times, availability and inherited eligibility need review.']});}
 if(!proposals.length)warnings.push('No supported automatic layout or linked structured records found. Review discovery or configure a recipe/connection; no facts were invented.');
 return{method:'structured-auto-v1',proposals:[...new Map(proposals.map(p=>[p.key,p])).values()],warnings};
}
function ticPlan(captures:CatalogCapture[]):CatalogPlan{
 const proposals:CatalogProposal[]=[],warnings:string[]=[],months:Record<string,string>={June:'06',July:'07',August:'08'};
 for(const c of captures){const $=root(c),name=normalize($('main .sqs-html-content h2').first().text());if(!/^TIC-(DC|MD|VA)$/.test(name))continue;const heading=$('main .sqs-html-content h1').map((_,e)=>normalize($(e).text())).get().find(h=>/^20\d{2} TIC-/.test(h)),year=heading?.slice(0,4);if(!year)continue;
  const loc='tic:'+name,off=loc+':'+year;proposals.push({key:loc,kind:'location',fields:{name},sources:[c],evidence:[{field:'name',source:c,snippet:name}],gaps:['Review the venue address and accessibility.']});
  const overview='Equal half days of technology programs and athletic activities!';if(!text(c).includes(overview)){warnings.push('TIC program description changed: '+c.sourceUrl);continue;}
  proposals.push({key:off,kind:'offering',parentLocation:loc,fields:{name:name+' '+year,activity:'camps',category:null,description:{overview},program_url:c.sourceUrl,offering_url:c.sourceUrl,booking_url:$('a[href]').toArray().map(el=>safeLink($(el).attr('href'),c.sourceUrl)).find(url=>url&&/\/(?:register|registration)(?:[/?#]|$)/i.test(url))??null},sources:[c],evidence:[{field:'name',source:c,snippet:heading!},{field:'description.overview',source:c,snippet:overview}],gaps:['Technology options vary by location and need review.','Daily drop-off is a range; exact program start time was not inferred.','Category needs taxonomy review.']});
  $('main .tic-card').each((_,e)=>{const node=$(e),n=normalize(node.find('.tic-session').text()),range=normalize(node.find('.tic-dates').text()),price=normalize(node.find('.tic-price').text()),m=range.match(/^([A-Za-z]+) (\d{1,2})\s*[-–—]\s*([A-Za-z]+) (\d{1,2})$/),note=normalize(node.find('.tic-note').text());if(!/^Session \d+$/.test(n)||!m||!months[m[1]!]||!months[m[3]!])return;const start=year+'-'+months[m[1]!]+'-'+m[2]!.padStart(2,'0'),end=year+'-'+months[m[3]!]+'-'+m[4]!.padStart(2,'0');proposals.push({key:off+':'+n,kind:'session',parentLocation:loc,parentOffering:off,fields:{name:n,is_perpetual:false,start_date:start,end_date:end,description:[range,price,note].filter(Boolean).join(' · '),pricing:{baseCost:money(price),unit:'PER_SESSION'},timeslots:null},sources:[c],evidence:[{field:'name/dates/pricing',source:c,snippet:normalize(node.text())}],gaps:['Exact daily schedule and live availability need confirmation.']});});
 }
 if(!proposals.length)warnings.push('TIC location pages and date/rate cards were not captured.');
 return{method:'tic-layout-v1',proposals,warnings};
}
function alexPlan(captures:CatalogCapture[]):CatalogPlan{
 const proposals:CatalogProposal[]=[],warnings:string[]=[],home=captures.find(c=>new URL(c.sourceUrl).pathname==='/'),contact=captures.find(c=>new URL(c.sourceUrl).pathname.replace(/\/$/,'')==='/contact');
 if(!home||!contact)return{method:'alex-layout-v1',proposals,warnings:['Homepage and contact captures are required to verify the mobile service and booking instructions.']};
 const service='He proudly serves the Washington DC, Virginia, and Maryland area, performing at venues ranging from private homes to schools, libraries, and larger community and organization events.';
 if(!text(home).includes(service))return{method:'alex-layout-v1',proposals,warnings:['Published mobile service area could not be verified.']};
 const location='alex-mobile',booking=text(contact);proposals.push({key:location,kind:'location',fields:{name:'Washington DC, Maryland and Virginia — mobile service',type:'PRIMARY',kind:{kind:'MOBILE',serviceArea:{description:service}}},sources:[home],evidence:[{field:'kind.serviceArea',source:home,snippet:service}],gaps:['No verified fixed address or service-area radius was found.']});
 for(const c of captures){const path=new URL(c.sourceUrl).pathname.replace(/\/$/,''),$=root(c);if(path==='/birthday-parties'){
  $('.et_pb_text_inner').each((_,el)=>{const node=$(el);if(!/^Option [123]:/.test(normalize(node.text())))return;const name=node.find('h2').map((_,e)=>normalize($(e).text())).get().find(h=>!/^Option \d+:$/.test(h)),description=node.find('p').map((_,e)=>normalize($(e).text())).get().join('\n\n');if(!name||!description)return;proposals.push({key:'alex:'+name,kind:'offering',parentLocation:location,fields:{name,activity:'parties',category:'party_entertainer',description:{overview:description},pricing:{baseCost:null,includes:description},booking_url:contact.sourceUrl,program_url:c.sourceUrl,offering_url:c.sourceUrl,party_details:{logistics:description,maxCapacity:null}},sources:[c,contact,home],evidence:[{field:'name/details',source:c,snippet:normalize(node.text())}],gaps:['No numeric price or dated calendar was found in these captures.','Guest capacity, exact total duration and policies need confirmation.'],observations:{inclusionsText:description,bookingMethod:booking,serviceAreaText:service}});});
 }else{const names:Record<string,string>={'/school-and-library-shows':'School and Library Shows','/summer-camp-magic':'Summer Camp Magic','/cub-scout-shows':'Cub Scout Shows','/holiday-parties':'Holiday Parties'};const name=names[path];if(!name)continue;const modules=$('#main-content .et_pb_text_inner').toArray().map(el=>normalize($(el).text())).filter(Boolean),overview=modules.slice(0,2).join('\n\n');if(!overview)continue;proposals.push({key:'alex:'+path,kind:'offering',parentLocation:location,fields:{name,activity:'parties',category:'party_entertainer',description:{overview},pricing:{baseCost:null},program_url:c.sourceUrl,offering_url:c.sourceUrl,booking_url:contact.sourceUrl},sources:[c,contact,home],evidence:[{field:'description',source:c,snippet:modules[0]!}],gaps:['No numeric price or dated calendar was found in these captures.','Duration, capacity, age bounds and policies need confirmation.'],observations:{bookingMethod:booking,serviceAreaText:service}});}}
 return{method:'alex-layout-v1',proposals,warnings};
}
