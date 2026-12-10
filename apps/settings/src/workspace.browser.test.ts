import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';
it.skipIf(!enabled)(
  'controls catalog, source import, recipes, AI consent, review and downloads from desktop and mobile',
  async () => {
    const env = await workspaceFixture();
    const browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true
    });
    try {
      env.db.saveProviderProfile(
        {
          id: 'fixture-api',
          kind: 'api',
          provider: 'openai',
          model: 'fixture-model',
          enabled: true,
          credentialEnv: 'TEST_KEY'
        },
        null
      );
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1050 },
        acceptDownloads: true
      });
      await context.addCookies([
        {
          name: 'scraper_session',
          value: env.cookie.split('=')[1]!,
          url: env.address.origin
        }
      ]);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('dialog', (d) => d.accept());
      await page.goto(env.address.origin);
      await page
        .getByRole('heading', { name: 'Overview', exact: true })
        .waitFor();
      const nav = async (name: string) => {
        await page
          .locator('#workspace-nav')
          .getByRole('link', { name, exact: true })
          .click();
        await page
          .getByRole('heading', {
            name:
              name === 'AI connections'
                ? 'Provider connections'
                : name === 'Catalog'
                  ? 'Providers'
                  : name,
            exact: true
          })
          .waitFor();
      };
      await nav('Catalog');
      await page
        .getByRole('link', { name: 'Add provider', exact: true })
        .click();
      let f = page.locator('.work-form');
      await f.locator('[name="name"]').fill('Cedar programs');
      await f.locator('[name="website"]').fill('https://example.com');
      await f.locator('[name="reason"]').fill('Initial provider');
      await f.getByRole('button', { name: 'Save provider' }).click();
      await page
        .getByRole('heading', { name: 'Cedar programs', exact: true })
        .waitFor();
      await page
        .getByRole('link', { name: 'Locations · 0', exact: true })
        .click();
      await page
        .getByRole('link', { name: 'Add location', exact: true })
        .click();
      await f.locator('[name="name"]').fill('Venue');
      await f.locator('[name="reason"]').fill('Initial venue');
      await f.getByRole('button', { name: 'Save location' }).click();
      await page.getByRole('heading', { name: 'Venue', exact: true }).waitFor();
      await nav('Sources & crawls');
      await page
        .getByText('Import saved HTML (optional)', { exact: true })
        .click();
      f = page.locator('.manual-source-form');
      await f.locator('[name="url"]').fill('https://example.com/camp');
      await f.locator('[name="html"]').fill('<h1>Cedar Camp</h1>');
      await f.getByRole('button', { name: 'Save source' }).click();
      await page.getByRole('cell', { name: 'Manual HTML' }).waitFor();
      await page.getByRole('button', { name: 'Preview', exact: true }).click();
      await page
        .locator('.json-preview')
        .filter({ hasText: 'Cedar Camp' })
        .waitFor();
      await nav('Extraction recipes');
      await page
        .getByRole('button', { name: 'New recipe', exact: true })
        .click();
      f = page.locator('.work-form');
      await f.locator('[name="name"]').fill('Venue name');
      await f.locator('[name="targetKind"]').selectOption('location');
      await f.locator('[name="targetPath"]').selectOption('name');
      await f.getByRole('button', { name: 'Save recipe' }).click();
      await page
        .getByRole('cell', { name: 'Venue name', exact: true })
        .waitFor();
      await nav('Extraction jobs');
      f = page.locator('.work-form');
      await f.locator('[name="profileId"]').selectOption('fixture-api');
      await f
        .locator('[name="recipeId"]')
        .selectOption({ label: 'Venue name' });
      await f
        .locator('[name="recordKey"]')
        .selectOption({ label: 'location · Venue' });
      await f.locator('fieldset input[type="checkbox"]').check();
      await f
        .getByRole('button', { name: 'Add selection to batch', exact: true })
        .click();
      expect(env.calls()).toBe(0);
      expect(env.db.listExtractionJobs(env.db.listProviders()[0]!.id)).toEqual(
        []
      );
      await page
        .getByRole('button', { name: 'Remove Venue', exact: true })
        .click();
      await f
        .getByRole('button', { name: 'Add selection to batch', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'Preview batch', exact: true })
        .click();
      await page
        .getByRole('heading', { name: 'Ready to queue 1 job', exact: true })
        .waitFor();
      expect(env.calls()).toBe(0);
      await page.setViewportSize({ width: 390, height: 844 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
      expect(
        await page
          .getByRole('region', { name: 'Frozen batch preview', exact: true })
          .evaluate((node) => node.scrollWidth > node.clientWidth)
      ).toBe(true);
      await page.screenshot({
        path: 'data/settings/qa-batch-preview-mobile.png',
        fullPage: true
      });
      await page.setViewportSize({ width: 1440, height: 1050 });
      await page
        .getByRole('button', { name: 'Queue previewed batch', exact: true })
        .click();
      await page.getByRole('cell', { name: 'queued', exact: true }).waitFor();
      expect(env.calls()).toBe(0);
      await page.getByRole('button', { name: 'Start', exact: true }).click();
      await page
        .getByRole('cell', { name: 'done', exact: true })
        .waitFor({ timeout: 15000 });
      expect(env.calls()).toBe(1);
      await nav('Review & exports');
      await page.getByRole('button', { name: 'Review', exact: true }).click();
      await page
        .getByRole('heading', { name: 'Review source evidence' })
        .waitFor();
      await page
        .getByRole('heading', { name: 'Catalog mapping preview' })
        .waitFor();
      expect(
        await page
          .getByRole('columnheader', { name: 'Proposed value', exact: true })
          .count()
      ).toBe(1);
      f = page.locator('.work-form');
      await f.locator('[name="reviewer"]').fill('Ahmed');
      await f.locator('[name="reason"]').fill('Confirmed source quote');
      await f.getByRole('button', { name: 'Record decision' }).click();
      await page
        .getByRole('button', { name: 'Apply approved fields to catalog' })
        .click();
      await page.waitForFunction(
        () =>
          document.querySelector('#feedback')?.textContent ===
          'Approved fields applied.'
      );
      const downloading = page.waitForEvent('download');
      await page
        .getByRole('button', { name: 'Download approved records' })
        .click();
      expect((await downloading).suggestedFilename()).toBe(
        'approved-records.json'
      );
      await nav('Catalog');
      await page
        .getByRole('link', { name: 'Cedar programs', exact: true })
        .click();
      await page
        .getByRole('navigation', { name: 'Record sections' })
        .getByRole('link', { name: 'Locations · 1', exact: true })
        .click();
      await page.getByRole('link', { name: 'Cedar Camp', exact: true }).click();
      await page
        .getByRole('heading', { name: 'Cedar Camp', exact: true })
        .waitFor();
      expect(
        env.db.listCatalogRecords().find((r) => r.kind === 'location')?.onHold
      ).toBe(true);
      await mkdir('data/settings', { recursive: true });
      await page.screenshot({
        path: 'data/settings/qa-workspace-desktop.png',
        fullPage: true
      });
      await page.setViewportSize({ width: 390, height: 844 });
      for (const name of [
        'Overview',
        'Catalog',
        'Sources & crawls',
        'Extraction recipes',
        'Extraction jobs',
        'Review & exports',
        'Model & rules',
        'AI connections'
      ]) {
        await nav(name);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          )
        ).toBe(true);
      }
      await nav('Overview');
      await page.screenshot({
        path: 'data/settings/qa-workspace-mobile.png',
        fullPage: true
      });
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await env.close();
    }
  },
  60000
);

