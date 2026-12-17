import {expect,it} from 'vitest';
import {buildAutomaticCatalog,type CatalogCapture} from './catalog-autoplan.js';
import {prepareCatalog} from './workbook-rules.js';
import {workspaceFixture} from './workspace-fixture.js';

const base='https://www.bwrc.org/adventure-camps-team-building/camps';
const footer='<footer>Bretton Woods Recreation Center<address><p>15700 River Road<br>Germantown, MD 20874</p><p>Admin Office: (301) 555-0100</p></address></footer>';
const page=(slug:string,body:string):CatalogCapture=>({
  sourceUrl:base+'/'+slug,pageVersionId:slug,snapshotHash:'a'.repeat(64),observedAt:1,html:'<html><body>'+body+footer+'</body></html>'
});
const row=(week:string,price:number)=>'<tr><td>'+week+'</td><td>$310- member<br>$'+price+'- non-member</td>'+
  '<td>$620- member<br>$720- non-member</td><td>$770- member<br>$870- non-member</td></tr>';
const golf=page('summer-golf-camp',[
  '<h1>Summer Golf Camp</h1>',
  '<p>The <strong>Half Day Golf Camp</strong> welcomes new golfers. Loaner clubs are available.</p>',
  '<p>The <strong>Full Day Golf and Day Camp</strong> includes swimming. Kids must be 7 years old.</p>',
  '<p>The format for 2027 includes swimming.</p>',
  '<table><thead><tr><th>Weeks Offered</th>',
  '<th>Half Day Golf Camp<br>9:30am–12:00pm<br>*Must be 7 yrs old</th>',
  '<th>Full Day Golf &amp; <br>Day Camp<br>9:30am–4:00pm</th>',
  '<th>Full Day Golf &amp; Tennis Camp<br>*Must be 7 yrs old</th></tr></thead>',
  '<tbody>',row('June 28-July 2',390),'<tr><td colspan="4">There is no golf camp offered the week of July 5</td></tr></tbody>',
  '<tbody>',row('July 12-16',380),'</tbody></table>',
  '<p>Lunch is included with all full-day camps</p>',
  '<p>Credit only for the 2025 camp season.</p><p>For questions related to golf camps, contact golf@bwrc.org.</p>'
].join(''));
const day=page('summer-day-camp-at-bretton-woods','<h1>Summer Day Camp at Bretton Woods</h1>For ages 3.5–11<h2>2027 Summer Camp Schedule</h2><ul><li>Week 1: June 28–July 2</li></ul>');
const asOf='2026-12-16';
const run=(pages:CatalogCapture[],date=asOf)=>prepareCatalog(buildAutomaticCatalog(pages,date),date);

it('matches weekly rates, descriptions and daily hours by column and excludes closed weeks',()=>{
  const plan=run([day,golf,{...golf,sourceUrl:golf.sourceUrl+'?ref=x'}]);
  const offers=plan.proposals.filter(p=>p.kind==='offering');
  const sessions=plan.proposals.filter(p=>p.kind==='session');
  expect(offers).toHaveLength(2);
  expect(offers[0]!.fields).toMatchObject({pricing:{baseCost:380},age_range:{minMonths:84},contact_override:{email:'golf@bwrc.org'}});
  expect(offers[1]!.fields).toMatchObject({name:'Full Day Golf & Day Camp',description:{overview:expect.stringContaining('swimming')},pricing:{baseCost:720,includes:expect.stringContaining('Lunch')}});
  expect(sessions).toHaveLength(4);
  expect(sessions[0]!.fields).toMatchObject({start_date:'2027-06-28',end_date:'2027-07-02',duration_minutes:150,pricing:{baseCost:390,unit:'PER_WEEK'}});
  expect(sessions[0]!.observations?.publishedRates).toContain('$310- member');
  expect(sessions[2]!.fields).toMatchObject({duration_minutes:390,timeslots:{slots:['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY'].map(dayOfWeek=>({dayOfWeek,startTime:'09:30:00',endTime:'16:00:00'}))}});
  expect(plan.scheduleReview).toEqual(expect.arrayContaining([
    expect.objectContaining({name:'Full Day Golf & Tennis Camp',dates:['June 28-July 2, 2027','July 12-16, 2027'],pricing:expect.stringContaining('$870')}),
    expect.objectContaining({name:'Summer Day Camp at Bretton Woods',dates:['Week 1: June 28–July 2, 2027'],options:['ages 3.5–11']})
  ]));
});

it('requires a published season, venue and unambiguous rows, and never borrows a bus timetable or a portal page',()=>{
  for(const html of [
    golf.html.replace('format for 2027','format for summer'),
    golf.html.replace('<h1>','<h2>2026 Summer Golf Camp</h2><h1>'),
    golf.html.replace(footer,''),
    golf.html.replace('June 28-July 2','June 31-July 2').replace('July 12-16','July 12-26'),
    golf.html.replaceAll('$310- member','').replaceAll('non-member','member'),
    golf.html.replaceAll('<td>$310','<td colspan="2">$310')
  ])expect(run([{...golf,html}]).proposals).toEqual([]);
  const portal={...golf,sourceUrl:golf.sourceUrl.replace('www.bwrc.org','www.bwrc.org.example')};
  const bus={...golf,sourceUrl:base+'/-camp-bus-routes'};
  expect(run([day,portal,bus,{...golf,document:{}}]).proposals).toEqual([]);
  expect(run([day,portal]).warnings.join(' ')).toContain(golf.sourceUrl);
  expect(run([golf],'2027-07-03').proposals.filter(p=>p.kind==='session')).toHaveLength(2);
  const past=run([golf,day],'2027-09-01');
  expect(past.proposals.some(p=>p.kind!=='location')).toBe(false);
  expect(past.expiredSessionsSkipped).toBe(4);
  expect(past.scheduleReview).toHaveLength(0);
});

