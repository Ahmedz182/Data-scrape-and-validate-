import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { extractRecord } from '../../extraction/src/index.js';
import { createConfigurationSnapshot } from '../../configuration/src/index.js';
import { openStorage } from './index.js';

type Storage = ReturnType<typeof openStorage>;
const source = { sourceUrl: 'https://example.com/camp', pageVersionId: 'page-1', text: 'Camp costs 40 dollars.' };
const schema = { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] };
const hash = createHash('sha256').update(source.text).digest('hex');

function seed(db: Storage) {
  db.addProvider({ id: 'provider', name: 'Fixture', website: source.sourceUrl });
  db.enqueueJob({ id: source.pageVersionId, providerId: 'provider', runId: 'run', url: source.sourceUrl, maxAttempts: 1, now: 0 });
  const job = db.claimJob(0, 100)!;
  expect(db.publishPage(String(job.id), String(job.lease_token), 1, { finalUrl: source.sourceUrl, hash, etag: null, lastModified: null })).toBe(true);
}

const draft = (value = 40) => extractRecord({ providerId: 'provider', recordKey: 'camp', schema, rules: [], sources: [source] }, {
  id: 'fixture', extract: async () => [{ recordKey: 'camp', fieldPath: 'price', status: 'observed', value,
    evidence: [{ sourceUrl: source.sourceUrl, pageVersionId: source.pageVersionId, snippet: source.text }] }]
});

it('persists and deduplicates immutable draft revisions across restarts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'extraction-restart-'));
  const path = join(directory, 'drafts.sqlite');
  const result = await draft();
  try {
    const first = openStorage(path);
    try {
      seed(first);
      expect(first.saveExtractionRevision(result.snapshot, 10)).toEqual({ hash: result.revisionId, inserted: true });
      expect(first.saveExtractionRevision(result.snapshot, 20).inserted).toBe(false);
    } finally { first.close(); }
    const second = openStorage(path);
    try {
      expect(second.getExtractionRevision('provider', result.revisionId)).toEqual({ ...result.snapshot, createdAt: 10 });
      expect(second.listExtractionRevisions('provider', 'camp')).toHaveLength(1);
      expect(second.latestExtractionRevision('provider', 'camp')?.hash).toBe(result.revisionId);
      expect(second.getExtractionRevision('other-provider', result.revisionId)).toBeUndefined();
      expect(second.listExtractionRevisions('other-provider', 'camp')).toEqual([]);
      expect(second.latestExtractionRevision('provider', 'missing')).toBeUndefined();
    } finally { second.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('retains history and does not promote an old revision when retried', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const first = await draft(40), second = await draft(41);
    db.saveExtractionRevision(first.snapshot, 100);
    db.saveExtractionRevision(second.snapshot, 50);
    db.saveExtractionRevision(first.snapshot, 200);
    expect(db.listExtractionRevisions('provider', 'camp').map(row => row.hash)).toEqual([first.revisionId, second.revisionId]);
    expect(db.latestExtractionRevision('provider', 'camp')?.hash).toBe(second.revisionId);
  } finally { db.close(); }
});

it('rejects missing, cross-provider and mismatched-URL source references atomically', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    db.addProvider({ id: 'other-provider', name: 'Other', website: source.sourceUrl });
    const result = await draft();
    for (const change of [
      { providerId: 'other-provider', entityId: createHash('sha256').update(JSON.stringify(['other-provider', 'camp'])).digest('hex') },
      { sources: [{ ...result.sources[0], pageVersionId: 'missing' }] },
      { sources: [{ ...result.sources[0], sourceUrl: 'https://example.com/other' }] }
    ]) {
      const document = { ...JSON.parse(result.snapshot.json), ...change };
      expect(() => db.saveExtractionRevision(createConfigurationSnapshot(document))).toThrow('extraction source');
    }
    expect(db.listExtractionRevisions('provider', 'camp')).toEqual([]);
    expect(db.listExtractionRevisions('other-provider', 'camp')).toEqual([]);
  } finally { db.close(); }
});

