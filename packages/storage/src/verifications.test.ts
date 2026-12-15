import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { openStorage } from './index.js';

it('preserves safe verification history and rejects contradictory success records', () => {
  const db = openStorage(':memory:');
  try {
    const saved = db.saveProviderProfile({ id: 'api', kind: 'api', provider: 'openai', model: 'fixture', credentialEnv: 'TEST_KEY' }, null);
    db.saveProviderVerification({ id: 'check-1', configurationHash: saved.configurationHash, kind: 'authentication', status: 'passed', code: 'authenticated', checkedAt: 1 });
    expect(db.listProviderVerifications(saved.configurationHash)[0]).toMatchObject({ id: 'check-1', status: 'passed' });
    expect(() => db.saveProviderVerification({ id: 'invalid', configurationHash: saved.configurationHash, kind: 'live', status: 'passed', code: 'credential_missing', checkedAt: 2 })).toThrow('Invalid verification');
  } finally { db.close(); }
});

it('migrates v11 settings, persists check history across restarts and blocks history mutation', () => {
  const directory = mkdtempSync(join(tmpdir(), 'verification-migration-'));
  const path = join(directory, 'settings.sqlite');
  try {
    const first = openStorage(path);
    const saved = first.saveProviderProfile({ id: 'api', kind: 'api', provider: 'openai', model: 'fixture', credentialEnv: 'TEST_KEY' }, null);
    first.close();
    const previous = new DatabaseSync(path);
    try { previous.exec('DROP TABLE google_place_cache; DROP TABLE workspace_page_classifications; DROP TABLE workspace_portals; DROP TABLE workspace_collections; DROP TABLE workspace_cancellations; DROP TABLE workspace_manual_sources; DROP TABLE workspace_runs; DROP TABLE workspace_recipes; DROP TABLE catalog_history; DROP TABLE catalog_records; DROP TABLE provider_verifications; ALTER TABLE crawl_jobs DROP COLUMN failure_code; ALTER TABLE page_observations DROP COLUMN document_json; PRAGMA user_version=11;'); } finally { previous.close(); }
    const upgraded = openStorage(path);
    try { upgraded.saveProviderVerification({ id: 'check-1', configurationHash: saved.configurationHash, kind: 'live', status: 'blocked', code: 'credential_missing', checkedAt: 1 }); }
    finally { upgraded.close(); }
    const reopened = openStorage(path); const inspect = new DatabaseSync(path);
    try {
      expect(reopened.listProviderVerifications(saved.configurationHash)).toHaveLength(1);
      expect(inspect.prepare('PRAGMA user_version').get()?.user_version).toBe(18);
      expect(() => inspect.exec('DELETE FROM provider_verifications')).toThrow('Immutable provider verification');
    } finally { inspect.close(); reopened.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