it('starts extraction and quality from a URL without optional tools, then reuses the saved drafts',async()=>{
  const env=await workspaceFixture(async url=>{
    if(url.endsWith('/robots.txt'))return new Response('User-agent: *\nAllow: /');
    const html=url===golf.sourceUrl?golf.html:'<html><body><a href="'+golf.sourceUrl+'">Golf camp</a></body></html>';
    return new Response(html,{headers:{'content-type':'text/html'}});
  });
  try{
    const {providerId,id}=(await env.call('collect','POST',{url:'https://www.bwrc.org/',maxPages:2,maxDepth:1,consent:true})).data;
    await expect.poll(()=>env.db.latestCatalogExtraction(providerId)?.quality.state,{timeout:8000}).toBe('completed');
    expect(env.db.latestCatalogExtraction(providerId)).toMatchObject({crawlRunId:id,created:7,sourcesRead:2,quality:{errors:0,records:8}});
    const records=env.db.listCatalogRecords(providerId);
    expect(records.every(p=>p.onHold)).toBe(true);
    expect(records.find(p=>p.kind==='provider')?.fields).toMatchObject({name:'Bretton Woods Recreation Center',contact:{phone:'(301) 555-0100'}});
    const retry=await env.call('catalog/extract','POST',{providerId,consent:true});
    expect(retry.data).toMatchObject({created:0,reused:7,updated:0});
    expect(env.calls()).toBe(0);
  }finally{await env.close();}
},12000);

it('reads booking categories only from the linked tenant and keeps their unverified schedules in review',()=>{
  const url='https://fareharbor.com/embeds/book/cedar/';
  const link=page('camps','<a href="'+url+'">Registration</a>');
  const portal={...page('portal','<div role="gridcell"><div role="button" aria-label="Category: Birthday Parties, View"><p data-test-id="flow-node-tile-heading">Birthday Parties</p><p>Woods • Valley • Water</p></div></div>'),sourceUrl:url+'items/?flow=2'};
  const other={...portal,html:portal.html.replaceAll('Birthday Parties','Unrelated'),sourceUrl:url.replace('cedar','other')};
  const plan=run([link,golf,portal,portal,other]);
  expect(plan.scheduleReview?.filter(item=>item.sourceUrl.includes('fareharbor'))).toEqual([
    expect.objectContaining({name:'Birthday Parties',dates:[],pricing:'',options:['Woods • Valley • Water']})]);
  expect(plan.proposals.some(p=>p.fields.name==='Birthday Parties')).toBe(false);
});

it('keeps public and member prices with their own calendar date, excluding waitlists',()=>{
  const url='https://fareharbor.com/embeds/book/brettonwoodsreccenter/';
  const site=page('camps','<a href="'+url+'">Register</a>');
  const price=(label:string,amount:string)=>'<tr data-test-id="price-preview-breakdown-customer-type"><td data-test-id="price-preview-breakdown-customer-type-price">'+amount+'</td><td><span data-test-id="price-preview-breakdown-customer-type-name">'+label+'</span></td></tr>';
  const detail={...page('calendar','<h1 data-test-id="item-details-title">Raccoons (Day Camp)</h1><p data-test-id="item-details-subheading">Ages 7 - 9</p><section aria-label="Item description">For children ages 7–8 who love camp.</section><table>'+price('Members','$520')+price('Non-Member','$620')+price('Non-Member Waitlist','$0')+'</table><a data-test-id="price-preview-availability-link">Monday, June 14, 2027 at 9:00 AM</a>'),sourceUrl:url+'items/414839/calendar/'};
  expect(run([site,golf,detail]).scheduleReview?.find(r=>r.name==='Raccoons (Day Camp)')).toMatchObject({
    pricing:'$520 Members · $620 Non-Member',dates:['Monday, June 14, 2027 at 9:00 AM'],options:['Ages 7 - 9','children ages 7–8']
  });
});

it('keeps golf activities in the overview and the original eligibility and navigation text in the evidence',()=>{
  const source={...golf,html:golf.html.replace('includes swimming. Kids must be 7 years old.',
    'includes swimming. Campers attend morning half day golf camp and join day camp for lunch and afternoon activities. Kids must be 7 years old. For more information, please visit /day-camp.')};
  const record=run([source]).proposals.find(p=>p.fields.name==='Full Day Golf & Day Camp')!;
  expect(record.fields.description).toEqual({overview:'Campers play golf in the morning, then join day camp for lunch and afternoon activities, including swimming.'});
  expect(record.fields.age_range).toMatchObject({minMonths:84});
  expect(record.evidence.find(e=>e.field.includes('description.overview'))?.snippet).toContain('/day-camp');
});
