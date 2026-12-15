import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { extractRecord } from '../../extraction/src/index.js';
import { createConfigurationSnapshot } from '../../configuration/src/index.js';
import { openStorage } from './index.js';
import type { ReviewInput } from './reviews.js';

type Storage = ReturnType<typeof openStorage>;
const source = { sourceUrl: 'https://example.com/camp', pageVersionId: 'page', text: 'Camp costs 40 or 41 dollars.' };
function seed(db: Storage) {
  db.addProvider({ id: 'p', name: 'Provider', website: source.sourceUrl });
  db.addProvider({ id: 'other', name: 'Other', website: source.sourceUrl });
  db.enqueueJob({ id: 'page', runId: 'run', providerId: 'p', url: source.sourceUrl, maxAttempts: 1, now: 0 });
  const job = db.claimJob(0, 100)!;
  db.publishPage('page', String(job.lease_token), 1, { finalUrl: source.sourceUrl,
    hash: createHash('sha256').update(source.text).digest('hex'), etag: null, lastModified: null });
}
async function saveDraft(db: Storage, options: { value?: number; inferred?: boolean; missing?: boolean; key?: string } = {}) {
  const recordKey = options.key ?? 'camp';
  const result = await extractRecord({ providerId: 'p', recordKey,
    schema: { type: 'object', properties: { price: { type: 'number', minimum: 0 } }, required: ['price'] },
    sources: [source], rules: options.inferred ? [{ id: 'infer', fieldPath: 'price', instruction: 'Infer from published prices.', mandatory: true, allowInference: true }] : []
  }, { id: 'fixture', extract: async () => options.missing ? [] : [{ recordKey, fieldPath: 'price',
    value: options.value ?? 40, status: options.inferred ? 'inferred' : 'observed',
    evidence: [{ sourceUrl: source.sourceUrl, pageVersionId: source.pageVersionId, snippet: source.text }] }] });
  db.saveExtractionRevision(result.snapshot);
  return result;
}
function review(revisionId: string, changes: Partial<ReviewInput> = {}): ReviewInput {
  return { id: 'review-1', providerId: 'p', revisionId, decision: 'approve', reviewer: 'ahmed',
    reason: 'Checked the published source.', expectedApprovedRevision: null, ...changes };
}

it('exports only explicitly approved drafts with schema, evidence and review provenance', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const draft = await saveDraft(db);
    expect(JSON.parse(db.exportApprovedRecords('p').json).records).toEqual([]);
    expect(db.reviewExtractionRevision(review(draft.revisionId), 10).inserted).toBe(true);
    const exported = db.exportApprovedRecords('p');
    const document = JSON.parse(exported.json);
    expect(document).toMatchObject({ formatVersion: 1, providerId: 'p', records: [{ recordKey: 'camp',
      revisionId: draft.revisionId, data: { price: 40 }, review: { reviewer: 'ahmed', createdAt: 10 },
      sources: [{ pageVersionId: 'page' }] }] });
    expect(createHash('sha256').update(exported.json).digest('hex')).toBe(exported.hash);
    expect(db.exportApprovedRecords('p')).toEqual(exported);
    expect(JSON.parse(db.getExtractionRevision('p', draft.revisionId)!.json).approval).toBe('draft');
  } finally { db.close(); }
});

it('preserves the approved export through newer unreviewed, failed or rejected extractions', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const first = await saveDraft(db);
    db.reviewExtractionRevision(review(first.revisionId));
    const baseline = db.exportApprovedRecords('p');
    const next = await saveDraft(db, { value: 41 });
    await saveDraft(db, { missing: true });
    expect(db.exportApprovedRecords('p')).toEqual(baseline);
    db.reviewExtractionRevision(review(next.revisionId, { id: 'reject-next', decision: 'reject', expectedApprovedRevision: first.revisionId }));
    expect(db.exportApprovedRecords('p')).toEqual(baseline);
    db.reviewExtractionRevision(review(next.revisionId, { id: 'approve-next', expectedApprovedRevision: first.revisionId }));
    expect(JSON.parse(db.exportApprovedRecords('p').json).records[0].data.price).toBe(41);
    expect(db.listExtractionReviews('p', 'camp')).toHaveLength(3);
  } finally { db.close(); }
});

it('rejects stale approval expectations instead of overwriting another review', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const first = await saveDraft(db), next = await saveDraft(db, { value: 41 });
    db.reviewExtractionRevision(review(first.revisionId));
    expect(() => db.reviewExtractionRevision(review(next.revisionId, { id: 'stale' }))).toThrow('refresh');
    expect(db.listExtractionReviews('p', 'camp')).toHaveLength(1);
    expect(JSON.parse(db.exportApprovedRecords('p').json).records[0].revisionId).toBe(first.revisionId);
  } finally { db.close(); }
});

it('deduplicates a retried review ID but rejects reuse with different input', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const draft = await saveDraft(db);
    const input = review(draft.revisionId);
    db.reviewExtractionRevision(input, 10);
    expect(db.reviewExtractionRevision(input, 20)).toEqual({ id: input.id, inserted: false });
    expect(() => db.reviewExtractionRevision({ ...input, reason: 'Changed reason.' })).toThrow('different input');
    expect(db.listExtractionReviews('p', 'camp')[0]?.createdAt).toBe(10);
  } finally { db.close(); }
});

