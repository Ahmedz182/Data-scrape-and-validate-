import {chromium} from 'playwright';
import {expect,it} from 'vitest';
import {buildAutomaticCatalog,type CatalogCapture} from './catalog-autoplan.js';
import {prepareCatalog} from './workbook-rules.js';
import {workspaceFixture} from './workspace-fixture.js';

const page=(path:string,html:string):CatalogCapture=>({sourceUrl:'https://dcbusybees.co/'+path,pageVersionId:path,snapshotHash:'a'.repeat(64),observedAt:1,html:'<html><body>'+html+'</body></html>'});
const contact=page('contact-us/','Busy Bees 123 Sample Ave SE, Washington, DC 20003 202.555.0100 hello@example.com');
const form=(...labels:string[])=>'<form>'+labels.map(label=>'<label><input type="checkbox">'+label+'</label>').join('')+'</form>';
const asOf='2026-12-16';
const summer=page('summer-camp/','Pricing: Half day $85<br>Full day $140 Register Now!'+form('Week 1: June 21st - June 25th','Half Day - Mornings (9a-1p)','Full Day (9a-5p)'));
it('keeps old and unconfirmed choices out of the active catalog while retaining rates and published hours',()=>{
 const home=page('','2026 Registration is Here!');
 const spring=page('spring-break-camp/','From April 13th to April 17th, 2026'+form('April 13th','April 14th','Full Day (9a-5p)'));
 const day=page('dcps-day-off-camp/',form('October. 10th, 2025','April 6th, 2026','Full Day (9a-5p)'));
 const transition=page('transition-week/',form('August 23rd','Half Day AM(9a-1p)'));
 const plan=prepareCatalog(buildAutomaticCatalog([home,contact,day,spring,summer,transition],asOf),asOf);
 expect(plan.proposals.map(p=>p.kind)).toEqual(['location']);
 expect(plan.scheduleReview).toHaveLength(4);
 expect(plan.scheduleReview?.[0]?.reason).toContain('2 past dates');
 expect(plan.scheduleReview?.[1]?.reason).toContain('2026-04-14');
 expect(plan.scheduleReview?.[2]).toMatchObject({pricing:'Half day $85 Full day $140',options:['Half Day - Mornings (9a-1p)','Full Day (9a-5p)']});
 expect(plan.scheduleReview?.[3]?.reason).toContain('without a verified date');
});
it('creates separate future sessions only with a verified season and schedule',()=>{
 const future={...summer,html:summer.html.replace('Pricing:', 'Summer Camp 2027 Pricing:')};
 const plan=prepareCatalog(buildAutomaticCatalog([contact,future],asOf),asOf);
 expect(plan.proposals.filter(p=>p.kind==='offering')).toHaveLength(2);
 const sessions=plan.proposals.filter(p=>p.kind==='session');
 expect(sessions).toHaveLength(2);
 expect(sessions[0]?.fields).toMatchObject({start_date:'2027-06-21',end_date:'2027-06-25',duration_minutes:240});
 expect(sessions[1]?.fields.duration_minutes).toBe(480);
});
it('enriches only the initial placeholder and preserves edits on re-extraction',async()=>{
 const env=await workspaceFixture();
 try {
  const providerId=env.db.saveCatalogRecord({kind:'provider',fields:{name:'dcbusybees.co',website_url:'https://dcbusybees.co'},expectedVersion:null}).id;
  for(const source of [contact,summer])await env.call('sources','POST',{providerId,url:source.sourceUrl,html:source.html});
  const run=()=>env.call('catalog/extract','POST',{providerId,consent:true});
  expect((await run()).data).toMatchObject({created:1,quality:{state:'completed',errors:0}});
  const record=env.db.listCatalogRecords(providerId).find(r=>r.kind==='provider')!;
  expect(record.fields).toMatchObject({name:'Busy Bees',contact:{email:'hello@example.com'}});
  env.db.saveCatalogRecord({id:providerId,kind:'provider',fields:{...record.fields,name:'Edited name'},expectedVersion:record.version});
  expect((await run()).data).toMatchObject({created:0,reused:1});
  expect(env.db.getProvider(providerId)?.name).toBe('Edited name');
  expect((await env.call('catalog/schedule-review?providerId='+providerId)).data.programs).toHaveLength(1);
 }finally{await env.close();}
});

it.skipIf(process.env.RUN_SETTINGS_BROWSER_TESTS!=='1')('shows excluded programs, source dates and rates on the provider screen',async()=>{
 const env=await workspaceFixture();
 const browser=await chromium.launch({headless:true,chromiumSandbox:true});
 try{
  const providerId=env.db.saveCatalogRecord({kind:'provider',fields:{name:'dcbusybees.co',website_url:'https://dcbusybees.co'},expectedVersion:null}).id;
  for(const source of [contact,summer])await env.call('sources','POST',{providerId,url:source.sourceUrl,html:source.html});
  await env.call('catalog/extract','POST',{providerId,consent:true});
  const context=await browser.newContext();
  await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);
  const tab=await context.newPage();
  tab.setDefaultTimeout(5000);
  await tab.goto(env.address.origin+'/#catalog/provider/'+providerId);
  await tab.getByText(/Summer Camp · 1 option without a verified date/).click();
  await tab.getByText('Week 1: June 21st - June 25th',{exact:true}).waitFor();
  await tab.getByText('Half day $85 Full day $140',{exact:true}).waitFor();
  expect(await tab.getByRole('link',{name:'View registration page'}).getAttribute('href')).toBe(summer.sourceUrl);
 }finally{await browser.close();await env.close();}
},20000);
