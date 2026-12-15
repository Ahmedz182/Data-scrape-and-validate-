import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStorage } from './index.js';

it('persists and deduplicates configuration snapshots across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crawler-storage-'));
  const path = join(dir, 'test.sqlite');
  const json = '{"limit":10}';
  const hash = createHash('sha256').update(json).digest('hex');
  try {
    const first = openStorage(path);
    try {
      expect(first.saveConfiguration({ hash, json })).toBe(hash);
      expect(first.saveConfiguration({ hash, json })).toBe(hash);
      expect(() => first.saveConfiguration({ hash, json: '{}' })).toThrow();
    } finally {
      first.close();
    }
    const second = openStorage(path);
    try {
      expect(second.getConfiguration(hash)).toEqual({ hash, json });
      expect(second.getConfiguration('missing')).toBeUndefined();
    } finally {
      second.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('rejects cross-provider offering associations', () => {
  const storage = openStorage(':memory:');
  try {
    storage.addProvider({ id: 'a', name: 'A', website: 'https://a.example' });
    storage.addProvider({ id: 'b', name: 'B', website: 'https://b.example' });
    storage.addLocation({ id: 'l', providerId: 'b', name: 'Branch' });
    storage.addOffering({ id: 'o', providerId: 'a', name: 'Camp' });
    expect(() =>
      storage.associateOfferingLocation({
        id: 'x',
        providerId: 'a',
        offeringId: 'o',
        locationId: 'l'
      })
    ).toThrow();
    storage.addLocation({ id: 'l2', providerId: 'a', name: 'Branch 2' });
    storage.associateOfferingLocation({
      id: 'x',
      providerId: 'a',
      offeringId: 'o',
      locationId: 'l2'
    });
    expect(() =>
      storage.associateOfferingLocation({
        id: 'y',
        providerId: 'a',
        offeringId: 'o',
        locationId: 'l2'
      })
    ).toThrow();
    const json = '{"type":"object"}';
    const hash = createHash('sha256').update(json).digest('hex');
    storage.saveSchema({ hash, json });
    expect(storage.getSchema(hash)).toEqual({ hash, json });
  } finally {
    storage.close();
  }
});

it('deduplicates jobs and fences expired workers across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crawler-queue-'));
  const path = join(dir, 'queue.sqlite');
  try {
    const first = openStorage(path);
    let token = '';
    try {
      first.addProvider({
        id: 'p',
        name: 'Provider',
        website: 'https://example.com'
      });
      const job = {
        id: 'j',
        runId: 'r',
        providerId: 'p',
        url: 'https://example.com/#a',
        maxAttempts: 2,
        now: 0
      };
      expect(first.enqueueJob(job)).toBe(true);
      expect(
        first.enqueueJob({
          ...job,
          id: 'duplicate',
          url: 'https://example.com/#b'
        })
      ).toBe(false);
      token = String(first.claimJob(0, 10)?.lease_token);
      expect(first.claimJob(1, 10)).toBeUndefined();
      expect(first.heartbeatJob('j', token, 5, 10)).toBe(true);
    } finally {
      first.close();
    }
    const second = openStorage(path);
    try {
      expect(second.claimJob(14, 10)).toBeUndefined();
      const retry = second.claimJob(15, 10);
      expect(retry?.attempts).toBe(2);
      expect(second.finishJob('j', token, 16, true)).toBe(false);
      expect(second.finishJob('j', String(retry?.lease_token), 16, false)).toBe(
        true
      );
      expect(second.claimJob(100, 10)).toBeUndefined();
    } finally {
      second.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('persists immutable run configuration references', () => {
  const db = openStorage(':memory:');
  try {
    const json = '{"maxPages":10}';
    const hash = createHash('sha256').update(json).digest('hex');
    db.saveConfiguration({ hash, json });
    db.addProvider({
      id: 'p',
      name: 'Provider',
      website: 'https://example.com'
    });
    db.createRun({ id: 'r', providerId: 'p', configurationHash: hash });
    expect(db.getRun('r')?.json).toBe(json);
    expect(() =>
      db.createRun({ id: 'r', providerId: 'p', configurationHash: hash })
    ).toThrow();
  } finally {
    db.close();
  }
});

it('migrates v14 sources without changing snapshots and scopes derived page classifications to their provider', () => {
  const dir = mkdtempSync(join(tmpdir(), 'classification-migration-')),
    path = join(dir, 'store.sqlite');
  let db = openStorage(path);
  try {
    db.addProvider({
      id: 'p',
      name: 'Provider',
      website: 'https://example.com'
    });
    db.addProvider({
      id: 'other',
      name: 'Other',
      website: 'https://other.example'
    });
    const json = '{}',
      hash = createHash('sha256').update(json).digest('hex');
    db.saveConfiguration({ json, hash });
    db.createRun({ id: 'r', providerId: 'p', configurationHash: hash });
    db.enqueueJob({
      id: 'page',
      providerId: 'p',
      runId: 'r',
      url: 'https://example.com',
      maxAttempts: 1,
      now: 0
    });
    const lease = db.claimJob(0, 100)!;
    db.publishPage('page', String(lease.lease_token), 1, {
      finalUrl: 'https://example.com/',
      hash,
      etag: null,
      lastModified: null
    });
    db.close();
    const old = new DatabaseSync(path);
    old.exec(
      'ALTER TABLE workspace_runs DROP COLUMN created_at; ALTER TABLE workspace_runs DROP COLUMN started_at; ALTER TABLE workspace_runs DROP COLUMN finished_at; ALTER TABLE workspace_runs DROP COLUMN last_started_at; ALTER TABLE workspace_runs DROP COLUMN elapsed_ms; ALTER TABLE workspace_runs DROP COLUMN timing_interrupted; DROP TABLE google_place_cache; DROP TABLE workspace_page_classifications; ALTER TABLE crawl_jobs DROP COLUMN failure_code; ALTER TABLE page_observations DROP COLUMN document_json; PRAGMA user_version=14;'
    );
    old.close();
    db = openStorage(path);
    expect(db.listPages('p')[0]?.classification).toBeNull();
    expect(db.getPageObservation('p', 'page')?.snapshotHash).toBe(hash);
    expect(() =>
      db.recordPageClassification('other', 'page', 'dynamic_candidate')
    ).toThrow(/cross-provider/);
    db.recordPageClassification('p', 'page', 'dynamic_candidate');
    expect(db.listPages('p')[0]?.classification).toBe('dynamic_candidate');
    expect(db.getPageObservation('p', 'page')?.snapshotHash).toBe(hash);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
