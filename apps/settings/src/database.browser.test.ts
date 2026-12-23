import {chromium} from 'playwright';
import {expect,it} from 'vitest';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {workspaceFixture} from './workspace-fixture.js';
it.skipIf(process.env.RUN_SETTINGS_BROWSER_TESTS!=='1')('switches the database to the cloud with a copy of local data, and frees up space and downloads from Settings',async()=>{
 const env=await workspaceFixture(),browser=await chromium.launch({headless:true,chromiumSandbox:true});try{
 env.db.saveCatalogRecord({kind:'provider',fields:{name:'Shared camp',website_url:'https://example.com'},expectedVersion:null});
 const context=await browser.newContext({acceptDownloads:true});await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);
 const page=await context.newPage();page.setDefaultTimeout(20000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>void d.accept());
 await page.goto(env.address.origin+'/#connections');
 await page.getByText('Your data is saved on this computer.',{exact:false}).waitFor();
 expect(await page.locator('#database-summary').innerText()).toBe('This computer');
 expect(await page.getByRole('button',{name:'Use this computer'}).isDisabled()).toBe(true);
 await page.getByText('In a cloud database',{exact:true}).click();
 await page.getByLabel('Connection string',{exact:true}).fill('pglite:'+join(env.directory,'cloud'));
 await page.getByRole('button',{name:'Test connection'}).click();
 await page.getByText('It is empty and ready.',{exact:false}).waitFor();
 await page.getByRole('button',{name:'Copy my data and use the cloud'}).click();
 await page.locator('#database-result').getByText('Restart Scraper to finish switching.',{exact:false}).waitFor({timeout:60000});
 expect(await page.locator('#database-result').innerText()).toMatch(/^Copied [\d,]+ rows\./);
 expect(await page.locator('#database-status').innerText()).toContain('Restart Scraper to switch to the cloud database.');
 expect(await page.getByLabel('Connection string',{exact:true}).inputValue()).toBe('');
 expect(JSON.parse(await readFile(join(env.directory,'database.json'),'utf8')).kind).toBe('cloud');
 // Storage: nothing to clean in a fresh workspace, and the database downloads as one SQLite file.
 await page.getByText('Storage is already tidy.',{exact:true}).waitFor();
 const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download database'}).click()]);
 expect(download.suggestedFilename()).toMatch(/^scraper-database-\d{4}-\d{2}-\d{2}\.sqlite$/);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 expect(errors).toEqual([]);
 }finally{await browser.close();await env.close();}
},120000);
