import {load,type CheerioAPI} from 'cheerio';
import {validCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import type {CatalogCapture,CatalogPlan,CatalogProposal} from './catalog-autoplan.js';
import {cite,tidyText} from './catalog-enrichment.js';
import {readHours} from './catalog-listings.js';

const locationKey='bwrc:campus';
const weekdays=['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY'];
const monthNumbers:Record<string,string>={jun:'06',jul:'07',aug:'08'};
const normalizedName=(name:string)=>tidyText(name.replaceAll('&',' and ')).toLowerCase();

function campWeek(label:string,year:string){
  const dates=label.match(/^(June?|July?|Aug(?:ust)?)\s+(\d{1,2})\s*[-–—]\s*(?:(June?|July?|Aug(?:ust)?)\s+)?(\d{1,2})$/i);
  if(!dates)return;
  const date=(month:string,day:string)=>year+'-'+monthNumbers[month.slice(0,3).toLowerCase()]+'-'+day.padStart(2,'0');
  const start=date(dates[1]!,dates[2]!),end=date(dates[3]??dates[1]!,dates[4]!);
  if(!validCalendarDate(start)||!validCalendarDate(end)||new Date(start).getUTCDay()!==1||
     Date.parse(end)-Date.parse(start)!==4*86400000)return;
  return {label,start,end};
}

function campus($:CheerioAPI,source:CatalogCapture,plan:CatalogPlan){
  const name=tidyText($('body').text()).match(/Bretton Woods Recreation Center/i)?.[0];
  const label=tidyText($('address p').first().text());
  const address=label.match(/^(\d+ River Road)\s*(Germantown),\s*(MD)\s+(\d{5})$/i);
  if(!name||!address)return;
  const venue:CatalogProposal={key:locationKey,kind:'location',fields:{
    name,type:'PRIMARY',kind:{kind:'PHYSICAL',address:{line1:address[1],city:address[2],state:address[3],zip:address[4],country:'US'}}
  },sources:[source],evidence:[],gaps:['Confirm the camp meeting point before approval.']};
  cite(venue,source,'name',name);
  cite(venue,source,'kind.address',label);
  const phone=tidyText($('address').text()).match(/Admin Office:\s*(\(\d{3}\)\s*\d{3}-\d{4})/i)?.[1];
  plan.providerName=name;
  if(phone){
    plan.providerContact={phone};
    cite(venue,source,'provider.contact.phone',phone);
  }
  return venue;
}

type Review=NonNullable<CatalogPlan['scheduleReview']>;
function golfSchedule($:CheerioAPI,source:CatalogCapture,asOf:string,plan:CatalogPlan,review:Review,hasVenue:boolean){
  const table=$('table').filter((_,node)=>/^weeks offered$/i.test(tidyText($(node).find('tr').first().children().first().text())));
  const paragraphs=$('p').toArray().filter(el=>!$(el).closest('table').length);
  const lines=paragraphs.map(el=>tidyText($(el).text()));
  // A registration announcement and a previous season's refund policy may have different years.
  const headings=$('h1,h2,h3,caption').toArray().map(el=>tidyText($(el).text()));
  const seasons=[...lines,...headings].flatMap(line=>line.match(/\b(?:the format for 20\d\d|20\d\d summer golf camp|summer golf camp 20\d\d)\b/ig)??[]);
  const season=seasons[0],year=season?.match(/20\d\d/)?.[0];
  if(table.length!==1||!season||!year||seasons.some(s=>!s.includes(year))){
    review.push({name:'Summer Golf Camp',sourceUrl:source.sourceUrl,reason:'Check the season year and weekly table.',pricing:'',dates:[],options:[]});
    return;
  }
  const rows=table.find('tr').toArray();
  const headers=$(rows[0]!).children('th,td');
  if(headers.is('[colspan],[rowspan]')||table.find('[rowspan]').length){
    plan.warnings.push('The golf schedule has merged columns or rows. Check the published hours and rates.');
    return;
  }
  const lunch=lines.find(line=>/^Lunch is included with all full-day camps\b/i.test(line));
  const bus=lines.find(line=>/bus service for full day camps at an additional fee/i.test(line));
  const email=lines.find(line=>/questions related to golf camps/i.test(line))?.match(/[\w.+-]+@bwrc\.org\b/i)?.[0];
  const columns=headers.toArray().slice(1).map(el=>{
    const copy=$(el).clone();
    copy.find('br').replaceWith(' ');
    const label=tidyText(copy.text());
    const name=label.slice(0,150).match(/^(.{1,90}?\bgolf\b.*?\bcamp)\b/i)?.[1];
    const hours=name?readHours('Hours: '+label.slice(name.length).split('*')[0]!.trim()):undefined;
    return {name,hours,quote:tidyText($(el).text())};
  });
  for(const [index,column] of columns.entries()){
    const {name,hours,quote}=column;
    if(!name||columns.filter(c=>c.name===name).length!==1)continue;
    const key='bwrc:golf:'+normalizedName(name);
    const paragraph=paragraphs.find(el=>$(el).find('strong').toArray().some(s=>normalizedName($(s).text())===normalizedName(name)));
    const overview=paragraph?tidyText($(paragraph).text()):'';
    const ageMatches=(overview+' '+quote).matchAll(/must be (\d{1,2}) (?:yrs|years) old/ig);
    const ages=[...new Set(Array.from(ageMatches,m=>Number(m[1])))];
    const full=/^full day/i.test(name);
    const offering:CatalogProposal={key,kind:'offering',parentLocation:locationKey,sources:[source],evidence:[],
      fields:{name,activity:'camps',category:'camp_sports',program_url:source.sourceUrl,
        ...(overview?{description:{overview}}:{}),
        ...(ages.length===1?{age_range:{minMonths:ages[0]!*12,maxMonths:null}}:{}),
        ...(email?{contact_override:{email}}:{}),
        ...(full&&lunch?{pricing:{includes:lunch}}:{}),
        ...(full&&(lunch||bus)?{camp_logistics:{lunch:lunch??null,notes:bus??null}}:{})},
      gaps:['Confirm registration and available spaces with the golf program.']};
    cite(offering,source,'name/eligibility',quote);
    if(overview)cite(offering,source,'description/eligibility',overview);
    if(email)cite(offering,source,'contact_override.email',email);
    if(full&&lunch)cite(offering,source,'camp_logistics.lunch',lunch);
    if(full&&bus)cite(offering,source,'camp_logistics.notes',bus);
    const sessions:CatalogProposal[]=[],dates:string[]=[],rates=new Set<string>(),seen=new Set<string>();
    let uncertain=false;
    for(const row of rows.slice(1)){
      const cells=$(row).children('th,td');
      // Never shift a price into the next program or treat a closed week as a session.
      if(/there is no golf camp/i.test($(row).text()))continue;
      if(cells.length!==headers.length||cells.is('[colspan]')){uncertain=true;continue;}
      const week=campWeek(tidyText(cells.first().text()),year);
      const cell=cells.eq(index+1),priceQuote=tidyText(cell.text());
      if(!priceQuote||/^(?:-|—|n\/a|no camp)$/i.test(priceQuote))continue;
      if(!week){uncertain=true;continue;}
      if(seen.has(week.start)){uncertain=true;continue;}
      seen.add(week.start);
      const copy=cell.clone();
      copy.find('br').replaceWith(' ');
      const price=tidyText(copy.text());
      const publicPrice=price.match(/\$(\d{1,5}(?:\.\d{2})?)\s*[-–—]?\s*non[- ]?member\b/i);
      if(week.end>=asOf){
        dates.push(week.label+', '+year);
        rates.add(price);
      }
      if(!hours||hours.end<=hours.start||!hasVenue||!publicPrice){uncertain=true;continue;}
      const slots=weekdays.map(dayOfWeek=>({dayOfWeek,startTime:hours.start+':00',endTime:hours.end+':00'}));
      const session:CatalogProposal={key:key+':'+week.start,kind:'session',parentOffering:key,parentLocation:locationKey,
        fields:{name:name+' · '+week.label+', '+year,start_date:week.start,end_date:week.end,is_perpetual:false,
          timeslots:{kind:'WEEKLY',slots,attendance:{kind:'ALL'}},
          pricing:{unit:'PER_WEEK',currency:'USD',baseCost:Number(publicPrice[1])}},
        sources:[source],evidence:[],observations:{yearBasis:'published',publishedRates:price},
        gaps:['Confirm available spaces before approval.']};
      cite(session,source,'start_date/end_date',week.label);
      cite(session,source,'season',season);
      cite(session,source,'timeslots',quote);
      cite(session,source,'pricing.baseCost',priceQuote);
      sessions.push(session);
    }
    if(sessions.length)plan.proposals.push(offering,...sessions);
    if(uncertain&&(dates.length||!seen.size)){
      const reason=!hasVenue?'Confirm the camp address.':!hours?'Daily hours are missing.':'Check the weekly dates, hours and public rates.';
      review.push({name,sourceUrl:source.sourceUrl,reason,dates,pricing:[...rates].join(' · '),options:ages.length===1?['Minimum age '+ages[0]]:[]});
    }
  }
}

export function bwrcPlan(captures:CatalogCapture[],asOf:string):CatalogPlan|undefined{
  const review:Review=[];
  const plan:CatalogPlan={method:'bwrc-camps-v1',proposals:[],warnings:[],scheduleReview:review};
  const pages=new Map<string,CatalogCapture>();
  for(const source of captures){
    const url=new URL(source.sourceUrl);
    if(source.document||url.protocol!=='https:'||!/^(www\.)?bwrc\.org$/.test(url.hostname))continue;
    const path=url.pathname.replace(/\/$/,'');
    if(!/^\/(?:adventure-camps-team-building\/camps|youth-activities|junior-programs)(?:\/[^/]+)?$/.test(path))continue;
    const slug=path.split('/').at(-1)!;
    if(!pages.has(slug)||pages.get(slug)!.observedAt<source.observedAt)pages.set(slug,source);
  }
  let venue:CatalogProposal|undefined;
  // Resolve the venue before reading schedules, even when the detail page has no footer.
  const pagesInOrder=[...pages].sort(([a],[b])=>Number(a==='summer-golf-camp')-Number(b==='summer-golf-camp'));
  for(const [slug,source] of pagesInOrder){
    const $=load(source.html);
    $('script,style,nav,template,noscript,[hidden]').remove();
    venue??=campus($,source,plan);
    const name=tidyText($('h1').first().text());
    if(slug==='summer-golf-camp'&&/^(?:20\d\d )?Summer Golf Camp(?: 20\d\d)?$/i.test(name)){
      golfSchedule($,source,asOf,plan,review,!!venue);
    }else if(/^(Summer Day Camp|Adventure Camp) at Bretton Woods$/i.test(name)){
      const heading=$('h2').filter((_,el)=>/^20\d\d Summer Camp Schedule$/i.test(tidyText($(el).text()))).first();
      const year=tidyText(heading.text()).slice(0,4);
      const dates=heading.nextAll('ul').first().find('li').toArray().flatMap(el=>{
        const label=tidyText($(el).text());
        const week=campWeek(label.replace(/^Week \d+:\s*/i,''),year);
        return week&&week.end>=asOf?[label+', '+year]:[];
      });
      const content=$('body').clone();
      content.find('br,h1,h2,h3,p,li').before(' ').after(' ');
      const age=tidyText(content.text()).match(/\bages \d{1,2}(?:\.\d+)?\s*[-–—]\s*\d{1,2}\b/i)?.[0];
      if(dates.length)review.push({name,sourceUrl:source.sourceUrl,dates,pricing:'',options:age?[age]:[],reason:'Check daily hours and rates for these weeks.'});
    }else if(/^speciali?ty camps$/i.test(name)){
      $('br,h1,h2,h3').before('\n').after('\n');
      for(const line of $('body').text().split('\n').map(tidyText)){
        if(!/^(?:Bretton Woods .{1,65} Camp|Private Adventure Camp)(?: \| Ages .{1,15})?$/.test(line))continue;
        review.push({name:line,sourceUrl:source.sourceUrl,dates:[],options:[],pricing:'',reason:'Confirm dates and hours.'});
      }
    }
  }
  if(!review.length&&!plan.proposals.length&&!pages.has('camps')&&!pages.has('summer-golf-camp'))return;
  if(venue&&plan.proposals.length)plan.proposals.unshift(venue);
  if(!pages.has('summer-golf-camp'))plan.warnings.push('The Summer Golf Camp page was missing. Scan https://www.bwrc.org/adventure-camps-team-building/camps/summer-golf-camp to check the weekly schedule.');
  else if(!review.length&&!plan.proposals.length&&!plan.warnings.length)plan.warnings.push('The saved golf page has no recognized weekly schedule. Check its headings, dates and rates.');
  return plan;
}
