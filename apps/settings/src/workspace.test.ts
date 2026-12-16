import type { CollectionBrowserRuntime } from './browser-runtime.js';
import { createStaticRun } from './collection.js';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';
it('runs the authenticated source → extraction → review → catalog/export workflow without live services', async () => {
  const env = await workspaceFixture();
  try {
    expect(
      (await fetch(env.address.origin + '/api/workspace/state')).status
    ).toBe(401);
    const p = (
      await env.call('catalog', 'POST', {
        kind: 'provider',
        fields: { name: 'Cedar programs', website_url: 'https://example.com' },
        expectedVersion: null
      })
    ).data;
    const l = (
      await env.call('catalog', 'POST', {
        kind: 'location',
        providerId: p.id,
        fields: { name: 'Original venue' },
        expectedVersion: null
      })
    ).data;
    const providerId = p.id;
    expect(
      (
        await env.call('sources', 'POST', {
          providerId,
          url: 'https://elsewhere.example/page',
          html: '<h1>Cedar Camp</h1>'
        })
      ).status
    ).toBe(400);
    const source = await env.call('sources', 'POST', {
      providerId,
      url: 'https://example.com/camp',
      html: '<h1>Cedar Camp</h1><script>untrusted()</script>'
    });
    expect(source.status).toBe(201);
    const preview = await env.call(
      'source?providerId=' + providerId + '&id=' + source.data.id
    );
    expect(preview.data.text).toContain('Cedar Camp');
    expect(preview.data.text).not.toContain('untrusted()');
    const recipe = (
      await env.call('recipes', 'PUT', {
        expectedHash: null,
        recipe: {
          name: 'Name',
          schema: {
            type: 'object',
            properties: { name: { type: 'string' } },
            required: ['name'],
            additionalProperties: false
          },
          rules: [
            {
              id: 'name',
              fieldPath: 'name',
              instruction: 'Use a source quote.',
              mandatory: true,
              allowInference: false
            }
          ],
          context: { entries: [], maxCharacters: 0 }
        }
      })
    ).data;
    env.db.saveProviderProfile(
      {
        id: 'fixture',
        kind: 'api',
        provider: 'openai',
        model: 'fixture-model',
        enabled: true,
        credentialEnv: 'TEST_KEY'
      },
      null
    );
    const job = await env.call('extractions', 'POST', {
      providerId,
      profileId: 'fixture',
      recipeId: recipe.id,
      pageIds: [source.data.id],
      recordKey: l.id
    });
    expect(job.status).toBe(201);
    expect(env.calls()).toBe(0);
    const control = {
      providerId,
      id: job.data.id,
      profileId: 'fixture',
      action: 'start'
    };
    expect((await env.call('extraction/control', 'POST', control)).status).toBe(
      400
    );
    expect(env.calls()).toBe(0);
    expect(
      (
        await env.call('extraction/control', 'POST', {
          ...control,
          consent: true
        })
      ).status
    ).toBe(202);
    let revisionId = '';
    for (let n = 0; n < 100; n++) {
      const stored = env.db.getExtractionJob(providerId, job.data.id);
      if (stored?.resultRevisionId) {
        revisionId = stored.resultRevisionId;
        break;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(revisionId).toMatch(/^[a-f0-9]{64}$/);
    expect(env.calls()).toBe(1);
    const state = (await env.call('state?providerId=' + providerId)).data;
    expect(state.sources[0].sourceKind).toBe('manual_upload');
    expect(state.sources[0].classification).toBe('static');
    expect(state.drafts[0].document).toBeUndefined();
    expect(state.drafts[0].status).toBe('validated');
    const draft = (
      await env.call('draft?providerId=' + providerId + '&id=' + revisionId)
    ).data;
    expect(draft.document.data).toEqual({ name: 'Cedar Camp' });
    expect(
      JSON.parse(
        (await env.call('export?providerId=' + providerId + '&kind=approved'))
          .data.json
      ).records
    ).toHaveLength(0);
    expect(
      (
        await env.call('catalog/apply', 'POST', {
          providerId,
          recordId: l.id,
          revisionId,
          expectedVersion: 1
        })
      ).status
    ).toBe(400);
    const decision = {
      providerId,
      revisionId,
      decision: 'approve',
      reviewer: 'Fixture reviewer',
      reason: 'Verified quote',
      expectedApprovedRevision: null,
      allowInferred: false
    };
    expect((await env.call('reviews', 'POST', decision)).status).toBe(200);
    expect((await env.call('reviews', 'POST', decision)).status).toBe(409);
    const applied = await env.call('catalog/apply', 'POST', {
      providerId,
      recordId: l.id,
      revisionId,
      expectedVersion: 1
    });
    expect(applied.status).toBe(200);
    expect(applied.data.fields.name).toBe('Cedar Camp');
    expect(applied.data.onHold).toBe(true);
    expect(
      JSON.parse(
        (await env.call('export?providerId=' + providerId + '&kind=approved'))
          .data.json
      ).records
    ).toHaveLength(1);
    const exported = JSON.parse(
      (await env.call('export?providerId=' + providerId + '&kind=catalog')).data
        .json
    );
    expect(exported.provider.locations[0].name).toBe('Cedar Camp');
    // A scoped cancellation cannot publish into the cancelled job or consume another job.
    const cancelled = (
      await env.call('extractions', 'POST', {
        providerId,
        profileId: 'fixture',
        recipeId: recipe.id,
        pageIds: [source.data.id],
        recordKey: l.id
      })
    ).data;
    expect(env.db.nextExtractionGeneration(providerId, l.id)).toBe(3);
    const lease = env.db.claimExtractionJob(
      env.db.listProviderProfiles()[0]!.adapterId,
      Date.now(),
      60000,
      cancelled.id
    )!;
    await env.call('extraction/control', 'POST', {
      providerId,
      id: cancelled.id,
      action: 'cancel'
    });
    expect(
      env.db.failExtractionJob(
        cancelled.id,
        lease.leaseToken!,
        Date.now(),
        0,
        'extraction_failed'
      )
    ).toBe(false);
    expect(
      (
        await env.call('extraction/control', 'POST', {
          providerId,
          id: cancelled.id,
          profileId: 'fixture',
          action: 'start',
          consent: true
        })
      ).status
    ).toBe(400);
  } finally {
    await env.close();
  }
});
it('creates paused bounded crawls, requires consent and retains local access protections', async () => {
  const env = await workspaceFixture();
  try {
    const p = env.db.saveCatalogRecord({
      kind: 'provider',
      fields: { name: 'Cedar', website_url: 'https://example.com' },
      expectedVersion: null
    });
    const body = {
      providerId: p.id,
      seedUrl: 'https://example.com/camp',
      maxPages: 1,
      maxDepth: 0,
      consent: true
    };
    const run = (await env.call('runs', 'POST', body)).data;
    expect(env.crawls()).toBe(0);
    expect(env.db.listWorkspaceRuns(p.id)[0]?.state).toBe('paused');
    expect(
      (
        await env.call('run/control', 'POST', {
          providerId: p.id,
          id: run.id,
          action: 'start'
        })
      ).status
    ).toBe(400);
    expect(
      (
        await env.call('run/control', 'POST', {
          providerId: p.id,
          id: run.id,
          action: 'start',
          consent: true
        })
      ).status
    ).toBe(202);
    for (let n = 0; n < 100; n++) {
      if (env.db.listWorkspaceRuns(p.id)[0]?.state === 'completed') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(env.db.listWorkspaceRuns(p.id)[0]?.state).toBe('completed');
    expect(env.crawls()).toBe(2);
    const cross = await fetch(env.address.origin + '/api/workspace/catalog', {
      method: 'POST',
      headers: {
        cookie: env.cookie,
        origin: 'https://untrusted.example',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ id: randomUUID() })
    });
    expect(cross.status).toBe(403);
  } finally {
    await env.close();
  }
});
it('collects from a URL alone and follows linked portal tenants within a shared page budget', async () => {
  const visited: string[] = [];
  const env = await workspaceFixture(async (url) => {
    visited.push(url);
    if (url.endsWith('/robots.txt'))
      return new Response('User-agent: *\nAllow: /');
    const html =
      url === 'https://cedar.example/'
        ? '<h1>Cedar</h1><a href="/about">About</a><a href="https://app.iclasspro.com/portal/cedar/classes">Register</a><a href="https://advertising.example/ad">Advertising</a>'
        : url === 'https://app.iclasspro.com/portal/cedar/classes'
          ? '<div id="root"></div><script src="/app.js"></script><a href="/portal/cedar/camps">Camps</a><a href="/portal/other/classes">Other tenant</a><a href="/portal/cedar/login">Login</a>'
          : '<h1>Public camp page</h1>';
    return new Response(html, { headers: { 'content-type': 'text/html' } });
  });
  try {
    expect(
      (
        await env.call('collect', 'POST', {
          url: 'cedar.example',
          consent: false
        })
      ).status
    ).toBe(400);
    expect(env.crawls()).toBe(0);
    const response = await env.call('collect', 'POST', {
      url: 'cedar.example',
      maxPages: 4,
      consent: true
    });
    expect(response.status).toBe(202);
    const { providerId, id } = response.data;
    // Collection can finish before its automatic catalog stage; wait for both
    // before asserting that a second crawl may start for the same provider.
    let state;
    for (let n = 0; n < 300; n++) {
      state = (await env.call('state?providerId=' + providerId)).data;
      if (['completed', 'failed'].includes(env.db.getWorkspaceRunState(id)) && !state.runs[0]?.active)
        break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(state.runs[0].active).toBe(false);
    expect(state.automaticCatalog.state).toBe('needs_configuration');
    expect(env.db.getWorkspaceRunState(id)).toBe('completed');
    expect(env.db.listProviders()).toHaveLength(1);
    expect(env.db.listCatalogRecords(providerId)[0]?.onHold).toBe(true);
    expect(state.sources).toHaveLength(4);
    expect(state.runs).toHaveLength(1);
    expect(state.runs[0].done).toBe(4);
    expect(state.runs[0].total).toBe(4);
    expect(state.portals).toHaveLength(1);
    expect(state.portals[0].vendor).toBe('iClassPro');
    expect(state.portals[0].status).toBe('needs_browser');
    expect(
      state.sources.some(
        (s: { classification: string }) =>
          s.classification === 'dynamic_candidate'
      )
    ).toBe(true);
    expect(state.runs[0].needsBrowser).toBe(1);
    expect(state.portals[0].sourcePageId).toBeTruthy();
    expect(visited).toContain('https://app.iclasspro.com/robots.txt');
    expect(visited).toContain('https://app.iclasspro.com/portal/cedar/camps');
    expect(
      visited.some(
        (url) =>
          url.includes('/other/') ||
          url.includes('/login') ||
          url.includes('advertising.example')
      )
    ).toBe(false);
    expect(env.calls()).toBe(0);
    const again = await env.call('collect', 'POST', {
      url: 'https://cedar.example/about',
      maxPages: 1,
      consent: true
    });
    expect(again.status).toBe(202);
    expect(again.data.providerId).toBe(providerId);
    expect(env.db.listProviders()).toHaveLength(1);
  } finally {
    await env.close();
  }
}, 15000);
it('cancels portal work with its parent crawl and prevents late publication', async () => {
  let entered = false;
  const env = await workspaceFixture(async (url, init) => {
    if (url.endsWith('/robots.txt'))
      return new Response('User-agent: *\nAllow: /');
    if (url === 'https://cedar.example/')
      return new Response(
        '<a href="https://app.iclasspro.com/portal/cedar/classes">Register</a>'
      );
    entered = true;
    await new Promise((_, reject) => {
      if (init.signal?.aborted) reject(new Error('cancelled'));
      else
        init.signal?.addEventListener(
          'abort',
          () => reject(new Error('cancelled')),
          { once: true }
        );
    });
    throw new Error('unreachable');
  });
  try {
    const response = await env.call('collect', 'POST', {
      url: 'cedar.example',
      consent: true
    });
    const { providerId, id } = response.data;
    for (let n = 0; n < 100 && !entered; n++)
      await new Promise((r) => setTimeout(r, 10));
    expect(entered).toBe(true);
    const portal = env.db.listPortals(providerId)[0]!;
    await env.call('run/control', 'POST', { providerId, id, action: 'cancel' });
    await new Promise((r) => setTimeout(r, 30));
    expect(env.db.getWorkspaceRunState(id)).toBe('cancelled');
    expect(env.db.getWorkspaceRunState(String(portal.id))).toBe('cancelled');
    expect(env.db.latestCatalogExtraction(providerId)).toBeNull();
    expect(env.db.listPages(providerId)).toHaveLength(1);
    expect(env.calls()).toBe(0);
  } finally {
    await env.close();
  }
});

it('handles provider www redirects while refusing redirects beyond the declared website scope', async () => {
  const visited: string[] = [];
  const env = await workspaceFixture(async (url) => {
    visited.push(url);
    if (url.endsWith('/robots.txt'))
      return new Response('User-agent: *\nAllow: /');
    if (url === 'https://cedar.example/')
      return new Response(null, {
        status: 301,
        headers: { location: 'https://www.cedar.example/' }
      });
    if (url === 'https://www.cedar.example/')
      return new Response('<h1>Cedar</h1>');
    return new Response(null, {
      status: 302,
      headers: { location: 'https://127.0.0.1/private' }
    });
  });
  try {
    const first = (
      await env.call('collect', 'POST', {
        url: 'cedar.example',
        maxPages: 1,
        consent: true
      })
    ).data;
    for (
      let n = 0;
      n < 100 && env.db.getWorkspaceRunState(first.id) === 'running';
      n++
    )
      await new Promise((r) => setTimeout(r, 20));
    expect(env.db.getWorkspaceRunState(first.id)).toBe('completed');
    // Collection finishes before its automatic catalog/quality stages; wait for the whole workflow.
    let workflow:any;
    for(let n=0;n<100;n++){
      workflow=(await env.call('state?providerId='+first.providerId)).data;
      if(!workflow.runs.some((r:any)=>r.active)&&!workflow.automaticCatalogActive)break;
      await new Promise(r=>setTimeout(r,20));
    }
    expect(workflow.runs.some((r:any)=>r.active)).toBe(false);
    expect(workflow.automaticCatalogActive).toBe(false);
    expect(env.db.listPages(first.providerId)[0]?.finalUrl).toBe(
      'https://www.cedar.example/'
    );
    const second = (
      await env.call('collect', 'POST', {
        url: 'https://www.cedar.example/redirect',
        maxPages: 1,
        consent: true
      })
    ).data;
    expect(second.providerId).toBe(first.providerId);
    for (
      let n = 0;
      n < 200 && env.db.getWorkspaceRunState(second.id) === 'running';
      n++
    )
      await new Promise((r) => setTimeout(r, 20));
    expect(env.db.getWorkspaceRunState(second.id)).toBe('failed');
    expect(visited.some((url) => url.includes('127.0.0.1'))).toBe(false);
  } finally {
    await env.close();
  }
}, 10000);

const fixtureBrowserPolicy = {
  timeoutMs: 2000,
  maxBytes: 100000,
  expectedSha256: 'a'.repeat(64),
  runtimeIdentity: 'b'.repeat(64),
  keepRawOnFailure: true as const
};
it('keeps JavaScript collection unavailable until a browser runtime is configured', async () => {
  const env = await workspaceFixture();
  try {
    const response = await env.call('collect', 'POST', {
      url: 'cedar.example',
      consent: true,
      renderJavascript: true
    });
    expect(response.status).toBe(400);
    expect(response.data.error).toBe('renderer_not_configured');
    expect(env.db.listProviders()).toHaveLength(0);
    expect(env.crawls()).toBe(0);
    expect((await env.call('state')).data.browser.configured).toBe(false);
  } finally {
    await env.close();
  }
});
it('binds rendering to the crawl policy, preserves raw/rendered snapshots and discovers portals from rendered HTML', async () => {
  const requests: string[] = [];
  let renderCalls = 0;
  const runtime: CollectionBrowserRuntime = {
    policy: { ...fixtureBrowserPolicy },
    createRenderer: (transport) => ({
      render: async (url, options) => {
        renderCalls++;
        await transport(new URL('/assets/app.js', url).href, {
          method: 'GET',
          redirect: 'manual',
          signal: options.signal,
          renderResourceType: 'script'
        });
        if (url.includes('iclasspro')) {
          await expect(
            Promise.resolve().then(() =>
              transport('https://app.iclasspro.com/portal/other/classes', {
                method: 'GET',
                redirect: 'manual',
                renderResourceType: 'script'
              })
            )
          ).rejects.toThrow('Outside linked portal tenant');
          return { url, html: '<h1>Public portal camp listing</h1>' };
        }
        return {
          url,
          html: '<h1>Camp listings</h1><a href="/camps">Camps</a><a href="https://app.iclasspro.com/portal/cedar/classes">Register</a>'
        };
      }
    })
  };
  const env = await workspaceFixture(async (url) => {
    requests.push(url);
    if (url.endsWith('/robots.txt'))
      return new Response('User-agent: *\nAllow: /');
    if (url.endsWith('.js')) return new Response('/* fixture script */');
    return new Response(
      url.endsWith('/camps')
        ? '<h1>Camp dates and prices</h1>'
        : '<div id="root"></div><script src="/assets/app.js"></script>'
    );
  }, runtime);
  try {
    const response = await env.call('collect', 'POST', {
      url: 'cedar.example',
      maxPages: 3,
      consent: true,
      renderJavascript: true
    });
    expect(response.status).toBe(202);
    const { id, providerId } = response.data;
    for (
      let n = 0;
      n < 300 && env.db.getWorkspaceRunState(id) === 'running';
      n++
    )
      await new Promise((r) => setTimeout(r, 20));
    expect(env.db.getWorkspaceRunState(id)).toBe('completed');
    expect(renderCalls).toBe(2);
    const state = (await env.call('state?providerId=' + providerId)).data;
    expect(state.sources).toHaveLength(3);
    expect(state.portals[0].status).toBe('collected');
    expect(state.runs[0].needsBrowser).toBe(0);
    expect(state.browser.configured).toBe(true);
    const policy = JSON.parse(String(env.db.getRun(id)!.json));
    expect(policy.browser.runtimeIdentity).toBe(runtime.policy.runtimeIdentity);
    expect(policy.leaseMs).toBeGreaterThan(
      policy.http.timeoutMs + policy.browser.timeoutMs
    );
    const page = env.db.latestPage(providerId, 'https://cedar.example/');
    expect(page?.raw_hash).not.toBe(page?.rendered_hash);
    expect(page?.hash).toBe(page?.rendered_hash);
    expect(requests.some((url) => url.includes('/other/'))).toBe(false);
    expect(env.calls()).toBe(0);
    // Crawl completion precedes extraction. Wait for the provider lock to clear.
    await expect.poll(async () => {
      const current = (await env.call('state?providerId=' + providerId)).data;
      return current.runs.find((row:{id:string})=>row.id===id)?.active;
    }, {timeout:5000}).toBe(false);
    // Runtime changes cannot silently alter a paused run's immutable browser policy.
    const paused = createStaticRun(env.db, {
      providerId,
      url: 'https://cedar.example/',
      maxPages: 1,
      maxDepth: 0,
      browser: { ...runtime.policy }
    });
    env.db.registerCollection(paused, 1, 0);
    runtime.policy.runtimeIdentity = 'c'.repeat(64);
    const start = await env.call('run/control', 'POST', {
      providerId,
      id: paused,
      action: 'start',
      consent: true
    });
    expect(start.status).toBe(400);
    expect(start.data.error).toBe('renderer_changed');
    expect(env.db.getWorkspaceRunState(paused)).toBe('paused');
  } finally {
    await env.close();
  }
}, 15000);
it('retains raw HTML and its rendering-needed classification when the isolated browser cannot launch', async () => {
  const runtime: CollectionBrowserRuntime = {
    policy: { ...fixtureBrowserPolicy },
    createRenderer: () => ({
      render: async () => {
        throw new Error('fixture runtime unavailable');
      }
    })
  };
  const env = await workspaceFixture(
    async (url) =>
      url.endsWith('/robots.txt')
        ? new Response('User-agent: *\nAllow: /')
        : new Response('<div id="root"></div><script src="/app.js"></script>'),
    runtime
  );
  try {
    const response = await env.call('collect', 'POST', {
      url: 'cedar.example',
      consent: true,
      renderJavascript: true
    });
    const { id, providerId } = response.data;
    for (
      let n = 0;
      n < 100 && env.db.getWorkspaceRunState(id) === 'running';
      n++
    )
      await new Promise((r) => setTimeout(r, 10));
    const state = (await env.call('state?providerId=' + providerId)).data;
    expect(state.sources).toHaveLength(1);
    expect(state.sources[0].classification).toBe('dynamic_candidate');
    expect(state.runs[0].needsBrowser).toBe(1);
    const page = env.db.latestPage(providerId, 'https://cedar.example/');
    expect(page?.rendered_hash).toBeNull();
    expect(page?.hash).toBe(page?.raw_hash);
    expect(env.calls()).toBe(0);
  } finally {
    await env.close();
  }
});

it('freezes nested mappings through approval, preview, export and idempotent application', async () => {
  const env = await workspaceFixture();
  try {
    expect(
      (await fetch(env.address.origin + '/api/workspace/state')).status
    ).toBe(401);
    const p = (
      await env.call('catalog', 'POST', {
        kind: 'provider',
        fields: { name: 'Cedar programs', website_url: 'https://example.com' },
        expectedVersion: null
      })
    ).data;
    const venue = env.db.saveCatalogRecord({
      kind: 'location',
      providerId: p.id,
      fields: { name: 'Venue' },
      expectedVersion: null
    });
    const l = (
      await env.call('catalog', 'POST', {
        kind: 'offering',
        providerId: p.id,
        locationId: venue.id,
        fields: {
          name: 'Original offering',
          activity: 'camps',
          description: { overview: 'Old', retained: 'Keep' },
          pricing: { baseCost: 100, fees: [] },
          editorial: { ourTake: 'Operator' }
        },
        expectedVersion: null
      })
    ).data;
    const providerId = p.id;
    expect(
      (
        await env.call('sources', 'POST', {
          providerId,
          url: 'https://elsewhere.example/page',
          html: '<h1>Cedar Camp</h1>'
        })
      ).status
    ).toBe(400);
    const source = await env.call('sources', 'POST', {
      providerId,
      url: 'https://example.com/camp',
      html: '<h1>Cedar Camp</h1><script>untrusted()</script>'
    });
    expect(source.status).toBe(201);
    const preview = await env.call(
      'source?providerId=' + providerId + '&id=' + source.data.id
    );
    expect(preview.data.text).toContain('Cedar Camp');
    expect(preview.data.text).not.toContain('untrusted()');
    const recipe = (
      await env.call('recipes', 'PUT', {
        expectedHash: null,
        recipe: {
          name: 'Name',
          catalogMapping: {
            version: 1,
            targetKind: 'offering',
            fields: [
              { sourceField: 'name', targetPath: 'description.overview' }
            ]
          },
          schema: {
            type: 'object',
            properties: { name: { type: 'string' } },
            required: ['name'],
            additionalProperties: false
          },
          rules: [
            {
              id: 'name',
              fieldPath: 'name',
              instruction: 'Use a source quote.',
              mandatory: true,
              allowInference: false
            }
          ],
          context: { entries: [], maxCharacters: 0 }
        }
      })
    ).data;
    env.db.saveProviderProfile(
      {
        id: 'fixture',
        kind: 'api',
        provider: 'openai',
        model: 'fixture-model',
        enabled: true,
        credentialEnv: 'TEST_KEY'
      },
      null
    );
    const job = await env.call('extractions', 'POST', {
      providerId,
      profileId: 'fixture',
      recipeId: recipe.id,
      pageIds: [source.data.id],
      recordKey: l.id
    });
    expect(job.status).toBe(201);
    expect(
      (
        await env.call('extractions', 'POST', {
          providerId,
          profileId: 'fixture',
          recipeId: recipe.id,
          pageIds: [source.data.id],
          recordKey: venue.id
        })
      ).status
    ).toBe(400);
    // Editing the recipe after queueing cannot change the queued projection.
    expect(
      (
        await env.call('recipes', 'PUT', {
          id: recipe.id,
          expectedHash: recipe.configurationHash,
          recipe: {
            name: recipe.name,
            schema: recipe.schema,
            rules: recipe.rules,
            context: recipe.context,
            catalogMapping: {
              version: 1,
              targetKind: 'offering',
              fields: [{ sourceField: 'name', targetPath: 'theme_name' }]
            }
          }
        })
      ).status
    ).toBe(200);
    expect(env.calls()).toBe(0);
    const control = {
      providerId,
      id: job.data.id,
      profileId: 'fixture',
      action: 'start'
    };
    expect((await env.call('extraction/control', 'POST', control)).status).toBe(
      400
    );
    expect(env.calls()).toBe(0);
    expect(
      (
        await env.call('extraction/control', 'POST', {
          ...control,
          consent: true
        })
      ).status
    ).toBe(202);
    let revisionId = '';
    for (let n = 0; n < 100; n++) {
      const stored = env.db.getExtractionJob(providerId, job.data.id);
      if (stored?.resultRevisionId) {
        revisionId = stored.resultRevisionId;
        break;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(revisionId).toMatch(/^[a-f0-9]{64}$/);
    expect(env.calls()).toBe(1);
    const state = (await env.call('state?providerId=' + providerId)).data;
    expect(state.sources[0].sourceKind).toBe('manual_upload');
    expect(state.sources[0].classification).toBe('static');
    expect(state.drafts[0].document).toBeUndefined();
    expect(state.drafts[0].status).toBe('validated');
    const draft = (
      await env.call('draft?providerId=' + providerId + '&id=' + revisionId)
    ).data;
    expect(draft.document.data).toEqual({ name: 'Cedar Camp' });
    expect(draft.document.catalogMapping.fields[0].targetPath).toBe(
      'description.overview'
    );
    expect(draft.catalogPreview.changes[0]).toMatchObject({
      targetPath: 'description.overview',
      before: { present: true, value: 'Old' },
      after: { present: true, value: 'Cedar Camp' }
    });
    expect(
      JSON.parse(
        (await env.call('export?providerId=' + providerId + '&kind=approved'))
          .data.json
      ).records
    ).toHaveLength(0);
    expect(
      (
        await env.call('catalog/apply', 'POST', {
          providerId,
          recordId: l.id,
          revisionId,
          expectedVersion: 1
        })
      ).status
    ).toBe(400);
    const decision = {
      providerId,
      revisionId,
      decision: 'approve',
      reviewer: 'Fixture reviewer',
      reason: 'Verified quote',
      expectedApprovedRevision: null,
      allowInferred: false
    };
    expect((await env.call('reviews', 'POST', decision)).status).toBe(200);
    expect((await env.call('reviews', 'POST', decision)).status).toBe(409);
    const applied = await env.call('catalog/apply', 'POST', {
      providerId,
      recordId: l.id,
      revisionId,
      expectedVersion: 1
    });
    expect(applied.status).toBe(200);
    expect(applied.data.fields.name).toBe('Original offering');
    expect(applied.data.fields.description.overview).toBe('Cedar Camp');
    expect(applied.data.fields.description.retained).toBe('Keep');
    expect(applied.data.fields.pricing).toEqual({ baseCost: 100, fees: [] });
    expect(applied.data.fields.editorial).toEqual({ ourTake: 'Operator' });
    expect(
      (
        await env.call('catalog/apply', 'POST', {
          providerId,
          recordId: l.id,
          revisionId,
          expectedVersion: 1
        })
      ).status
    ).toBe(409);
    const noop = await env.call('catalog/apply', 'POST', {
      providerId,
      recordId: l.id,
      revisionId,
      expectedVersion: applied.data.version
    });
    expect(noop.data.unchanged).toBe(true);
    expect(noop.data.version).toBe(applied.data.version);
    expect(applied.data.onHold).toBe(true);
    expect(applied.data.locationId).toBe(venue.id);
    expect(
      (
        await env.call('catalog/apply', 'POST', {
          providerId,
          recordId: venue.id,
          revisionId,
          expectedVersion: 1
        })
      ).status
    ).toBe(400);
    const approvedExport = JSON.parse(
      (await env.call('export?providerId=' + providerId + '&kind=approved'))
        .data.json
    );
    expect(approvedExport.records[0].catalogPatch).toEqual({
      description: { overview: 'Cedar Camp' }
    });
    expect(
      JSON.parse(
        (await env.call('export?providerId=' + providerId + '&kind=approved'))
          .data.json
      ).records
    ).toHaveLength(1);
    const exported = JSON.parse(
      (await env.call('export?providerId=' + providerId + '&kind=catalog')).data
        .json
    );
    expect(
      exported.provider.locations[0].offerings[0].description.overview
    ).toBe('Cedar Camp');
  } finally {
    await env.close();
  }
});

it('serves authenticated provider-scoped effective values without changing catalog records or exports', async () => {
  const env = await workspaceFixture();
  try {
    const provider = env.db.saveCatalogRecord({
      kind: 'provider',
      fields: {
        name: 'Provider',
        website_url: 'https://example.com',
        contact: { email: 'contact@example.com' }
      },
      expectedVersion: null
    });
    const primary = env.db.saveCatalogRecord({
      kind: 'location',
      providerId: provider.id,
      fields: { name: 'Primary', contact_override: { phone: 'primary' } },
      expectedVersion: null
    });
    const venue = env.db.saveCatalogRecord({
      kind: 'location',
      providerId: provider.id,
      fields: {
        name: 'Session venue',
        accessibility: { adaAccessible: false }
      },
      expectedVersion: null
    });
    const offering = env.db.saveCatalogRecord({
      kind: 'offering',
      providerId: provider.id,
      locationId: primary.id,
      fields: {
        name: 'Offering',
        activity: 'classes',
        duration_minutes: 0,
        pricing: { baseCost: 25 }
      },
      expectedVersion: null
    });
    const session = env.db.saveCatalogRecord({
      kind: 'session',
      providerId: provider.id,
      locationId: venue.id,
      offeringId: offering.id,
      fields: { name: 'Session', pricing: null, tag_names: [] },
      expectedVersion: null
    });
    const url =
      'catalog/effective?providerId=' + provider.id + '&id=' + session.id;
    expect(
      (await fetch(env.address.origin + '/api/workspace/' + url)).status
    ).toBe(401);
    const before = env.db.listCatalogRecords();
    const exported = (
      await env.call('export?providerId=' + provider.id + '&kind=catalog')
    ).data.json;
    const result = await env.call(url);
    expect(result.status).toBe(200);
    expect(
      result.data.fields.find((f: { path: string }) => f.path === 'pricing')
    ).toMatchObject({
      stored: { present: true, value: null },
      effective: { present: true, value: { baseCost: 25 } },
      source: { recordId: offering.id, version: 1 }
    });
    expect(
      result.data.fields.find((f: { path: string }) => f.path === 'contact')
        .source.recordId
    ).toBe(provider.id);
    expect(
      result.data.fields.find(
        (f: { path: string }) => f.path === 'accessibility'
      ).source.recordId
    ).toBe(venue.id);
    expect(
      result.data.fields.find((f: { path: string }) => f.path === 'tag_names')
    ).toMatchObject({
      effective: { present: true, value: [] },
      inherited: false
    });
    expect(env.db.listCatalogRecords()).toEqual(before);
    expect(
      (await env.call('export?providerId=' + provider.id + '&kind=catalog'))
        .data.json
    ).toBe(exported);
    expect(env.db.catalogHistory(session.id)).toHaveLength(1);
    const other = env.db.saveCatalogRecord({
      kind: 'provider',
      fields: { name: 'Other', website_url: 'https://other.example' },
      expectedVersion: null
    });
    expect(
      (
        await env.call(
          'catalog/effective?providerId=' + other.id + '&id=' + session.id
        )
      ).status
    ).toBe(400);
    expect(
      (
        await env.call(
          'catalog/effective?providerId=' + provider.id + '&id=invalid'
        )
      ).status
    ).toBe(400);
    env.db.saveCatalogRecord({
      id: offering.id,
      kind: 'offering',
      providerId: provider.id,
      locationId: primary.id,
      fields: { ...offering.fields, pricing: { baseCost: 40 } },
      expectedVersion: 1
    });
    const updated = await env.call(url);
    expect(
      updated.data.fields.find((f: { path: string }) => f.path === 'pricing')
    ).toMatchObject({
      effective: { value: { baseCost: 40 } },
      source: { version: 2 }
    });
    expect(
      env.db.listCatalogRecords().find((r) => r.id === session.id)?.version
    ).toBe(1);
  } finally {
    await env.close();
  }
});
