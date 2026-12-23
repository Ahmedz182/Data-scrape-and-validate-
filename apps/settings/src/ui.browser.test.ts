import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { openStorage } from '../../../packages/storage/src/index.js';
import { createSettingsServer } from './server.js';

const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';
const facts = { facts: [{ recordKey: 'practice-camp', fieldPath: 'price', status: 'observed', value: 40, confidence: null,
  evidence: [{ sourceUrl: 'https://example.com/practice-camp', pageVersionId: 'synthetic-connection-check-v1', snippet: '40 dollars' }] }] };
async function setup(keys:Record<string,string>={}) {
  const directory = await mkdtemp(join(tmpdir(), 'settings-browser-'));
  const db = openStorage(join(directory, 'settings.sqlite'));
  let calls = 0;
  const app = createSettingsServer({ storage: db, staticDirectory: resolve('apps/settings/public'), environment: { PATH: '', ...keys }, connectionDiscovery:async()=>[{provider:'openai',executable:process.execPath,models:[{id:'fixture-model',label:'Fixture CLI model'}],apiModels:[{id:'fixture-model',label:'Fixture API model'}],modelSource:'Fixture discovery'}], verificationDependencies: {
    fetch: async (_url, init) => init?.method === 'GET' ? (String(_url).endsWith('/v1/models')?Response.json({data:[{id:'gpt-account-fixture'}]}):Response.json({ id: 'fixture-model' })) : (calls++, Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(facts) }] }] })),
    runCli: async input => input.args[0] === 'login' ? '' : (calls++, JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(facts) } }) + '\n' + JSON.stringify({ type: 'turn.completed' }))
  } });
  const address = await app.listen();
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(address.connectUrl);
  await page.goto(address.origin + "/#connections");
  await page.waitForSelector('#workspace:not([hidden])');
  return { db, page, errors, calls: () => calls, close: async () => { await browser.close(); await app.close(); db.close(); await rm(directory, { recursive: true, force: true }); } };
}

