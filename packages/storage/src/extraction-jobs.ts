import { createHash, randomUUID } from 'node:crypto';
import { jsonNumber, type SqlDatabase } from './sql.js';
import { canonicalJson } from '../../configuration/src/index.js';

import { parseExtractionPlan } from './extraction-plan.js';
import { parseExtractionSnapshot, saveExtractionRevisionInTransaction } from './extractions.js';
import { selectContext } from '../../context-engine/src/index.js';
import { parseExtractionTarget } from '../../contracts/src/index.js';
import { catalogStorage } from './catalog.js';
import { providerProfileStorage } from './provider-profiles.js';

export interface ExtractionBatchEntry { id: string; providerId: string; recordKey: string; adapterId: string; maxAttempts: number; recordVersion: number; profileId: string; profileHash: string; configuration: {hash: string; json: string}; }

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

export function extractionJobStorage(db: SqlDatabase) {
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
  const api = {
    getPageObservation(providerId: string, pageVersionId: string) {
      const row = db.prepare('SELECT job_id,final_url,hash FROM page_observations WHERE provider_id=? AND job_id=?').get(providerId, pageVersionId);
      return row ? { pageVersionId: String(row.job_id), sourceUrl: String(row.final_url), snapshotHash: String(row.hash) } : undefined;
    },
    enqueueExtractionJob(job: { id: string; providerId: string; recordKey: string; adapterId: string; configurationHash: string; maxAttempts: number; now: number }) {
      if (![job.id, job.providerId, job.recordKey, job.adapterId].every(isText) || !time(job.now) ||
          !Number.isSafeInteger(job.maxAttempts) || job.maxAttempts < 1 || job.maxAttempts > 10) throw new Error('Invalid extraction job');
      const plan = loadPlan(job.configurationHash);
      if (plan.target) parseExtractionTarget(plan.target, job.providerId, job.recordKey);
      for (const source of plan.sources) {
        if (!db.prepare('SELECT 1 FROM page_observations WHERE provider_id=? AND job_id=? AND final_url=? AND hash=?').get(job.providerId, source.pageVersionId, source.sourceUrl, source.snapshotHash)) {
          throw new Error('Missing or cross-provider extraction plan source');
        }
      }
      return db.prepare(`INSERT INTO extraction_jobs(id,provider_id,record_key,adapter_id,configuration_hash,max_attempts,available_at)
        VALUES (?,?,?,?,?,?,?) ON CONFLICT(provider_id,record_key,adapter_id,configuration_hash) DO NOTHING`).run(
        job.id, job.providerId, job.recordKey, job.adapterId, job.configurationHash, job.maxAttempts, job.now).changes === 1;
    },
    enqueueExtractionBatch(entries: readonly ExtractionBatchEntry[], now = Date.now()) {
      if (!entries.length || entries.length > 25 || !time(now) ||
          new Set(entries.map(e => e.id)).size !== entries.length ||
          new Set(entries.map(e => e.recordKey)).size !== entries.length ||
          new Set(entries.map(e => e.providerId)).size !== 1) throw new Error('Invalid extraction batch');
      db.exec('BEGIN IMMEDIATE');
      try {
        const records=catalogStorage(db).listCatalogRecords(entries[0]!.providerId);
        const profiles=providerProfileStorage(db).listProviderProfiles();
        const results: {id:string;recordKey:string;configurationHash:string}[] = [];
        for (const entry of entries) {
          if (createHash('sha256').update(entry.configuration.json).digest('hex') !== entry.configuration.hash) throw new Error('Invalid batch plan hash');
          const plan = parseExtractionPlan(entry.configuration.json);
          const existing = api.getExtractionJob(entry.providerId, entry.id);
          if (existing) {
            if (existing.recordKey !== entry.recordKey || existing.adapterId !== entry.adapterId || existing.configurationHash !== entry.configuration.hash || existing.maxAttempts !== entry.maxAttempts) throw new Error('Batch job identity changed');
          } else {
            const record=records.find(r=>r.id===entry.recordKey);
            const profile=profiles.find(p=>p.profile.id===entry.profileId);
            if(!record || record.effectiveDiscarded || record.version!==entry.recordVersion || (plan.catalogMapping && plan.catalogMapping.targetKind!==record.kind)) throw new Error('Catalog record changed; refresh and preview the batch again');
            if(!profile?.profile.enabled || profile.configurationHash!==entry.profileHash || profile.adapterId!==entry.adapterId) throw new Error('AI connection changed; refresh and preview the batch again');
            const generation = Number(db.prepare("SELECT COALESCE(MAX("+jsonNumber(db,'c.json','generation')+"),0)+1 AS n FROM extraction_jobs j JOIN configuration_versions c ON c.hash=j.configuration_hash WHERE j.provider_id=? AND j.record_key=?").get(entry.providerId, entry.recordKey)?.n);
            if (generation !== plan.generation) throw new Error('Extraction queue changed; refresh and preview the batch again');
            db.prepare('INSERT INTO configuration_versions(hash,json) VALUES (?,?) ON CONFLICT(hash) DO NOTHING').run(entry.configuration.hash, entry.configuration.json);
            if (!api.enqueueExtractionJob({id:entry.id,providerId:entry.providerId,recordKey:entry.recordKey,adapterId:entry.adapterId,configurationHash:entry.configuration.hash,maxAttempts:entry.maxAttempts,now})) throw new Error('Batch plan already queued under another job');
          }
          results.push({id:entry.id,recordKey:entry.recordKey,configurationHash:entry.configuration.hash});
        }
        db.exec('COMMIT'); return results;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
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
            !equal(draft.document.target ?? null, plan.target ?? null) ||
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
  return api;
}
