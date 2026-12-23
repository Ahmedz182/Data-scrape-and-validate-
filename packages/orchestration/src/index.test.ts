import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { openStorage, openSnapshots } from '../../storage/src/index.js';
import { extractRecord } from '../../extraction/src/index.js';
import type { ExtractionAdapter } from '../../extraction/src/index.js';
import { scheduleExtraction, processNextExtraction, createConfiguredExtractionWorker } from './index.js';

const url = 'https://example.com/camp';
const html = '<main>Camp costs 40 dollars.</main><script>untrusted script</script>';
const schema = { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] };
const request = { id: 'extract-1', providerId: 'p', recordKey: 'camp', adapterId: 'fixture', schema,
  rules: [], pageVersionIds: ['page'], timeoutMs: 100, now: 10 };
const options = { leaseMs: 1000, retryDelayMs: 50, now: () => 10 };
const fixture: ExtractionAdapter = { id: 'fixture', extract: async input => [{
  recordKey: input.recordKey, fieldPath: 'price', status: 'observed', value: 40,
  evidence: [{ sourceUrl: input.sources[0]!.sourceUrl, pageVersionId: input.sources[0]!.pageVersionId, snippet: '40 dollars' }]
}] };

async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'extraction-jobs-'));
  const path = join(directory, 'jobs.sqlite');
  const db = openStorage(path);
  const snapshots = openSnapshots(join(directory, 'snapshots'));
  db.addProvider({ id: 'p', name: 'Fixture', website: url });
  db.addProvider({ id: 'other', name: 'Other', website: url });
  const hash = await snapshots.save(Buffer.from(html));
  db.enqueueJob({ id: 'page', providerId: 'p', runId: 'crawl', url, maxAttempts: 1, now: 0 });
  const job = db.claimJob(0, 100)!;
  db.publishPage('page', String(job.lease_token), 1, { hash, finalUrl: url, etag: null, lastModified: null });
  return { directory, path, db, snapshots, cleanup: async () => { db.close(); await rm(directory, { recursive: true, force: true }); } };
}

it('runs a stored-snapshot job, persists one draft and leaves approval explicit', async () => {
  const env = await setup();
  try {
    const scheduled = scheduleExtraction(env.db, request);
    expect(scheduled.inserted).toBe(true);
    const checked: ExtractionAdapter = { id: 'fixture', extract: async (input, context) => {
      expect(input.sources[0]?.text).toBe('Camp costs 40 dollars.');
      return fixture.extract(input, context);
    } };
    const result = await processNextExtraction(env.db, env.snapshots, checked, options);
    expect(result.state).toBe('done');
    const job = env.db.getExtractionJob('p', request.id)!;
    expect(job).toMatchObject({ state: 'done', attempts: 1, leaseToken: null, lastError: null });
    const stored = env.db.getExtractionRevision('p', job.resultRevisionId!)!;
    expect(JSON.parse(stored.json).data).toEqual({ price: 40 });
    expect(JSON.parse(env.db.exportApprovedRecords('p').json).records).toEqual([]);
    env.db.reviewExtractionRevision({ id: 'review', providerId: 'p', revisionId: stored.hash, decision: 'approve',
      reviewer: 'fixture-reviewer', reason: 'Verified stored evidence.', expectedApprovedRevision: null });
    expect(JSON.parse(env.db.exportApprovedRecords('p').json).records[0].data.price).toBe(40);
    expect((await processNextExtraction(env.db, env.snapshots, fixture, options)).state).toBe('idle');
  } finally { await env.cleanup(); }
});

it('deduplicates a plan and preserves the same entity and revision on intentional rerun', async () => {
  const env = await setup();
  try {
    scheduleExtraction(env.db, request);
    expect(scheduleExtraction(env.db, { ...request, id: 'duplicate' }).inserted).toBe(false);
    await processNextExtraction(env.db, env.snapshots, fixture, options);
    scheduleExtraction(env.db, { ...request, id: 'rerun', generation: 2 });
    await processNextExtraction(env.db, env.snapshots, fixture, options);
    expect(env.db.listExtractionRevisions('p', 'camp')).toHaveLength(1);
  } finally { await env.cleanup(); }
});

