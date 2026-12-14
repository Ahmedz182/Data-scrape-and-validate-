import {chromium} from 'playwright';
import {expect,it} from 'vitest';
import {workspaceFixture} from './workspace-fixture.js';
it.skipIf(process.env.RUN_SETTINGS_BROWSER_TESTS!=='1')('builds saved-source drafts in the UI and shows the lowest session price on the offering and its list',async()=>{
 const env=await workspaceFixture();const browser=await chromium.launch({headless:true,chromiumSandbox:true});
 try{
 const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Cedar test',website_url:'https://example.com'},expectedVersion:null});
 const data={'@graph':[{'@type':'Place','@id':'https://example.com/#venue',name:'Cedar venue'},{'@type':'Course','@id':'https://example.com/#camp',name:'Cedar camp',location:{'@id':'https://example.com/#venue'}},{'@type':'Event',name:'First week',isPartOf:{'@id':'https://example.com/#camp'}}]};
 await env.call('sources','POST',{providerId:p.id,url:'https://example.com/',html:'<script type="application/ld+json">'+JSON.stringify(data)+'</script>'});
 const context=await browser.newContext();await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);
 const page=await context.newPage();page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(env.address.origin+'/#sources');await page.getByRole('button',{name:'Extract saved sources',exact:true}).waitFor();
 expect(await page.getByLabel('Build draft catalog after crawling').isChecked()).toBe(true);
 await page.getByRole('button',{name:'Extract saved sources',exact:true}).click();
 await page.getByText('Drafts ready · review needed · 3 created · 0 already present · 2 need review',{exact:true}).waitFor();
 const off=env.db.listCatalogRecords(p.id).find(r=>r.kind==='offering')!,session=env.db.listCatalogRecords(p.id).find(r=>r.kind==='session')!;
 env.db.saveCatalogRecord({id:session.id,kind:'session',providerId:p.id,locationId:session.locationId,offeringId:off.id,fields:{...session.fields,pricing:{baseCost:300,unit:'PER_SESSION'}},expectedVersion:session.version});
 env.db.saveCatalogRecord({kind:'session',providerId:p.id,locationId:session.locationId,offeringId:off.id,fields:{name:'Cheaper week',pricing:{baseCost:200,unit:'PER_SESSION'}},expectedVersion:null});
 await page.goto(env.address.origin+'/#catalog/offering/'+off.id+'?tab=details');
 await page.getByRole('heading',{name:'At a glance',exact:true}).waitFor();expect(await page.locator('.catalog-priority').innerText()).toContain('From $200.00 per session');
 expect(await page.locator('.catalog-priority').getByRole('link',{name:'Cheaper week',exact:true}).count()).toBe(1);
 await page.goto(env.address.origin+'/#catalog/provider/'+p.id+'?tab=offerings');
 await page.getByRole('link',{name:'Cedar camp',exact:true}).waitFor();expect(await page.locator('table').innerText()).toContain('From $200.00 per session');expect(errors).toEqual([]);
 }finally{await browser.close();await env.close();}
},30000);
