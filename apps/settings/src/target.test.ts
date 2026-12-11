import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';
import { extractRecord } from '../../../packages/extraction/src/index.js';
import { createConfigurationSnapshot } from '../../../packages/configuration/src/index.js';
async function setup() {
  const env = await workspaceFixture();
  const provider = env.db.saveCatalogRecord({
    kind: 'provider',
    fields: { name: 'Original provider', website_url: 'https://example.com' },
    expectedVersion: null
  });
  const location = env.db.saveCatalogRecord({
    kind: 'location',
    providerId: provider.id,
    fields: { name: 'Original venue' },
    expectedVersion: null
  });
  const source = (
    await env.call('sources', 'POST', {
      providerId: provider.id,
      url: 'https://example.com/camp',
      html: '<p>Cedar Camp</p>'
    })
  ).data;
  const recipe = env.db.saveRecipe(
    {
      name: 'Names',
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
    },
    'target-recipe',
    null
  );
  env.db.saveProviderProfile(
    {
      id: 'target-ai',
      kind: 'api',
      provider: 'openai',
      model: 'fixture',
      credentialEnv: 'TEST_KEY',
      enabled: true
    },
    null
  );
  const profile = env.db.listProviderProfiles()[0]!;
  return { ...env, provider, location, source, recipe, profile };
}
it('keeps single-job target labels frozen through catalog edits, provider invocation, review and export', async () => {
  const env = await setup();
  try {
    const queued = await env.call('extractions', 'POST', {
      providerId: env.provider.id,
      profileId: env.profile.profile.id,
      recipeId: env.recipe.id,
      pageIds: [env.source.id],
      recordKey: env.location.id
    });
    expect(queued.status).toBe(201);
    const plan = JSON.parse(
      env.db.getConfiguration(queued.data.configurationHash)!.json
    );
    expect(plan.target.record).toMatchObject({
      id: env.location.id,
      name: 'Original venue',
      catalogVersion: 1
    });
    env.db.saveCatalogRecord({
      id: env.location.id,
      kind: 'location',
      providerId: env.provider.id,
      fields: { name: 'Renamed venue' },
      expectedVersion: 1
    });
    env.db.saveCatalogRecord({
      id: env.provider.id,
      kind: 'provider',
      fields: { name: 'Renamed provider', website_url: 'https://example.com' },
      expectedVersion: 1
    });
    const started = await env.call('extraction/control', 'POST', {
      providerId: env.provider.id,
      id: queued.data.id,
      profileId: env.profile.profile.id,
      action: 'start',
      consent: true
    });
    expect(started.status).toBe(202);
    for (
      let n = 0;
      n < 100 &&
      !env.db.getExtractionJob(env.provider.id, queued.data.id)
        ?.resultRevisionId;
      n++
    )
      await new Promise((r) => setTimeout(r, 10));
    const revision = env.db.getExtractionJob(
      env.provider.id,
      queued.data.id
    )?.resultRevisionId;
    expect(revision).toMatch(/^[a-f0-9]{64}$/);
    expect(env.targets()).toEqual([plan.target]);
    const review = await env.call(
      'draft?providerId=' + env.provider.id + '&id=' + revision
    );
    expect(review.data.document.target.provider.name).toBe('Original provider');
    expect(review.data.document.target.record.name).toBe('Original venue');
    expect(review.data.catalogPreview.expectedVersion).toBe(2);
    expect(review.data.catalogPreview.changes[0].before.value).toBe(
      'Renamed venue'
    );
    expect(
      (
        await env.call('reviews', 'POST', {
          providerId: env.provider.id,
          revisionId: revision,
          decision: 'approve',
          reviewer: 'Fixture',
          reason: 'Checked source',
          expectedApprovedRevision: null,
          allowInferred: false
        })
      ).status
    ).toBe(200);
    expect(
      JSON.parse(env.db.exportApprovedRecords(env.provider.id).json).records[0]
        .target
    ).toEqual(plan.target);
    expect(
      env.db.listCatalogRecords().find((r) => r.id === env.location.id)?.fields
        .name
    ).toBe('Renamed venue');
    expect(env.calls()).toBe(1);
    expect(env.crawls()).toBe(0);
  } finally {
    await env.close();
  }
});
it('binds batch target identity to immutable publication and rejects omitted or substituted targets', async () => {
  const env = await setup();
  try {
    const preview = (
      await env.call('extractions/batch/preview', 'POST', {
        providerId: env.provider.id,
        rows: [
          {
            recordKey: env.location.id,
            recordVersion: 1,
            recipeId: env.recipe.id,
            recipeHash: env.recipe.configurationHash,
            profileId: env.profile.profile.id,
            profileHash: env.profile.configurationHash,
            pageIds: [env.source.id]
          }
        ]
      })
    ).data;
    const batch = JSON.parse(
        env.db.getConfiguration(preview.previewHash)!.json
      ),
      plan = JSON.parse(batch.entries[0].configuration.json);
    expect(plan.target.record.name).toBe('Original venue');
    const queued = (
      await env.call('extractions/batch', 'POST', {
        providerId: env.provider.id,
        previewHash: preview.previewHash
      })
    ).data;
    const now = Date.now(),
      job = env.db.claimExtractionJob(
        env.profile.adapterId,
        now,
        10000,
        queued.jobs[0].id
      )!;
    const draft = await extractRecord(
      {
        providerId: env.provider.id,
        recordKey: env.location.id,
        target: plan.target,
        schema: plan.schema,
        catalogMapping: plan.catalogMapping,
        rules: plan.rules,
        context: plan.context,
        sources: [
          {
            pageVersionId: env.source.id,
            sourceUrl: 'https://example.com/camp',
            text: 'Cedar Camp'
          }
        ]
      },
      {
        id: env.profile.adapterId,
        extract: async (request) => [
          {
            recordKey: request.recordKey,
            fieldPath: 'name',
            status: 'observed',
            value: 'Cedar Camp',
            evidence: [
              {
                sourceUrl: 'https://example.com/camp',
                pageVersionId: env.source.id,
                snippet: 'Cedar Camp'
              }
            ]
          }
        ]
      }
    );
    const changed = JSON.parse(draft.snapshot.json);
    changed.target.record.name = 'Another venue';
    expect(() =>
      env.db.publishExtractionJob(
        job.id,
        job.leaseToken!,
        now + 1,
        createConfigurationSnapshot(changed)
      )
    ).toThrow('job plan');
    delete changed.target;
    expect(() =>
      env.db.publishExtractionJob(
        job.id,
        job.leaseToken!,
        now + 2,
        createConfigurationSnapshot(changed)
      )
    ).toThrow('job plan');
    expect(env.db.getExtractionJob(env.provider.id, job.id)?.state).toBe(
      'leased'
    );
    expect(
      env.db.publishExtractionJob(
        job.id,
        job.leaseToken!,
        now + 3,
        draft.snapshot
      )
    ).toBe(true);
    expect(env.calls()).toBe(0);
  } finally {
    await env.close();
  }
});
