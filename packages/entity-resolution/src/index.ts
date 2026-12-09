import { createHash } from 'node:crypto';

export interface IdentityKey { kind: 'external_id' | 'canonical_url'; value: string }
export interface EntityIdentity { entityType: string; keys: readonly IdentityKey[] }

export function normalizeIdentity(identity: EntityIdentity) {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(identity.entityType) || !Array.isArray(identity.keys) || identity.keys.length < 1 || identity.keys.length > 10) throw new Error('Invalid entity identity');
  const keys = identity.keys.map(key => {
    if (!key || !['external_id', 'canonical_url'].includes(key.kind) || typeof key.value !== 'string' || !key.value.trim() || key.value.length > 8192) throw new Error('Invalid entity identity key');
    let value = key.value.trim();
    if (key.kind === 'canonical_url') {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Credential-free HTTPS entity URL required');
      url.hash = '';
      value = url.href;
    }
    return { kind: key.kind, value };
  }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const unique = keys.filter((key, i) => i === 0 || key.kind !== keys[i - 1]!.kind || key.value !== keys[i - 1]!.value);
  const recordKey = identity.entityType + ':' + createHash('sha256').update(JSON.stringify(unique[0])).digest('hex');
  return { entityType: identity.entityType, keys: unique, suggestedRecordKey: recordKey };
}