it.skipIf(!enabled)('saves a CLI connection, verifies sign-in, requires live consent and works on mobile', async () => {
  const env = await setup();
  try {
    const { page } = env;
    await page.locator('input[name="kind"][value="cli"] + span').click();
    await page.locator('#profile-id').fill('codex-fixture');
    await page.locator('#model').selectOption('fixture-model');
    expect(await page.locator('#executable').inputValue()).toBe(process.execPath);
    await page.locator('input[name="enabled"]').check();
    await page.locator('#save-profile').click();
    await page.waitForFunction(() => document.querySelector('#save-status')?.textContent?.includes('Saved.'));
    expect(env.db.listProviderProfiles()[0]?.profile.kind).toBe('cli');
    await page.locator('#check-auth').click();
    await page.waitForFunction(() => document.querySelector('#auth-badge')?.textContent === 'Last check passed');
    await page.locator('#check-live').click();
    expect(await page.locator('#confirm-live').isDisabled()).toBe(true);
    await page.locator('#live-dialog button[value="cancel"]').click();
    expect(env.calls()).toBe(0);
    await page.locator('#check-live').click();
    await page.locator('#live-consent').check();
    await page.locator('#confirm-live').click();
    await page.waitForFunction(() => document.querySelector('#live-badge')?.textContent === 'Last check passed');
    expect(env.calls()).toBe(1);
    expect(env.errors).toEqual([]);
    await mkdir('data/settings', { recursive: true });
    await page.screenshot({ path: 'data/settings/qa-fixture-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: 'data/settings/qa-fixture-mobile.png', fullPage: true });
  } finally { await env.close(); }
}, 30000);

it.skipIf(!enabled)('stores a session-only API key without displaying it and clears verification on forget', async () => {
  const env = await setup();
  try {
    const { page } = env;
    await page.locator('#profile-id').fill('api-fixture'); await page.locator('#model').selectOption('fixture-model');
    await page.locator('#api-key').fill('browser-private-fixture-key');
    expect(await page.locator('#key-status').innerText()).toContain('save to apply');
    await page.locator('input[name="enabled"]').check();
    await page.locator('#save-profile').click();
    await page.waitForFunction(() => document.querySelector('#save-status')?.textContent?.includes('Saved.'));
    expect(await page.locator('#api-key').inputValue()).toBe('');
    expect(await page.locator('#api-key').getAttribute('placeholder')).toContain('Key added');
    expect(await page.locator('#ai-summary').innerText()).toBe('Added for this session');
    expect(await page.locator('body').innerText()).not.toContain('browser-private-fixture-key');
    await page.locator('#check-auth').click();
    await page.waitForFunction(() => document.querySelector('#auth-badge')?.textContent === 'Last check passed');
    await page.locator('#forget-key').click();
    await page.waitForFunction(() => document.querySelector('#key-status')?.textContent === 'Not added');
    expect(await page.locator('#auth-badge').innerText()).toBe('Not checked');
    expect(await page.locator('#check-auth').isDisabled()).toBe(true);
    expect(env.errors).toEqual([]);
  } finally { await env.close(); }
}, 30000);

it.skipIf(!enabled)('runs local quality checks and downloads the report on desktop and mobile',async()=>{
 const env=await setup();
 try{
  const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Quality Camp',website_url:'https://quality.example'},expectedVersion:null});
  const l=env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Quality venue'},expectedVersion:null});
  env.db.saveCatalogRecord({kind:'offering',providerId:p.id,locationId:l.id,fields:{name:'Creative Camp',activity:'camps'},expectedVersion:null});
  await env.page.goto(new URL('/#quality',env.page.url()).href);
  await env.page.getByLabel('Provider',{exact:true}).selectOption(p.id);
  await env.page.getByRole('button',{name:'Run quality checks',exact:true}).click();
  await env.page.getByRole('heading',{name:'Quality results',exact:true}).waitFor();
  expect(await env.page.locator('body').innerText()).toContain('Category needs investigation');
  const downloaded=env.page.waitForEvent('download');
  await env.page.getByRole('button',{name:'Download quality report'}).click();
  expect((await downloaded).suggestedFilename()).toBe('catalog-quality.json');
  await env.page.setViewportSize({width:390,height:844});
  expect(await env.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(env.errors).toEqual([]);expect(env.calls()).toBe(0);
 }finally{await env.close();}
},30000);

it.skipIf(!enabled)('chooses a recommended model for each provider and loads account models once a key is pasted',async()=>{
 const env=await setup();try{
 const {page}=env;
 await page.locator('.provider-picker label',{hasText:'Claude'}).click();
 expect(await page.locator('#model').inputValue()).toBe('claude-sonnet-5-6');
 expect(await page.locator('#model option:checked').innerText()).toContain('Recommended');
 await page.locator('.provider-picker label',{hasText:'Gemini'}).click();
 expect(await page.locator('#model').inputValue()).toBe('gemini-flash-latest');
 await page.locator('.provider-picker label',{hasText:'OpenAI'}).click();
 await page.locator('#api-key').fill('private-model-list-fixture-key');
 await page.waitForFunction(()=>(document.querySelector('#model') as HTMLSelectElement).value==='gpt-account-fixture',undefined,{timeout:8000});
 expect(await page.locator('#model-hint').innerText()).toContain('from your account');
 expect(env.calls()).toBe(0);expect(env.errors).toEqual([]);
 }finally{await env.close();}
},30000);
it.skipIf(!enabled)('loads API models into the dropdown without generating a model response',async()=>{
 const env=await setup();try{
 await env.page.locator('#api-key').fill('private-model-list-fixture-key');await env.page.locator('#load-models').click();
 await env.page.locator('#model option[value="gpt-account-fixture"]').waitFor({state:'attached'});await env.page.locator('#model').selectOption('gpt-account-fixture');
 expect(env.calls()).toBe(0);expect(await env.page.locator('body').innerText()).not.toContain('private-model-list-fixture-key');
 await env.page.locator('#save-profile').click();await env.page.waitForFunction(()=>document.querySelector('#save-status')?.textContent?.includes('Saved.'));
 expect(env.db.listProviderProfiles()[0]?.profile.model).toBe('gpt-account-fixture');expect(env.errors).toEqual([]);
 }finally{await env.close();}
},30000);
it.skipIf(process.env.RUN_SETTINGS_BROWSER_TESTS!=='1')('configures optional geocoding, clears the key, updates saved locations and fits on mobile',async()=>{
 const {workspaceFixture}=await import('./workspace-fixture.js');
 const env=await workspaceFixture(undefined,undefined,undefined,async()=>Response.json({status:{code:200},total_results:1,results:[{geometry:{lat:39.1,lng:-77.2},confidence:10,formatted:'18 Garden Road, Bethesda MD 20814',components:{_type:'building',house_number:'18',road:'Garden Road',city:'Bethesda',state_code:'MD',postcode:'20814'}}]}));
 const browser=await chromium.launch({headless:true,chromiumSandbox:true});
 try{
 const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Geocoding camp',website_url:'https://example.com'},expectedVersion:null});
 env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Garden venue',kind:{kind:'PHYSICAL',address:{line1:'18 Garden Road',city:'Bethesda',state:'MD',zip:'20814'}}},expectedVersion:null});
 const context=await browser.newContext();await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);const page=await context.newPage();page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(env.address.origin+'/#connections');await page.getByRole('heading',{name:'Geocoding API',exact:true}).waitFor();await page.getByText('Off. Enable and save to use automatic address lookups.',{exact:true}).waitFor();
 await page.locator('#geocoding-provider').selectOption('opencage');await page.locator('#geocoding-key').fill('a'.repeat(32));await page.locator('#geocoding-enabled').check();await page.getByRole('button',{name:'Save geocoding connection',exact:true}).click();await page.getByText('Saved. Missing coordinates will be looked up before quality checks.',{exact:true}).waitFor();expect(await page.locator('#geocoding-key').inputValue()).toBe('');
 await page.locator('#geocoding-catalog-provider').selectOption(p.id);await page.getByRole('button',{name:'Fill coordinates & check quality',exact:true}).click();await page.getByText('Coordinate lookup: completed · 1 updated · 0 preserved · 0 need review · 1 API requests. Quality: completed.',{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:'Forget session key',exact:true}).last().click();await page.getByText('Saved. Add an API key to start looking up coordinates.',{exact:true}).waitFor();expect(await page.getByRole('button',{name:'Fill coordinates & check quality',exact:true}).isDisabled()).toBe(true);expect(errors).toEqual([]);
 }finally{await browser.close();await env.close();}
},30000);
it.skipIf(process.env.RUN_SETTINGS_BROWSER_TESTS!=='1')('selects Google Places by default and displays temporary coordinates with Google attribution',async()=>{
 const {workspaceFixture}=await import('./workspace-fixture.js');const {googlePlaceResult}=await import('./google-places-fixture.js');
 const env=await workspaceFixture(undefined,undefined,undefined,async()=>Response.json(googlePlaceResult())),browser=await chromium.launch({headless:true,chromiumSandbox:true});
 try{
 const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Google camp',website_url:'https://example.com'},expectedVersion:null});const l=env.db.saveCatalogRecord({kind:'location',providerId:p.id,fields:{name:'Garden venue',kind:{kind:'PHYSICAL',address:{line1:'18 Garden Road',city:'Bethesda',state:'MD',zip:'20814',country:'US'}}},expectedVersion:null});
 const context=await browser.newContext();await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);const page=await context.newPage();page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(env.address.origin+'/#connections');await page.getByText('Off. Enable and save to use automatic address lookups.',{exact:true}).waitFor();expect(await page.locator('#geocoding-provider').inputValue()).toBe('google_places');expect(await page.locator('#google-geocoding-note').innerText()).toContain('Places API (New)');expect(await page.locator('#geocoding-env-name').innerText()).toBe('GOOGLE_PLACES_API_KEY');
 await page.locator('#geocoding-key').fill('AIza'+'x'.repeat(35));await page.locator('#geocoding-enabled').check();await page.getByRole('button',{name:'Save geocoding connection',exact:true}).click();await page.getByText('Saved. Missing coordinates will be looked up before quality checks.',{exact:true}).waitFor();expect(await page.locator('#geocoding-key').inputValue()).toBe('');await page.locator('#geocoding-catalog-provider').selectOption(p.id);await page.getByRole('button',{name:'Fill coordinates & check quality',exact:true}).click();await page.getByText('Coordinate lookup: completed · 1 updated · 0 preserved · 0 need review · 1 API requests. Quality: completed.',{exact:true}).waitFor();
 await page.goto(env.address.origin+'/#catalog/location/'+l.id);await page.getByRole('heading',{name:'Google Places coordinates',exact:true}).waitFor();expect(await page.locator('.google-place-coordinates').innerText()).toContain('39.123456');expect(await page.getByRole('img',{name:'Google Maps',exact:true}).count()).toBe(1);expect(await page.getByRole('link',{name:'Example data',exact:true}).getAttribute('href')).toBe('https://example.com/credits');await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
 }finally{await browser.close();await env.close();}
},30000);

it.skipIf(!enabled)('shows stored keys, replacements and the restored local key without revealing values',async()=>{
  const env=await setup({OPENAI_API_KEY:'fixture-original',GOOGLE_PLACES_API_KEY:'fixture-google',FIRECRAWL_API_KEY:'fixture-firecrawl'});
  try{
    const {page}=env;
    page.setDefaultTimeout(6000);
    for(const id of ['ai-summary','place-summary','fire-summary'])
      await page.locator('#'+id).filter({hasText:'Available from local settings'}).waitFor();
    for(const id of ['api-key','geocoding-key','firecrawl-key']){
      expect(await page.locator('#'+id).inputValue()).toBe('');
      expect(await page.locator('#'+id).getAttribute('placeholder')).toContain('Key added');
    }
    expect(await page.locator('#forget-key').isVisible()).toBe(false);
    await page.locator('#api-key').fill('fixture-replacement');
    await page.locator('#save-profile').click();
    await page.locator('#ai-summary').filter({hasText:'Added for this session'}).waitFor();
    await page.locator('#forget-key').click();
    await page.locator('#ai-summary').filter({hasText:'Available from local settings'}).waitFor();
    expect(await page.locator('#check-auth').isEnabled()).toBe(true);
    await page.locator('#fire-summary').click();
    await page.locator('#firecrawl-key').fill('fc-replacement-private-fixture');
    await page.locator('#save-firecrawl').click();
    await page.locator('#fire-summary').filter({hasText:'Added for this session'}).waitFor();
    await page.reload();
    await page.locator('#fire-summary').filter({hasText:'Added for this session'}).waitFor();
    await page.locator('#forget-firecrawl').click();
    await page.locator('#fire-summary').filter({hasText:'Available from local settings'}).waitFor();
    const state=await page.evaluate(async()=>JSON.stringify(await (await fetch('/api/state')).json()));
    expect(state+await page.content()).not.toMatch(/fixture-(original|google|firecrawl|replacement)|fc-replacement-private-fixture/);
    await page.setViewportSize({width:390,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(env.errors).toEqual([]);
  }finally{await env.close();}
},25000);
