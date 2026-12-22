import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { workspaceFixture } from './workspace-fixture.js';
import { page as site, scan } from './scan-compare-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';

it.skipIf(!enabled)('turns on a template as a check and shows what scans are missing on Quality', async () => {
  const env = await workspaceFixture(async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response(site([{ name: 'Drawing day', price: 105 }]), { headers: { 'content-type': 'text/html' } }));
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    await scan(env);
    await env.call('recipes', 'PUT', { expectedHash: null, recipe: {
      name: 'Camp rules', context: { entries: [], maxCharacters: 0 },
      schema: { type: 'object', properties: { instructor: { type: ['string', 'null'] }, parking: { type: ['string', 'null'] } }, required: ['instructor', 'parking'], additionalProperties: false },
      rules: [{ id: 'rule-instructor', fieldPath: 'instructor', instruction: 'Who teaches it', mandatory: true, allowInference: false }, { id: 'rule-parking', fieldPath: 'parking', instruction: 'Where to park', mandatory: true, allowInference: false }]
    } });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: 'scraper_session', value: env.cookie.split('=')[1]!, url: env.address.origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(env.address.origin + '/#model');
    const rules = page.locator('#template-rules');
    await rules.getByText('Not checked automatically: parking.').waitFor();
    await rules.getByLabel('Check scans against “Camp rules”').check();
    await page.getByText('Scans are now checked against “Camp rules”.').waitFor();
    await page.goto(env.address.origin + '/#overview');
    await page.locator('.provider-name').first().click();
    await page.goto(env.address.origin + '/#quality');
    const results = page.locator('#template-results');
    await results.getByText('Checked against “Camp rules”. 1 missing detail.').waitFor();
    expect(await results.locator('tr').nth(1).innerText()).toMatch(/Drawing day\s+instructor\s+“Camp rules” needs instructor for each session: Who teaches it/);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await env.close();
  }
}, 30000);
