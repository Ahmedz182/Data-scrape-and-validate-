import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { seedDiscovery } from './discovery-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';
it.skipIf(!enabled)(
  'reviews structured-data candidates, creates an on-hold hierarchy and preserves safe desktop/mobile rendering',
  async () => {
    const env = await seedDiscovery(),
      browser = await chromium.launch({
        headless: true,
        chromiumSandbox: true
      });
    try {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1050 }
      });
      await context.addCookies([
        {
          name: 'scraper_session',
          value: env.cookie.split('=')[1]!,
          url: env.address.origin
        }
      ]);
      const page = await context.newPage(),
        errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(env.address.origin + '/#discovery');
      await page
        .getByRole('heading', { name: 'Find missing records', exact: true })
        .waitFor();
      await page.locator('.discovery-scan-form input[type=checkbox]').check();
      await page
        .getByRole('button', { name: 'Look for missing records', exact: true })
        .click();
      await page
        .getByRole('heading', { name: 'Possible missing records', exact: true })
        .waitFor();
      expect(env.db.listCatalogRecords(env.provider.id)).toHaveLength(1);
      await page
        .getByRole('button', { name: 'Review Art studio', exact: true })
        .click();
      await page
        .getByRole('heading', { name: 'Check this record', exact: true })
        .waitFor();
      let form = page.locator('.discovery-create-form');
      await form.locator('[name="reason"]').fill('Checked studio address');
      await form
        .getByRole('button', { name: 'Add location on hold', exact: true })
        .click();
      await page
        .getByText('Added to the catalog on hold.', { exact: true })
        .waitFor();
      const venue = env.db
        .listCatalogRecords(env.provider.id)
        .find((r) => r.kind === 'location')!;
      expect(venue.onHold).toBe(true);
      await page
        .getByRole('button', { name: 'Review Creative camp', exact: true })
        .click();
      form = page.locator('.discovery-create-form');
      await form.locator('[name="activity"]').selectOption('camps');
      await form.locator('[name="locationId"]').selectOption(venue.id);
      expect(await page.locator('#workbench img').count()).toBe(0);
      expect(await page.locator('.json-preview').textContent()).toContain(
        '<img src=x onerror=alert(1)>'
      );
      await page.screenshot({
        path: 'data/settings/qa-discovery-desktop.png',
        fullPage: true
      });
      await page.setViewportSize({ width: 390, height: 844 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
      expect(
        await page
          .getByRole('region', { name: 'Possible records', exact: true })
          .evaluate((node) => node.scrollWidth > node.clientWidth)
      ).toBe(true);
      await page.screenshot({
        path: 'data/settings/qa-discovery-mobile.png',
        fullPage: true
      });
      await page.setViewportSize({ width: 1440, height: 1050 });
      await form.locator('[name="reason"]').fill('Reviewed course description');
      await form
        .getByRole('button', { name: 'Add offering on hold', exact: true })
        .click();
      await page
        .getByText('Added to the catalog on hold.', { exact: true })
        .waitFor();
      const offering = env.db
        .listCatalogRecords(env.provider.id)
        .find((r) => r.kind === 'offering')!;
      await page
        .getByRole('button', { name: 'Review Week one', exact: true })
        .click();
      form = page.locator('.discovery-create-form');
      await form.locator('[name="offeringId"]').selectOption(offering.id);
      await form.locator('[name="locationId"]').selectOption(venue.id);
      await form
        .locator('[name="reason"]')
        .fill('Checked event parent and venue');
      await form
        .getByRole('button', { name: 'Add session on hold', exact: true })
        .click();
      await page
        .getByText('Added to the catalog on hold.', { exact: true })
        .waitFor();
      const session = env.db
        .listCatalogRecords(env.provider.id)
        .find((r) => r.kind === 'session')!;
      expect(session.onHold).toBe(true);
      expect(session.fields.start_date).toBe('2027-06-01');
      expect(session.fields.end_date).toBe('2027-06-01');
      await page
        .getByRole('link', { name: 'Open catalog record', exact: true })
        .click();
      await page
        .getByRole('heading', { name: 'Week one', exact: true })
        .waitFor();
      expect(env.db.listCatalogRecords(env.provider.id)).toHaveLength(4);
      expect(env.calls()).toBe(0);
      expect(env.crawls()).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await env.close();
    }
  },
  30000
);
