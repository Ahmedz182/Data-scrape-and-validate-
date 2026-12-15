import { mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';
it.skipIf(!enabled)(
  'browses providers, offerings and venue sessions on separate linked screens with search, history and editing',
  async () => {
    const env = await workspaceFixture();
    const browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true
    });
    try {
      const document = JSON.parse(
        readFileSync(
          'docs/reference/gaggle_provider_complete_hierarchy.json',
          'utf8'
        )
      );
      env.db.importCatalogHierarchy(document);
      const provider = env.db
        .listCatalogRecords()
        .find((r) => r.kind === 'provider')!;
      const location = env.db
        .listCatalogRecords()
        .find((r) => r.kind === 'location')!;
      const offering = env.db.saveCatalogRecord({
        kind: 'offering',
        providerId: provider.id,
        locationId: location.id,
        fields: {
          name: 'Creative movement',
          activity: 'classes',
          description: {
            overview: 'Weekly creative movement.',
            retained: 'Keep'
          },
          duration_minutes: 0,
          pricing: { baseCost: 25 },
          class_size_max: 0
        },
        onHold: false,
        expectedVersion: null
      });
      const venue = env.db.saveCatalogRecord({
        kind: 'location',
        providerId: provider.id,
        fields: { name: 'Downtown studio', type: 'SECONDARY' },
        expectedVersion: null
      });
      const session = env.db.saveCatalogRecord({
        kind: 'session',
        providerId: provider.id,
        locationId: venue.id,
        offeringId: offering.id,
        fields: {
          name: 'Saturday movement',
          raw_extraction: {observations:{durationText:'45–60 minutes, depending on the audience',inclusionsText:'15 magic bags <img src=x onerror=alert(1)>'},gaps:['Confirm price before booking.']},
          start_date: '2027-01-09',
          end_date: '2027-03-27',
          is_perpetual: false,
          description: null,
          tag_names: []
        },
        expectedVersion: null
      });
      env.db.saveCatalogRecord({
        kind: 'provider',
        fields: {
          name: 'Second provider',
          website_url: 'https://second.example.com'
        },
        expectedVersion: null
      });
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
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(env.address.origin + '/#catalog');
      await page
        .getByRole('heading', { name: 'Providers', exact: true })
        .waitFor();
      expect(
        await page
          .getByRole('link', { name: 'Second provider', exact: true })
          .count()
      ).toBe(1);
      expect(
        await page
          .getByRole('link', { name: 'Creative movement', exact: true })
          .count()
      ).toBe(0);
      await page.getByRole('searchbox').fill('Sunrise');
      expect(
        await page
          .getByRole('link', { name: 'Second provider', exact: true })
          .count()
      ).toBe(0);
      await page
        .getByRole('link', { name: String(provider.fields.name), exact: true })
        .click();
      await page
        .getByRole('heading', {
          name: String(provider.fields.name),
          exact: true
        })
        .waitFor();
      await mkdir('data/settings', { recursive: true });
      await page.screenshot({
        path: 'data/settings/qa-provider-overview.png',
        fullPage: true
      });
      await page
        .getByRole('navigation', { name: 'Record sections' })
        .getByRole('link', { name: /^Offerings ·/ })
        .click();
      await page.getByRole('searchbox').fill('creative');
      await page
        .getByRole('link', { name: 'Creative movement', exact: true })
        .click();
      await page
        .getByRole('heading', { name: 'Creative movement', exact: true })
        .waitFor();
      expect(
        await page
          .getByRole('link', { name: 'Saturday movement', exact: true })
          .count()
      ).toBe(1);
      expect(
        await page
          .getByRole('cell', { name: 'Downtown studio', exact: true })
          .count()
      ).toBe(1);
      expect(await page.locator('.catalog-context').textContent()).toContain(
        String(location.fields.name)
      );
      await page.screenshot({
        path: 'data/settings/qa-offering-sessions.png',
        fullPage: true
      });
      await page
        .getByRole('link', { name: 'Saturday movement', exact: true })
        .click();
      await page
        .getByRole('heading', { name: 'Saturday movement', exact: true })
        .waitFor();
      expect(await page.locator('.catalog-context').textContent()).toContain(
        'Downtown studio'
      );
      await page.getByRole('region',{name:'Record summary'}).waitFor();
      expect(await page.getByRole('region',{name:'Record summary'}).innerText()).toContain('$25.00');
      await page.getByRole('navigation',{name:'Record sections'}).getByRole('link',{name:'Details',exact:true}).click();
      await page.getByRole('heading', {name:'At a glance',exact:true}).waitFor();
      expect(await page.locator('.catalog-priority').textContent()).toContain('25');
      expect(await page.locator('.catalog-priority').textContent()).toContain('Not captured');
      const headings=await page.locator('#workbench h2').allTextContents();
      expect(headings.slice(0,6)).toEqual(['At a glance','Published program details','Still needs confirmation','Dates & schedule','Price & registration','Eligibility & requirements']);
      expect(await page.locator('#workbench').textContent()).toContain('45–60 minutes');
      expect(await page.locator('#workbench').textContent()).toContain('Confirm price before booking.');
      expect(await page.locator('#workbench img').count()).toBe(0);
      expect(await page.locator('.catalog-facts dd').evaluateAll(nodes=>nodes.every(node=>node.scrollHeight<=node.clientHeight+1))).toBe(true);
      const labels=await page.locator('#workbench dt .catalog-field-label > span:first-child').allTextContents();
      for(const [label,priority] of [['Start date','P1 Essential'],['Staff-to-child ratio','P2 Important'],['Captured evidence','P3 Supporting']] as const){
        expect(await page.locator('#workbench dt').filter({hasText:label}).first().locator('.field-priority').innerText()).toMatch(new RegExp(priority,'i'));
      }
      expect(labels).toContain('Staff-to-child ratio');
      expect(labels).toContain('Enrollment deadline');
      expect(await page.locator('.catalog-source-details').isVisible()).toBe(true);

      expect(await page.locator('.catalog-facts').allTextContents()).toEqual(
        expect.arrayContaining([expect.stringContaining('Not captured')])
      );
      expect(await page.locator('#workbench').textContent()).toContain(
        'Empty list'
      );
      await page.reload();
      await page
        .getByRole('heading', { name: 'Saturday movement', exact: true })
        .waitFor();
      await page
        .getByRole('link', { name: 'Edit session', exact: true })
        .click();
      const form = page.locator('.catalog-editor');
      expect(await form.locator('[name="offeringId"]').inputValue()).toBe(
        offering.id
      );
      expect(await form.locator('[name="locationId"]').inputValue()).toBe(
        venue.id
      );
      await form.locator('[name="name"]').fill('Updated Saturday movement');
      await form.locator('[name="reason"]').fill('Corrected session name');
      await form.getByRole('button', { name: 'Save session' }).click();
      await page
        .getByRole('heading', {
          name: 'Updated Saturday movement',
          exact: true
        })
        .waitFor();
      const saved = env.db
        .listCatalogRecords()
        .find((r) => r.id === session.id)!;
      expect(saved.fields.is_perpetual).toBe(false);
      expect(saved.fields.description).toBeNull();
      expect(saved.fields.tag_names).toEqual([]);
      await page
        .getByRole('navigation', { name: 'Record sections' })
        .getByRole('link', { name: 'Effective values', exact: true })
        .click();
      await page
        .getByRole('heading', { name: 'Effective values', exact: true })
        .waitFor();
      const pricingRow = page.getByRole('row').filter({
        has: page.getByRole('cell', { name: 'Pricing P1 Essential', exact: true })
      });
      expect(await pricingRow.textContent()).toContain('25');
      expect(await pricingRow.textContent()).toContain('Inherited from');
      expect(
        await pricingRow
          .getByRole('link', { name: 'Creative movement', exact: true })
          .count()
      ).toBe(1);
      const tagsRow = page.getByRole('row').filter({
        has: page.getByRole('cell', { name: 'Tag names P3 Supporting', exact: true })
      });
      expect(await tagsRow.textContent()).toContain('Empty list');
      expect(await tagsRow.textContent()).toContain('This record');
      expect(
        env.db.listCatalogRecords().find((r) => r.id === session.id)?.fields
          .pricing
      ).toBeUndefined();
      await page.screenshot({
        path: 'data/settings/qa-effective-values.png',
        fullPage: true
      });

      await page
        .getByRole('navigation', { name: 'Record sections' })
        .getByRole('link', { name: 'History', exact: true })
        .click();
      await page
        .getByText('Version 2 · Corrected session name', { exact: true })
        .waitFor();
      expect(await page.getByText('Version 2 · Corrected session name',{exact:true}).evaluate(node=>node.closest('details')!.open)).toBe(true);
      await page
        .getByRole('cell', { name: 'Updated Saturday movement', exact: true })
        .waitFor();
      // Deep links and missing records get focused screens rather than silently opening another provider.
      await page.goto(env.address.origin + '/#catalog/session/missing');
      await page
        .getByRole('heading', { name: 'Record unavailable', exact: true })
        .waitFor();
      // Unrelated offering edits preserve the structured description and sibling fields.
      await page.goto(env.address.origin + '/#catalog/edit/' + offering.id);
      const offeringForm = page.locator('.catalog-editor');
      expect(
        await offeringForm.locator('[name="description"]').inputValue()
      ).toBe('Weekly creative movement.');
      await offeringForm
        .locator('[name="reason"]')
        .fill('Verify description preservation');
      await offeringForm
        .getByRole('button', { name: 'Save offering', exact: true })
        .click();
      await page
        .getByRole('heading', { name: 'Creative movement', exact: true })
        .waitFor();
      expect(
        env.db.listCatalogRecords().find((r) => r.id === offering.id)?.fields
          .description
      ).toEqual({ overview: 'Weekly creative movement.', retained: 'Keep' });
      await page.goto(env.address.origin + '/#catalog/offering/' + offering.id);
      await page
        .getByRole('link', { name: 'Add session', exact: true })
        .click();
      expect(await page.locator('[name="offeringId"]').inputValue()).toBe(
        offering.id
      );
      expect(await page.locator('[name="locationId"]').inputValue()).toBe(
        location.id
      );
      await page.locator('[name="name"]').fill('Unsaved session');
      await Promise.all([
        new Promise<void>((resolve) =>
          page.once('dialog', async (dialog) => {
            await dialog.dismiss();
            resolve();
          })
        ),
        page.getByRole('link', { name: 'Cancel', exact: true }).click()
      ]);
      await page.waitForFunction(() =>
        window.location.hash.startsWith('#catalog/new/session')
      );
      await page
        .getByRole('heading', { name: 'Add session', exact: true })
        .waitFor();
      await Promise.all([
        new Promise<void>((resolve) =>
          page.once('dialog', async (dialog) => {
            await dialog.accept();
            resolve();
          })
        ),
        page.getByRole('link', { name: 'Cancel', exact: true }).click()
      ]);
      await page
        .getByRole('heading', { name: 'Creative movement', exact: true })
        .waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: 'data/settings/qa-offering-mobile.png',
        fullPage: true
      });
      for (const hash of [
        '#catalog',
        '#catalog/provider/' + provider.id,
        '#catalog/provider/' + provider.id + '?tab=offerings',
        '#catalog/session/' + session.id,
        '#catalog/session/' + session.id + '?tab=effective',
        '#catalog/edit/' + session.id
      ]) {
        await page.goto(env.address.origin + '/' + hash);
        await page.locator('#workbench h1').waitFor();
        if (hash.endsWith('?tab=effective'))
          await page
            .getByRole('heading', { name: 'Effective values', exact: true })
            .waitFor();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        ).toBe(true);
      }
      expect(env.calls()).toBe(0);
      expect(env.crawls()).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await env.close();
    }
  },
  60000
);

