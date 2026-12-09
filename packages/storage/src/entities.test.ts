import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { openStorage } from './index.js';
import { normalizeIdentity } from '../../entity-resolution/src/index.js';

const identity = { entityType: 'offering', keys: [{ kind: 'external_id' as const, value: 'booking:camp-123' }] };
function setup(path = ':memory:') {
  const db = openStorage(path);
  db.addProvider({ id: 'p', name: 'Provider', website: 'https://example.com' });
  db.addProvider({ id: 'other', name: 'Other', website: 'https://other.example.com' });
  return db;
}

it('resolves repeated strong identities without duplicate entities and scopes them by provider', () => {
  const db = setup();
  try {
    const first = db.resolveEntity('p', identity);
    expect(first.state).toBe('resolved');
    expect(db.resolveEntity('p', identity)).toEqual({ ...first, created: false });
    expect(db.resolveEntity('other', identity).entityId).not.toBe(first.entityId);
    expect(() => db.resolveEntity('missing', identity)).toThrow('Unknown entity provider');
  } finally { db.close(); }
});

it('adds aliases only to a resolved identity and rejects ambiguous merges without attaching keys', () => {
  const db = setup();
  try {
    const first = db.resolveEntity('p', identity);
    const url = { kind: 'canonical_url' as const, value: 'https://EXAMPLE.com:443/camp#details' };
    expect(db.resolveEntity('p', { ...identity, keys: [...identity.keys, url] }).entityId).toBe(first.entityId);
    expect(db.resolveEntity('p', { entityType: 'offering', keys: [{ ...url, value: 'https://example.com/camp' }] }).entityId).toBe(first.entityId);
    const secondKey = { kind: 'external_id' as const, value: 'booking:camp-999' };
    const second = db.resolveEntity('p', { entityType: 'offering', keys: [secondKey] });
    const ambiguous = db.resolveEntity('p', { entityType: 'offering', keys: [...identity.keys, secondKey] });
    expect(ambiguous).toMatchObject({ state: 'conflict' });
    expect(ambiguous.entityIds).toEqual([first.entityId, second.entityId].sort());
    expect(db.resolveEntity('p', identity).entityId).toBe(first.entityId);
    expect(db.resolveEntity('p', { entityType: 'offering', keys: [secondKey] }).entityId).toBe(second.entityId);
  } finally { db.close(); }
});

it('does not silently remap proposed record keys or entity types', () => {
  const db = setup();
  try {
    db.resolveEntity('p', identity, 'existing-camp');
    expect(db.resolveEntity('p', identity, 'different-camp').state).toBe('conflict');
    expect(db.resolveEntity('p', { ...identity, entityType: 'location' }, 'existing-camp').state).toBe('conflict');
    expect(db.resolveEntity('p', { ...identity, entityType: 'location' }).state).toBe('resolved');
  } finally { db.close(); }
});

it('keeps identity normalization conservative and rejects invalid strong keys', () => {
  expect(normalizeIdentity({ entityType: 'offering', keys: [{ kind: 'external_id', value: ' ABC ' }] }).keys[0]?.value).toBe('ABC');
  expect(normalizeIdentity({ entityType: 'offering', keys: [{ kind: 'external_id', value: 'abc' }] }).suggestedRecordKey).not.toBe(normalizeIdentity({ entityType: 'offering', keys: [{ kind: 'external_id', value: 'ABC' }] }).suggestedRecordKey);
  expect(() => normalizeIdentity({ entityType: 'offering', keys: [] })).toThrow();
  expect(() => normalizeIdentity({ entityType: 'offering', keys: [{ kind: 'canonical_url', value: 'https://user:password@example.com/' }] })).toThrow();
});

it('preserves identity aliases across restarts and enforces database immutability', () => {
  const directory = mkdtempSync(join(tmpdir(), 'entity-restart-'));
  const path = join(directory, 'entities.sqlite');
  try {
    const first = setup(path);
    const resolved = first.resolveEntity('p', identity);
    first.close();
    const second = openStorage(path);
    const inspect = new DatabaseSync(path);
    try {
      expect(second.resolveEntity('p', identity).entityId).toBe(resolved.entityId);
      expect(() => inspect.exec("UPDATE entity_identity_keys SET key_value='other'")).toThrow('Immutable entity identity');
      expect(() => inspect.exec('DELETE FROM entity_identity_types')).toThrow('Immutable entity identity');
    } finally { inspect.close(); second.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
