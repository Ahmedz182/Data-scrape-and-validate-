import { parseCatalogMapping, projectCatalogFields } from '../../contracts/src/index.js';
import type { DatabaseSync } from 'node:sqlite';
import { createConfigurationSnapshot } from '../../configuration/src/index.js';
import { buildExtractionFields, compileSchema } from '../../schema-engine/src/index.js';
import { parseExtractionSnapshot } from './extractions.js';

export interface ReviewInput {
  id: string;
  providerId: string;
  revisionId: string;
  decision: 'approve' | 'reject';
  reviewer: string;
  reason: string;
  expectedApprovedRevision: string | null;
  allowInferred?: boolean;
}

const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value === value.trim();
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function requireApprovable(snapshot: { hash: string; json: string }, allowInferred: boolean) {
  const parsed = parseExtractionSnapshot(snapshot);
  const draft = parsed.document;
  if (draft.issues.length || !draft.validation.valid || !compileSchema(draft.schema)(draft.data).valid) {
    throw new Error('Draft has unresolved QA or schema errors');
  }
  if (draft.catalogMapping) {
    const mapping = parseCatalogMapping(draft.catalogMapping, buildExtractionFields(draft.schema));
    projectCatalogFields({}, draft.data, mapping, mapping.targetKind);
  }
  const fields = new Set<string>();
  for (const fact of draft.facts) {
    if (!fact || !isText(fact.fieldPath) || fields.has(fact.fieldPath) || fact.recordKey !== parsed.recordKey ||
        !['observed', 'inferred'].includes(fact.status) ||
        (fact.status === 'inferred' && !allowInferred) ||
        !Object.hasOwn(draft.data, fact.fieldPath) || !Object.hasOwn(fact, 'value') ||
        JSON.stringify(fact.value) !== JSON.stringify(draft.data[fact.fieldPath]) ||
        !Array.isArray(fact.evidence) || !fact.evidence.length || fact.evidence.some((evidence: Record<string, unknown>) =>
          !evidence || !isText(evidence.snippet) || !parsed.sources.some(source =>
            source.pageVersionId === evidence.pageVersionId && source.sourceUrl === evidence.sourceUrl))) {
      throw new Error('Draft facts are unresolved, inconsistent or require inference acknowledgement');
    }
    if (fact.status === 'inferred') {
      const rules = draft.rules.filter((rule: Record<string, unknown>) => rule.fieldPath === fact.fieldPath);
      if (!rules.length || rules.some((rule: Record<string, unknown>) => rule.allowInference !== true)) {
        throw new Error('Draft inference is forbidden by its rules');
      }
    }
    fields.add(fact.fieldPath);
  }
  if (!fields.size || fields.size !== Object.keys(draft.data).length) throw new Error('Draft projection does not match its facts');
  return parsed;
}