it('resolves provider identities and publishes only the context selection bound to the job plan', async () => {
  const env = await setup();
  try {
    const { recordKey: _unused, ...withoutKey } = request;
    const context = { entries: [{ id: 'included', source: 'policy', text: '12345' }, { id: 'omitted', source: 'policy', text: '67890' }], maxCharacters: 5 };
    const identity = { entityType: 'offering', keys: [{ kind: 'external_id' as const, value: 'provider:camp-1' }] };
    const scheduled = scheduleExtraction(env.db, { ...withoutKey, identity, context });
    expect(scheduled.recordKey).toMatch(/^offering:/);
    await processNextExtraction(env.db, env.snapshots, { id: fixture.id, extract: async (input, options) => {
      expect(input.context?.map(entry => entry.id)).toEqual(['included']);
      return fixture.extract(input, options);
    } }, options);
    const draft = env.db.latestExtractionRevision('p', scheduled.recordKey)!;
    expect(JSON.parse(draft.json).context.omitted).toEqual(['omitted']);
    expect(scheduleExtraction(env.db, { ...withoutKey, id: 'repeat', identity, context }).inserted).toBe(false);
  } finally { await env.cleanup(); }
});

it('routes application-selected provider profiles through the queue and refuses stale settings', async () => {
  const env = await setup();
  try {
    const profile = { id: 'api', kind: 'api', provider: 'openai', enabled: true, model: 'test-model', credentialEnv: 'TEST_KEY', maxCalls: 2 };
    const settings = env.db.saveProviderProfile(profile, null);
    const worker = createConfiguredExtractionWorker(env.db, env.snapshots, 'api', {
      environment: { TEST_KEY: 'fixture-key' },
      fetch: async () => Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ facts: [{
        recordKey: 'camp', fieldPath: 'price', value: 40, status: 'observed', confidence: null,
        evidence: [{ sourceUrl: url, pageVersionId: 'page', snippet: '40 dollars' }]
      }] }) }] }] })
    });
    expect(await worker.readiness()).toMatchObject({ ready: true });
    const { adapterId: _unused, ...scheduled } = request;
    worker.schedule(scheduled);
    expect((await worker.process(options)).state).toBe('done');
    expect(worker.usage().calls).toBe(1);
    env.db.saveProviderProfile({ ...profile, enabled: false }, settings.configurationHash);
    expect(() => worker.process(options)).toThrow('settings changed');
  } finally { await env.cleanup(); }
});

it('binds jobs to their adapter and prevents cross-provider source scheduling', async () => {
  const env = await setup();
  try {
    expect(() => scheduleExtraction(env.db, { ...request, providerId: 'other' })).toThrow('cross-provider');
    expect(() => scheduleExtraction(env.db, { ...request, pageVersionIds: ['page', 'page'] })).toThrow('page versions');
    scheduleExtraction(env.db, request);
    expect(env.db.claimExtractionJob('wrong-adapter', 10, 1000)).toBeUndefined();
    expect(env.db.getExtractionJob('other', request.id)).toBeUndefined();
  } finally { await env.cleanup(); }
});

it('recovers an expired lease after restart and fences the old worker from publication', async () => {
  const env = await setup();
  let reopened: ReturnType<typeof openStorage> | undefined;
  let originalClosed = false;
  try {
    scheduleExtraction(env.db, request);
    const old = env.db.claimExtractionJob('fixture', 10, 1000)!;
    env.db.close(); originalClosed = true;
    reopened = openStorage(env.path);
    expect(reopened.claimExtractionJob('fixture', 1009, 1000)).toBeUndefined();
    const next = reopened.claimExtractionJob('fixture', 1010, 1000)!;
    expect(next.attempts).toBe(2);
    const result = await extractRecord({ providerId: 'p', recordKey: 'camp', schema, rules: [],
      sources: [{ sourceUrl: url, pageVersionId: 'page', text: 'Camp costs 40 dollars.' }] }, fixture);
    expect(reopened.publishExtractionJob(old.id, old.leaseToken!, 1011, result.snapshot)).toBe(false);
    expect(reopened.listExtractionRevisions('p', 'camp')).toEqual([]);
    expect(reopened.publishExtractionJob(next.id, next.leaseToken!, 1011, result.snapshot)).toBe(true);
  } finally {
    reopened?.close();
    if (!originalClosed) env.db.close();
    await rm(env.directory, { recursive: true, force: true });
  }
});

