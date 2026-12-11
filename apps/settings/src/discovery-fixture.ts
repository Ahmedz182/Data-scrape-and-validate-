import { expect } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';
export const graph = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Place',
      '@id': 'https://example.com/id/studio',
      name: 'Art studio',
      address: { streetAddress: '10 Main St', addressLocality: 'City' }
    },
    {
      '@type': 'Course',
      '@id': 'https://example.com/id/camp',
      name: 'Creative camp',
      description: '<img src=x onerror=alert(1)>'
    },
    {
      '@type': 'Event',
      '@id': 'https://example.com/id/week1',
      name: 'Week one',
      startDate: '2027-06-01T09:00:00-04:00',
      endDate: '2027-06-01T12:00:00-04:00'
    }
  ]
};
export async function seedDiscovery() {
  const env = await workspaceFixture();
  const provider = env.db.saveCatalogRecord({
    kind: 'provider',
    fields: { name: 'Art provider', website_url: 'https://example.com' },
    expectedVersion: null
  });
  const source = (
    await env.call('sources', 'POST', {
      providerId: provider.id,
      url: 'https://example.com/programs',
      html:
        '<script type="application/ld+json">' +
        JSON.stringify(graph) +
        '</script>'
    })
  ).data;
  const scan = await env.call('discovery/scan', 'POST', {
    providerId: provider.id,
    pageIds: [source.id]
  });
  expect(scan.status).toBe(201);
  const create = (key: string, extra: Record<string, unknown> = {}) =>
    env.call('discovery/create', 'POST', {
      providerId: provider.id,
      scanHash: scan.data.scanHash,
      candidateKey: key,
      reason: 'Checked captured structured data',
      ...extra
    });
  return { ...env, provider, source, report: scan.data, create };
}
