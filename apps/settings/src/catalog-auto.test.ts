import {expect,it} from 'vitest';
import {buildAutomaticCatalog,type CatalogCapture} from './catalog-autoplan.js';
import {workspaceFixture} from './workspace-fixture.js';
const capture=(path:string,html:string):CatalogCapture=>({pageVersionId:path,sourceUrl:'https://www.summeratsandyspring.org'+path,snapshotHash:'a'.repeat(64),observedAt:1,html:'<html><body>'+html+'</body></html>'});
function sandy(){
 const weeks=['2027-06-21','2027-06-28','2027-07-05','2027-07-12','2027-07-19','2027-07-26','2027-08-02'];
 const dates=['Jun 21-25','Jun 28-Jul 2','Jul 5-9','Jul 12-16','Jul 19-23','Jul 26-30','Aug 2-6'];
 return [capture('/camp-experience/campus/','Sandy Spring Friends School 16923 Norwood Road, Sandy Spring, MD 20860'),capture('/camp-experience/dates-rates/',`<h1>2027 dates and rates</h1><ul>${weeks.map((d,i)=>`<li>Week ${i+1}<time datetime="${d}">${dates[i]}</time><h3>Theme</h3></li>`).join('')}</ul><p>No camp on Monday, July 5.</p><p>Every rate is per camper, per week, and covers the 9:00 am to 3:30 pm camp day.</p><table><thead><tr><th>Specialty camp</th><th>Grades</th><th>Weekly rate</th></tr></thead><tbody><tr><th>Culinary Camp</th><td>6 to 9</td><td>$699</td></tr></tbody></table>`),...['Little Friends','Junior Friends','Intermediate Friends','Senior Friends','Trailblazer Friends','Counselors in Training','Volunteer Friends'].map((n,i)=>capture('/camps/program-'+i+'/',`<div><p class="eyebrow">${n} · Entering grades</p><h1>${n}</h1></div><p class="status">2027 registration opens in December</p>${Object.entries({'Who it’s for':i===6?'At least 14':'Turning 3 or 4','Weeks':'Choose any of 7 weeks','Camp day':'9:00 am to 3:30 pm','Weekly rate':i===6?'Free!':'$575'}).map(([k,v])=>`<div class="fact"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('')}`)),capture('/specialty-camps/',`<p>Every camp runs all seven weeks, except Traveling Teens, which runs weeks 1 to 5</p>${['Adventure Park','Culinary','Sewing','Theater','Traveling Teens'].map(n=>`<a class="camp" href="/camps/${n.replaceAll(' ','-')}/"><b>${n} Camp</b><span class="line">Explore and learn</span><span class="c1">Grades 6 to 9</span><span class="c2">$655 a week</span></a>`).join('')}`)];
}
it('creates explicit weekly drafts, flags conflicting prices, and excludes the holiday and unpublished volunteer placements',()=>{
 const p=buildAutomaticCatalog(sandy());
 expect(p.proposals.filter(x=>x.kind==='location')).toHaveLength(1);expect(p.proposals.filter(x=>x.kind==='offering')).toHaveLength(12);expect(p.proposals.filter(x=>x.kind==='session')).toHaveLength(75);
 expect(p.proposals.find(x=>x.kind==='offering')?.fields.booking_url).toBeNull();
 const culinary=p.proposals.find(x=>x.fields.name==='Culinary Camp')!;expect(culinary.fields.pricing).toMatchObject({baseCost:null});expect(culinary.gaps.join(' ')).toContain('Conflicting');
 expect(p.proposals.filter(x=>x.parentOffering==='/camps/program-6')).toHaveLength(0);
 const holiday=p.proposals.find(x=>x.kind==='session'&&x.fields.start_date==='2027-07-05')!;
 expect((holiday.fields.timeslots as any).slots.map((s:any)=>s.dayOfWeek)).not.toContain('MONDAY');
});
const structured='<script type="application/ld+json">'+JSON.stringify({'@graph':[{'@type':'Place','@id':'https://example.com/#venue',name:'Cedar venue'},{'@type':'Course','@id':'https://example.com/#course',name:'Cedar Camp',location:{'@id':'https://example.com/#venue'}},{'@type':'Event',name:'First week',isPartOf:{'@id':'https://example.com/#course'},startDate:'2027-06-21T09:00:00',endDate:'2027-06-21T15:00:00'}]})+'</script>';
it('extracts saved sources through the authenticated API, preserves edits on retry, and does not call a model',async()=>{
 const env=await workspaceFixture();try{
 const p=(await env.call('catalog','POST',{kind:'provider',fields:{name:'Cedar',website_url:'https://example.com'},expectedVersion:null})).data;
 await env.call('sources','POST',{providerId:p.id,url:'https://example.com/',html:structured});
 const first=await env.call('catalog/extract','POST',{providerId:p.id,consent:true});expect(first.status).toBe(201);expect(first.data.state).toBe('review_needed');expect(first.data.created).toBe(3);
 const record=env.db.listCatalogRecords(p.id).find(r=>r.kind==='offering')!;expect(record.onHold).toBe(true);
 env.db.saveCatalogRecord({id:record.id,kind:record.kind,providerId:p.id,locationId:record.locationId,offeringId:record.offeringId,fields:{...record.fields,name:'Operator edit'},expectedVersion:record.version,reason:'Keep my correction'});
 const next=await env.call('catalog/extract','POST',{providerId:p.id,consent:true});expect(next.data.created).toBe(0);expect(next.data.reused).toBe(3);expect(env.db.listCatalogRecords(p.id).find(r=>r.id===record.id)?.fields.name).toBe('Operator edit');expect(env.calls()).toBe(0);
 expect((await env.call('state?providerId='+p.id)).data.automaticCatalog.created).toBe(0);
 }finally{await env.close();}
});
it('automatically extracts after a URL-only crawl and reports unsupported sources clearly',async()=>{
 const env=await workspaceFixture(async url=>new Response(url.endsWith('robots.txt')?'User-agent: *\nAllow: /':'<html>'+structured+'</html>',{headers:{'content-type':url.endsWith('robots.txt')?'text/plain':'text/html'}}));
 try{const c=await env.call('collect','POST',{url:'https://example.com/',maxPages:1,maxDepth:0,consent:true});expect(c.status).toBe(202);
 let state:any;for(let n=0;n<150;n++){state=(await env.call('state?providerId='+c.data.providerId)).data;if(state.automaticCatalog&&state.runs.every((r:any)=>!r.active))break;await new Promise(r=>setTimeout(r,20));}
 expect(state.automaticCatalog.state).toBe('review_needed');expect(state.automaticCatalog.created).toBe(3);expect(state.automaticCatalog.quality).toMatchObject({state:'completed',records:4,errors:0});expect(state.automaticCatalog.quality.reviewItems).toBeGreaterThan(0);const quality=(await env.call('catalog/quality/latest?providerId='+c.data.providerId)).data;expect(quality.stale).toBe(false);expect(quality.extractionId).toBe(state.automaticCatalog.id);expect(quality.recordVersions).toHaveLength(4);expect(env.calls()).toBe(0);
 const other=(await env.call('catalog','POST',{kind:'provider',fields:{name:'Other',website_url:'https://other.example'},expectedVersion:null})).data;
 const result=await env.call('catalog/extract','POST',{providerId:other.id,consent:true});expect(result.data.state).toBe('needs_configuration');expect(result.data.created).toBe(0);expect(result.data.reasonCode).toBe('no_readable_sources');expect(result.data.finishedAt).toBeGreaterThanOrEqual(result.data.startedAt);
 }finally{await env.close();}
});
it('does not let repeated navigation consume the remaining crawl budget',async()=>{
 const visited:string[]=[];
 const env=await workspaceFixture(async url=>{
  visited.push(url);if(url.endsWith('/robots.txt'))return new Response('User-agent: *\nAllow: /');
  return new Response(url==='https://cedar.example/'?'<h1>Home</h1><a href="/about">About</a>':url.endsWith('/about')?'<h1>About</h1><a href="/">Home</a><a href="/about">About</a><a href="/program">Program</a>':'<h1>Program</h1>',{headers:{'content-type':'text/html'}});
 });
 try{const c=await env.call('collect','POST',{url:'https://cedar.example/',maxPages:3,maxDepth:2,consent:true});
 let state:any;for(let n=0;n<250;n++){state=(await env.call('state?providerId='+c.data.providerId)).data;if(state.runs.every((r:any)=>!r.active))break;await new Promise(r=>setTimeout(r,20));}
 expect(state.sources).toHaveLength(3);expect(visited).toContain('https://cedar.example/program');expect(state.automaticCatalog.state).toBe('needs_configuration');
 }finally{await env.close();}
});

it('leaves an unknown activity unresolved instead of assigning a default class',()=>{
 const html='<script type="application/ld+json">'+JSON.stringify({'@graph':[{'@type':'Place','@id':'https://example.com/#venue',name:'Venue'},{'@type':'Course',name:'Mystery activity',location:{'@id':'https://example.com/#venue'}}]})+'</script>';
 const result=buildAutomaticCatalog([{...capture('/',html),sourceUrl:'https://example.com/'}]);
 expect(result.proposals.map(p=>p.kind)).toEqual(['location']);expect(result.warnings.join(' ')).toContain('Activity classification is missing');
});
it('ships the rule baseline and skills by default and records their immutable version on automatic extraction',async()=>{
 const env=await workspaceFixture();try{
 const disabled=await env.call('collect','POST',{url:'https://example.com',consent:true,autoExtract:false});expect(disabled.status).toBe(400);expect(env.crawls()).toBe(0);
 const state=(await env.call('state')).data;expect(state.defaults.automaticCatalog).toBe(true);expect(state.defaults.skills.map((s:any)=>s.id)).toContain('provider-catalog');
 const domain=(await env.call('domain')).data;expect(domain.baseline.rules.some((r:any)=>r.id==='domain.unknowns')).toBe(true);
 const p=(await env.call('catalog','POST',{kind:'provider',fields:{name:'Default rules',website_url:'https://example.com'},expectedVersion:null})).data;
 const report=(await env.call('catalog/extract','POST',{providerId:p.id,consent:true})).data;
 expect(report.defaultsHash).toBe(state.defaults.hash);expect(env.db.getConfiguration(report.defaultsHash)).toBeDefined();
 }finally{await env.close();}
});

it('automatically builds and checks drafts after a standalone crawl and links retries to their own reports',async()=>{
 const env=await workspaceFixture(async url=>new Response(url.endsWith('/robots.txt')?'User-agent: *\nAllow: /':'<html>'+structured+'</html>',{headers:{'content-type':url.endsWith('/robots.txt')?'text/plain':'text/html'}}));
 try{
  const providerId=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Cedar',website_url:'https://example.com'},expectedVersion:null}).id;
  const state=async()=>(await env.call('state?providerId='+providerId)).data;
  for(const attempt of [1,2]){
   const {id}=(await env.call('runs','POST',{providerId,seedUrl:'https://example.com/camp',maxPages:1,maxDepth:0,consent:true})).data;
   expect((await state()).runs[0].extraction).toBeNull();
   expect((await env.call('run/control','POST',{providerId,id,action:'start',consent:true})).status).toBe(202);
   await expect.poll(async()=> (await state()).runs[0].active,{timeout:5000}).toBe(false);
   const result=await state();
   expect(result.automaticCatalog).toMatchObject({crawlRunId:id,sourcesRead:1,quality:{state:'completed'}});
   expect(result.runs[0].extraction).toMatchObject({runId:id,created:attempt===1?3:0,reused:attempt===1?0:3,quality:'completed'});
   if(attempt===2)expect(result.runs[1].extraction.created).toBe(3);
  }
  expect(env.calls()).toBe(0);
 }finally{await env.close();}
});

it('processes saved schedules when another page in the crawl fails',async()=>{
 const env=await workspaceFixture(async url=>{
  if(url.endsWith('/robots.txt'))return new Response('User-agent: *\nAllow: /');
  if(url.endsWith('/missing'))return new Response('Missing',{status:404});
  return new Response('<html>'+structured+'<a href="/missing">More</a></html>',{headers:{'content-type':'text/html'}});
 });
 try{
  const {providerId,id}=(await env.call('collect','POST',{url:'https://example.com/',maxPages:2,maxDepth:1,consent:true})).data;
  const state=async()=>(await env.call('state?providerId='+providerId)).data;
  await expect.poll(async()=> (await state()).runs[0].active,{timeout:8000}).toBe(false);
  const result=await state();
  expect(result.runs[0]).toMatchObject({state:'failed',done:1,failed:1,extraction:{runId:id,created:3,quality:'completed'}});
  expect(result.automaticCatalog).toMatchObject({crawlRunId:id,sourcesRead:1,state:'review_needed'});
  expect(env.calls()).toBe(0);
 }finally{await env.close();}
},12000);

it('collects self-contained program cards and leaves unrelated, ambiguous or past details out',async()=>{
 const card=(date:string,rate:string,venue='Maple Hall')=>'<article><h2>Pottery Camp</h2><p>Campers learn to shape clay and decorate their own bowls.</p><p>Venue: '+venue+
   '</p><p>Date: '+date+'</p><p>Hours: 9 am – 1 pm</p><p>Ages 5-8</p>'+rate+'</article>';
 const html='<html><main>'+card('June 8, 2099','<p>Cost: $90 per day</p>')+
   card('2099-06-09','<p>Cost: $80 per day</p><p>Price: $100 per day</p>')+
   card('June 10','')+card('2020-03-04','')+card('2099-06-11','','TBD')+
   '</main><footer>Price: $1 per day</footer></html>';
 const env=await workspaceFixture(async url=>url.endsWith('/robots.txt')?
   new Response('User-agent: *\nAllow: /'):new Response(html,{headers:{'content-type':'text/html'}}));
 try{
  const {providerId}=(await env.call('collect','POST',{name:'Cedar',url:'cedar.example',consent:true})).data;
  await expect.poll(()=>env.db.latestCatalogExtraction(providerId)?.quality.state,{timeout:6000}).toBe('completed');
  const records=env.db.listCatalogRecords(providerId),sessions=records.filter(r=>r.kind==='session');
  expect(sessions).toHaveLength(3);
  expect(sessions.find(r=>r.fields.start_date==='2099-06-08')?.fields).toMatchObject({
    pricing:{baseCost:90,unit:'PER_DAY'},age_range:{minMonths:60,maxMonths:96},duration_minutes:240});
  expect(sessions.find(r=>r.fields.start_date==='2099-06-09')?.fields.pricing).toBeUndefined();
  expect(sessions.some(r=>JSON.stringify(r.fields.raw_extraction).includes('Year inferred'))).toBe(true);
  expect(records.filter(r=>r.kind==='offering')).toHaveLength(1);
  expect(records.find(r=>r.kind==='offering')?.fields.description).toEqual({overview:'Campers learn to shape clay and decorate their own bowls.'});
  expect(sessions.every(s=>!String(s.fields.description).includes('Cost:'))).toBe(true);
  expect(env.db.latestCatalogExtraction(providerId)?.expiredSessionsSkipped).toBe(1);
 }finally{await env.close();}
},10000);