it('uses delayed bounded retries and persists safe failure codes instead of provider errors', async () => {
  const env = await setup();
  try {
    scheduleExtraction(env.db, { ...request, maxAttempts: 2 });
    const failing: ExtractionAdapter = { id: 'fixture', extract: async () => { throw new Error('private provider error with credentials'); } };
    expect((await processNextExtraction(env.db, env.snapshots, failing, options)).state).toBe('attempt_failed');
    expect(env.db.getExtractionJob('p', request.id)).toMatchObject({ state: 'queued', lastError: 'extraction_failed', attempts: 1 });
    expect((await processNextExtraction(env.db, env.snapshots, fixture, { ...options, now: () => 59 })).state).toBe('idle');
    await processNextExtraction(env.db, env.snapshots, failing, { ...options, now: () => 60 });
    expect(env.db.getExtractionJob('p', request.id)).toMatchObject({ state: 'failed', attempts: 2 });
    expect(env.db.claimExtractionJob('fixture', 10000, 1000)).toBeUndefined();
    expect(env.db.listExtractionRevisions('p', 'camp')).toEqual([]);
  } finally { await env.cleanup(); }
});

it('marks an exhausted expired lease as failed instead of claiming it again', async () => {
  const env = await setup();
  try {
    scheduleExtraction(env.db, { ...request, maxAttempts: 1 });
    env.db.claimExtractionJob('fixture', 10, 1000);
    expect(env.db.claimExtractionJob('fixture', 1010, 1000)).toBeUndefined();
    expect(env.db.getExtractionJob('p', request.id)).toMatchObject({ state: 'failed', lastError: 'lease_expired' });
  } finally { await env.cleanup(); }
});

it('rejects too-short leases and changed source metadata before adapter execution', async () => {
  const env = await setup();
  const inspect = new DatabaseSync(env.path);
  try {
    const extract = vi.fn(fixture.extract);
    scheduleExtraction(env.db, request);
    await processNextExtraction(env.db, env.snapshots, { id: 'fixture', extract }, { ...options, leaseMs: 100 });
    expect(env.db.getExtractionJob('p', request.id)?.lastError).toBe('invalid_plan');
    expect(extract).not.toHaveBeenCalled();
    scheduleExtraction(env.db, { ...request, id: 'changed', generation: 2 });
    inspect.exec("UPDATE page_observations SET hash='" + '0'.repeat(64) + "' WHERE job_id='page'");
    await processNextExtraction(env.db, env.snapshots, { id: 'fixture', extract }, options);
    expect(env.db.getExtractionJob('p', 'changed')?.lastError).toBe('source_unavailable');
    expect(extract).not.toHaveBeenCalled();
  } finally { inspect.close(); await env.cleanup(); }
});

it('rejects corrupted or oversized source snapshots before calling an adapter', async () => {
  const env = await setup();
  try {
    const extract = vi.fn(fixture.extract);
    scheduleExtraction(env.db, { ...request, maxHtmlBytes: 5 });
    await processNextExtraction(env.db, env.snapshots, { id: 'fixture', extract }, options);
    expect(extract).not.toHaveBeenCalled();
    expect(env.db.getExtractionJob('p', request.id)?.lastError).toBe('source_unavailable');
    scheduleExtraction(env.db, { ...request, id: 'corrupt', generation: 2 });
    await processNextExtraction(env.db, { read: async () => Buffer.from('wrong bytes') }, { id: 'fixture', extract }, options);
    expect(extract).not.toHaveBeenCalled();
    expect(env.db.getExtractionJob('p', 'corrupt')?.lastError).toBe('source_unavailable');
  } finally { await env.cleanup(); }
});

