import { expect, it } from 'vitest';
import { chromium } from 'playwright';
import { workspaceFixture } from './workspace-fixture.js';
import { rulesWorkbook } from './rule-import-fixture.js';
const enabled = process.env.RUN_SETTINGS_BROWSER_TESTS === '1';

it.skipIf(!enabled)('makes rules from an uploaded workbook, shows the draft and saves it as a template', async () => {
  const env = await workspaceFixture();
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    env.db.saveProviderProfile({ id: 'fixture-api', kind: 'api', provider: 'openai', model: 'fixture-model', enabled: true, credentialEnv: 'TEST_KEY' }, null);
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: 'scraper_session', value: env.cookie.split('=')[1]!, url: env.address.origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const prompts: string[] = [];
    page.on('dialog', (d) => { prompts.push(d.message()); void d.accept(); });
    await page.goto(env.address.origin + '/#recipes');
    await page.getByRole('heading', { name: 'Make rules from a file', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Make rules', exact: true }).click();
    await page.getByText('Choose a rules file first.').waitFor();
    expect(env.calls()).toBe(0);
    await page.getByLabel('Rules file', { exact: true }).setInputFiles({ name: 'camp rules.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: rulesWorkbook() });
    await page.getByRole('button', { name: 'Make rules', exact: true }).click();
    await page.getByRole('heading', { name: 'Check the drafted template', exact: true }).waitFor();
    expect(prompts).toEqual(['The text of “camp rules.xlsx” will be sent to fixture-api to draft the rules. This uses your AI account. Continue?']);
    expect(env.calls()).toBe(1);
    await page.getByText('1 rule drafted. Check them below, then press Save template.').waitFor();
    const form = page.locator('.work-form').filter({ has: page.locator('.recipe-fields') });
    expect(await form.locator('[name="name"]').inputValue()).toBe('Imported rules');
    expect(await form.locator('[name="field"]').inputValue()).toBe('parking');
    expect(await form.locator('[name="instruction"]').inputValue()).toBe('Say where parents can park.');
    expect(await form.locator('[name="required"]').isChecked()).toBe(true);
    expect(env.db.listProviders()).toEqual([]);
    await form.getByRole('button', { name: 'Save template' }).click();
    await page.getByRole('cell', { name: 'Imported rules', exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await env.close();
  }
}, 30000);
