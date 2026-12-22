import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { workspaceFixture } from './workspace-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';

it.skipIf(!enabled)('scans a pasted list of websites and sets an automatic re-scan', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const env = await workspaceFixture(async (url) => {
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    await gate;
    return new Response('<h1>Programs</h1>', { headers: { 'content-type': 'text/html' } });
  });
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: 'scraper_session', value: env.cookie.split('=')[1]!, url: env.address.origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => void d.accept());
    await page.goto(env.address.origin + '/#overview');
    await page.getByText('Scan many websites', { exact: true }).click();
    await page.getByRole('button', { name: 'Add to scan list', exact: true }).click();
    await page.getByText('Paste website addresses or choose a list first.').waitFor();
    await page.getByLabel('Website addresses, one per line').fill('one.example\ntwo.example\nthree.example');
    await page.getByRole('button', { name: 'Add to scan list', exact: true }).click();
    await page.getByText(/^3 websites added to the scan list\./).waitFor();
    // Two run at once; the third waits its turn.
    await page.getByRole('heading', { name: '2 scans running', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Waiting to scan', exact: true }).waitFor();
    expect(await page.locator('.queue-list li').count()).toBe(1);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    release();
    await expect.poll(async () => page.locator('.provider-card[data-phase="nothing_found"]').count(), { timeout: 20000 }).toBe(3);
    await expect.poll(async () => page.getByRole('heading', { name: 'Waiting to scan', exact: true }).count()).toBe(0);
    const card = page.locator('.provider-card').first();
    await card.getByLabel('Scan again automatically').selectOption('weekly');
    await page.getByText(/^Next automatic scan: /).waitFor();
    await card.getByText(/^Next: /).waitFor();
    expect(errors).toEqual([]);
  } finally {
    release();
    await browser.close();
    await env.close();
  }
}, 40000);
