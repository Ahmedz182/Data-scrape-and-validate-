import { expect, it } from 'vitest';
import { graph, seedDiscovery } from './discovery-fixture.js';
it('discovers without model calls and creates reviewed hierarchy records on hold with capture provenance and repeat-safe IDs', async () => {
  const env = await seedDiscovery();
  try {
    expect(env.db.listCatalogRecords()).toHaveLength(1);
    expect(env.report.candidates).toHaveLength(3);
    const [location, offering, session] = env.report.candidates;
    const venue = await env.create(location.key);
    expect(venue.status).toBe(201);
    expect(venue.data.record.onHold).toBe(true);
    const course = await env.create(offering.key, {
      locationId: venue.data.record.id,
      activity: 'camps'
    });
    expect(course.status).toBe(201);
    const otherVenue = env.db.saveCatalogRecord({
      kind: 'location',
      providerId: env.provider.id,
      fields: { name: 'Other venue' },
      expectedVersion: null
    });
    const event = await env.create(session.key, {
      locationId: otherVenue.id,
      offeringId: course.data.record.id
    });
    expect(event.status).toBe(201);
    expect(event.data.record.locationId).toBe(otherVenue.id);
    expect(event.data.record.offeringId).toBe(course.data.record.id);
    expect(event.data.record.fields.start_date).toBe('2027-06-01');
    expect(event.data.record.fields.end_date).toBe('2027-06-01');
    expect(event.data.record.fields.raw_extraction.observations.startDate).toBe(
      '2027-06-01T09:00:00-04:00'
    );
    expect(event.data.record.fields.raw_extraction).toMatchObject({
      method: 'jsonld-review-v1',
      pageVersionId: env.source.id,
      sourceKind: 'manual_upload',
      scanHash: env.report.scanHash
    });
    expect(event.data.record.onHold).toBe(true);
    const repeat = await env.create(session.key, {
      locationId: otherVenue.id,
      offeringId: course.data.record.id
    });
    expect(repeat.status).toBe(200);
    expect(repeat.data.created).toBe(false);
    expect(repeat.data.record.id).toBe(event.data.record.id);
    expect(env.db.catalogHistory(event.data.record.id)).toHaveLength(1);
    expect(
      JSON.parse(env.db.exportApprovedRecords(env.provider.id).json).records
    ).toEqual([]);
    expect(env.calls()).toBe(0);
    expect(env.crawls()).toBe(0);
  } finally {
    await env.close();
  }
});
it('rejects cross-provider sources, parents and scans, missing selections and client field/status overrides', async () => {
  const env = await seedDiscovery();
  try {
    const other = env.db.saveCatalogRecord({
      kind: 'provider',
      fields: { name: 'Other', website_url: 'https://other.example' },
      expectedVersion: null
    });
    const foreignVenue = env.db.saveCatalogRecord({
      kind: 'location',
      providerId: other.id,
      fields: { name: 'Foreign' },
      expectedVersion: null
    });
    expect(
      (
        await env.call('discovery/scan', 'POST', {
          providerId: other.id,
          pageIds: [env.source.id]
        })
      ).status
    ).toBe(400);
    expect(
      (
        await env.call('discovery/scan', 'POST', {
          providerId: env.provider.id,
          pageIds: [env.source.id, env.source.id]
        })
      ).status
    ).toBe(400);
    const [location, offering, session] = env.report.candidates;
    expect((await env.create(location.key, { onHold: false })).status).toBe(
      400
    );
    expect(
      (await env.create(location.key, { fields: { name: 'Invented' } })).status
    ).toBe(400);
    expect(
      (await env.create(location.key, { locationId: foreignVenue.id })).status
    ).toBe(400);
    expect((await env.create(offering.key, { activity: 'camps' })).status).toBe(
      400
    );
    expect(
      (
        await env.create(offering.key, {
          locationId: foreignVenue.id,
          activity: 'camps'
        })
      ).status
    ).toBe(400);
    expect((await env.create(session.key)).status).toBe(400);
    expect(
      (
        await env.call('discovery/create', 'POST', {
          providerId: other.id,
          scanHash: env.report.scanHash,
          candidateKey: location.key,
          reason: 'Invalid ownership'
        })
      ).status
    ).toBe(400);
    expect((await env.create('0'.repeat(64))).status).toBe(400);
    expect(env.db.listCatalogRecords(env.provider.id)).toHaveLength(1);
    env.db.saveCatalogRecord({
      id: env.provider.id,
      kind: 'provider',
      fields: env.provider.fields,
      discarded: true,
      expectedVersion: 1
    });
    expect((await env.create(location.key)).status).toBe(400);
    expect(env.calls()).toBe(0);
    expect(env.crawls()).toBe(0);
  } finally {
    await env.close();
  }
});
it('matches observed stable IDs across recaptures without overwriting operator edits, history or hold status', async () => {
  const env = await seedDiscovery();
  try {
    const candidate = env.report.candidates[0],
      first = (await env.create(candidate.key)).data.record;
    env.db.saveCatalogRecord({
      id: first.id,
      kind: 'location',
      providerId: env.provider.id,
      fields: { ...first.fields, name: 'Operator name' },
      onHold: false,
      expectedVersion: 1
    });
    const nextGraph = structuredClone(graph);
    nextGraph['@graph'][0]!.name = 'Website renamed studio';
    const source = (
      await env.call('sources', 'POST', {
        providerId: env.provider.id,
        url: 'https://example.com/new-capture',
        html:
          '<script type="application/ld+json">' +
          JSON.stringify(nextGraph) +
          '</script>'
      })
    ).data;
    const report = (
      await env.call('discovery/scan', 'POST', {
        providerId: env.provider.id,
        pageIds: [source.id]
      })
    ).data;
    const result = await env.call('discovery/create', 'POST', {
      providerId: env.provider.id,
      scanHash: report.scanHash,
      candidateKey: report.candidates[0].key,
      reason: 'Check stable identity'
    });
    expect(result.status).toBe(200);
    expect(result.data.created).toBe(false);
    expect(result.data.record.id).toBe(first.id);
    expect(result.data.record.fields.name).toBe('Operator name');
    expect(result.data.record.onHold).toBe(false);
    expect(env.db.catalogHistory(first.id)).toHaveLength(2);
  } finally {
    await env.close();
  }
});
it('keeps empty and malformed structured-data results explicit and requires authentication', async () => {
  const env = await seedDiscovery();
  try {
    expect(
      (
        await fetch(env.address.origin + '/api/workspace/discovery/scan', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            providerId: env.provider.id,
            pageIds: [env.source.id]
          })
        })
      ).status
    ).toBe(401);
    const source = (
      await env.call('sources', 'POST', {
        providerId: env.provider.id,
        url: 'https://example.com/empty',
        html: '<h1>No JSON-LD listings</h1><script type="application/ld+json">{bad</script>'
      })
    ).data;
    const result = await env.call('discovery/scan', 'POST', {
      providerId: env.provider.id,
      pageIds: [source.id]
    });
    expect(result.status).toBe(201);
    expect(result.data.candidates).toEqual([]);
    expect(result.data.warnings.join(' ')).toContain('invalid JSON');
    expect(env.db.listCatalogRecords()).toHaveLength(1);
    expect(env.calls()).toBe(0);
    expect(env.crawls()).toBe(0);
  } finally {
    await env.close();
  }
});

it('deduplicates nodes without stable source IDs within the captured-node identity without creating extra history', async () => {
  const env = await seedDiscovery();
  try {
    const source = (
      await env.call('sources', 'POST', {
        providerId: env.provider.id,
        url: 'https://example.com/no-id',
        html: '<script type="application/ld+json">{"@type":"Place","name":"No-ID venue"}</script>'
      })
    ).data;
    const report = (
      await env.call('discovery/scan', 'POST', {
        providerId: env.provider.id,
        pageIds: [source.id]
      })
    ).data;
    const input = {
      providerId: env.provider.id,
      scanHash: report.scanHash,
      candidateKey: report.candidates[0].key,
      reason: 'Checked node without published ID'
    };
    const first = await env.call('discovery/create', 'POST', input),
      second = await env.call('discovery/create', 'POST', input);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.data.record.id).toBe(first.data.record.id);
    expect(first.data.record.fields.source_identity).toBeUndefined();
    expect(env.db.catalogHistory(first.data.record.id)).toHaveLength(1);
    expect(env.calls()).toBe(0);
    expect(env.crawls()).toBe(0);
  } finally {
    await env.close();
  }
});
