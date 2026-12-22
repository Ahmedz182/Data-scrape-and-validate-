import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';
import { page, scan } from './scan-compare-fixture.js';

it('compares a re-scan with the earlier data and lets the user use or ignore new values', async () => {
  let html = page([{ name: 'Drawing day', price: 105 }, { name: 'Clay day', price: 110 }]);
  const env = await workspaceFixture(async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response(html, { headers: { 'content-type': 'text/html' } }));
  try {
    const first = await scan(env);
    expect(first.comparison).toBeNull();
    const providerId = first.providers[0].id;
    const records = env.db.listCatalogRecords(providerId);
    const offering = records.find((r) => r.kind === 'offering')!;
    // A reviewed record: edited by hand, so later scans must not overwrite it.
    env.db.saveCatalogRecord({ id: offering.id, kind: 'offering', providerId, locationId: offering.locationId, offeringId: offering.offeringId, satelliteIds: offering.satelliteIds,
      fields: { ...offering.fields, name: 'Drawing camp' }, expectedVersion: offering.version, onHold: false, reason: 'Reviewed by hand' });
    const reviewedVersion = env.db.listCatalogRecords(providerId).find((r) => r.id === offering.id)!.version;

    html = page([{ name: 'Drawing day', price: 90 }, { name: 'Painting day', price: 95 }]);
    const second = await scan(env, providerId);
    const c = second.comparison;
    expect(c.added).toEqual([expect.objectContaining({ kind: 'session', name: 'Painting day' })]);
    expect(c.missing).toEqual([expect.objectContaining({ kind: 'session', name: 'Clay day' })]);
    expect(c.updated).toEqual([expect.objectContaining({ kind: 'session', name: 'Drawing day', fields: expect.arrayContaining([expect.objectContaining({ field: 'pricing' })]) })]);
    const differ = c.differs.find((d: { id: string }) => d.id === offering.id);
    expect(differ.fields.map((f: { field: string }) => f.field)).toContain('pricing');
    const pricing = differ.fields.find((f: { field: string }) => f.field === 'pricing');
    expect(pricing.before).toMatchObject({ baseCost: 105 });
    expect(pricing.after).toMatchObject({ baseCost: 90 });
    // The reviewed record itself was left alone by the scan.
    expect(env.db.listCatalogRecords(providerId).find((r) => r.id === offering.id)!.version).toBe(reviewedVersion);

    expect((await env.call('scan/compare', 'POST', { providerId, recordId: offering.id, action: 'use_new' })).status).toBe(200);
    const applied = env.db.listCatalogRecords(providerId).find((r) => r.id === offering.id)!;
    expect(applied).toMatchObject({ onHold: true, fields: { pricing: expect.objectContaining({ baseCost: 90 }) } });
    expect((await env.call('state?providerId=' + providerId)).data.comparison.differs.some((d: { id: string }) => d.id === offering.id)).toBe(false);
    expect((await env.call('scan/compare', 'POST', { providerId, recordId: offering.id, action: 'use_new' })).data.message).toMatch(/no longer open/);

    const location = (await env.call('state?providerId=' + providerId)).data.comparison.differs[0];
    if (location) {
      expect((await env.call('scan/compare', 'POST', { providerId, recordId: location.id, action: 'keep' })).data).toEqual({ kept: true });
      expect((await env.call('state?providerId=' + providerId)).data.comparison.differs.some((d: { id: string }) => d.id === location.id)).toBe(false);
    }
    expect(env.calls()).toBe(0);
  } finally {
    await env.close();
  }
});
