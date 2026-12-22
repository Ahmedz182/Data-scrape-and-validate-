import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { workspaceFixture } from './workspace-fixture.js';
import { readXlsx } from './rule-import.js';
import { page as site, scan } from './scan-compare-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';

it.skipIf(!enabled)('downloads Excel and copies or prints a provider summary from Home', async () => {
  const env = await workspaceFixture(async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response(site([{ name: 'Drawing day', price: 105 }]), { headers: { 'content-type': 'text/html' } }));
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    await scan(env);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: env.address.origin });
    await context.addCookies([{ name: 'scraper_session', value: env.cookie.split('=')[1]!, url: env.address.origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(env.address.origin + '/#overview');
    const card = page.locator('.provider-card').first();
    const waiting = page.waitForEvent('download');
    await card.getByRole('button', { name: 'Download Excel', exact: true }).click();
    const download = await waiting;
    expect(download.suggestedFilename()).toBe('orchard-example-catalog.xlsx');
    expect(readXlsx(await readFile((await download.path())!)).map((s) => s.name)).toEqual(['Summary', 'Locations', 'Programs', 'Sessions', 'Checks']);

    await card.getByRole('button', { name: 'Summary', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Provider summary' });
    await dialog.waitFor();
    expect(await dialog.locator('.summary-text').innerText()).toContain('1 location · 1 program · 1 session');
    await dialog.getByRole('button', { name: 'Copy', exact: true }).click();
    await dialog.getByRole('button', { name: 'Copied', exact: true }).waitFor();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^orchard\.example\n/);
    // Printing shows only the summary.
    await page.evaluate(() => { window.print = () => undefined; });
    await dialog.getByRole('button', { name: 'Print', exact: true }).click();
    await page.emulateMedia({ media: 'print' });
    expect(await page.locator('.app-shell, #app, main').first().evaluate((n) => getComputedStyle(n.closest('body > *')!).display)).toBe('none');
    expect(await dialog.isVisible()).toBe(true);
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => dialog.count()).toBe(0);
    await expect.poll(() => page.evaluate(() => document.body.classList.contains('printing-summary') || !!document.querySelector('.summary-dialog'))).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await env.close();
  }
}, 30000);
