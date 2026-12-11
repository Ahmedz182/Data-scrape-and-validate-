import { parseExtractionTarget } from '../../contracts/src/index.js';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

type Snapshot = { hash: string; json: string };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const isDigest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value === value.trim();

export function parseExtractionSnapshot(snapshot: Snapshot) {
  if (!isDigest(snapshot.hash) || digest(snapshot.json) !== snapshot.hash) throw new Error('Invalid extraction snapshot hash');
  const document = JSON.parse(snapshot.json);
  if (!document || document.formatVersion !== 1 || document.approval !== 'draft' ||
      !isText(document.providerId) || !isText(document.recordKey) ||
      document.entityId !== digest(JSON.stringify([document.providerId, document.recordKey])) ||
      !['validated', 'needs_review'].includes(document.status) ||
      !document.schema || typeof document.schema !== 'object' ||
      !Array.isArray(document.facts) || !Array.isArray(document.rules) || !Array.isArray(document.issues) ||
      !document.validation || typeof document.validation.valid !== 'boolean' ||
      !document.data || typeof document.data !== 'object' || Array.isArray(document.data) ||
      !Array.isArray(document.sources) || !document.sources.length || document.sources.length > 20) {
    throw new Error('Invalid extraction draft envelope');
  }
  if (document.target) parseExtractionTarget(document.target, document.providerId, document.recordKey);
  const sources: { sourceUrl: string; pageVersionId: string; textSha256: string }[] = [];
  const versions = new Set<string>();
  for (const source of document.sources) {
    if (!source || !isText(source.sourceUrl) || !isText(source.pageVersionId) || !isDigest(source.textSha256) || versions.has(source.pageVersionId)) {
      throw new Error('Invalid extraction sources');
    }
    const url = new URL(source.sourceUrl);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid extraction source URL');
    versions.add(source.pageVersionId);
    sources.push(source);
  }
  return { providerId: String(document.providerId), recordKey: String(document.recordKey), entityId: String(document.entityId), sources, document };
}

export function extractionStorage(db: DatabaseSync) {
  const read = (row: Record<string, unknown> | undefined) => {
    if (!row) return undefined;
    const snapshot = { hash: String(row.hash), json: String(row.json) };
    parseExtractionSnapshot(snapshot);
    return { ...snapshot, createdAt: Number(row.created_at) };
  };
  return {
    // Accept only trusted engine snapshots; this checks integrity and ownership, not semantic QA.
    saveExtractionRevision(snapshot: Snapshot, now = Date.now()) {
      if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid extraction timestamp');
      parseExtractionSnapshot(snapshot);
      db.exec('BEGIN IMMEDIATE');
      try {
        const saved = saveExtractionRevisionInTransaction(db, snapshot, now);
        db.exec('COMMIT');
        return saved;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    getExtractionRevision(providerId: string, hash: string) {
      return read(db.prepare('SELECT r.hash,r.json,r.created_at FROM extraction_revisions r JOIN extraction_entities e ON e.id=r.entity_id WHERE e.provider_id=? AND r.hash=?').get(providerId, hash));
    },
    listExtractionRevisions(providerId: string, recordKey: string) {
      return db.prepare('SELECT r.hash,r.json,r.created_at FROM extraction_revisions r JOIN extraction_entities e ON e.id=r.entity_id WHERE e.provider_id=? AND e.record_key=? ORDER BY r.sequence').all(providerId, recordKey).map(row => read(row)!);
    },
    latestExtractionRevision(providerId: string, recordKey: string) {
      return read(db.prepare('SELECT r.hash,r.json,r.created_at FROM extraction_revisions r JOIN extraction_entities e ON e.id=r.entity_id WHERE e.provider_id=? AND e.record_key=? ORDER BY r.sequence DESC LIMIT 1').get(providerId, recordKey));
    }
  };
}

// The caller owns the transaction, including any job-state update.
export function saveExtractionRevisionInTransaction(db: DatabaseSync, snapshot: Snapshot, now: number) {
  const document = parseExtractionSnapshot(snapshot);
  for (const source of document.sources) {
    const page = db.prepare('SELECT 1 FROM page_observations WHERE provider_id=? AND job_id=? AND final_url=?').get(document.providerId, source.pageVersionId, source.sourceUrl);
    if (!page) throw new Error('Missing or cross-provider extraction source');
  }
  db.prepare('INSERT INTO extraction_entities(id,provider_id,record_key) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING').run(document.entityId, document.providerId, document.recordKey);
  const inserted = db.prepare('INSERT INTO extraction_revisions(hash,entity_id,json,created_at) VALUES (?,?,?,?) ON CONFLICT(hash) DO NOTHING').run(snapshot.hash, document.entityId, snapshot.json, now).changes === 1;
  if (inserted) {
    for (const source of document.sources) {
      db.prepare('INSERT INTO extraction_revision_sources(revision_hash,provider_id,page_version_id,source_url) VALUES (?,?,?,?)').run(snapshot.hash, document.providerId, source.pageVersionId, source.sourceUrl);
    }
  } else {
    const existing = db.prepare('SELECT json FROM extraction_revisions WHERE hash=?').get(snapshot.hash);
    if (existing?.json !== snapshot.json) throw new Error('Extraction integrity failure');
  }
  return { hash: snapshot.hash, inserted };
}