it.skipIf(!enabled)(
  'starts website and booking portal HTML collection from a URL without creating a provider or uploading HTML first',
  async () => {
    const env = await workspaceFixture(async (url) =>
      url.endsWith('/robots.txt')
        ? new Response('User-agent: *\nAllow: /')
        : new Response(
            url === 'https://cedar.example/'
              ? '<div id="root"></div><script src="/app.js"></script><a href="https://app.iclasspro.com/portal/cedar/classes">Register</a>'
              : '<h1>Public class schedule</h1>',
            { headers: { 'content-type': 'text/html' } }
          )
    );
    const browser = await chromium.launch({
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
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(env.address.origin + '/#sources');
      await page
        .getByRole('heading', {
          name: 'Start from a provider URL',
          exact: true
        })
        .waitFor();
      expect(await page.locator('.manual-source-form').count()).toBe(0);
      expect(
        await page
          .getByRole('checkbox', {
            name: 'Render JavaScript pages in the isolated browser'
          })
          .isEnabled()
      ).toBe(false);
      await page
        .getByLabel('Provider website URL', { exact: true })
        .fill('cedar.example');
      await page
        .getByRole('button', { name: 'Start crawl', exact: true })
        .click();
      await page
        .getByRole('heading', {
          name: 'Discovered booking portals',
          exact: true
        })
        .waitFor();
      await page
        .getByRole('cell', { name: 'Public HTML saved', exact: true })
        .waitFor({ timeout: 15000 });
      await page
        .getByText(/^1 saved page needs JavaScript rendering\./)
        .waitFor();
      expect(env.db.listProviders()).toHaveLength(1);
      expect(env.db.listPages(env.db.listProviders()[0]!.id)).toHaveLength(2);
      expect(await page.locator('.manual-source-form').isVisible()).toBe(false);
      expect(env.calls()).toBe(0);
      expect(errors).toEqual([]);
      await page.screenshot({
        path: 'data/settings/qa-url-crawl-desktop.png',
        fullPage: true
      });
      await page.setViewportSize({ width: 390, height: 844 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
      await page.screenshot({
        path: 'data/settings/qa-url-crawl-mobile.png',
        fullPage: true
      });
    } finally {
      await browser.close();
      await env.close();
    }
  },
  30000
);
