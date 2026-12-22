import { extractRecord } from '../../../packages/extraction/src/index.js';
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
        .getByRole('heading', { name: 'Home', exact: true })
        .waitFor();
      const nav = async (name: string) => {
        const chooser=page.getByRole('combobox',{name:'Workspace screen',exact:true});
        if(await chooser.isVisible())await chooser.selectOption({label:name});
        else {
          const target=page.locator('#workspace-nav').getByRole('link',{name,exact:true});
          if(!await target.isVisible())await page.locator('#workspace-nav summary').click();
          await target.click();
        }
        await page
          .getByRole('heading', {
            name:
              name === 'Settings'
                ? 'Settings'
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
      await page.getByRole('link',{name:'Enter records manually'}).click();
      let f = page.locator('.work-form');
      await f.locator('[name="website"]').waitFor();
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
      await nav('Website scans');
      await page
        .getByText('Import saved HTML (optional)', { exact: true })
        .click();
      f = page.locator('.manual-source-form');
      await f.locator('[name="url"]').fill('https://example.com/camp');
      await f
        .locator('[name="html"]')
        .fill(
          '<h1>Cedar Camp</h1><p>&lt;img src=x onerror=alert(1)&gt;</p><script>window.__sourceExecuted=true</script>'
        );
      await f.getByRole('button', { name: 'Save source' }).click();
      await page.getByRole('cell', { name: 'Manual HTML' }).waitFor();
      await page.getByRole('button', { name: 'Preview', exact: true }).click();
      await page
        .locator('.json-preview')
        .filter({ hasText: 'Cedar Camp' })
        .waitFor();
      await nav('AI templates');
      await page
        .getByRole('button', { name: 'New template', exact: true })
        .click();
      f = page.locator('.work-form');
      await f.locator('[name="name"]').fill('Venue name');
      await f.locator('[name="targetKind"]').selectOption('location');
      await f.locator('[name="targetPath"]').selectOption('name');
      await f.getByRole('button', { name: 'Save template' }).click();
      await page
        .getByRole('cell', { name: 'Venue name', exact: true })
        .waitFor();
      await nav('AI tasks');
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
      await page
        .getByRole('heading', {
          name: 'Compare with current approval',
          exact: true
        })
        .waitFor();
      await page
        .locator('.review-fact summary')
        .filter({ hasText: 'name · observed' })
        .click();
      expect(await page.locator('.review-quote').textContent()).toBe(
        'Cedar Camp'
      );
      await page
        .getByRole('button', {
          name: 'Read captured source for name (1)',
          exact: true
        })
        .click();
      await page
        .getByRole('heading', { name: 'Captured source context', exact: true })
        .waitFor();
      expect(
        await page.locator('.review-source-context mark').textContent()
      ).toBe('Cedar Camp');
      expect(await page.locator('.review-source-reader img').count()).toBe(0);
      expect(
        await page.locator('.review-source-context').textContent()
      ).toContain('<img src=x onerror=alert(1)>');
      expect(
        await page.evaluate(() => Object.hasOwn(window, '__sourceExecuted'))
      ).toBe(false);
      expect(env.calls()).toBe(1);
      expect(env.crawls()).toBe(0);
      await page.screenshot({
        path: 'data/settings/qa-review-evidence.png',
        fullPage: true
      });
      await page.setViewportSize({ width: 390, height: 844 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
      await page.setViewportSize({ width: 1440, height: 1050 });
      expect(
        await page
          .getByText('Queued target: location · Venue · catalog version 1', {
            exact: true
          })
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
        'Home',
        'Catalog',
        'Website scans',
        'AI templates',
        'AI tasks',
        'Review & exports',
        'Data rules',
        'Settings'
      ]) {
        await nav(name);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          )
        ).toBe(true);
      }
      await nav('Home');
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
          name: 'Scan a website',
          exact: true
        })
        .waitFor();
      expect(await page.locator('.manual-source-form').count()).toBe(0);
      await page.getByText('Reading options',{exact:true}).click();
      expect(
        await page
          .getByRole('checkbox', {
            name: 'Read pages that load after opening'
          })
          .isEnabled()
      ).toBe(false);
      await page
        .getByLabel('Provider website URL', { exact: true })
        .fill('cedar.example');
      await page
        .getByRole('button', { name: 'Start scan', exact: true })
        .click();
      await page
        .getByRole('heading', {
          name: 'Discovered booking portals',
          exact: true
        })
        .waitFor();
      await page
        .getByRole('cell', { name: 'Page saved', exact: true })
        .waitFor({ timeout: 15000 });
      await page
        .getByText(/^1 page needs extra browser support\./)
        .waitFor();
      expect(env.db.listProviders()).toHaveLength(1);
      expect(env.db.listPages(env.db.listProviders()[0]!.id)).toHaveLength(2);
      await page.getByRole('cell',{name:/No programs found · Checked/}).waitFor();
      await page.getByText('Done. No programs or dates were found.',{exact:true}).waitFor();
      await page.getByText('2 saved pages read · 0 locations · 0 offerings · 0 sessions',{exact:true}).waitFor();
      await page.goto(env.address.origin+'/#overview');
      const card=page.locator('.provider-card').filter({hasText:'cedar.example'});
      await card.getByText('No programs found',{exact:true}).waitFor();
      expect(await card.getByText('The pages were read, but no programs or dates were recognised.',{exact:false}).isVisible()).toBe(true);
      expect(await card.getByRole('button',{name:'Scan again',exact:true}).isVisible()).toBe(true);
      await card.getByRole('button',{name:'Scan details'}).click();
      await page.getByRole('heading',{name:'Scan history'}).waitFor();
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