it('rolls back a persisted draft if the job completion write fails', async () => {
  const env = await setup();
  const inspect = new DatabaseSync(env.path);
  try {
    scheduleExtraction(env.db, request);
    inspect.exec("CREATE TRIGGER fail_completion BEFORE UPDATE ON extraction_jobs WHEN NEW.state='done' BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
    expect((await processNextExtraction(env.db, env.snapshots, fixture, options)).state).toBe('attempt_failed');
    expect(env.db.listExtractionRevisions('p', 'camp')).toEqual([]);
    expect(env.db.getExtractionJob('p', request.id)).toMatchObject({ state: 'queued', lastError: 'publication_failed' });
  } finally { inspect.close(); await env.cleanup(); }
});

it('refuses publication when a draft differs from the immutable plan', async () => {
  const env = await setup();
  try {
    scheduleExtraction(env.db, request);
    const job = env.db.claimExtractionJob('fixture', 10, 1000)!;
    const different = await extractRecord({ providerId: 'p', recordKey: 'different-record', schema, rules: [],
      sources: [{ sourceUrl: url, pageVersionId: 'page', text: 'Camp costs 40 dollars.' }] }, fixture);
    expect(() => env.db.publishExtractionJob(job.id, job.leaseToken!, 11, different.snapshot)).toThrow('job plan');
    expect(env.db.listExtractionRevisions('p', 'different-record')).toEqual([]);
    expect(env.db.getExtractionJob('p', job.id)?.state).toBe('leased');
  } finally { await env.cleanup(); }
});

it('honors cancellation and cannot publish after its lease expires during extraction', async () => {
  const env = await setup();
  try {
    scheduleExtraction(env.db, request);
    let now = 10;
    const late: ExtractionAdapter = { id: 'fixture', extract: async (input, context) => { now = 1010; return fixture.extract(input, context); } };
    expect((await processNextExtraction(env.db, env.snapshots, late, { ...options, now: () => now })).state).toBe('lease_lost');
    expect(env.db.listExtractionRevisions('p', 'camp')).toEqual([]);
    const controller = new AbortController(); controller.abort(new Error('Cancelled'));
    await expect(processNextExtraction(env.db, env.snapshots, fixture, { ...options, signal: controller.signal })).rejects.toThrow('Cancelled');
  } finally { await env.cleanup(); }
});

it('migrates a populated v8 database and protects job identity from mutation', async () => {
  const env = await setup();
  let reopened: ReturnType<typeof openStorage> | undefined;
  let originalClosed = false;
  try {
    env.db.close(); originalClosed = true;
    const previous = new DatabaseSync(env.path);
    try { previous.exec('DROP TABLE google_place_cache; DROP TABLE workspace_page_classifications; DROP TABLE workspace_portals; DROP TABLE workspace_collections; DROP TABLE workspace_cancellations; DROP TABLE workspace_manual_sources; DROP TABLE workspace_runs; DROP TABLE workspace_recipes; DROP TABLE catalog_history; DROP TABLE catalog_records; DROP TABLE provider_verifications; DROP TABLE provider_profiles; DROP TABLE entity_identity_keys; DROP TABLE entity_identity_types; DROP INDEX extraction_entity_scope; DROP TABLE extraction_jobs; ALTER TABLE crawl_jobs DROP COLUMN failure_code; ALTER TABLE page_observations DROP COLUMN document_json; PRAGMA user_version=8;'); } finally { previous.close(); }
    reopened = openStorage(env.path);
    expect(reopened.getPageObservation('p', 'page')?.sourceUrl).toBe(url);
    scheduleExtraction(reopened, request);
    const inspect = new DatabaseSync(env.path);
    try {
      expect(inspect.prepare('PRAGMA user_version').get()?.user_version).toBe(19);
      expect(() => inspect.exec("UPDATE extraction_jobs SET adapter_id='other'")).toThrow('Immutable extraction job identity');
    } finally { inspect.close(); }
    expect((await processNextExtraction(reopened, env.snapshots, fixture, options)).state).toBe('done');
  } finally {
    reopened?.close();
    if (!originalClosed) env.db.close();
    await rm(env.directory, { recursive: true, force: true });
  }
});

it('rejects mapping substitution at publication and exports the frozen nested price patch', async () => {
 const env = await setup();
 try {
  const catalogMapping = {version:1 as const,targetKind:'offering' as const,fields:[{sourceField:'price',targetPath:'pricing.baseCost'}]};
  scheduleExtraction(env.db,{...request,catalogMapping});
  const job=env.db.claimExtractionJob('fixture',10,1000)!;
  const sources=[{sourceUrl:url,pageVersionId:'page',text:'Camp costs 40 dollars.'}];
  for(const substituted of [undefined,{...catalogMapping,fields:[{sourceField:'price',targetPath:'pricing.registrationDeposit'}]}]) {
   const result=await extractRecord({providerId:'p',recordKey:'camp',schema,rules:[],sources,...(substituted?{catalogMapping:substituted}:{})},fixture);
   expect(()=>env.db.publishExtractionJob(job.id,job.leaseToken!,11,result.snapshot)).toThrow('job plan');
  }
  const result=await extractRecord({providerId:'p',recordKey:'camp',schema,rules:[],sources,catalogMapping},fixture);
  expect(env.db.publishExtractionJob(job.id,job.leaseToken!,11,result.snapshot)).toBe(true);
  env.db.reviewExtractionRevision({id:'review',providerId:'p',revisionId:result.revisionId,decision:'approve',reviewer:'Fixture',reason:'Checked',expectedApprovedRevision:null});
  const exported=JSON.parse(env.db.exportApprovedRecords('p').json).records[0];
  expect(exported.catalogPatch).toEqual({pricing:{baseCost:40}});
  expect(exported.data).toEqual({price:40});
  expect(exported.facts[0].evidence[0].snippet).toBe('40 dollars');
 } finally {await env.cleanup();}
});