it('rejects tampered hashes, incorrect identity, approval changes and duplicate page versions', async () => {
  const db = openStorage(':memory:');
  try {
    seed(db);
    const result = await draft();
    expect(() => db.saveExtractionRevision({ ...result.snapshot, json: '{}' })).toThrow('hash');
    for (const change of [
      { entityId: 'forged' }, { approval: 'approved' },
      { sources: [result.sources[0], result.sources[0]] }, { sources: [] }, { formatVersion: 99 }
    ]) {
      expect(() => db.saveExtractionRevision(createConfigurationSnapshot({ ...JSON.parse(result.snapshot.json), ...change }))).toThrow();
    }
    expect(() => db.saveExtractionRevision(result.snapshot, -1)).toThrow('timestamp');
    expect(db.listExtractionRevisions('provider', 'camp')).toEqual([]);
  } finally { db.close(); }
});

it('rolls back the entity and revision if saving a provenance link fails', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'extraction-atomic-'));
  const path = join(directory, 'drafts.sqlite');
  const db = openStorage(path);
  const inspect = new DatabaseSync(path);
  try {
    seed(db);
    inspect.exec("CREATE TRIGGER fail_source BEFORE INSERT ON extraction_revision_sources BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
    const result = await draft();
    expect(() => db.saveExtractionRevision(result.snapshot)).toThrow('fixture failure');
    expect(inspect.prepare('SELECT count(*) AS n FROM extraction_entities').get()?.n).toBe(0);
    expect(inspect.prepare('SELECT count(*) AS n FROM extraction_revisions').get()?.n).toBe(0);
    inspect.exec('DROP TRIGGER fail_source');
    expect(db.saveExtractionRevision(result.snapshot).inserted).toBe(true);
  } finally { inspect.close(); db.close(); rmSync(directory, { recursive: true, force: true }); }
});

it('enforces database immutability and detects corrupted persisted payloads', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'extraction-integrity-'));
  const path = join(directory, 'drafts.sqlite');
  const db = openStorage(path);
  const inspect = new DatabaseSync(path);
  try {
    seed(db);
    const result = await draft();
    db.saveExtractionRevision(result.snapshot);
    for (const table of ['extraction_entities', 'extraction_revisions', 'extraction_revision_sources']) {
      expect(() => inspect.exec(`DELETE FROM ${table}`)).toThrow('Immutable extraction');
    }
    expect(() => inspect.exec("UPDATE extraction_revisions SET json='{}'")).toThrow('Immutable extraction');
    // Simulate corruption outside the supported API; reads must not trust it.
    inspect.exec("DROP TRIGGER extraction_revisions_no_update; UPDATE extraction_revisions SET json='{}'");
    expect(() => db.getExtractionRevision('provider', result.revisionId)).toThrow('hash');
  } finally { inspect.close(); db.close(); rmSync(directory, { recursive: true, force: true }); }
});

it('upgrades a populated v6 database without losing crawler history', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'extraction-migration-'));
  const path = join(directory, 'drafts.sqlite');
  try {
    const original = openStorage(path);
    try { seed(original); } finally { original.close(); }
    const previous = new DatabaseSync(path);
    try {
      // Remove later additions, restoring the pre-extraction schema.
      previous.exec('DROP TABLE google_place_cache; DROP TABLE workspace_page_classifications; DROP TABLE workspace_portals; DROP TABLE workspace_collections; DROP TABLE workspace_cancellations; DROP TABLE workspace_manual_sources; DROP TABLE workspace_runs; DROP TABLE workspace_recipes; DROP TABLE catalog_history; DROP TABLE catalog_records; DROP TABLE provider_verifications; DROP TABLE provider_profiles; DROP TABLE entity_identity_keys; DROP TABLE entity_identity_types; DROP TABLE extraction_jobs; DROP TABLE extraction_reviews; DROP TABLE extraction_revision_sources; DROP TABLE extraction_revisions; DROP TABLE extraction_entities; DROP INDEX page_observation_source; ALTER TABLE crawl_jobs DROP COLUMN failure_code; ALTER TABLE page_observations DROP COLUMN document_json; PRAGMA user_version=6;');
    } finally { previous.close(); }
    const upgraded = openStorage(path);
    try {
      expect(upgraded.latestPage('provider', source.sourceUrl)?.job_id).toBe(source.pageVersionId);
      const result = await draft();
      expect(upgraded.saveExtractionRevision(result.snapshot).inserted).toBe(true);
    } finally { upgraded.close(); }
    const inspect = new DatabaseSync(path);
    try { expect(inspect.prepare('PRAGMA user_version').get()?.user_version).toBe(17); } finally { inspect.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
