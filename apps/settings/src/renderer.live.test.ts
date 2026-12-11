import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import {
  containerRuntimeSchema,
  createContainerRenderer,
  runtimeIdentity
} from '../../../packages/crawler/src/container-renderer.js';
import { workspaceFixture } from './workspace-fixture.js';
import type { CollectionBrowserRuntime } from './browser-runtime.js';
it.skipIf(process.env.RUN_CONTAINER_BROWSER_TESTS !== '1')(
  'collects real container-rendered website and tenant portal pages, preserves lineage and reviews discovered structured data',
  async () => {
    const config = containerRuntimeSchema.parse(
      JSON.parse(
        await readFile(resolve('data/settings/browser-runtime.json'), 'utf8')
      )
    );
    const docker =
      process.env.DOCKER_EXECUTABLE ??
      (process.platform === 'darwin'
        ? '/Applications/Docker.app/Contents/Resources/bin/docker'
        : '/usr/bin/docker');
    const runtime: CollectionBrowserRuntime = {
      policy: {
        timeoutMs: 45000,
        maxBytes: 200000,
        expectedSha256: config.browserSha256,
        runtimeIdentity: runtimeIdentity(config),
        keepRawOnFailure: true
      },
      createRenderer: (transport) =>
        createContainerRenderer(
          transport,
          config,
          docker,
          resolve('packages/crawler/container/seccomp.json')
        )
    };
    const requests: string[] = [],
      portal = 'https://app.iclasspro.com/portal/art/classes';
    const paragraph =
      'Public camp information for families, with activities, registration details and venue descriptions. '.repeat(
        5
      );
    const env = await workspaceFixture(async (url, request) => {
      requests.push(url);
      expect(request.method ?? 'GET').toBe('GET');
      if (url.endsWith('/robots.txt'))
        return new Response('User-agent: *\nAllow: /');
      if (url === 'https://rendered.example/app.js')
        return new Response(
          `document.querySelector('#root').innerHTML=${JSON.stringify('<h1>Rendered programs</h1><p>' + paragraph + '</p><a href="' + portal + '">Book</a>')};fetch('https://outside.invalid/private').catch(()=>{});`,
          { headers: { 'content-type': 'text/javascript' } }
        );
      if (url === 'https://app.iclasspro.com/static/js/main.js')
        return new Response(
          `document.querySelector('#root').innerHTML=${JSON.stringify('<h1>Container Creative Camp</h1><p>' + paragraph + '</p>')};const node=document.createElement('script');node.type='application/ld+json';node.textContent=${JSON.stringify(JSON.stringify({ '@context': 'https://schema.org', '@type': 'Course', '@id': 'https://app.iclasspro.com/portal/art/programs/creative', name: 'Container Creative Camp' }))};document.head.append(node);fetch('/portal/other/classes').catch(()=>{});fetch('/portal/art/write',{method:'POST'}).catch(()=>{});`,
          { headers: { 'content-type': 'text/javascript' } }
        );
      if (url === 'https://rendered.example/')
        return new Response(
          '<div id="root"></div><script src="/app.js"></script>',
          { headers: { 'content-type': 'text/html' } }
        );
      if (url === portal)
        return new Response(
          '<div id="root"></div><script src="/static/js/main.js"></script>',
          { headers: { 'content-type': 'text/html' } }
        );
      throw new Error('Unexpected fixture URL');
    }, runtime);
    try {
      const response = await env.call('collect', 'POST', {
        url: 'https://rendered.example/',
        maxPages: 2,
        maxDepth: 1,
        renderJavascript: true,
        consent: true
      });
      expect(response.status).toBe(202);
      const { id, providerId } = response.data;
      for (
        let n = 0;
        n < 450 && env.db.getWorkspaceRunState(id) === 'running';
        n++
      )
        await new Promise((r) => setTimeout(r, 100));
      expect(env.db.getWorkspaceRunState(id)).toBe('completed');
      const state = (await env.call('state?providerId=' + providerId)).data;
      expect(state.sources).toHaveLength(2);
      expect(state.portals).toHaveLength(1);
      expect(state.portals[0].status).toBe('collected');
      const website = env.db.latestPage(
          providerId,
          'https://rendered.example/'
        ),
        booking = env.db.latestPage(providerId, portal);
      for (const page of [website, booking]) {
        expect(page?.rendered_hash).toMatch(/^[a-f0-9]{64}$/);
        expect(page?.raw_hash).not.toBe(page?.rendered_hash);
        expect(page?.hash).toBe(page?.rendered_hash);
      }
      expect(requests).toContain('https://rendered.example/app.js');
      expect(requests).toContain('https://app.iclasspro.com/static/js/main.js');
      expect(
        requests.some(
          (url) =>
            url.includes('/other/') ||
            url.includes('/write') ||
            url.includes('outside.invalid')
        )
      ).toBe(false);
      const scan = await env.call('discovery/scan', 'POST', {
        providerId,
        pageIds: [String(booking!.job_id)]
      });
      expect(scan.status).toBe(201);
      const candidate = scan.data.candidates.find(
        (c: { name: string }) => c.name === 'Container Creative Camp'
      );
      expect(candidate).toBeTruthy();
      expect(candidate.source.snapshotHash).toBe(booking!.rendered_hash);
      const venue = env.db.saveCatalogRecord({
        kind: 'location',
        providerId,
        fields: { name: 'Fixture venue' },
        expectedVersion: null
      });
      const created = await env.call('discovery/create', 'POST', {
        providerId,
        scanHash: scan.data.scanHash,
        candidateKey: candidate.key,
        locationId: venue.id,
        activity: 'camps',
        reason: 'Reviewed container-rendered fixture'
      });
      expect(created.status).toBe(201);
      expect(created.data.record.onHold).toBe(true);
      expect(created.data.record.fields.raw_extraction.snapshotHash).toBe(
        booking!.rendered_hash
      );
      expect(env.calls()).toBe(0);
    } finally {
      await env.close();
    }
  },
  60000
);
