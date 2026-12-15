// Shared presentation for Details, Effective values and History. Raw records remain available separately.
export function readableCatalogValue(value,key,{el,valueNode,formatLabel}) {
  const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
  const money=(n,p={})=>{try{return new Intl.NumberFormat('en-US',{style:'currency',currency:p.currency??'USD',maximumFractionDigits:2}).format(n);}catch{return String(n)+' '+(p.currency??'');}};
  const label=s=>String(s).toLowerCase().replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
  const time=t=>{if(typeof t!=='string'||!/^\d{2}:\d{2}(?::\d{2})?$/.test(t))return String(t??'Not captured');const [h,m,s]=t.split(':');return (Number(h)%12||12)+':'+m+(s&&s!=='00'?':'+s:'')+' '+(Number(h)>=12?'pm':'am');};
  const pairs=(rows,cls='')=>{const box=el('dl',undefined,'readable-facts '+cls);for(const [name,v]of rows){const row=el('div');row.append(el('dt',name));const dd=el('dd');dd.append(v instanceof Node?v:el('span',v));row.append(dd);box.append(row);}return box;};
  const extras=(box,v,known)=>{const rows=Object.entries(v).filter(([k])=>!known.includes(k)).map(([k,v])=>[formatLabel(k),valueNode(v,k)]);if(rows.length)box.append(pairs(rows));return box;};
  if(key==='raw_extraction'&&object(value)){
    const box=el('div',undefined,'readable-evidence');
    if(value.method)box.append(pairs([['Collection method',value.method]]));
    if(Array.isArray(value.sources)&&value.sources.length){box.append(el('h3','Captured sources'));for(const source of value.sources){if(!object(source)){box.append(valueNode(source));continue;}const row=el('div',undefined,'readable-source');if(source.sourceUrl)row.append(valueNode(source.sourceUrl,'source_url'));if(source.observedAt)row.append(el('small','Saved '+new Intl.DateTimeFormat('en-US',{dateStyle:'medium'}).format(new Date(source.observedAt))));box.append(row);}}
    if(object(value.observations)&&Object.keys(value.observations).length)box.append(pairs(Object.entries(value.observations).map(([k,v])=>[formatLabel(k),valueNode(v)])));
    if(Array.isArray(value.evidence)&&value.evidence.length){box.append(el('h3','Captured quotes'));for(const evidence of value.evidence){if(!object(evidence)){box.append(valueNode(evidence));continue;}const quote=el('blockquote');quote.append(el('strong',formatLabel(evidence.field??'Source evidence')));if(evidence.snippet)quote.append(el('p',evidence.snippet));if(evidence.sourceUrl)quote.append(valueNode(evidence.sourceUrl,'source_url'));box.append(quote);}}
    if(Array.isArray(value.gaps)&&value.gaps.length){box.append(el('h3','Still needs confirmation'),valueNode(value.gaps));}
    return extras(box,value,['method','sources','observations','evidence','gaps']);
  }
  if(['start_date','end_date','enrollment_deadline'].includes(key)&&typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value))return el('span',new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(value+'T12:00:00Z')));
  if(key==='timeslots'&&object(value)){
    const box=el('div',undefined,'catalog-schedule-readable');
    if(value.kind==='WEEKLY'&&Array.isArray(value.slots)){
      const rows=el('div',undefined,'readable-week');
      for(const slot of value.slots){if(!object(slot)){rows.append(valueNode(slot));continue;}const row=el('div',undefined,'readable-day');row.append(el('strong',label(slot.dayOfWeek)),el('span',time(slot.startTime)+' – '+time(slot.endTime)));extras(row,slot,['dayOfWeek','startTime','endTime']);rows.append(row);}box.append(rows);
      if(object(value.attendance)){const kind=value.attendance.kind;box.append(el('p',({ALL:'Attend all listed days',ANY:'Choose any listed day',CHOOSE_ONE:'Choose one listed day',CHOOSE_M:'Choose '+value.attendance.m+' listed days'})[kind]??label(kind),'readable-note'));extras(box,value.attendance,['kind','m']);}
      return extras(box,value,['kind','slots','attendance']);
    }
    if(value.kind==='CONTINUOUS'){box.append(pairs([['Drop-off',label(value.dropOffDay)+' · '+time(value.dropOffTime)],['Pick-up',label(value.pickUpDay)+' · '+time(value.pickUpTime)]]));return extras(box,value,['kind','dropOffDay','dropOffTime','pickUpDay','pickUpTime']);}
  }
  if(key==='age_range'&&object(value)){
    const age=m=>Number.isInteger(m/12)?m/12+' years':m+' months';const rows=[];if(value.minMonths!=null)rows.push(['Minimum',age(value.minMonths)]);if(value.maxMonths!=null)rows.push(['Maximum',age(value.maxMonths)]);return extras(pairs(rows),value,['minMonths','maxMonths']);
  }
  if(key==='grades'&&object(value)){const box=el('div');box.append(el('span',[value.min,value.max].filter((v,i,a)=>v!=null&&a.indexOf(v)===i).join(' – ')||'Not captured'));return extras(box,value,['min','max']);}
  if(key==='pricing'&&object(value)){
    const box=el('div',undefined,'catalog-price-readable');
    box.append(el('strong',typeof value.baseCost==='number'?money(value.baseCost,value)+(value.unit&&value.unit!=='NONE'?' '+String(value.unit).toLowerCase().replaceAll('_',' '):''):'Price needs confirmation','readable-price'));
    if(value.registrationDeposit!=null)box.append(pairs([['Registration deposit',money(value.registrationDeposit,value)]]));
    if(value.registrationDepositDescription)box.append(el('p',value.registrationDepositDescription,'readable-note'));
    if(value.includes)box.append(pairs([['Included',valueNode(value.includes)]]));
    if(value.fees!=null)box.append(readableCatalogValue(value.fees,'fees',{el,valueNode,formatLabel})??valueNode(value.fees));
    if(value.discounts!=null)box.append(readableCatalogValue(value.discounts,'discounts',{el,valueNode,formatLabel})??valueNode(value.discounts));
    return extras(box,value,['baseCost','currency','unit','registrationDeposit','registrationDepositDescription','includes','fees','discounts']);
  }
  if(['fees','discounts'].includes(key)&&Array.isArray(value)&&value.length){
    const box=el('div',undefined,'readable-charges');for(const item of value){if(!object(item)){box.append(valueNode(item));continue;}const row=el('div',undefined,'readable-charge');row.append(el('strong',item.title??(key==='fees'?'Additional fee':'Discount')));const amount=typeof item.amount==='number'?money(item.amount):typeof item.fraction==='number'?new Intl.NumberFormat('en-US',{style:'percent'}).format(item.fraction):item.is_inquire?'Ask provider':'Amount not captured';row.append(el('span',amount));const notes=[item.required===true?'Required':item.required===false?'Optional':null,item.recurrence?label(item.recurrence):null,item.type?label(item.type):null].filter(Boolean);if(notes.length)row.append(el('small',notes.join(' · ')));if(item.description)row.append(el('p',item.description));extras(row,item,['title','amount','fraction','required','is_inquire','recurrence','description','type']);box.append(row);}return box;
  }
  return null;
}
