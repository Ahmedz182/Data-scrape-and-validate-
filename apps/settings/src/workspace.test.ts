import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';
it('runs the authenticated source → extraction → review → catalog/export workflow without live services', async () => {
    const env = await workspaceFixture();
    try {
        expect((await fetch(env.address.origin + '/api/workspace/state')).status).toBe(401);
        const p = (await env.call('catalog', 'POST', { kind: 'provider', fields: { name: 'Cedar programs', website_url: 'https://example.com' }, expectedVersion: null })).data;
        const l = (await env.call('catalog', 'POST', { kind: 'location', providerId: p.id, fields: { name: 'Original venue' }, expectedVersion: null })).data;
        const providerId = p.id;
        expect((await env.call('sources', 'POST', { providerId, url: 'https://elsewhere.example/page', html: '<h1>Cedar Camp</h1>' })).status).toBe(400);
        const source = await env.call('sources', 'POST', { providerId, url: 'https://example.com/camp', html: '<h1>Cedar Camp</h1><script>untrusted()</script>' });
        expect(source.status).toBe(201);
        const preview = await env.call('source?providerId=' + providerId + '&id=' + source.data.id);
        expect(preview.data.text).toContain('Cedar Camp');
        expect(preview.data.text).not.toContain('untrusted()');
        const recipe = (await env.call('recipes', 'PUT', { expectedHash: null, recipe: { name: 'Name', schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false }, rules: [{ id: 'name', fieldPath: 'name', instruction: 'Use a source quote.', mandatory: true, allowInference: false }], context: { entries: [], maxCharacters: 0 } } })).data;
        env.db.saveProviderProfile({ id: 'fixture', kind: 'api', provider: 'openai', model: 'fixture-model', enabled: true, credentialEnv: 'TEST_KEY' }, null);
        const job = await env.call('extractions', 'POST', { providerId, profileId: 'fixture', recipeId: recipe.id, pageIds: [source.data.id], recordKey: l.id });
        expect(job.status).toBe(201);
        expect(env.calls()).toBe(0);
        const control = { providerId, id: job.data.id, profileId: 'fixture', action: 'start' };
        expect((await env.call('extraction/control', 'POST', control)).status).toBe(400);
        expect(env.calls()).toBe(0);
        expect((await env.call('extraction/control', 'POST', { ...control, consent: true })).status).toBe(202);
        let revisionId = '';
        for (let n = 0; n < 100; n++) {
            const stored = env.db.getExtractionJob(providerId, job.data.id);
            if (stored?.resultRevisionId) {
                revisionId = stored.resultRevisionId;
                break;
            }
            await new Promise(r => setTimeout(r, 10));
        }
        expect(revisionId).toMatch(/^[a-f0-9]{64}$/);
        expect(env.calls()).toBe(1);
        const state = (await env.call('state?providerId=' + providerId)).data;
        expect(state.sources[0].sourceKind).toBe('manual_upload');
        expect(state.drafts[0].document).toBeUndefined();
        expect(state.drafts[0].status).toBe('validated');
        const draft = (await env.call('draft?providerId=' + providerId + '&id=' + revisionId)).data;
        expect(draft.document.data).toEqual({ name: 'Cedar Camp' });
        expect(JSON.parse((await env.call('export?providerId=' + providerId + '&kind=approved')).data.json).records).toHaveLength(0);
        expect((await env.call('catalog/apply', 'POST', { providerId, recordId: l.id, revisionId, expectedVersion: 1 })).status).toBe(400);
        const decision = { providerId, revisionId, decision: 'approve', reviewer: 'Fixture reviewer', reason: 'Verified quote', expectedApprovedRevision: null, allowInferred: false };
        expect((await env.call('reviews', 'POST', decision)).status).toBe(200);
        expect((await env.call('reviews', 'POST', decision)).status).toBe(409);
        const applied = await env.call('catalog/apply', 'POST', { providerId, recordId: l.id, revisionId, expectedVersion: 1 });
        expect(applied.status).toBe(200);
        expect(applied.data.fields.name).toBe('Cedar Camp');
        expect(applied.data.onHold).toBe(true);
        expect(JSON.parse((await env.call('export?providerId=' + providerId + '&kind=approved')).data.json).records).toHaveLength(1);
        const exported = JSON.parse((await env.call('export?providerId=' + providerId + '&kind=catalog')).data.json);
        expect(exported.provider.locations[0].name).toBe('Cedar Camp');
        // A scoped cancellation cannot publish into the cancelled job or consume another job.
        const cancelled = (await env.call('extractions', 'POST', { providerId, profileId: 'fixture', recipeId: recipe.id, pageIds: [source.data.id], recordKey: l.id })).data;
        expect(env.db.nextExtractionGeneration(providerId, l.id)).toBe(3);
        const lease = env.db.claimExtractionJob(env.db.listProviderProfiles()[0]!.adapterId, Date.now(), 60000, cancelled.id)!;
        await env.call('extraction/control', 'POST', { providerId, id: cancelled.id, action: 'cancel' });
        expect(env.db.failExtractionJob(cancelled.id, lease.leaseToken!, Date.now(), 0, 'extraction_failed')).toBe(false);
        expect((await env.call('extraction/control', 'POST', { providerId, id: cancelled.id, profileId: 'fixture', action: 'start', consent: true })).status).toBe(400);
    }
    finally {
        await env.close();
    }
});
it('creates paused bounded crawls, requires consent and retains local access protections', async () => {
    const env = await workspaceFixture();
    try {
        const p = env.db.saveCatalogRecord({ kind: 'provider', fields: { name: 'Cedar', website_url: 'https://example.com' }, expectedVersion: null });
        const body = { providerId: p.id, seedUrl: 'https://example.com/camp', maxPages: 1, maxDepth: 0, consent: true };
        const run = (await env.call('runs', 'POST', body)).data;
        expect(env.crawls()).toBe(0);
        expect(env.db.listWorkspaceRuns(p.id)[0]?.state).toBe('paused');
        expect((await env.call('run/control', 'POST', { providerId: p.id, id: run.id, action: 'start' })).status).toBe(400);
        expect((await env.call('run/control', 'POST', { providerId: p.id, id: run.id, action: 'start', consent: true })).status).toBe(202);
        for (let n = 0; n < 100; n++) {
            if (env.db.listWorkspaceRuns(p.id)[0]?.state === 'completed')
                break;
            await new Promise(r => setTimeout(r, 20));
        }
        expect(env.db.listWorkspaceRuns(p.id)[0]?.state).toBe('completed');
        expect(env.crawls()).toBe(2);
        const cross = await fetch(env.address.origin + '/api/workspace/catalog', { method: 'POST', headers: { cookie: env.cookie, origin: 'https://untrusted.example', 'content-type': 'application/json' }, body: JSON.stringify({ id: randomUUID() }) });
        expect(cross.status).toBe(403);
    }
    finally {
        await env.close();
    }
});