it.skipIf(!enabled)(
  'explains QA blockers and permits rejection while preventing approval of unresolved facts',
  async () => {
    const env = await workspaceFixture();
    const browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true
    });
    try {
      const provider = env.db.saveCatalogRecord({
        kind: 'provider',
        fields: { name: 'QA provider', website_url: 'https://example.com' },
        expectedVersion: null
      });
      const location = env.db.saveCatalogRecord({
        kind: 'location',
        providerId: provider.id,
        fields: { name: 'Unresolved venue' },
        expectedVersion: null
      });
      const source = (
        await env.call('sources', 'POST', {
          providerId: provider.id,
          url: 'https://example.com/camp',
          html: '<p>Unpublished venue</p>'
        })
      ).data;
      const draft = await extractRecord(
        {
          providerId: provider.id,
          recordKey: location.id,
          schema: {
            type: 'object',
            properties: { name: { type: 'string' } },
            required: ['name'],
            additionalProperties: false
          },
          rules: [],
          sources: [
            {
              pageVersionId: source.id,
              sourceUrl: 'https://example.com/camp',
              text: 'Unpublished venue'
            }
          ]
        },
        { id: 'fixture', extract: async () => [] }
      );
      env.db.saveExtractionRevision(draft.snapshot);
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 }
      });
      await context.addCookies([
        {
          name: 'scraper_session',
          value: env.cookie.split('=')[1]!,
          url: env.address.origin
        }
      ]);
      const page = await context.newPage();
      await page.goto(env.address.origin + '/#review');
      await page.getByRole('button', { name: 'Review', exact: true }).click();
      await page
        .getByRole('heading', { name: 'Field evidence', exact: true })
        .waitFor();
      await page.locator('.review-fact summary').click();
      expect(
        await page
          .getByText('No fact returned for this field.', { exact: true })
          .count()
      ).toBe(1);
      expect(
        await page
          .getByText('No accepted source quotation for this field.', {
            exact: true
          })
          .count()
      ).toBe(1);
      const form = page.locator('.work-form');
      expect(await form.locator('[name="decision"]').inputValue()).toBe(
        'reject'
      );
      expect(
        await form
          .locator('option[value="approve"]')
          .evaluate((option) => (option as HTMLOptionElement).disabled)
      ).toBe(true);
      expect(
        (
          await env.call('reviews', 'POST', {
            providerId: provider.id,
            revisionId: draft.revisionId,
            decision: 'approve',
            reviewer: 'Ahmed',
            reason: 'Cannot pass',
            expectedApprovedRevision: null,
            allowInferred: false
          })
        ).status
      ).toBe(400);
      await form.locator('[name="reviewer"]').fill('Ahmed');
      await form
        .locator('[name="reason"]')
        .fill('Source does not identify the venue');
      await form
        .getByRole('button', { name: 'Record decision', exact: true })
        .click();
      await page.waitForFunction(
        () =>
          document.querySelector('#feedback')?.textContent ===
          'Review decision recorded.'
      );
      expect(
        env.db.listExtractionReviews(provider.id, location.id)[0]?.decision
      ).toBe('reject');
      expect(
        JSON.parse(env.db.exportApprovedRecords(provider.id).json).records
      ).toEqual([]);
      expect(env.calls()).toBe(0);
      expect(env.crawls()).toBe(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
    } finally {
      await browser.close();
      await env.close();
    }
  },
  30000
);
it.skipIf(!enabled)('shows crawl start/end times, a live active clock and explicit robots failures on desktop and mobile',async()=>{
 let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);
 const env=await workspaceFixture(async url=>{if(url.endsWith('/robots.txt'))return new Response('User-agent: *\nAllow: /');await gate;return new Response('<h1>Summer programs</h1>',{headers:{'content-type':'text/html'}});});
 const browser=await chromium.launch({headless:true,chromiumSandbox:true});
 try{
 const p=env.db.saveCatalogRecord({kind:'provider',fields:{name:'Summer timing',website_url:'https://example.com'},expectedVersion:null});const now=Date.now();
 const {createConfigurationSnapshot}=await import('../../../packages/configuration/src/index.js');const hash=env.db.saveConfiguration(createConfigurationSnapshot({timingFixture:true}));
 for(let n=0;n<2;n++){const id='failed-timing-'+n,start=now-60000-n*30000;env.db.createRun({id,providerId:p.id,configurationHash:hash});env.db.registerWorkspaceRun(id,start);env.db.enqueueJob({id:'page-timing-'+n,runId:id,providerId:p.id,url:'https://example.com/npssummer',maxAttempts:1,now:start});env.db.setWorkspaceRunState(id,'running',start);const lease=env.db.claimJob(start,10000,id)!;env.db.finishJob('page-timing-'+n,String(lease.lease_token),start+2000,false,0,'robots_disallowed');env.db.setWorkspaceRunState(id,'failed',start+2000);}
 const fresh=(await env.call('runs','POST',{providerId:p.id,seedUrl:'https://example.com/current',maxPages:1,maxDepth:0,consent:true})).data;await env.call('run/control','POST',{providerId:p.id,id:fresh.id,action:'start',consent:true});
 const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Karachi'});await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);const page=await context.newPage();page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(env.address.origin+'/#sources');await page.getByRole('columnheader',{name:'Started / ended',exact:true}).waitFor();
 expect(await page.locator('.crawl-start-form [name=pages]').inputValue()).toBe('500');expect(await page.locator('.crawl-start-form [name=pages]').getAttribute('max')).toBe('1000');
 expect(await page.getByText('Blocked by the website',{exact:true}).count()).toBe(2);expect(await page.locator('.crawl-timestamp time').count()).toBe(5);expect(await page.getByText('Times shown in Asia/Karachi. Duration counts only time spent reading pages.',{exact:true}).isVisible()).toBe(true);
 const clock=page.locator('[data-crawl-elapsed]');const before=await clock.innerText();await page.waitForTimeout(2100);expect(await clock.innerText()).not.toBe(before);
 await page.getByRole('row').filter({hasText:'Blocked by the website'}).first().getByRole('button',{name:'Details',exact:true}).click();await page.getByRole('heading',{name:'Scan details',exact:true}).waitFor();expect(await page.locator('.crawl-run-facts').innerText()).toContain('2s');expect(await page.locator('.crawl-run-facts time').count()).toBe(3);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);release();for(let n=0;n<100;n++){if(env.db.getWorkspaceRunState(fresh.id)==='completed')break;await new Promise(r=>setTimeout(r,20));}expect(env.db.getWorkspaceRunState(fresh.id)).toBe('completed');expect(errors).toEqual([]);
 }finally{release();await browser.close();await env.close();}
},30000);

