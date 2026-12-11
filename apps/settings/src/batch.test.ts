import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';
async function setup() {
  const env = await workspaceFixture();
  const provider = env.db.saveCatalogRecord({
    kind: 'provider',
    fields: { name: 'Cedar', website_url: 'https://example.com' },
    expectedVersion: null
  });
  const records = [1, 2].map((n) =>
    env.db.saveCatalogRecord({
      kind: 'location',
      providerId: provider.id,
      fields: { name: 'Venue ' + n },
      expectedVersion: null
    })
  );
  const pages: string[] = [];
  for (const n of [1, 2])
    pages.push(
      (
        await env.call('sources', 'POST', {
          providerId: provider.id,
          url: 'https://example.com/venue-' + n,
          html: '<h1>Cedar Camp</h1>'
        })
      ).data.id
    );
  const recipeInput = {
    name: 'Venue names',
    schema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
      additionalProperties: false
    },
    rules: [],
    context: { entries: [], maxCharacters: 0 },
    catalogMapping: {
      version: 1,
      targetKind: 'location',
      fields: [{ sourceField: 'name', targetPath: 'name' }]
    }
  };
  const recipe = env.db.saveRecipe(recipeInput, 'batch-recipe', null);
  env.db.saveProviderProfile(
    {
      id: 'batch-ai',
      kind: 'api',
      provider: 'openai',
      model: 'fixture-model',
      enabled: true,
      credentialEnv: 'TEST_KEY'
    },
    null
  );
  const selected = env.db
    .listProviderProfiles()
    .find((p) => p.profile.id === 'batch-ai')!;
  const rows = records.map((record, i) => ({
    recordKey: record.id,
    recordVersion: record.version,
    recipeId: recipe.id,
    recipeHash: recipe.configurationHash,
    profileId: selected.profile.id,
    profileHash: selected.configurationHash,
    pageIds: [pages[i]!]
  }));
  return {
    ...env,
    provider,
    records,
    pages,
    recipe,
    recipeInput,
    selected,
    rows,
    body: { providerId: provider.id, rows }
  };
}
it('previews per-record sources, freezes plans, atomically queues once and retains explicit start/review gates', async () => {
  const env = await setup();
  try {
    const response = await env.call(
      'extractions/batch/preview',
      'POST',
      env.body
    );
    expect(response.status).toBe(201);
    const preview = response.data;
    expect(
      preview.rows.map((r: { sourceUrls: string[] }) => r.sourceUrls)
    ).toEqual([
      ['https://example.com/venue-1'],
      ['https://example.com/venue-2']
    ]);
    expect(env.calls()).toBe(0);
    expect(env.db.listExtractionJobs(env.provider.id)).toEqual([]);
    const batch = JSON.parse(
      env.db.getConfiguration(preview.previewHash)!.json
    );
    env.db.saveRecipe(
      {
        ...env.recipeInput,
        catalogMapping: {
          version: 1,
          targetKind: 'location',
          fields: [{ sourceField: 'name', targetPath: 'notes' }]
        }
      },
      env.recipe.id,
      env.recipe.configurationHash
    );
    const input = {
      providerId: env.provider.id,
      previewHash: preview.previewHash
    };
    const queued = await env.call('extractions/batch', 'POST', input);
    expect(queued.status).toBe(201);
    expect(queued.data.jobs).toHaveLength(2);
    expect((await env.call('extractions/batch', 'POST', input)).data).toEqual(
      queued.data
    );
    expect(env.db.listExtractionJobs(env.provider.id)).toHaveLength(2);
    expect(env.calls()).toBe(0);
    expect(env.db.listDrafts(env.provider.id)).toEqual([]);
    const plan = JSON.parse(
      env.db.getConfiguration(queued.data.jobs[0].configurationHash)!.json
    );
    expect(plan.catalogMapping.fields[0].targetPath).toBe('name');
    expect(plan.sources[0].pageVersionId).toBe(env.pages[0]);
    expect(queued.data.jobs.map((j: { id: string }) => j.id)).toEqual(
      batch.entries.map((e: { id: string }) => e.id)
    );
    const job = queued.data.jobs[0];
    const control = {
      providerId: env.provider.id,
      id: job.id,
      profileId: env.selected.profile.id,
      action: 'start'
    };
    expect((await env.call('extraction/control', 'POST', control)).status).toBe(
      400
    );
    expect(
      (
        await env.call('extraction/control', 'POST', {
          ...control,
          consent: true
        })
      ).status
    ).toBe(202);
    for (
      let n = 0;
      n < 100 &&
      env.db.getExtractionJob(env.provider.id, job.id)?.state !== 'done';
      n++
    )
      await new Promise((r) => setTimeout(r, 10));
    expect(env.db.getExtractionJob(env.provider.id, job.id)?.state).toBe(
      'done'
    );
    expect(
      env.db.getExtractionJob(env.provider.id, queued.data.jobs[1].id)?.state
    ).toBe('queued');
    expect(env.calls()).toBe(1);
    expect(
      env.db
        .listCatalogRecords(env.provider.id)
        .find((r) => r.id === env.records[0]!.id)?.fields.name
    ).toBe('Venue 1');
    expect(
      JSON.parse(env.db.exportApprovedRecords(env.provider.id).json).records
    ).toEqual([]);
    await env.call('extraction/control', 'POST', {
      providerId: env.provider.id,
      id: queued.data.jobs[1].id,
      action: 'cancel'
    });
    expect((await env.call('extractions/batch', 'POST', input)).data).toEqual(
      queued.data
    );
    expect(
      env.db.getExtractionJob(env.provider.id, queued.data.jobs[1].id)?.state
    ).toBe('failed');
  } finally {
    await env.close();
  }
});
it('rejects invalid, stale and cross-provider draft rows before any jobs are created', async () => {
  const env = await setup();
  try {
    const post = (rows: unknown[]) =>
      env.call('extractions/batch/preview', 'POST', {
        providerId: env.provider.id,
        rows
      });
    expect(
      (
        await fetch(
          env.address.origin + '/api/workspace/extractions/batch/preview',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(env.body)
          }
        )
      ).status
    ).toBe(401);
    const other = env.db.saveCatalogRecord({
      kind: 'provider',
      fields: { name: 'Other', website_url: 'https://other.example' },
      expectedVersion: null
    });
    for (const rows of [
      [],
      Array(26).fill(env.rows[0]),
      [env.rows[0], env.rows[0]],
      [{ ...env.rows[0], recordKey: other.id }],
      [{ ...env.rows[0], recordKey: env.provider.id }],
      [{ ...env.rows[0], pageIds: ['missing'] }],
      [{ ...env.rows[0], pageIds: [env.pages[0], env.pages[0]] }]
    ])
      expect((await post(rows)).status).toBe(400);
    expect(
      (await post([{ ...env.rows[0], recipeHash: '0'.repeat(64) }])).status
    ).toBe(409);
    expect(
      (await post([{ ...env.rows[0], profileHash: '0'.repeat(64) }])).status
    ).toBe(409);
    expect((await post([{ ...env.rows[0], recordVersion: 99 }])).status).toBe(
      409
    );
    const foreignPage = (
      await env.call('sources', 'POST', {
        providerId: other.id,
        url: 'https://other.example/page',
        html: '<h1>Cedar Camp</h1>'
      })
    ).data.id;
    expect(
      (await post([{ ...env.rows[0], pageIds: [foreignPage] }])).status
    ).toBe(400);
    expect(env.db.listExtractionJobs(env.provider.id)).toEqual([]);
    expect(env.calls()).toBe(0);
  } finally {
    await env.close();
  }
});
it('rejects stale previews and rolls back earlier batch entries when a later queue generation changed', async () => {
  const env = await setup();
  try {
    const preview = (
      await env.call('extractions/batch/preview', 'POST', env.body)
    ).data;
    const batch = JSON.parse(
      env.db.getConfiguration(preview.previewHash)!.json
    );
    // Queue the second record independently so committing the first batch entry must roll back.
    expect(
      (
        await env.call('extractions', 'POST', {
          providerId: env.provider.id,
          profileId: env.selected.profile.id,
          recipeId: env.recipe.id,
          recordKey: env.records[1]!.id,
          pageIds: [env.pages[1]]
        })
      ).status
    ).toBe(201);
    const result = await env.call('extractions/batch', 'POST', {
      providerId: env.provider.id,
      previewHash: preview.previewHash
    });
    expect(result.status).toBe(409);
    expect(env.db.listExtractionJobs(env.provider.id)).toHaveLength(1);
    expect(
      env.db.getExtractionJob(env.provider.id, batch.entries[0].id)
    ).toBeUndefined();
    expect(
      env.db.getConfiguration(batch.entries[0].configuration.hash)
    ).toBeUndefined();
    expect(env.calls()).toBe(0);
  } finally {
    await env.close();
  }
});
it('binds a preview to its provider, catalog versions and connection configuration', async () => {
  const env = await setup();
  try {
    const preview = (
      await env.call('extractions/batch/preview', 'POST', env.body)
    ).data;
    const commit = (
      providerId = env.provider.id,
      previewHash = preview.previewHash
    ) => env.call('extractions/batch', 'POST', { providerId, previewHash });
    const other = env.db.saveCatalogRecord({
      kind: 'provider',
      fields: { name: 'Other', website_url: 'https://other.example' },
      expectedVersion: null
    });
    expect((await commit(other.id)).status).toBe(400);
    expect((await commit(env.provider.id, '0'.repeat(64))).status).toBe(400);
    const record = env.records[1]!;
    env.db.saveCatalogRecord({
      id: record.id,
      kind: record.kind,
      providerId: record.providerId,
      fields: { name: 'Changed' },
      expectedVersion: record.version
    });
    expect((await commit()).status).toBe(409);
    const frozen = JSON.parse(
      env.db.getConfiguration(preview.previewHash)!.json
    );
    expect(() => env.db.enqueueExtractionBatch(frozen.entries)).toThrow(
      'Catalog record changed'
    );
    expect(env.db.listExtractionJobs(env.provider.id)).toEqual([]);
    const next = await env.call('extractions/batch/preview', 'POST', {
      ...env.body,
      rows: env.rows.map((row) => ({
        ...row,
        recordVersion: row.recordKey === record.id ? 2 : 1
      }))
    });
    env.db.saveProviderProfile(
      { ...env.selected.profile, enabled: false },
      env.selected.configurationHash
    );
    expect((await commit(env.provider.id, next.data.previewHash)).status).toBe(
      409
    );
    const frozenNext = JSON.parse(
      env.db.getConfiguration(next.data.previewHash)!.json
    );
    expect(() => env.db.enqueueExtractionBatch(frozenNext.entries)).toThrow(
      'AI connection changed'
    );
    expect(env.db.listExtractionJobs(env.provider.id)).toEqual([]);
    expect(env.calls()).toBe(0);
  } finally {
    await env.close();
  }
});

