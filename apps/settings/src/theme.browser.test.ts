import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { workspaceFixture } from './workspace-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';

// Every visible text node's colour against the first opaque background behind it.
// Returns those under WCAG AA (4.5:1, or 3:1 for large or bold large text).
const lowContrast = (page: Page) => page.evaluate(() => {
  const parse = (c: string) => { const m = c.match(/[\d.]+/g)!.map(Number); return { r: m[0]!, g: m[1]!, b: m[2]!, a: m[3] ?? 1 }; };
  const lum = ({ r, g, b }: { r: number; g: number; b: number }) => { const f = (v: number) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
  const background = (el: Element | null): { r: number; g: number; b: number } => {
    for (; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (style.backgroundImage !== 'none' && !el.matches('select')) return { r: -1, g: 0, b: 0 }; // gradients: skip
      const c = parse(style.backgroundColor);
      if (c.a >= .95) return c;
    }
    return parse(getComputedStyle(document.documentElement).backgroundColor);
  };
  const bad: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement!;
    if (!node.textContent!.trim() || !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    if (el.closest('[aria-hidden=true], .skip-link, option, button:disabled, input:disabled')) continue;
    const style = getComputedStyle(el), bg = background(el);
    if (bg.r < 0) continue;
    const fg = parse(style.color);
    const mixed = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) };
    const [hi, lo] = [lum(mixed), lum(bg)].sort((a, b) => b - a);
    const ratio = (hi! + .05) / (lo! + .05), size = parseFloat(style.fontSize), weight = Number(style.fontWeight);
    const need = size >= 24 || (size >= 18.6 && weight >= 700) ? 3 : 4.5;
    if (ratio < need) bad.push(node.textContent!.trim().slice(0, 40) + ' · ' + ratio.toFixed(2) + ' · ' + style.color + ' on ' + JSON.stringify(bg));
  }
  return [...new Set(bad)];
});

it.skipIf(!enabled)('keeps readable contrast in dark and light mode and has a working skip link', async () => {
  const env = await workspaceFixture();
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    await env.call('catalog/import', 'POST', { document: JSON.parse(readFileSync('docs/reference/gaggle_provider_complete_hierarchy.json', 'utf8')), consent: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
    await context.addCookies([{ name: 'scraper_session', value: env.cookie.split('=')[1]!, url: env.address.origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(env.address.origin + '/#overview');
    await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe('rgb(243, 246, 245)');

    // Skip link: first Tab stop, moves focus to the main area, keeps the screen.
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    expect(await skip.evaluate((n) => n === document.activeElement)).toBe(true);
    expect(await skip.evaluate((n) => n.getBoundingClientRect().top >= 0)).toBe(true);
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('main');
    expect(new URL(page.url()).hash).toBe('#overview');
    const credit = page.locator('.sidebar-credit a').first();
    expect(await credit.innerText()).toBe('Ahmed Fayyaz');
    expect(await credit.getAttribute('href')).toBe('https://ahmedfayyaz.vercel.app');
    expect(await page.locator('.sidebar-credit').innerText()).toBe('© 2026 Ahmed Fayyaz\niamahmedfayyaz@gmail.com');
    expect(await page.locator('.sidebar-credit a').nth(1).getAttribute('href')).toBe('mailto:iamahmedfayyaz@gmail.com');

    const problems: Record<string, string[]> = {};
    for (const route of ['overview', 'catalog', 'quality', 'review', 'model', 'connections']) {
      await page.goto(env.address.origin + '/#' + route);
      await page.waitForTimeout(500);
      const found = await lowContrast(page);
      if (found.length) problems[route] = found;
    }
    await page.goto(env.address.origin + '/#catalog');
    await page.locator('#workbench a[href^="#catalog/provider/"]').first().click();
    await page.waitForTimeout(500);
    const provider = await lowContrast(page);
    if (provider.length) problems.provider = provider;
    // The light theme meets the same bar.
    await page.emulateMedia({ colorScheme: 'light' });
    for (const route of ['overview', 'catalog', 'quality', 'model']) {
      await page.goto(env.address.origin + '/#' + route);
      await page.waitForTimeout(500);
      const found = await lowContrast(page);
      if (found.length) problems['light ' + route] = found;
    }
    expect(problems).toEqual({});
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await env.close();
  }
}, 40000);
