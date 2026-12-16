export function renderRecordOverview({root,record,effective,records,helpers,price,renderSessions,addSession}) {
  const {el,link,panel,facts,valueNode,formatLabel,href,button,downloadHierarchy}=helpers;
  const find=id=>records.find(r=>r.id===id);
  const offering=record.kind==='session'?find(record.offeringId):record;
  const venue=find(record.locationId),provider=find(record.providerId);
  const resolved=new Map(effective.fields.map(f=>[f.path,f]));
  const value=key=>resolved.get(key)?.effective.present?resolved.get(key).effective.value:record.fields[key];
  const available=v=>v!==null&&v!==undefined&&v!=='';
  const currency=(amount,pricing={})=>{try{return new Intl.NumberFormat('en-US',{style:'currency',currency:pricing.currency??'USD',maximumFractionDigits:2}).format(amount);}catch{return String(amount)+' '+(pricing.currency??'');}};
  const prose=text=>String(text).replace(/([.!?])([A-Z])/g,'$1 $2').replace(/([a-z])([A-Z][a-z])/g,'$1 $2').replace(/([a-z])\$/g,'$1 $');
  const businessValue=(v,key,termsOnly=false)=>{
    if(key==='age_range'&&v&&typeof v==='object'){const years=m=>Number.isInteger(m/12)?m/12+' years':m+' months';const rows=[];if(v.minMonths!=null)rows.push(['Minimum age',years(v.minMonths)]);if(v.maxMonths!=null)rows.push(['Maximum age',years(v.maxMonths)]);const box=el('div');facts(box,rows);return box;}
    if(key==='grades'&&v&&typeof v==='object')return el('span',[v.min,v.max].filter((x,i,a)=>x!=null&&a.indexOf(x)===i).join(' – '));
    if(key==='pricing'&&v&&typeof v==='object'){
      const box=el('div',undefined,'record-price-breakdown'),rows=[];
      if(!termsOnly)rows.push(['Base price',v.baseCost!=null?currency(v.baseCost,v)+(v.unit&&v.unit!=='NONE'?' '+String(v.unit).toLowerCase().replaceAll('_',' '):''):'Needs confirmation']);
      if(v.registrationDeposit!=null)rows.push(['Registration deposit',currency(v.registrationDeposit,v)]);
      if(v.registrationDepositDescription)rows.push(['Deposit terms',prose(v.registrationDepositDescription)]);
      if(v.includes)rows.push(['Included in the price',prose(v.includes)]);
      if(rows.length)facts(box,rows);
      for(const fee of Array.isArray(v.fees)?v.fees.filter(f=>f&&typeof f==='object'):[]){const row=el('div',undefined,'record-charge');row.append(el('strong',fee.title??'Additional fee'),el('span',fee.amount!=null?currency(fee.amount,v):fee.is_inquire?'Ask provider':'Amount not captured'));const notes=[fee.required?'Required':fee.required===false?'Optional':null,fee.recurrence?String(fee.recurrence).toLowerCase().replaceAll('_',' '):null,fee.description?prose(fee.description):null].filter(Boolean);if(notes.length)row.append(el('p',notes.join(' · ')));box.append(row);}
      if(Array.isArray(v.discounts)&&v.discounts.length){const discount=el('div');discount.append(el('h3','Discounts'),valueNode(v.discounts,'discounts'));box.append(discount);}
      const known=new Set(['baseCost','currency','unit','registrationDeposit','registrationDepositDescription','includes','fees','discounts']);const extra=Object.entries(v).filter(([k])=>!known.has(k));if(extra.length)facts(box,extra.map(([k,v])=>[formatLabel(k),valueNode(v,k)]));return box;
    }
    if(typeof v==='string')return el('span',prose(v));
    return valueNode(v,key);
  };
  const originNode=key=>{
    const box=el('div');box.append(businessValue(value(key),key));
    const source=resolved.get(key);if(source?.inherited)box.append(el('small','From '+source.source.name,'catalog-value-origin'));
    if(key==='pricing' && record.kind==='session' && record.fields.pricing && offering?.fields.pricing){
      const {baseCost,unit,currency,...terms}=offering.fields.pricing;
      const extras=Object.entries(terms).filter(([key,v])=>!(key in record.fields.pricing) && available(v) && (!Array.isArray(v)||v.length));
      if(extras.length){
        const details=el('details',undefined,'catalog-advanced');
        details.append(el('summary','Program fees, discounts and payment options'),
          businessValue({currency,...Object.fromEntries(extras)},'pricing',true));
        box.append(details);
      }
    }
    return box;
  };
  const active=records.filter(r=>r.providerId===record.providerId&&!r.effectiveDiscarded&&!r.expired);
  const sessions=active.filter(r=>r.kind==='session'&&(record.kind==='offering'?r.offeringId===record.id:record.kind==='location'?r.locationId===record.id||r.satelliteIds.includes(record.id):true));
  const friendlyDate=s=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return s??'Not captured';return new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(s+'T12:00:00Z'));};
  const dateWindow=()=>{if(record.kind==='session')return record.fields.is_perpetual?'Ongoing':[record.fields.start_date,record.fields.end_date].filter(Boolean).map(friendlyDate).join(' – ')||'Dates not captured';const dates=sessions.flatMap(s=>[s.fields.start_date,s.fields.end_date]).filter(Boolean).sort();return dates.length?[dates[0],dates.at(-1)].map(friendlyDate).join(' – '):'No dated sessions captured';};
  const audience=()=>{
    const grades=value('grades');if(grades&&(grades.min!=null||grades.max!=null))return 'Grades '+[grades.min,grades.max].filter((v,i,a)=>v!=null&&a.indexOf(v)===i).join(' – ');
    const age=value('age_range');if(age&&(age.minMonths!=null||age.maxMonths!=null))return [age.minMonths,age.maxMonths].filter(v=>v!=null).map(v=>Number.isInteger(v/12)?v/12+' years':v+' months').join(' – ');
    return 'Not captured';
  };
  const summary=el('section',undefined,'record-summary');summary.setAttribute('aria-label','Record summary');
  const summaryItems=['offering','session'].includes(record.kind)?[['Price',price(record)],['Dates',dateWindow()],['Who it’s for',audience()],[record.kind==='offering'?'Sessions':'Availability',record.kind==='offering'?sessions.length:record.fields.raw_extraction?.observations?.availabilityBasis?'Needs confirmation':typeof record.fields.availability==='string'?record.fields.availability:({AVAILABLE:'Available',SOLD_OUT:'Sold out'})[record.fields.availability?.status]??'Needs confirmation']]:[['Locations',record.kind==='provider'?active.filter(r=>r.kind==='location').length:'This location'],['Offerings',active.filter(r=>r.kind==='offering'&&(record.kind!=='location'||r.locationId===record.id||r.satelliteIds.includes(record.id))).length],['Sessions',sessions.length]];
  for(const [label,text] of summaryItems){const item=el('div');item.append(el('span',label),el('strong',text));summary.append(item);}root.append(summary);
  const toolbar=el('div',undefined,'record-detail-tools'),searchLabel=el('label','Find a detail'),search=el('input');search.type='search';search.placeholder='Search prices, schedules, requirements…';searchLabel.append(search);toolbar.append(searchLabel,link('View every field, including missing values',href(record,'details'),'record-all-fields'));root.append(toolbar);
  const layout=el('div',undefined,'record-layout'),main=el('div',undefined,'record-main'),side=el('aside',undefined,'record-sidebar');layout.append(main,side);root.append(layout);
  const sections=[];
  const section=(title,target=main)=>{const node=panel(title,target);node.classList.add('record-section');sections.push({title,node});return node;};
  const rawOwners=[record,...(record.kind==='session'&&offering?[offering]:[])];
  const gaps=[...new Set(rawOwners.flatMap(r=>Array.isArray(r.fields.raw_extraction?.gaps)?r.fields.raw_extraction.gaps:[]).filter(x=>typeof x==='string'))];
  if(gaps.length){const quick=button(gaps.length+' items to confirm',()=>{const review=sections.find(s=>s.title==='Needs review')?.node;review?.scrollIntoView({block:'start',behavior:'smooth'});});quick.classList.add('record-review-link');toolbar.append(quick);const notice=section('Needs review');notice.classList.add('record-review');const ul=el('ul');for(const gap of gaps)ul.append(el('li',gap));notice.append(ul);}
  const overview=record.fields.description??(record.kind==='session'?offering?.fields.description:null)??record.fields.notes;
  if(available(overview)){const about=section(record.kind==='provider'?'About this provider':record.kind==='location'?'About this location':record.kind==='session'?'About this session':'About this program');if(overview&&typeof overview==='object'&&typeof overview.overview==='string'){about.append(el('p',prose(overview.overview)));const extra=Object.entries(overview).filter(([k])=>k!=='overview');if(extra.length)facts(about,extra.map(([k,v])=>[formatLabel(k),valueNode(v,k)]));}else about.append(typeof overview==='string'?el('p',prose(overview)):valueNode(overview,'description'));if(record.kind==='session'&&!record.fields.description&&offering)about.append(el('small','Program description from '+offering.fields.name,'catalog-value-origin'));}
  const schedule=value('timeslots');
  if(record.kind==='session'||available(schedule)){
    const s=section('Dates & schedule');main.prepend(s);facts(s,[['Dates',dateWindow(),'start_date'],...(record.fields.duration_minutes!=null?[['Duration',record.fields.duration_minutes+' minutes','duration_minutes']]:[])]);
    if(schedule?.kind==='WEEKLY'&&Array.isArray(schedule.slots)){
      const list=el('div',undefined,'record-schedule');for(const slot of schedule.slots){const row=el('div');const time=t=>{if(typeof t!=='string')return 'Not captured';const [h,m]=t.split(':');const hour=Number(h);return (hour%12||12)+':'+m+' '+(hour>=12?'pm':'am');};row.append(el('strong',String(slot.dayOfWeek).toLowerCase().replace(/^./,s=>s.toUpperCase())),el('span',time(slot.startTime)+' – '+time(slot.endTime)));list.append(row);}s.append(list);if(schedule.attendance)s.append(el('p',({ALL:'Attend all listed days',ANY:'Choose any listed day',CHOOSE_ONE:'Choose one listed day',CHOOSE_M:'Choose '+schedule.attendance.m+' listed days'})[schedule.attendance.kind]??'Attendance needs confirmation','record-note'));
    }else if(available(schedule))s.append(valueNode(schedule,'timeslots'));else s.append(el('p','Daily times have not been captured. Check the saved source or add verified times.','record-note'));
    if(available(record.fields.availability))facts(s,[['Availability',valueNode(record.fields.availability),'availability']]);
  }
  if(record.kind==='offering'){
    const s=section('Sessions');const heading=el('div',undefined,'record-section-actions');heading.append(el('p',sessions.length+' active sessions · open a session for its dates, schedule and price'),addSession());s.append(heading);renderSessions(s);
  }
  if(record.kind==='session'&&offering){const keys=['prerequisites','prerequisites_requirements','required_equipment','camp_logistics','party_details'].filter(key=>available(offering.fields[key]));if(keys.length){const info=section('Program requirements & arrangements');info.append(el('p','Published for '+offering.fields.name+'. Verify any session-specific exceptions.','record-note'));facts(info,keys.map(key=>[formatLabel(key),valueNode(offering.fields[key],key),key]));}}
  const groups=[
    ['Price & registration',['pricing','location_pricing','registration','enrollment_deadline']],
    ['Eligibility & requirements',['age_range','grades','level_as_described','level_normalized','class_size_max','staff_child_ratio','prerequisites','prerequisites_requirements','required_equipment','accessibility']],
    ['Program details',['activity','activities','category','subcategories','theme_name','theme_description','duration_minutes','tag_names','camp_logistics','party_details','editorial','instructor','choose_m_number']],
    ['Location & contact',['kind','type','msa','contact','contact_override','notes','latitude','longitude']],
    ['Organization',['website_url','parent_company_name','parent_company_url','platform','platform_slug']]
  ];
  for(const [title,keys] of groups){const captured=keys.filter(key=>available(value(key)));if(captured.length)facts(section(title),captured.map(key=>[formatLabel(key),originNode(key),key]));}
  const observationLabels={durationText:'Published duration',audienceText:'Published audience',inclusionsText:'What’s included',bookingMethod:'Booking information',serviceAreaText:'Service area',logisticsText:'Setup & arrangements',careAndTransportText:'Care & transport',paymentAndRefundText:'Payment & refunds',discountText:'Discounts'};
  const observations=Object.assign({},...rawOwners.slice().reverse().map(r=>r.fields.raw_extraction?.observations??{}));
  const observed=Object.entries(observationLabels).filter(([key])=>typeof observations[key]==='string'&&observations[key].trim());if(observed.length)facts(section('Published program details'),observed.map(([key,label])=>[label,el('span',prose(observations[key]))]));
  if(['provider','location'].includes(record.kind)){
    for(const [kind,title] of [['location','Locations'],['offering','Offerings']]){
      if(kind==='location'&&record.kind!=='provider')continue;
      const items=active.filter(r=>r.kind===kind&&(record.kind!=='location'||r.locationId===record.id||r.satelliteIds.includes(record.id)));
      const s=section(title);s.append(link('View all '+items.length+' '+title.toLowerCase(),href(record,title.toLowerCase()),'record-all-fields'));
      const grid=el('div',undefined,'record-collection');for(const item of items.slice(0,12)){const a=link('',href(item),'record-collection-item');a.append(el('strong',item.fields.name),el('span',kind==='offering'?price(item):item.fields.kind?.address?[item.fields.kind.address.line1,item.fields.kind.address.city,item.fields.kind.address.state].filter(Boolean).join(', '):item.fields.type??'Location details'));grid.append(a);}s.append(grid);if(!items.length)s.append(el('p','No '+title.toLowerCase()+' captured yet. Use Website scans to collect or extract saved pages.','record-note'));
    }
  }
  const evidence=section('Sources & evidence'),sources=new Map();
  for(const owner of rawOwners){if(owner.fields.source_url)sources.set(owner.fields.source_url,{});for(const source of (Array.isArray(owner.fields.raw_extraction?.sources)?owner.fields.raw_extraction.sources:[]))if(source&&source.sourceUrl)sources.set(source.sourceUrl,source);}
  if(sources.size){for(const [url,source] of sources){const row=el('div',undefined,'record-source');row.append(valueNode(url,'source_url'));if(source.observedAt)row.append(el('small','Saved '+new Intl.DateTimeFormat('en-US',{dateStyle:'medium'}).format(new Date(source.observedAt))));evidence.append(row);}evidence.append(link('Read every captured quote and field',href(record,'details'),'record-all-fields'));}else evidence.append(el('p','No source has been attached to this record.','record-note'));
  const actions=section('Booking & links',side);
  const review=sections.find(s=>s.title==='Needs review');if(review)side.append(review.node);
  let links=0;for(const [key,label] of [['booking_url','Open booking page'],['program_url','Open program website'],['policies_url','Read policies'],['website_url','Open website']]){
    const url=value(key);try{const u=new URL(url);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)continue;if(key==='program_url'&&url===value('booking_url'))continue;const a=link(label,u.href,links?'record-external':'primary record-booking');a.target='_blank';a.rel='noopener noreferrer';actions.append(a);links++;}catch{/* Keep unverified URLs out of actions. */}}
  if(!links)actions.append(el('p','A booking link has not been captured.','record-note'));
  if(venue){const s=section('Your location',side);s.append(link(venue.fields.name,href(venue),'record-location-link'));const address=venue.fields.kind?.address;if(address)s.append(el('p',[address.line1,address.line2,[address.city,address.state,address.zip].filter(Boolean).join(', ')].filter(Boolean).join('\n'),'record-address'));if(venue.fields.kind?.serviceArea)s.append(valueNode(venue.fields.kind.serviceArea));}
  if(offering&&record.kind==='session'){const s=section('Program',side);s.append(link(offering.fields.name,href(offering),'record-location-link'),link('Browse all sessions',href(offering,'sessions'),'record-external'));}
  if(provider&&record.kind!=='provider'){const s=section('Provider',side);s.append(link(provider.fields.name,href(provider),'record-location-link'));}
  if(record.kind==='provider'){const tools=section('Collection & exports',side);tools.append(helpers.reviewButton(record.id,record.fields.name),link('Open website scans','#sources','record-external'),button('Download hierarchy',downloadHierarchy));}
  const jump=el('nav',undefined,'record-jump');jump.setAttribute('aria-label','Jump to information');jump.append(el('strong','On this page'));for(const {title,node} of sections.filter(s=>s.node.parentElement===main)){const b=el('button',title);b.type='button';b.addEventListener('click',()=>{search.value='';applySearch();node.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});node.tabIndex=-1;node.focus({preventScroll:true});});jump.append(b);}side.append(jump);
  const noResults=el('p','No matching detail. Try another word, or open “View every field” above.','record-no-results');noResults.hidden=true;main.append(noResults);
  function applySearch(){const term=search.value.trim().toLowerCase();let found=0;for(const {node} of sections){const match=!term||node.textContent.toLowerCase().includes(term);node.hidden=!match;if(match)found++;}noResults.hidden=found>0;}
  search.addEventListener('input',applySearch);
}
