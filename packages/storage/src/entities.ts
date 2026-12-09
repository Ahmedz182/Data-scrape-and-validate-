import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { normalizeIdentity } from '../../entity-resolution/src/index.js';
import type { EntityIdentity } from '../../entity-resolution/src/index.js';

export function entityStorage(db: DatabaseSync) {
  return {
    resolveEntity(providerId: string, identity: EntityIdentity, proposedRecordKey?: string) {
      const normalized = normalizeIdentity(identity);
      if (typeof providerId !== 'string' || !providerId.trim() || providerId !== providerId.trim() ||
          (proposedRecordKey !== undefined && (!proposedRecordKey.trim() || proposedRecordKey !== proposedRecordKey.trim() || proposedRecordKey.length > 8192))) throw new Error('Invalid entity scope');
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!db.prepare('SELECT 1 FROM providers WHERE id=?').get(providerId)) throw new Error('Unknown entity provider');
        const matches = new Map<string, string>();
        for (const key of normalized.keys) {
          const row = db.prepare(`SELECT e.id,e.record_key FROM entity_identity_keys k JOIN extraction_entities e ON e.id=k.entity_id
            WHERE e.provider_id=? AND k.entity_type=? AND k.key_kind=? AND k.key_value=?`).get(providerId, normalized.entityType, key.kind, key.value);
          if (row) matches.set(String(row.id), String(row.record_key));
        }
        if (proposedRecordKey) {
          const existing = db.prepare('SELECT id FROM extraction_entities WHERE provider_id=? AND record_key=?').get(providerId, proposedRecordKey);
          if (existing) matches.set(String(existing.id), proposedRecordKey);
        }
        if (matches.size > 1 || (matches.size === 1 && proposedRecordKey && ![...matches.values()].includes(proposedRecordKey))) {
          db.exec('ROLLBACK'); return { state: 'conflict' as const, entityIds: [...matches.keys()].sort() };
        }
        const recordKey = matches.values().next().value ?? proposedRecordKey ?? normalized.suggestedRecordKey;
        const entityId = createHash('sha256').update(JSON.stringify([providerId, recordKey])).digest('hex');
        const metadata = db.prepare('SELECT entity_type FROM entity_identity_types WHERE entity_id=?').get(entityId);
        if (metadata && metadata.entity_type !== normalized.entityType) {
          db.exec('ROLLBACK'); return { state: 'conflict' as const, entityIds: [entityId] };
        }
        const created = db.prepare('INSERT INTO extraction_entities(id,provider_id,record_key) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING').run(entityId, providerId, recordKey).changes === 1;
        db.prepare('INSERT INTO entity_identity_types(entity_id,entity_type) VALUES (?,?) ON CONFLICT(entity_id) DO NOTHING').run(entityId, normalized.entityType);
        for (const key of normalized.keys) {
          db.prepare('INSERT INTO entity_identity_keys(provider_id,entity_type,key_kind,key_value,entity_id) VALUES (?,?,?,?,?) ON CONFLICT(provider_id,entity_type,key_kind,key_value) DO NOTHING')
            .run(providerId, normalized.entityType, key.kind, key.value, entityId);
        }
        db.exec('COMMIT');
        return { state: 'resolved' as const, entityId, recordKey, created };
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  };
}
