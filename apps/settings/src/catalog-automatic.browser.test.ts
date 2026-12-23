import {chromium} from 'playwright';
import {expect,it} from 'vitest';
import {workspaceFixture} from './workspace-fixture.js';
it.skipIf(process.env.RUN_SETTINGS_BROWSER_TESTS!=='1')('builds saved-source drafts in the UI and shows the lowest session price on the offering and its list',async()=>{
 const env=await workspaceFixture();const browser=await chromium.launch({headless:true,chromiumSandbox:true});
 try{
 const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Cedar test',website_url:'https://example.com'},expectedVersion:null});
 const data={'@graph':[{'@type':'Place','@id':'https://example.com/#venue',name:'Cedar venue'},{'@type':'Course','@id':'https://example.com/#camp',name:'Cedar camp',location:{'@id':'https://example.com/#venue'}},{'@type':'Event',name:'First week',startDate:'2027-06-21T09:00:00',endDate:'2027-06-21T15:00:00',isPartOf:{'@id':'https://example.com/#camp'}}]};
 await env.call('sources','POST',{providerId:p.id,url:'https://example.com/',html:'<script type="application/ld+json">'+JSON.stringify(data)+'</script>'});
 const context=await browser.newContext();await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);
 const page=await context.newPage();page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(env.address.origin+'/#model');
 await page.getByRole('button',{name:'Browse the field guide'}).click();
 await page.getByLabel('Worksheet',{exact:true}).selectOption('Categories');
 await page.getByLabel('Search this worksheet').fill('newborn');
 await page.getByText('2 of 33 rows',{exact:true}).waitFor();
 await page.goto(env.address.origin+'/#sources');await page.getByText('Retry with pages already saved',{exact:true}).click();await page.getByRole('button',{name:'Finish with saved pages',exact:true}).waitFor();
 expect(await page.getByText('Locations, programs and sessions are found and checked automatically.',{exact:true}).isVisible()).toBe(true);
 await page.getByRole('button',{name:'Finish with saved pages',exact:true}).click();
 await page.getByText('Ready to review · 3 new · 0 unchanged · 2 need review',{exact:true}).waitFor();
 await page.getByText('1 saved page read · 1 location · 1 offering · 1 session',{exact:true}).waitFor();
 await page.getByRole('button',{name:'View quality results',exact:true}).click();await page.getByRole('heading',{name:'Quality results',exact:true}).waitFor();expect(await page.locator('#workbench').innerText()).toContain('Automatic check');
 const off=env.db.listCatalogRecords(p.id).find(r=>r.kind==='offering')!,session=env.db.listCatalogRecords(p.id).find(r=>r.kind==='session')!;
 await page.goto(env.address.origin+'/#catalog/edit/'+off.id);
 await page.getByLabel('Category',{exact:true}).selectOption('camp_sports');
 await page.getByLabel('Subcategory',{exact:true}).selectOption('Soccer');
 await page.getByLabel('Reason for this change').fill('Verified program');
 await page.getByRole('button',{name:'Save offering'}).click();
 // The database write completes before the save response navigates back to the offering.
 await page.waitForURL(env.address.origin+'/#catalog/offering/'+off.id);
 await page.getByRole('region',{name:'Record summary'}).waitFor();
 await expect.poll(()=>env.db.listCatalogRecords(p.id).find(r=>r.id===off.id)?.fields.subcategories).toEqual(['Soccer']);
 env.db.saveCatalogRecord({id:session.id,kind:'session',providerId:p.id,locationId:session.locationId,offeringId:off.id,fields:{...session.fields,pricing:{baseCost:300,unit:'PER_SESSION'}},expectedVersion:session.version});
 env.db.saveCatalogRecord({kind:'session',providerId:p.id,locationId:session.locationId,offeringId:off.id,fields:{name:'Cheaper week',pricing:{baseCost:200,unit:'PER_SESSION'}},expectedVersion:null});
 await page.goto(env.address.origin+'/#catalog/offering/'+off.id+'?tab=details');
 await page.getByRole('heading',{name:'At a glance',exact:true}).waitFor();expect(await page.locator('.catalog-priority').innerText()).toContain('From $200.00 per session');
 expect(await page.locator('.catalog-priority').getByRole('link',{name:'Cheaper week',exact:true}).count()).toBe(1);
 await page.goto(env.address.origin+'/#catalog/provider/'+p.id+'?tab=offerings');
 await page.getByRole('link',{name:'Cedar camp',exact:true}).waitFor();expect(await page.locator('table').innerText()).toContain('From $200.00 per session');expect(errors).toEqual([]);
 }finally{await browser.close();await env.close();}
},30000);
it.skipIf(process.env.RUN_SETTINGS_BROWSER_TESTS!=='1')('shows program information on first open, finds details, and keeps the complete view and mobile layout accessible',async()=>{
 const env=await workspaceFixture(),browser=await chromium.launch({headless:true,chromiumSandbox:true});
 try{
 const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Cedar programs',website_url:'https://example.com'},expectedVersion:null});
 const l=env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Garden studio',kind:{kind:'PHYSICAL',address:{line1:'18 Garden Road',city:'Bethesda',state:'MD',zip:'20814'}}},expectedVersion:null});
 const o=env.db.saveCatalogRecord({kind:'offering',providerId:p.id,locationId:l.id,fields:{name:'Creative camp',activity:'camps',description:{overview:'Explore painting and sculpture in the garden.'},grades:{min:'2',max:'4'},pricing:{baseCost:250,unit:'PER_WEEK',fees:[{title:'Materials fee',amount:15,required:true}]},booking_url:'https://example.com/book',prerequisites:'Bring a water bottle',raw_extraction:{sources:[{sourceUrl:'https://example.com/camp'}],gaps:['Confirm remaining spaces with the provider.']}},expectedVersion:null});
 const s=env.db.saveCatalogRecord({kind:'session',providerId:p.id,locationId:l.id,offeringId:o.id,fields:{name:'Garden week',start_date:'2027-06-21',end_date:'2027-06-25',timeslots:{kind:'WEEKLY',slots:[{dayOfWeek:'MONDAY',startTime:'09:00:00',endTime:'15:30:00'}],attendance:{kind:'ALL'}}},expectedVersion:null});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);const page=await context.newPage();page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(env.address.origin+'/#catalog/offering/'+o.id);await page.getByRole('region',{name:'Record summary'}).waitFor();
 expect(await page.getByRole('region',{name:'Record summary'}).innerText()).toContain('From $250.00 per week');
 await page.getByRole('link',{name:'Open booking page',exact:true}).waitFor();await page.getByRole('link',{name:'Garden week',exact:true}).click();
 await page.getByRole('heading',{name:'Dates & schedule',exact:true}).waitFor();expect(await page.locator('.record-schedule').innerText()).toContain('9:00 am – 3:30 pm');
 expect(await page.locator('.record-main').innerText()).toContain('Bring a water bottle');expect(await page.locator('.record-main').innerText()).toContain('Materials fee');
 await page.getByLabel('Find a detail').fill('Materials fee');expect(await page.getByRole('heading',{name:'Price & registration',exact:true}).isVisible()).toBe(true);expect(await page.getByRole('heading',{name:'Dates & schedule',exact:true}).isVisible()).toBe(false);
 await page.getByLabel('Find a detail').fill('');await page.getByRole('navigation',{name:'Jump to information'}).getByRole('button',{name:'Sources & evidence',exact:true}).click();expect(page.url()).toContain('/session/'+s.id);
 await page.getByRole('link',{name:'View every field, including missing values',exact:true}).click();await page.getByRole('heading',{name:'At a glance',exact:true}).waitFor();expect(await page.locator('.catalog-source-details').isVisible()).toBe(true);expect(await page.locator('.catalog-facts').allTextContents()).toEqual(expect.arrayContaining([expect.stringContaining('Materials fee')]));
 expect(await page.locator('.catalog-schedule-readable').first().innerText()).toContain('9:00 am – 3:30 pm');
 await page.getByLabel('Find a field',{exact:true}).fill('Materials fee');expect(await page.getByRole('heading',{name:'Price & registration',exact:true}).isVisible()).toBe(true);await page.getByLabel('Find a field',{exact:true}).fill('');
 await page.getByRole('navigation',{name:'Record sections'}).getByRole('link',{name:'Value sources',exact:true}).click();await page.getByRole('heading',{name:'Value sources',exact:true}).waitFor();
 await page.getByLabel('Find a field',{exact:true}).fill('pricing');await page.getByLabel('Value source',{exact:true}).selectOption('inherited');expect(await page.getByRole('row').filter({has:page.getByRole('cell',{name:'Pricing High',exact:true})}).innerText()).toContain('Materials fee');
 await page.getByLabel('Value source',{exact:true}).selectOption('own');expect(await page.locator('.effective-count').innerText()).toMatch(/^0 of \d+ fields shown$/);expect(await page.getByRole('row').filter({has:page.getByRole('cell',{name:'Pricing High',exact:true})}).count()).toBe(0);
 await page.setViewportSize({width:390,height:844});await page.getByLabel('Value source',{exact:true}).selectOption('inherited');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 const current=env.db.listCatalogRecords(p.id).find(r=>r.id===s.id)!;env.db.saveCatalogRecord({id:s.id,kind:'session',providerId:p.id,locationId:l.id,offeringId:o.id,fields:{...current.fields,pricing:{baseCost:225,unit:'PER_WEEK'}},expectedVersion:current.version,reason:'Confirmed session price'});
 await page.goto(env.address.origin+'/#catalog/session/'+s.id+'?tab=history');await page.getByText('Version 2 · Confirmed session price',{exact:true}).waitFor();expect(await page.locator('.catalog-history-item').first().getAttribute('open')).not.toBeNull();expect(await page.locator('.history-comparison').first().innerText()).toContain('$225.00 per week');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:'Collapse all versions',exact:true}).click();expect(await page.locator('.catalog-history-item[open]').count()).toBe(0);await page.getByRole('button',{name:'Expand all versions',exact:true}).click();expect(await page.locator('.catalog-history-item[open]').count()).toBe(2);
 await page.goto(env.address.origin+'/#catalog/session/'+s.id);await page.getByRole('region',{name:'Record summary'}).waitFor();await page.setViewportSize({width:390,height:844});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(await page.getByRole('link',{name:'Open booking page',exact:true}).isVisible()).toBe(true);expect(errors).toEqual([]);
 }finally{await browser.close();await env.close();}
},30000);
it.skipIf(process.env.RUN_SETTINGS_BROWSER_TESTS!=='1')('shows current sessions by default and keeps expired sessions accessible with history',async()=>{
 const env=await workspaceFixture(),browser=await chromium.launch({headless:true,chromiumSandbox:true});try{
 const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Current camp',website_url:'https://example.com'},expectedVersion:null});const l=env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Venue'},expectedVersion:null});const o=env.db.saveCatalogRecord({kind:'offering',providerId:p.id,locationId:l.id,fields:{name:'Sports camp',activity:'sports'},expectedVersion:null});
 const old=env.db.saveCatalogRecord({kind:'session',providerId:p.id,locationId:l.id,offeringId:o.id,fields:{name:'Old tryout',start_date:'2001-12-12',end_date:'2001-12-12',pricing:{baseCost:1,unit:'PER_SESSION'}},expectedVersion:null},new Date(2001,11,11).getTime());env.db.saveCatalogRecord({kind:'session',providerId:p.id,locationId:l.id,offeringId:o.id,fields:{name:'Future tryout',start_date:'2099-12-12',end_date:'2099-12-12',pricing:{baseCost:50,unit:'PER_SESSION'}},expectedVersion:null});
 const context=await browser.newContext();await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);const page=await context.newPage();page.setDefaultTimeout(5000);await page.goto(env.address.origin+'/#catalog/offering/'+o.id+'?tab=sessions');await page.getByRole('link',{name:'Future tryout',exact:true}).waitFor();expect(await page.getByRole('link',{name:'Old tryout',exact:true}).count()).toBe(0);
 await page.getByLabel('Status',{exact:true}).selectOption('expired');await page.getByRole('link',{name:'Old tryout',exact:true}).waitFor();await page.getByRole('link',{name:'Old tryout',exact:true}).click();await page.getByText('Expired · published end date 2001-12-12. Retained for history; excluded from current offers and default catalog exports.',{exact:true}).waitFor();expect(env.db.catalogHistory(old.id)).toHaveLength(1);
 // Wait for the offering's own summary: the session page shown before it has a Record summary too.
 await page.goto(env.address.origin+'/#catalog/offering/'+o.id);await page.getByRole('region',{name:'Record summary'}).getByText('From $50.00 per session').waitFor();expect(await page.getByRole('region',{name:'Record summary'}).innerText()).not.toContain('$1.00');
 }finally{await browser.close();await env.close();}
},30000);