export function reviewStorage(db: DatabaseSync) {
  const currentApproval = (entityId: string) => db.prepare(`SELECT v.revision_hash FROM extraction_reviews v
    JOIN extraction_revisions r ON r.hash=v.revision_hash
    WHERE r.entity_id=? AND v.decision='approve' ORDER BY v.sequence DESC LIMIT 1`).get(entityId);
  return {
    reviewExtractionRevision(input: ReviewInput, now = Date.now()) {
      if (![input.id, input.providerId, input.reviewer, input.reason].every(isText) ||
          input.id.length > 200 || input.reviewer.length > 200 || input.reason.length > 10_000 ||
          !isHash(input.revisionId) || !['approve', 'reject'].includes(input.decision) ||
          (input.expectedApprovedRevision !== null && !isHash(input.expectedApprovedRevision)) ||
          (input.allowInferred !== undefined && typeof input.allowInferred !== 'boolean') ||
          !Number.isSafeInteger(now) || now < 0) throw new Error('Invalid review input');
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = db.prepare(`SELECT r.hash,r.json,r.entity_id FROM extraction_revisions r
          JOIN extraction_entities e ON e.id=r.entity_id WHERE r.hash=? AND e.provider_id=?`).get(input.revisionId, input.providerId);
        if (!row) throw new Error('Missing or cross-provider draft');
        const snapshot = { hash: String(row.hash), json: String(row.json) };
        const parsed = parseExtractionSnapshot(snapshot);
        if (parsed.providerId !== input.providerId || parsed.entityId !== row.entity_id) throw new Error('Draft identity mismatch');
        const prior = db.prepare('SELECT * FROM extraction_reviews WHERE id=?').get(input.id);
        const allowInferred = input.allowInferred ?? false;
        if (prior) {
          if (prior.revision_hash !== input.revisionId || prior.decision !== input.decision ||
              prior.reviewer !== input.reviewer || prior.reason !== input.reason ||
              prior.allow_inferred !== Number(allowInferred) || prior.expected_approved_hash !== input.expectedApprovedRevision) {
            throw new Error('Review ID already used with different input');
          }
          db.exec('COMMIT');
          return { id: input.id, inserted: false };
        }
        const current = currentApproval(String(row.entity_id));
        if ((current?.revision_hash ?? null) !== input.expectedApprovedRevision) throw new Error('Approved revision changed; refresh before reviewing');
        if (input.decision === 'approve') requireApprovable(snapshot, allowInferred);
        else if (db.prepare("SELECT 1 FROM extraction_reviews WHERE revision_hash=? AND decision='approve'").get(input.revisionId)) {
          throw new Error('Rejection cannot revoke an approved revision');
        }
        db.prepare(`INSERT INTO extraction_reviews(id,revision_hash,decision,reviewer,reason,allow_inferred,expected_approved_hash,created_at)
          VALUES (?,?,?,?,?,?,?,?)`).run(input.id, input.revisionId, input.decision, input.reviewer, input.reason, Number(allowInferred), input.expectedApprovedRevision, now);
        db.exec('COMMIT');
        return { id: input.id, inserted: true };
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    listExtractionReviews(providerId: string, recordKey: string) {
      return db.prepare(`SELECT v.id,v.revision_hash AS revisionId,v.decision,v.reviewer,v.reason,
        v.allow_inferred AS allowInferred,v.expected_approved_hash AS expectedApprovedRevision,v.created_at AS createdAt
        FROM extraction_reviews v JOIN extraction_revisions r ON r.hash=v.revision_hash
        JOIN extraction_entities e ON e.id=r.entity_id WHERE e.provider_id=? AND e.record_key=? ORDER BY v.sequence`).all(providerId, recordKey)
        .map(row => ({ id: String(row.id), revisionId: String(row.revisionId), decision: row.decision as 'approve' | 'reject',
          reviewer: String(row.reviewer), reason: String(row.reason), allowInferred: row.allowInferred === 1,
          expectedApprovedRevision: row.expectedApprovedRevision === null ? null : String(row.expectedApprovedRevision),
          createdAt: Number(row.createdAt) }));
    },
    exportApprovedRecords(providerId: string) {
      db.exec('BEGIN');
      try {
        if (!db.prepare('SELECT 1 FROM providers WHERE id=?').get(providerId)) throw new Error('Unknown export provider');
        const rows = db.prepare(`SELECT r.hash,r.json,v.id,v.reviewer,v.reason,v.created_at,v.allow_inferred
          FROM extraction_reviews v JOIN extraction_revisions r ON r.hash=v.revision_hash
          JOIN extraction_entities e ON e.id=r.entity_id WHERE e.provider_id=? AND v.decision='approve'
          AND v.sequence=(SELECT MAX(v2.sequence) FROM extraction_reviews v2
            JOIN extraction_revisions r2 ON r2.hash=v2.revision_hash WHERE r2.entity_id=e.id AND v2.decision='approve')
          ORDER BY e.record_key`).all(providerId);
        const records = rows.map(row => {
          const parsed = requireApprovable({ hash: String(row.hash), json: String(row.json) }, row.allow_inferred === 1);
          if (parsed.providerId !== providerId) throw new Error('Export provider mismatch');
          const draft = parsed.document;
          return { entityId: parsed.entityId, recordKey: parsed.recordKey, revisionId: String(row.hash),
            ...(draft.catalogMapping ? { catalogMapping: draft.catalogMapping, catalogPatch: projectCatalogFields({}, draft.data, draft.catalogMapping, draft.catalogMapping.targetKind).fields } : {}),
            ...(draft.target ? { target: draft.target } : {}),
            schema: draft.schema, data: draft.data, facts: draft.facts, sources: parsed.sources,
            review: { id: String(row.id), reviewer: String(row.reviewer), reason: String(row.reason),
              createdAt: Number(row.created_at), allowInferred: row.allow_inferred === 1 } };
        });
        const snapshot = createConfigurationSnapshot(JSON.parse(JSON.stringify({ formatVersion: 1, providerId, records })));
        db.exec('COMMIT');
        return snapshot;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  };
}
