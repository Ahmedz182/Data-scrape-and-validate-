import { expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStorage, openPostgresStorage } from './index.js';
import { openSqlite, toPostgres } from './sql.js';
import { createConfigurationSnapshot } from '../../configuration/src/index.js';

// The cloud database runs the same storage code on Postgres. These tests use PGlite, a real
// Postgres compiled to run in-process, so no server or account is needed.
const pg = () => openPostgresStorage('pglite:');

it('rewrites SQLite statements for Postgres', () => {
  expect(toPostgres("SELECT id AS providerId FROM t WHERE a=? AND b='?' AND (? IS NULL OR c=?)"))
    .toBe(`SELECT id AS "providerId" FROM t WHERE a=$1 AND b='?' AND ($2::text IS NULL OR c=$3)`);
  expect(toPostgres('UPDATE j SET lease_until=MAX(lease_until,?) WHERE x=CAST(? AS INTEGER)')).toBe('UPDATE j SET lease_until=GREATEST(lease_until,$1) WHERE x=CAST($2 AS BIGINT)');
  expect(toPostgres('BEGIN IMMEDIATE')).toBe('BEGIN');
  expect(() => toPostgres("SELECT json_extract(json,'$.a') FROM t")).toThrow('SQLite-only');
});

it('stores, protects and reads catalog data on Postgres like SQLite does', () => {
  const db = pg();
  try {
    expect(db.dialect).toBe('postgres');
    const p = db.saveCatalogRecord({ kind: 'provider', fields: { name: 'Cloud camp', website_url: 'https://example.com' }, expectedVersion: null });
    const updated = db.saveCatalogRecord({ id: p.id, kind: 'provider', fields: { name: 'Cloud camp 2', website_url: 'https://example.com' }, expectedVersion: p.version, reason: 'Renamed' });
    expect(updated.version).toBe(2);
    expect(db.catalogHistory(p.id).map((h) => h.version)).toEqual([2, 1]);
    expect(() => db.saveCatalogRecord({ id: p.id, kind: 'provider', fields: { name: 'Stale', website_url: 'https://example.com' }, expectedVersion: 1 })).toThrow();
    // Immutability triggers keep their SQLite messages.
    expect(() => db.sql.prepare('DELETE FROM catalog_history').run()).toThrow('Immutable catalog history');
    const hash = db.saveConfiguration(createConfigurationSnapshot({ type: 'cloud-test', n: 1 }));
    expect(db.latestConfiguration('cloud-test')?.hash).toBe(hash);
    expect(() => db.sql.prepare('UPDATE configuration_versions SET json=?').run('{}')).toThrow('Immutable configuration');
    // A failed statement inside a transaction does not undo the rest, as in SQLite.
    db.sql.exec('BEGIN');
    expect(() => db.sql.prepare('INSERT INTO nope VALUES (1)').run()).toThrow();
    db.saveConfiguration(createConfigurationSnapshot({ type: 'cloud-test', n: 2 }));
    db.sql.exec('COMMIT');
    expect(JSON.parse(db.latestConfiguration('cloud-test')!.json).n).toBe(2);
  } finally { db.close(); }
}, 30000);

it('copies local data to the cloud and downloads the cloud database as one SQLite file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scraper-pg-copy-'));
  const local = openStorage(join(dir, 'local.sqlite')), cloud = pg();
  try {
    const p = local.saveCatalogRecord({ kind: 'provider', fields: { name: 'Moving camp', website_url: 'https://example.com' }, expectedVersion: null });
    const l = local.saveCatalogRecord({ kind: 'location', providerId: p.id, fields: { name: 'Venue' }, expectedVersion: null });
    local.saveCatalogRecord({ id: p.id, kind: 'provider', fields: { name: 'Moving camp', website_url: 'https://example.org' }, expectedVersion: p.version, reason: 'Website changed' });
    local.saveConfiguration(createConfigurationSnapshot({ type: 'copy-test' }));
    const copied = local.copyTo(cloud);
    expect(copied.rows).toBeGreaterThan(4);
    expect(cloud.listCatalogRecords(p.id).map((r) => r.id).sort()).toEqual([l.id, p.id].sort());
    expect(cloud.catalogHistory(p.id)).toHaveLength(2);
    expect(() => local.copyTo(cloud)).toThrow('not empty');
    // New rows keep working after the copy.
    cloud.saveCatalogRecord({ kind: 'location', providerId: p.id, fields: { name: 'Second venue' }, expectedVersion: null });

    const file = join(dir, 'export.sqlite');
    cloud.exportDatabase(file);
    const back = openSqlite(file);
    try {
      expect(Number(back.prepare('SELECT COUNT(*) AS n FROM catalog_records').get()?.n)).toBe(3);
      expect(Number(back.prepare('SELECT COUNT(*) AS n FROM catalog_history').get()?.n)).toBe(4);
    } finally { back.close(); }
    const reopened = openStorage(file);
    try { expect(reopened.listCatalogRecords(p.id)).toHaveLength(3); } finally { reopened.close(); }
  } finally { local.close(); cloud.close(); await rm(dir, { recursive: true, force: true }); }
}, 60000);
