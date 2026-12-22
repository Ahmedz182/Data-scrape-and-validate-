import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { workspaceFixture } from './workspace-fixture.js';
import { page as site, scan } from './scan-compare-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';

it.skipIf(!enabled)('shows what changed since the last scan and compares old and new values side by side', async () => {
  let html = site([{ name: 'Drawing day', price: 105 }, { name: 'Clay day', price: 110 }]);
  const env = await workspaceFixture(async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response(html, { headers: { 'content-type': 'text/html' } }));
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    const providerId = (await scan(env)).providers[0].id;
    const offering = env.db.listCatalogRecords(providerId).find((r) => r.kind === 'offering')!;
    env.db.saveCatalogRecord({ id: offering.id, kind: 'offering', providerId, locationId: offering.locationId, offeringId: offering.offeringId, satelliteIds: offering.satelliteIds,
      fields: offering.fields, expectedVersion: offering.version, onHold: false, reason: 'Reviewed by hand' });
    html = site([{ name: 'Drawing day', price: 90 }, { name: 'Painting day', price: 95 }]);
    await scan(env, providerId);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: 'scraper_session', value: env.cookie.split('=')[1]!, url: env.address.origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(env.address.origin + '/#overview');
    const flag = page.getByRole('button', { name: /^Since last scan: 1 new · 1 updated · \d+ to compare · 1 not found$/ });
    await flag.click();
    await page.getByRole('heading', { name: 'Compared with the previous scan', exact: true }).waitFor();
    const card = page.locator('.compare-card').filter({ hasText: 'Drawing camp' });
    expect(await card.locator('tr').filter({ hasText: 'Price' }).innerText()).toMatch(/Price\s+\$105\s+\$90/);
    await page.getByText(/^Not found this time \(1\)$/).click();
    await page.getByRole('link', { name: 'Clay day', exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await card.getByRole('button', { name: 'Use new value', exact: true }).click();
    await page.getByText('Updated “Drawing camp”. It is back on hold for review.').waitFor();
    await expect.poll(async () => card.count()).toBe(0);
    expect(env.db.listCatalogRecords(providerId).find((r) => r.id === offering.id)!.fields.pricing).toMatchObject({ baseCost: 90 });
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await env.close();
  }
}, 30000);
