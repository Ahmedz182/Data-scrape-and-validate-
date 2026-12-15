import { expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openStorage } from './index.js';

const profile = { id: 'primary', kind: 'api', provider: 'openai', model: 'configure-model', credentialEnv: 'OPENAI_API_KEY' };
it('stores editable provider profiles without secret values and rejects stale settings updates', () => {
  const db = openStorage(':memory:');
  try {
    const saved = db.saveProviderProfile(profile, null);
    expect(db.listProviderProfiles()[0]).toMatchObject({ profile: { id: 'primary', enabled: false, credentialEnv: 'OPENAI_API_KEY' }, adapterId: saved.adapterId });
    expect(() => db.saveProviderProfile({ ...profile, apiKey: 'secret' }, saved.configurationHash)).toThrow();
    expect(() => db.saveProviderProfile({ ...profile, enabled: true }, null)).toThrow('refresh');
    const updated = db.saveProviderProfile({ ...profile, enabled: true }, saved.configurationHash);
    expect(updated.adapterId).not.toBe(saved.adapterId);
    expect(db.listProviderProfiles()[0]?.profile.enabled).toBe(true);
    expect(db.getConfiguration(saved.configurationHash)).toBeDefined();
  } finally { db.close(); }
});

it('migrates a populated v9 database and preserves configuration snapshots', () => {
  const directory = mkdtempSync(join(tmpdir(), 'provider-migration-'));
  const path = join(directory, 'providers.sqlite');
  try {
    const first = openStorage(path);
    const saved = first.saveProviderProfile(profile, null);
    first.close();
    const previous = new DatabaseSync(path);
    try { previous.exec('DROP TABLE google_place_cache; DROP TABLE workspace_page_classifications; DROP TABLE workspace_portals; DROP TABLE workspace_collections; DROP TABLE workspace_cancellations; DROP TABLE workspace_manual_sources; DROP TABLE workspace_runs; DROP TABLE workspace_recipes; DROP TABLE catalog_history; DROP TABLE catalog_records; DROP TABLE provider_verifications; DROP TABLE provider_profiles; DROP TABLE entity_identity_keys; DROP TABLE entity_identity_types; DROP INDEX extraction_entity_scope; ALTER TABLE crawl_jobs DROP COLUMN failure_code; ALTER TABLE page_observations DROP COLUMN document_json; PRAGMA user_version=9;'); }
    finally { previous.close(); }
    const upgraded = openStorage(path);
    try {
      expect(upgraded.getConfiguration(saved.configurationHash)).toBeDefined();
      expect(upgraded.saveProviderProfile(profile, null).configurationHash).toBe(saved.configurationHash);
      expect(upgraded.listProviderProfiles()).toHaveLength(1);
    } finally { upgraded.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