it.skipIf(!enabled)(
  'paginates and filters the provider directory without mixing archived or unrelated child records',
  async () => {
    const env = await workspaceFixture();
    const browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true
    });
    try {
      for (let n = 0; n < 15; n++)
        env.db.saveCatalogRecord({
          kind: 'provider',
          fields: {
            name: 'Garden ' + String(n).padStart(2, '0'),
            website_url: 'https://garden.example.com'
          },
          onHold: n % 2 === 0,
          discarded: n === 14,
          expectedVersion: null
        });
      const context = await browser.newContext();
      await context.addCookies([
        {
          name: 'scraper_session',
          value: env.cookie.split('=')[1]!,
          url: env.address.origin
        }
      ]);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(env.address.origin + '/#catalog');
      await page.getByText('Page 1 of 2', { exact: true }).waitFor();
      expect(await page.locator('table .catalog-record-link').count()).toBe(12);
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await page.getByText('Page 2 of 2', { exact: true }).waitFor();
      expect(await page.locator('table .catalog-record-link').count()).toBe(2);
      await page.reload();
      await page.getByText('Page 2 of 2', { exact: true }).waitFor();
      await page.getByRole('searchbox').fill('Garden 14');
      await page
        .getByRole('heading', { name: 'No matching records', exact: true })
        .waitFor();
      await page.getByLabel('Status', { exact: true }).selectOption('archived');
      await page
        .getByRole('link', { name: 'Garden 14', exact: true })
        .waitFor();
      await page.getByRole('link', { name: 'Garden 14', exact: true }).click();
      await page
        .getByRole('heading', { name: 'Garden 14', exact: true })
        .waitFor();
      expect(
        await page.locator('.catalog-heading .catalog-status').textContent()
      ).toBe('Archived');
      await page.goBack();
      await page
        .getByRole('heading', { name: 'Providers', exact: true })
        .waitFor();
      expect(await page.getByRole('searchbox').inputValue()).toBe('Garden 14');
      expect(
        await page.getByLabel('Status', { exact: true }).inputValue()
      ).toBe('archived');
      await page.getByRole('searchbox').fill('');
      await page.getByLabel('Status', { exact: true }).selectOption('ready');
      expect(await page.locator('table .catalog-record-link').count()).toBe(7);
      await mkdir('data/settings', { recursive: true });
      await page.screenshot({
        path: 'data/settings/qa-provider-directory.png',
        fullPage: true
      });
      expect(env.calls()).toBe(0);
      expect(env.crawls()).toBe(0);
    } finally {
      await browser.close();
      await env.close();
    }
  },
  30000
);