it.skipIf(!enabled)('takes a name and website through to priced, checked drafts without manual extraction',async()=>{
  const graph=[
    {'@type':'Place','@id':'#venue',name:'Orchard studio'},
    {'@type':'Course','@id':'#camp',name:'Drawing camp',location:{'@id':'#venue'},typicalAgeRange:'6-9',
      offers:{url:'/register',price:125,priceCurrency:'USD'}},
    {'@type':'Event',name:'Drawing day',isPartOf:{'@id':'#camp'},startDate:'2099-06-22T09:00:00',
      endDate:'2099-06-22T12:00:00',offers:{price:105,priceCurrency:'USD',availability:'https://schema.org/SoldOut'}}
  ];
  const env=await workspaceFixture(async url=>url.endsWith('/robots.txt')?
    new Response('User-agent: *\nAllow: /'):
    new Response('<html><script type="application/ld+json">'+JSON.stringify({'@graph':graph})+'</script></html>',
      {headers:{'content-type':'text/html'}}));
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});
  try{
    const context=await browser.newContext();
    await context.addCookies([{name:'scraper_session',value:env.cookie.split('=')[1]!,url:env.address.origin}]);
    const page=await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(env.address.origin+'/#overview');
    await page.getByLabel('Website address',{exact:true}).fill('orchard.example');
    await page.getByText('Add a name (optional)',{exact:true}).click();
    await page.getByLabel('Provider name',{exact:true}).fill('My Orchard');
    await page.getByRole('button',{name:'Scan website',exact:true}).click();
    // The home screen follows the scan on its own through to a ready result.
    const card=page.locator('.provider-card').filter({hasText:'My Orchard'});
    await card.getByText('Ready',{exact:true}).waitFor();
    expect(await card.locator('.provider-facts').innerText()).toMatch(/Locations\s*1\s*Programs\s*1\s*Sessions\s*1/);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.goto(env.address.origin+'/#sources');
    await page.getByRole('button',{name:'View quality results'}).waitFor();
    expect(await page.getByRole('button',{name:'Start scan',exact:true}).isVisible()).toBe(false);
    await page.getByText('Scan again or enter a different website').click();
    expect(await page.getByRole('button',{name:'Start scan',exact:true}).isVisible()).toBe(true);
    const [owner]=env.db.listProviders();
    expect(owner?.name).toBe('My Orchard');
    const waitForZip=page.waitForEvent('download');
    await page.getByRole('button',{name:'Download review ZIP'}).click();
    const zip=await waitForZip;
    expect(zip.suggestedFilename()).toBe('My-Orchard-review.zip');
    expect(await zip.failure()).toBeNull();
    const records=env.db.listCatalogRecords(owner!.id);
    expect(records).toHaveLength(4);
    expect(records.every(r=>r.onHold)).toBe(true);
    expect(records.find(r=>r.kind==='offering')?.fields).toMatchObject({
      age_range:{minMonths:72,maxMonths:108},booking_url:'https://orchard.example/register',pricing:{baseCost:105}});
    expect(records.find(r=>r.kind==='session')?.fields).toMatchObject({
      pricing:{baseCost:105,currency:'USD'},availability:{status:'SOLD_OUT'}});
    expect(env.calls()).toBe(0);
    await page.getByRole('button',{name:'View quality results'}).click();
    await page.getByRole('heading',{name:'Quality results'}).waitFor();
    await page.locator('.more-screens summary').click();
    await page.getByRole('link',{name:'Data rules'}).click();
    await page.getByRole('heading',{name:'Field guide'}).waitFor();
  }finally{await browser.close();await env.close();}
},25000);
