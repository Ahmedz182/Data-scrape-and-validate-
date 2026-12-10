import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { canonicalJson } from '../../configuration/src/index.js';
import { parseExtractionPlan } from './extraction-plan.js';
import { parseExtractionSnapshot, saveExtractionRevisionInTransaction } from './extractions.js';
import { selectContext } from '../../context-engine/src/index.js';

export interface ExtractionJob {
  id: string;
  providerId: string;
  recordKey: string;
  adapterId: string;
  configurationHash: string;
  state: 'queued' | 'leased' | 'done' | 'failed';
  attempts: number;
  maxAttempts: number;
  leaseToken: string | null;
  leaseUntil: number | null;
  resultRevisionId: string | null;
  lastError: string | null;
}
const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value === value.trim() && value.length <= 8192;
const time = (value: number) => Number.isSafeInteger(value) && value >= 0;
const equal = (a: unknown, b: unknown) => canonicalJson(JSON.parse(JSON.stringify(a))) === canonicalJson(JSON.parse(JSON.stringify(b)));

export function extractionJobStorage(db: DatabaseSync) {
  const read = (row: Record<string, unknown> | undefined): ExtractionJob | undefined => row ? {
    id: String(row.id), providerId: String(row.provider_id), recordKey: String(row.record_key), adapterId: String(row.adapter_id),
    configurationHash: String(row.configuration_hash), state: row.state as ExtractionJob['state'],
    attempts: Number(row.attempts), maxAttempts: Number(row.max_attempts),
    leaseToken: row.lease_token === null ? null : String(row.lease_token), leaseUntil: row.lease_until === null ? null : Number(row.lease_until),
    resultRevisionId: row.result_revision_hash === null ? null : String(row.result_revision_hash),
    lastError: row.last_error === null ? null : String(row.last_error)
  } : undefined;
  const loadPlan = (hash: string) => {
    const row = db.prepare('SELECT json FROM configuration_versions WHERE hash=?').get(hash);
    if (!row || createHash('sha256').update(String(row.json)).digest('hex') !== hash) throw new Error('Missing or corrupt extraction plan');
    return parseExtractionPlan(String(row.json));
  };
  return {
    getPageObservation(providerId: string, pageVersionId: string) {
      const row = db.prepare('SELECT job_id,final_url,hash FROM page_observations WHERE provider_id=? AND job_id=?').get(providerId, pageVersionId);
      return row ? { pageVersionId: String(row.job_id), sourceUrl: String(row.final_url), snapshotHash: String(row.hash) } : undefined;
    },
    enqueueExtractionJob(job: { id: string; providerId: string; recordKey: string; adapterId: string; configurationHash: string; maxAttempts: number; now: number }) {
      if (![job.id, job.providerId, job.recordKey, job.adapterId].every(isText) || !time(job.now) ||
          !Number.isSafeInteger(job.maxAttempts) || job.maxAttempts < 1 || job.maxAttempts > 10) throw new Error('Invalid extraction job');
      const plan = loadPlan(job.configurationHash);
      for (const source of plan.sources) {
        if (!db.prepare('SELECT 1 FROM page_observations WHERE provider_id=? AND job_id=? AND final_url=? AND hash=?').get(job.providerId, source.pageVersionId, source.sourceUrl, source.snapshotHash)) {
          throw new Error('Missing or cross-provider extraction plan source');
        }
      }
      return db.prepare(`INSERT INTO extraction_jobs(id,provider_id,record_key,adapter_id,configuration_hash,max_attempts,available_at)
        VALUES (?,?,?,?,?,?,?) ON CONFLICT(provider_id,record_key,adapter_id,configuration_hash) DO NOTHING`).run(
        job.id, job.providerId, job.recordKey, job.adapterId, job.configurationHash, job.maxAttempts, job.now).changes === 1;
    },
    getExtractionJob(providerId: string, id: string) {
      return read(db.prepare('SELECT * FROM extraction_jobs WHERE provider_id=? AND id=?').get(providerId, id));
    },
    claimExtractionJob(adapterId: string, now: number, leaseMs: number, jobId?: string) {
      if (!isText(adapterId) || !time(now) || !time(leaseMs) || leaseMs < 1 || !time(now + leaseMs)) throw new Error('Invalid extraction lease');
      db.prepare("UPDATE extraction_jobs SET state='failed',lease_token=NULL,lease_until=NULL,last_error='lease_expired' WHERE adapter_id=? AND state='leased' AND lease_until<=? AND attempts>=max_attempts AND (? IS NULL OR id=?)").run(adapterId, now, jobId ?? null, jobId ?? null);
      return read(db.prepare(`UPDATE extraction_jobs SET state='leased',attempts=attempts+1,lease_token=?,lease_until=?
        WHERE id=(SELECT id FROM extraction_jobs WHERE adapter_id=? AND attempts<max_attempts AND
          ((state='queued' AND available_at<=?) OR (state='leased' AND lease_until<=?)) AND (? IS NULL OR id=?) ORDER BY available_at,id LIMIT 1) RETURNING *`)
        .get(randomUUID(), now + leaseMs, adapterId, now, now,jobId??null,jobId??null));
    },
    failExtractionJob(id: string, token: string, now: number, retryDelayMs: number, code: 'invalid_plan' | 'source_unavailable' | 'extraction_failed' | 'publication_failed') {
      if (!time(now) || !time(retryDelayMs) || !time(now + retryDelayMs) ||
          !['invalid_plan', 'source_unavailable', 'extraction_failed', 'publication_failed'].includes(code)) throw new Error('Invalid extraction retry');
      return db.prepare(`UPDATE extraction_jobs SET state=CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'queued' END,
        available_at=?,last_error=?,lease_until=NULL,lease_token=NULL WHERE id=? AND state='leased' AND lease_token=? AND lease_until>?`)
        .run(now + retryDelayMs, code, id, token, now).changes === 1;
    },
    publishExtractionJob(id: string, token: string, now: number, snapshot: { hash: string; json: string }) {
      if (!time(now)) throw new Error('Invalid extraction publication time');
      db.exec('BEGIN IMMEDIATE');
      try {
        const job = read(db.prepare("SELECT * FROM extraction_jobs WHERE id=? AND state='leased' AND lease_token=? AND lease_until>?").get(id, token, now));
        if (!job) { db.exec('ROLLBACK'); return false; }
        const plan = loadPlan(job.configurationHash);
        const draft = parseExtractionSnapshot(snapshot);
        if (draft.providerId !== job.providerId || draft.recordKey !== job.recordKey ||
            !equal(draft.document.catalogMapping ?? null, plan.catalogMapping ?? null) ||
            !equal(draft.document.schema, plan.schema) || !equal(draft.document.rules, plan.rules) ||
            !equal(draft.document.context ?? null, plan.context ? selectContext(plan.context) : null) ||
            draft.document.facts.some((fact: Record<string, unknown>) => fact.extractionMethod !== job.adapterId) ||
            draft.sources.length !== plan.sources.length || draft.sources.some(source => !plan.sources.some(page =>
              source.pageVersionId === page.pageVersionId && source.sourceUrl === page.sourceUrl))) throw new Error('Extraction result does not match its job plan');
        for (const source of plan.sources) {
          if (!db.prepare('SELECT 1 FROM page_observations WHERE provider_id=? AND job_id=? AND final_url=? AND hash=?').get(job.providerId, source.pageVersionId, source.sourceUrl, source.snapshotHash)) throw new Error('Extraction plan source changed');
        }
        saveExtractionRevisionInTransaction(db, snapshot, now);
        db.prepare("UPDATE extraction_jobs SET state='done',result_revision_hash=?,last_error=NULL,lease_until=NULL,lease_token=NULL WHERE id=?").run(snapshot.hash, id);
        db.exec('COMMIT');
        return true;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  };
}
