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
async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'settings-browser-'));
  const db = openStorage(join(directory, 'settings.sqlite'));
  let calls = 0;
  const app = createSettingsServer({ storage: db, staticDirectory: resolve('apps/settings/public'), environment: { PATH: '' }, connectionDiscovery:async()=>[{provider:'openai',executable:process.execPath,models:[{id:'fixture-model',label:'Fixture CLI model'}],apiModels:[{id:'fixture-model',label:'Fixture API model'}],modelSource:'Fixture discovery'}], verificationDependencies: {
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
    await page.locator('input[name="enabled"]').check();
    await page.locator('#save-profile').click();
    await page.waitForFunction(() => document.querySelector('#save-status')?.textContent?.includes('Saved.'));
    expect(await page.locator('#api-key').inputValue()).toBe('');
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
  await env.page.getByLabel('Business provider',{exact:true}).selectOption(p.id);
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

it.skipIf(!enabled)('loads API models into the dropdown without generating a model response',async()=>{
 const env=await setup();try{
 await env.page.locator('#api-key').fill('private-model-list-fixture-key');await env.page.locator('#load-models').click();
 await env.page.locator('#model option[value="gpt-account-fixture"]').waitFor({state:'attached'});await env.page.locator('#model').selectOption('gpt-account-fixture');
 expect(env.calls()).toBe(0);expect(await env.page.locator('body').innerText()).not.toContain('private-model-list-fixture-key');
 await env.page.locator('#save-profile').click();await env.page.waitForFunction(()=>document.querySelector('#save-status')?.textContent?.includes('Saved.'));
 expect(env.db.listProviderProfiles()[0]?.profile.model).toBe('gpt-account-fixture');expect(env.errors).toEqual([]);
 }finally{await env.close();}
},30000);