it('rolls back earlier job/configuration inserts on a later invalid plan and rejects identity substitution on replay', async () => {
  const env = await setup();
  try {
    const preview = (
      await env.call('extractions/batch/preview', 'POST', env.body)
    ).data;
    const batch = JSON.parse(
      env.db.getConfiguration(preview.previewHash)!.json
    );
    const damaged = structuredClone(batch.entries);
    damaged[1].configuration.hash = '0'.repeat(64);
    expect(() => env.db.enqueueExtractionBatch(damaged)).toThrow(
      'Invalid batch plan hash'
    );
    expect(env.db.listExtractionJobs(env.provider.id)).toEqual([]);
    expect(
      env.db.getConfiguration(batch.entries[0].configuration.hash)
    ).toBeUndefined();
    const jobs = env.db.enqueueExtractionBatch(batch.entries);
    expect(jobs).toHaveLength(2);
    expect(env.db.enqueueExtractionBatch(batch.entries)).toEqual(jobs);
    const substituted = structuredClone(batch.entries);
    substituted[1].maxAttempts = 10;
    expect(() => env.db.enqueueExtractionBatch(substituted)).toThrow(
      'Batch job identity changed'
    );
    expect(env.db.listExtractionJobs(env.provider.id)).toHaveLength(2);
    expect(env.calls()).toBe(0);
  } finally {
    await env.close();
  }
});
