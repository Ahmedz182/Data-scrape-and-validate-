import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { workspaceFixture } from './workspace-fixture.js';
import { page as site } from './scan-compare-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';

it.skipIf(!enabled)('alerts when a scan finishes while the tab is in the background', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const env = await workspaceFixture(async (url) => {
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    await gate;
    return new Response(site([{ name: 'Drawing day', price: 105 }]), { headers: { 'content-type': 'text/html' } });
  });
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.grantPermissions(['notifications'], { origin: env.address.origin });
    await context.addCookies([{ name: 'scraper_session', value: env.cookie.split('=')[1]!, url: env.address.origin }]);
    // Record notifications and let the test say when the tab is hidden.
    await context.addInitScript(() => {
      const w = window as unknown as { sent: { title: string; body: string }[]; tabHidden: boolean };
      w.sent = []; w.tabHidden = false;
      Object.defineProperty(document, 'hidden', { get: () => w.tabHidden });
      class FakeNotification { static permission = 'granted'; static requestPermission = async () => 'granted'; onclick = null;
        constructor(title: string, options: { body: string }) { w.sent.push({ title, body: options.body }); } close() {} }
      Object.defineProperty(window, 'Notification', { value: FakeNotification });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(env.address.origin + '/#overview');
    const title = await page.title();
    await page.getByLabel('Website address').fill('orchard.example');
    await page.getByRole('button', { name: 'Scan website', exact: true }).first().click();
    await page.goto(env.address.origin + '/#overview');
    await page.getByRole('button', { name: 'Alert me when scans finish', exact: true }).click();
    await page.getByText('You will get an alert when a scan finishes, even if this tab is in the background.').waitFor();
    await page.getByRole('button', { name: 'Turn off finish alerts', exact: true }).waitFor();
    await page.evaluate(() => { (window as unknown as { tabHidden: boolean }).tabHidden = true; });
    release();
    await expect.poll(() => page.title(), { timeout: 20000 }).toBe('(1) Scan finished · ' + title);
    const sent = await page.evaluate(() => (window as unknown as { sent: unknown[] }).sent);
    expect(sent).toEqual([{ title: 'Scan finished', body: expect.stringMatching(/^orchard\.example: 1 program and 1 session found\./) }]);
    await page.getByText(/^Scan finished\. orchard\.example: /).waitFor();
    // Coming back clears the count.
    await page.evaluate(() => { (window as unknown as { tabHidden: boolean }).tabHidden = false; document.dispatchEvent(new Event('visibilitychange')); });
    expect(await page.title()).toBe(title);
    expect(errors).toEqual([]);
  } finally {
    release();
    await browser.close();
    await env.close();
  }
}, 40000);
