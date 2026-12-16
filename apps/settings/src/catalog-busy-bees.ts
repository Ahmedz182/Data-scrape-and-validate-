import {campRates,formDeposits,type Band} from './camp-rates.js';
import {cite,siblingDiscount,registrationOpening} from './catalog-enrichment.js';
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
  const plan:CatalogPlan={method:'busy-bees-forms-v4',providerName:'Busy Bees',providerContact:contact,
    warnings:[],proposals:[venue],scheduleReview:[]};
  const home=pages.get('');
  const faq=siblingDiscount(text);
  const sample=text.match(/Sample Schedule:\s*[\s\S]{20,1000}?Goodbyes/i)?.[0];
  const logo=visible(site).$('img[src*="logo"]').first().attr('src');
  // The first About paragraph describes a separate playgroup. Use the
  // provider's actual catalog headings, without claiming registration is open.
  const directory=pages.get('/our-camps')??home;
  const directoryHtml=directory?visible(directory).$:null;
  const programs=directoryHtml?directoryHtml('h2,h3,h4,h5,h6').toArray()
    .map(node=>tidy(directoryHtml(node).text()))
    .filter(s=>/^(?:DCPS Day Off Camp|Summer Camp|Spring Break Camp|DCPS (?:Preschool )?Transition Week(?: Camp)?)$/i.test(s)):[];
  const names=[...new Set(programs)];
  if(directory && names.length){
    plan.providerDescription='Busy Bees offers school-break programs in Washington, DC, including '+new Intl.ListFormat('en-US').format(names)+'.';
    for(const label of names)cite(venue,directory,'provider.description',label);
    cite(venue,site,'provider.description',address[0]);
  }
  if(logo && /^https?:\/\/(?:www\.)?dcbusybees\.co\/[\w./-]+\.(png|jpe?g|webp)$/i.test(logo)){
    plan.providerLogo=logo;
    cite(venue,site,'provider.logo_url',logo);
  }
  const advertised=home && visible(home).text.match(/\b(20\d\d) Registration is Here/i)?.[1];
  const descriptions:string[]=[];
  for(const [path,name] of Object.entries({'/dcps-day-off-camp':'DCPS Day Off Camp','/spring-break-camp':'Spring Break Camp','/summer-camp':'Summer Camp','/transition-week':'Transition Week'})){
    const page=pages.get(path);
    if(!page)continue;
    const {$}=visible(page);
    // Read published option labels only. Never collect entered registration values.
    const labels=$('form label:has(input[type=checkbox]),form label:has(input[type=radio])').toArray().map(el=>tidy($(el).text()));
    const options=labels.filter(s=>s.length<150 && /^(?:Week \d+: )?[A-Z][a-z]+\.? \d{1,2}(?:st|nd|rd|th)?\b/.test(s)).slice(0,100);
    const times=labels.filter(s=>s.length<100).flatMap(s=>hours(s)??[]).slice(0,10);
    const deposits=formDeposits($);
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
    const summer=path==='/summer-camp', transition=path==='/transition-week';
    const priceText=body.split(/Pricing\*?:/i)[1]??'';
    const tiers=campRates(priceText);
    const fullBands=tiers.get('full')??[];
    const ageQuote=body.match(/Busy Bees for ages 24-48 months, Buzzing Bees for ages 4-5\.5 years, and Bumbling Bees for ages 5\.5-7 years/i)?.[0];
    const split=summer && ageQuote && fullBands.length===2 && fullBands[0]?.minMonths===24 &&
      fullBands[0]?.maxMonths===59 && fullBands[1]?.minMonths===60 && Number(fullBands[1]?.maxMonths)>=84;
    const title=transition?body.match(/DCPS Preschool Transition Week Camp/i)?.[0]:undefined;
    const intro=summer?body.match(/Our program offers [^.]{10,350}\./)?.[0]:
      transition?body.match(/Our camp offers a structured curriculum [^.]{10,350}\./)?.[0]:undefined;
    const activities=summer?body.match(/There will be daily [^.]{20,500}\./i)?.[0]:
      transition?body.match(/We focus on socialization skills[^.]{10,300}\./i)?.[0]:undefined;
    const play=transition?body.match(/Through play-based activities[^.]{10,250}\./i)?.[0]:undefined;
    const opening=registrationOpening(body);
    // Each clause is separately supported by the page. Do not assume that
    // the morning and afternoon programs share a full day's itinerary.
    const details:string[]=[];
    if(summer && activities && /music classes/i.test(activities) && /art project/i.test(activities)
      && /playgrounds/i.test(activities) && /field trips/i.test(activities)
      && /weather and age permitting/i.test(activities)){
      details.push('Daily activities include music classes and an art project. Playground visits and field trips depend on age and weather.');
      descriptions.push('Summer campers take music classes, make art and explore local playgrounds.');
      cite(venue,page,'provider.description',activities);
    }else if(intro && transition && /skills and concepts.*preschool/i.test(intro)){
      details.push('Children practice skills they’ll use in preschool.');
    }else if(intro)details.push(intro);
    if(transition && activities && /interact, share, and communicate/i.test(activities)){
      if(!details.length)details.push('Children prepare for preschool.');
      details.push('They learn to share and communicate with other children and adults.');
      if(title){
        descriptions.push('Transition Week helps children get ready for preschool.');
        cite(venue,page,'provider.description',title);
      }
    }
    if(play && /letters, numbers, shapes, and colors/i.test(play))
      details.push('Play-based activities introduce letters, numbers, shapes and colors.');
    const clock=(time:string)=>{
      const hour=Number(time.slice(0,2)),minutes=time.slice(3,5);
      return (hour%12||12)+(minutes==='00'?'':':'+minutes)+(hour<12?' a.m.':' p.m.');
    };
    const splash=body.match(/Every Friday is Splash Day[^!]*!/)?.[0];
    const lunch=body.match(/Afternoon half day participants[^.]*\.[^.]*\./)?.[0];
    const cleaning=body.match(/Each camper will be charged a cleaning fee of \$(\d+) for each week registered\./i);
    const diaper=body.match(/\$(\d+)\/day fee if your child is in diapers/i);
    const care=body.match(/Aftercare \(5p-6p\) Aftercare begins [^$]{1,90}Weeks (\d+)-(\d+) only All Ages Per Day [—–-] \$(\d+) Full Week [—–-] \$(\d+)/i);
    const themes=$('li').toArray().flatMap(el=>{
      const quote=tidy($(el).text());
      const m=quote.match(/^([^()]{1,90})\s*\(([^)]+)\):\s*(.{1,1200})$/);
      const range=m&&dates(m[2]!,asOf,season?.[1]);
      if(!m||!range||!current.some(d=>d.first===range.first&&d.last===range.last))return [];
      return [{date:range.first,title:m[1]!.trim(),description:m[3]!,quote}];
    }).slice(0,40);
    for(const time of times){
      const key=path+':'+time.startTime+':'+time.endTime;
      const offering:CatalogProposal={key,kind:'offering',parentLocation:location,sources:[page],
        fields:{name:(title??name)+' · '+time.name,activity:'camps',category:'camp_traditional',subcategories:['Traditional'],
          booking_url:page.sourceUrl,offering_url:page.sourceUrl},
        evidence:[{field:'name',source:page,snippet:time.label}],
        gaps:[]};
      const length=time.name.split(' ')[0]!.toLowerCase();
      const deposit=deposits.get(time.label);
      const fees:Record<string,unknown>[]=[],discounts:Record<string,unknown>[]=[];
      const pricing:Record<string,unknown>={currency:'USD',unit:'PER_DAY',fees,discounts};
      const logistics:Record<string,unknown>={};
      if(title){
        cite(offering,page,'name/grades',title);
        offering.fields.grades={min:'PS',max:'PS'};
        offering.gaps.push('The provider specifies preschool but gives no age limits. Confirm eligibility.');
      }
      const hoursText='from '+clock(time.startTime)+' to '+clock(time.endTime);
      const dayName=time.name.replace(/\s*-\s*/g,' ').toLowerCase();
      if(details.length){
        const period=dayName.includes('half')?(time.startTime<'12:00:00'?'morning half-day':'afternoon half-day'):
          dayName.includes('partial')?'partial-day':'full-day';
        const program=transition?'preschool transition camp':summer?'summer camp':name.toLowerCase();
        const sentences=['This '+period+' '+program+' runs '+hoursText,...details];
        if(summer && themes.length)sentences.push('Weekly themes include '+new Intl.ListFormat('en-US').format(themes.slice(0,3).map(t=>t.title))+'.');
        if(splash)sentences.push(splash);
        if(lunch&&time.startTime==='13:00:00')sentences.push(lunch);
        offering.fields.description={overview:sentences.join(' ')};
        for(const quote of [time.label,title,intro,activities,play,splash,time.startTime==='13:00:00'?lunch:null,
          ...(summer?themes.slice(0,3).map(t=>t.title):[])])
          if(quote)cite(offering,page,'description.overview',quote);
      }
      if(opening){
        offering.fields.registration={type:'fixed',openDateTime:opening.date};
        cite(offering,page,'registration.openDateTime',opening.quote);
      }
      if(sample){
        logistics.sampleSchedule=sample;
        cite(offering,site,'camp_logistics.sampleSchedule',sample);
      }
      if(faq){
        discounts.push(faq);
        cite(offering,site,'pricing.discounts',faq.description);
      }
      if(splash){
        logistics.splashDay=splash;
        cite(offering,page,'camp_logistics.splashDay',splash);
      }
      if(lunch&&time.startTime==='13:00:00'){
        logistics.lunch=lunch;
        cite(offering,page,'camp_logistics.lunch',lunch);
      }
      if(cleaning){
        fees.push({title:'Cleaning',required:true,recurrence:'WEEKLY',amount:Number(cleaning[1]),description:cleaning[0]});
        cite(offering,page,'pricing.fees',cleaning[0]);
      }
      if(diaper){
        fees.push({title:'Diapers',amount:Number(diaper[1]),required:null,description:diaper[0]});
        cite(offering,page,'pricing.fees',diaper[0]);
      }
      if(care){
        logistics.afterCareDetails={hours:{start:'17:00:00',end:'18:00:00'},notes:care[0],firstWeek:Number(care[1]),lastWeek:Number(care[2])};
        for(const [index,unit] of [[3,'day'],[4,'week']] as const)
          fees.push({title:'Aftercare per '+unit,amount:Number(care[index]),required:false,description:care[0]});
        cite(offering,page,'camp_logistics.afterCareDetails/pricing.fees',care[0]);
      }
      if(!deposit && /Deposit Amount/i.test(page.html)){
        offering.gaps.push('The deposit calculation could not be verified. Confirm the deposit with the provider.');
      }
      if(deposit){
        pricing.registrationDeposit=deposit.amount;
        if(deposit.exception){
          offering.gaps.push('The form lists $'+deposit.amount+' per selection but one date has an invalid multiplier. Verify the total before payment.');
          cite(offering,page,'pricing.registrationDeposit.exception','data-calculation="'+deposit.exception+'"');
        }
        pricing.registrationDepositDescription=summer?'Per selected week':'Per selected day';
        cite(offering,page,'pricing.registrationDeposit','data-calculation="'+deposit.amount+'"');
        cite(offering,page,'pricing.registrationDeposit.formula','data-formula="'+deposit.formula+'"');
      }
      if(summer && ageQuote){
        offering.fields.age_range={minMonths:24,maxMonths:84};
        cite(offering,page,'age_range',ageQuote);
        if(split){
          for(const band of fullBands)cite(offering,page,'age_range',band.label);
          offering.gaps.push('The program ends at age 7 but the older price tier includes age 8. Confirm eligibility.');
        }
      }
      if(themes.length){
        offering.fields.theme_name=themes.map(t=>t.title).join(' · ');
        offering.fields.theme_description=themes.map(t=>t.title+' — '+t.description).join('\n\n');
        for(const theme of themes)cite(offering,page,'theme_description',theme.quote);
      }
      if(Object.keys(logistics).length)offering.fields.camp_logistics=logistics;
      const packages=tiers.get(length)??[];
      if(packages.length){
        pricing.packages=packages.map(b=>({ages:b.label,rates:b.rates.map(({days,amount})=>({days,amount}))}));
        for(const b of packages)for(const r of b.rates)cite(offering,page,'pricing.packages',r.quote);
      }
      const dropIn=transition ? (length==='full'?priceText.match(/Drop in:\s*\$(\d+(?:\.\d+)?) full day/i):
        length==='half'?priceText.match(/Half day \([^)]+\):\s*\$(\d+(?:\.\d+)?)/i):priceText.match(/Partial day \([^)]+\):\s*\$(\d+(?:\.\d+)?)/i)):null;
      const multi=transition&&length==='full'&&priceText.match(/Multiple days:\s*\$(\d+(?:\.\d+)?)\/day/i);
      if(multi){
        pricing.multiDayRate=Number(multi[1]);
        cite(offering,page,'pricing.multiDayRate',multi[0]);
      }
      if(dropIn)cite(offering,page,'pricing.baseCost',dropIn[0]);
      if(packages.length||dropIn||deposit||fees.length||discounts.length)offering.fields.pricing=pricing;
      if(!packages.length&&!dropIn)offering.gaps.push('Verify the published price for this day length.');
      const bands:(Band|undefined)[]=split?fullBands:[undefined];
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
        for(const [index,band] of bands.entries()){
          const theme=themes.find(t=>t.date===range.first);
          const amount=(packages.length===1&&packages[0]?.minMonths==null?packages[0]:packages.find(b=>band&&b.minMonths===band.minMonths))?.rates.find(r=>r.days===1);
          const audience=band?(index===0?' · Ages 2–4':' · Ages 5–7'):'';
          const session:CatalogProposal={key:key+':'+range.first+':'+range.last+(index?':age-'+band?.minMonths:''),kind:'session',parentOffering:key,parentLocation:location,
          observations:range.inferred?{yearBasis:'inferred',dateLabel:range.label,asOf}:{yearBasis:'published'},
          fields:{name:(title??name)+' · '+time.name+' · '+range.first+audience,start_date:range.first,end_date:range.last,is_perpetual:false,
            timeslots:{kind:'WEEKLY',slots,attendance:{kind:'ALL'}}},sources:[page],
          evidence:[{field:'start_date/end_date',source:page,snippet:range.label},{field:'timeslots',source:page,snippet:time.label},
            ...(season?[{field:'season',source:page,snippet:season[0]}]:[])],
          gaps:[...(range.inferred?[yearNote]:[]),'Confirm schedule and availability before approval.']};
          if(band){
            session.fields.age_range={minMonths:band.minMonths,maxMonths:Math.min(84,band.maxMonths!)};
            cite(session,page,'age_range',band.label);
            cite(session,page,'age_range',ageQuote!);
          }
          if(title){session.fields.grades={min:'PS',max:'PS'};cite(session,page,'grades',title);}
          if(theme){
            session.fields.description=theme.title+' — '+theme.description;
            cite(session,page,'description',theme.quote);
          }else if(title){
            session.fields.description='Preschool transition camp on '+range.label+' '+hoursText;
            cite(session,page,'description',title);
            cite(session,page,'description',range.label);
            cite(session,page,'description',time.label);
          }
          if(amount||dropIn){
            session.fields.pricing={baseCost:amount?.amount??Number(dropIn![1]),currency:'USD',unit:'PER_DAY'};
            cite(session,page,'pricing.baseCost',amount?.quote??dropIn![0]);
          }
          sessions.push(session);
        }
      }
      if(sessions.some(session=>session.observations?.yearBasis==='inferred')){
        offering.gaps.push('The registration form omits the year. Confirm inferred session dates before approval.');
      }
      if(sessions.length)plan.proposals.push(offering,...sessions);
    }
  }
  if(descriptions.length)plan.providerDescription=[plan.providerDescription,...descriptions].filter(Boolean).join(' ');
  return plan;
}
