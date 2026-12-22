import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';

const graph = [
  { '@type': 'Place', '@id': '#venue', name: 'Orchard studio' },
  { '@type': 'Course', '@id': '#camp', name: 'Drawing camp', location: { '@id': '#venue' }, typicalAgeRange: '6-9', offers: { url: '/register', price: 125, priceCurrency: 'USD' } },
  { '@type': 'Event', name: 'Drawing day', isPartOf: { '@id': '#camp' }, startDate: '2099-06-22T09:00:00', endDate: '2099-06-22T12:00:00', offers: { price: 105, priceCurrency: 'USD' } }
];
const page = '<html><script type="application/ld+json">' + JSON.stringify({ '@graph': graph }) + '</script></html>';

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean) {
  let value = await read();
  for (let n = 0; n < 300 && !done(value); n++) { await new Promise((r) => setTimeout(r, 20)); value = await read(); }
  return value;
}

it('reports one plain status per provider from a single website scan through to ready results', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const env = await workspaceFixture(async (url) => {
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    await gate;
    return new Response(page, { headers: { 'content-type': 'text/html' } });
  });
  try {
    expect((await env.call('home')).data.providers).toEqual([]);
    const started = await env.call('collect', 'POST', { url: 'orchard.example', name: 'My Orchard', consent: true });
    expect(started.status).toBe(202);
    const reading = (await env.call('home')).data.providers[0];
    expect(reading).toMatchObject({ name: 'My Orchard', website: 'https://orchard.example', scan: { phase: 'reading', runId: started.data.id } });
    release();
    const home = await waitFor(async () => (await env.call('home')).data, (h) => h.providers[0].scan.phase === 'ready');
    expect(home.providers[0]).toMatchObject({
      counts: { locations: 1, offerings: 1, sessions: 1 },
      onHold: 3,
      scan: { phase: 'ready', pagesRead: 1, created: 3, toCheck: expect.any(Number) }
    });
    expect(home.providers[0].scan.finishedAt).toBeGreaterThan(0);
    expect(env.calls()).toBe(0);
  } finally {
    release();
    await env.close();
  }
});

it('says when a website could not be read and when a scan was stopped', async () => {
  const env = await workspaceFixture(async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response('gone', { status: 404 }));
  try {
    const started = (await env.call('collect', 'POST', { url: 'missing.example', consent: true })).data;
    const home = await waitFor(async () => (await env.call('home')).data, (h) => !['reading', 'finding', 'addresses', 'checking'].includes(h.providers[0].scan.phase));
    expect(home.providers[0].scan.phase).toBe('unreachable');
    expect(home.providers[0].name).toBe('missing.example');
    await env.call('run/control', 'POST', { providerId: started.providerId, id: started.id, action: 'cancel' });
    expect(['unreachable', 'stopped']).toContain((await env.call('home')).data.providers[0].scan.phase);
  } finally {
    await env.close();
  }
});

it('approves only held records that passed every check', async () => {
  const env = await workspaceFixture(async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response(page, { headers: { 'content-type': 'text/html' } }));
  try {
    const started = (await env.call('collect', 'POST', { url: 'orchard.example', consent: true })).data;
    const home = await waitFor(async () => (await env.call('home')).data, (h) => h.providers[0].scan.phase === 'ready');
    const ready = home.providers[0].readyToApprove;
    expect(ready).toBeGreaterThan(0);
    const records = env.db.listCatalogRecords(started.providerId);
    const flagged = new Set((await env.call('catalog/quality?providerId=' + started.providerId)).data.issues.filter((i: { code: string }) => i.code !== 'confirmation_required').map((i: { recordId: string }) => i.recordId));
    expect(ready).toBe(records.filter((r) => r.onHold && !flagged.has(r.id)).length);
    expect((await env.call('catalog/approve-ready', 'POST', { providerId: started.providerId })).status).toBe(400);
    const result = (await env.call('catalog/approve-ready', 'POST', { providerId: started.providerId, consent: true })).data;
    expect(result.approved).toBe(ready);
    const after = env.db.listCatalogRecords(started.providerId);
    for (const record of after) expect(record.onHold).toBe(flagged.has(record.id));
    expect(result.stillOnHold).toBe(after.filter((r) => r.onHold).length);
    expect((await env.call('home')).data.providers[0].readyToApprove).toBe(0);
  } finally {
    await env.close();
  }
});
