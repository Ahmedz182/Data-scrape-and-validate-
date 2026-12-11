import { expect, it } from 'vitest';
import { extractRecord } from '../../../packages/extraction/src/index.js';
import { parseHtml } from '../../../packages/crawler/src/html.js';
import { workspaceFixture } from './workspace-fixture.js';
async function setup() {
  const env = await workspaceFixture();
  const provider = env.db.saveCatalogRecord({
    kind: 'provider',
    fields: { name: 'Cedar', website_url: 'https://example.com' },
    expectedVersion: null
  });
  const location = env.db.saveCatalogRecord({
    kind: 'location',
    providerId: provider.id,
    fields: { name: 'Venue' },
    expectedVersion: null
  });
  const html =
    '<p>Cedar Camp. Cedar Lessons. &lt;img src=x onerror=alert(1)&gt;</p><script>window.__sourceExecuted = true</script>';
  const page = (
    await env.call('sources', 'POST', {
      providerId: provider.id,
      url: 'https://example.com/camp',
      html
    })
  ).data;
  const text = parseHtml(html, 'https://example.com/camp', [
    'https://example.com'
  ]).text;
  const make = async (name: string, sourceText = text) => {
    const result = await extractRecord(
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
            sourceUrl: 'https://example.com/camp',
            pageVersionId: page.id,
            text: sourceText
          }
        ]
      },
      {
        id: 'fixture',
        extract: async () => [
          {
            recordKey: location.id,
            fieldPath: 'name',
            status: 'observed',
            value: name,
            evidence: [
              {
                sourceUrl: 'https://example.com/camp',
                pageVersionId: page.id,
                snippet: name
              }
            ]
          }
        ]
      }
    );
    env.db.saveExtractionRevision(result.snapshot);
    return result;
  };
  return { ...env, provider, location, page, text, make };
}
it('reads only saved draft-bound evidence and reports quote offsets after source/text hash verification', async () => {
  const env = await setup();
  try {
    const draft = await env.make('Cedar Camp');
    const url =
      'draft/source?providerId=' +
      env.provider.id +
      '&id=' +
      draft.revisionId +
      '&pageId=' +
      env.page.id +
      '&field=name';
    expect(
      (await fetch(env.address.origin + '/api/workspace/' + url)).status
    ).toBe(401);
    const before = env.db.listCatalogRecords(),
      history = env.db.catalogHistory(env.location.id);
    const result = await env.call(url);
    expect(result.status).toBe(200);
    expect(result.data.integrityVerified).toBe(true);
    expect(result.data.text).toBe(env.text);
    expect(result.data.text).not.toContain('window.__sourceExecuted');
    expect(result.data.text).toContain('<img src=x onerror=alert(1)>');
    expect(result.data.quotes).toEqual([
      { snippet: 'Cedar Camp', start: 0, end: 10 }
    ]);
    expect(env.db.listCatalogRecords()).toEqual(before);
    expect(env.db.catalogHistory(env.location.id)).toEqual(history);
    expect(env.calls()).toBe(0);
    expect(env.crawls()).toBe(0);
    const otherPage = (
      await env.call('sources', 'POST', {
        providerId: env.provider.id,
        url: 'https://example.com/other',
        html: '<p>Cedar Camp</p>'
      })
    ).data;
    expect(
      (await env.call(url.replace(env.page.id, otherPage.id))).status
    ).toBe(400);
    expect(
      (await env.call(url.replace('&field=name', '&field=unknown'))).status
    ).toBe(400);
    const other = env.db.saveCatalogRecord({
      kind: 'provider',
      fields: { name: 'Other', website_url: 'https://other.example' },
      expectedVersion: null
    });
    expect(
      (await env.call(url.replace(env.provider.id, other.id))).status
    ).toBe(400);
  } finally {
    await env.close();
  }
});
it('rejects a trusted draft with a source-text fingerprint that differs from its captured HTML', async () => {
  const env = await setup();
  try {
    const draft = await env.make('Cedar Camp', env.text + ' altered');
    const result = await env.call(
      'draft/source?providerId=' +
        env.provider.id +
        '&id=' +
        draft.revisionId +
        '&pageId=' +
        env.page.id +
        '&field=name'
    );
    expect(result.status).toBe(400);
    expect(result.data.text).toBeUndefined();
    expect(result.data.error).toBe('draft_source_mismatch');
    expect(
      (
        await env.call(
          'draft?providerId=' + env.provider.id + '&id=' + draft.revisionId
        )
      ).status
    ).toBe(200);
    expect(env.calls()).toBe(0);
    expect(env.crawls()).toBe(0);
  } finally {
    await env.close();
  }
});
it('compares a new draft against the latest approved projection and leaves approval/catalog unchanged on reads', async () => {
  const env = await setup();
  try {
    const baseline = await env.make('Cedar Camp');
    env.db.reviewExtractionRevision({
      id: 'baseline',
      providerId: env.provider.id,
      revisionId: baseline.revisionId,
      decision: 'approve',
      reviewer: 'Reviewer',
      reason: 'Checked',
      expectedApprovedRevision: null
    });
    const draft = await env.make('Cedar Lessons');
    const before = env.db.exportApprovedRecords(env.provider.id).json;
    const result = await env.call(
      'draft?providerId=' + env.provider.id + '&id=' + draft.revisionId
    );
    expect(result.data.currentApprovedRevision).toBe(baseline.revisionId);
    expect(result.data.comparison).toMatchObject({
      baselineRevisionId: baseline.revisionId,
      counts: { changed: 1 },
      fields: [
        {
          path: 'name',
          status: 'changed',
          previous: { present: true, value: 'Cedar Camp' },
          proposed: { present: true, value: 'Cedar Lessons' }
        }
      ]
    });
    expect(env.db.exportApprovedRecords(env.provider.id).json).toBe(before);
    expect(
      env.db.listCatalogRecords().find((r) => r.id === env.location.id)?.fields
        .name
    ).toBe('Venue');
    expect(
      env.db.listExtractionReviews(env.provider.id, env.location.id)
    ).toHaveLength(1);
  } finally {
    await env.close();
  }
});