it('blocks approval of unresolved drafts and independently reruns schema validation', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const missing = await saveDraft(db, { missing: true });
    expect(() => db.reviewExtractionRevision(review(missing.revisionId))).toThrow('QA or schema');
    const draft = await saveDraft(db);
    const document = JSON.parse(draft.snapshot.json);
    document.data.price = 'invalid';
    document.facts[0].value = 'invalid';
    const forged = createConfigurationSnapshot(document);
    db.saveExtractionRevision(forged);
    expect(() => db.reviewExtractionRevision(review(forged.hash))).toThrow('QA or schema');
    expect(db.listExtractionReviews('p', 'camp')).toEqual([]);
  } finally { db.close(); }
});

it('requires explicit reviewer acknowledgement before approving permitted inference', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const draft = await saveDraft(db, { inferred: true });
    expect(() => db.reviewExtractionRevision(review(draft.revisionId))).toThrow('inference acknowledgement');
    db.reviewExtractionRevision(review(draft.revisionId, { allowInferred: true }));
    expect(JSON.parse(db.exportApprovedRecords('p').json).records[0]).toMatchObject({
      facts: [{ status: 'inferred' }], review: { allowInferred: true }
    });
  } finally { db.close(); }
});

it('scopes reviews and exports to providers and refuses to revoke approvals by rejection', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const draft = await saveDraft(db);
    expect(() => db.reviewExtractionRevision(review(draft.revisionId, { providerId: 'other' }))).toThrow('cross-provider');
    db.reviewExtractionRevision(review(draft.revisionId));
    expect(() => db.reviewExtractionRevision(review(draft.revisionId, { id: 'revoke', decision: 'reject', expectedApprovedRevision: draft.revisionId }))).toThrow('cannot revoke');
    expect(db.listExtractionReviews('other', 'camp')).toEqual([]);
    expect(JSON.parse(db.exportApprovedRecords('other').json).records).toEqual([]);
    expect(() => db.exportApprovedRecords('missing')).toThrow('Unknown export provider');
  } finally { db.close(); }
});

it('uses one approved version per record and stable record-key ordering', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const z = await saveDraft(db, { key: 'z-camp' });
    const a = await saveDraft(db, { key: 'a-camp' });
    db.reviewExtractionRevision(review(z.revisionId));
    db.reviewExtractionRevision(review(a.revisionId, { id: 'review-a' }));
    expect(JSON.parse(db.exportApprovedRecords('p').json).records.map((record: { recordKey: string }) => record.recordKey)).toEqual(['a-camp', 'z-camp']);
  } finally { db.close(); }
});

it('preserves review history across restarts and blocks database mutation', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'review-restart-'));
  const path = join(directory, 'reviews.sqlite');
  try {
    const db = openStorage(path);
    let exported;
    try { seed(db); const draft = await saveDraft(db); db.reviewExtractionRevision(review(draft.revisionId)); exported = db.exportApprovedRecords('p'); }
    finally { db.close(); }
    const reopened = openStorage(path);
    const inspect = new DatabaseSync(path);
    try {
      expect(reopened.exportApprovedRecords('p')).toEqual(exported);
      expect(reopened.listExtractionReviews('p', 'camp')).toHaveLength(1);
      expect(() => inspect.exec('DELETE FROM extraction_reviews')).toThrow('Immutable review');
      expect(() => inspect.exec("UPDATE extraction_reviews SET reviewer='other'")).toThrow('Immutable review');
      inspect.exec("DROP TRIGGER extraction_revisions_no_update; UPDATE extraction_revisions SET json='{}'");
      expect(() => reopened.exportApprovedRecords('p')).toThrow('hash');
    } finally { inspect.close(); reopened.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('upgrades a populated v7 database and retains draft history for review', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'review-migration-'));
  const path = join(directory, 'reviews.sqlite');
  try {
    const db = openStorage(path);
    let revisionId;
    try { seed(db); revisionId = (await saveDraft(db)).revisionId; } finally { db.close(); }
    const previous = new DatabaseSync(path);
    try { previous.exec('DROP TABLE google_place_cache; DROP TABLE workspace_page_classifications; DROP TABLE workspace_portals; DROP TABLE workspace_collections; DROP TABLE workspace_cancellations; DROP TABLE workspace_manual_sources; DROP TABLE workspace_runs; DROP TABLE workspace_recipes; DROP TABLE catalog_history; DROP TABLE catalog_records; DROP TABLE provider_verifications; DROP TABLE provider_profiles; DROP TABLE entity_identity_keys; DROP TABLE entity_identity_types; DROP INDEX extraction_entity_scope; DROP TABLE extraction_jobs; DROP TABLE extraction_reviews; ALTER TABLE crawl_jobs DROP COLUMN failure_code; ALTER TABLE page_observations DROP COLUMN document_json; PRAGMA user_version=7;'); } finally { previous.close(); }
    const upgraded = openStorage(path);
    try {
      expect(upgraded.listExtractionRevisions('p', 'camp')).toHaveLength(1);
      upgraded.reviewExtractionRevision(review(revisionId));
      expect(JSON.parse(upgraded.exportApprovedRecords('p').json).records).toHaveLength(1);
    } finally { upgraded.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('rejects missing review identity, reason and approval expectation', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const draft = await saveDraft(db);
    for (const change of [{ reviewer: '' }, { reason: ' ' }, { id: '' }, { expectedApprovedRevision: 'bad' }]) {
      expect(() => db.reviewExtractionRevision(review(draft.revisionId, change))).toThrow('Invalid review input');
    }
    expect(db.listExtractionReviews('p', 'camp')).toEqual([]);
  } finally { db.close(); }
});
