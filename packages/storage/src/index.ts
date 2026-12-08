import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

export function openStorage(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    db.exec('BEGIN IMMEDIATE');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version > 2) throw new Error('Unsupported database version');
    if (version === 0) {
      db.exec(`CREATE TABLE configuration_versions (
        hash TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;
      CREATE TRIGGER configuration_no_update BEFORE UPDATE ON configuration_versions
      BEGIN SELECT RAISE(ABORT, 'Immutable configuration'); END;
      CREATE TRIGGER configuration_no_delete BEFORE DELETE ON configuration_versions
      BEGIN SELECT RAISE(ABORT, 'Immutable configuration'); END;
      PRAGMA user_version = 1;`);
    }
    if (version < 2) {
      db.exec(`CREATE TABLE schema_versions (
        hash TEXT PRIMARY KEY, json TEXT NOT NULL
      ) STRICT;
      CREATE TRIGGER schema_no_update BEFORE UPDATE ON schema_versions
      BEGIN SELECT RAISE(ABORT, 'Immutable schema'); END;
      CREATE TRIGGER schema_no_delete BEFORE DELETE ON schema_versions
      BEGIN SELECT RAISE(ABORT, 'Immutable schema'); END;
      CREATE TABLE providers (id TEXT PRIMARY KEY, name TEXT NOT NULL, website TEXT NOT NULL) STRICT;
      CREATE TABLE locations (id TEXT PRIMARY KEY, provider_id TEXT NOT NULL REFERENCES providers(id), name TEXT NOT NULL, UNIQUE(provider_id,id)) STRICT;
      CREATE TABLE offerings (id TEXT PRIMARY KEY, provider_id TEXT NOT NULL REFERENCES providers(id), name TEXT NOT NULL, UNIQUE(provider_id,id)) STRICT;
      CREATE TABLE offering_locations (
        id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, offering_id TEXT NOT NULL, location_id TEXT NOT NULL,
        FOREIGN KEY(provider_id,offering_id) REFERENCES offerings(provider_id,id),
        FOREIGN KEY(provider_id,location_id) REFERENCES locations(provider_id,id),
        UNIQUE(offering_id,location_id)
      ) STRICT;
      PRAGMA user_version = 2;`);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    saveConfiguration(snapshot: { hash: string; json: string }) {
      JSON.parse(snapshot.json);
      if (createHash('sha256').update(snapshot.json).digest('hex') !== snapshot.hash) throw new Error('Invalid snapshot hash');
      db.prepare('INSERT INTO configuration_versions (hash, json) VALUES (?, ?) ON CONFLICT(hash) DO NOTHING').run(snapshot.hash, snapshot.json);
      return snapshot.hash;
    },
    getConfiguration(hash: string) {
      const row = db.prepare('SELECT hash, json FROM configuration_versions WHERE hash = ?').get(hash);
      return row ? { hash: String(row.hash), json: String(row.json) } : undefined;
    },
    saveSchema(snapshot: { hash: string; json: string }) {
      const value: unknown = JSON.parse(snapshot.json);
      if (typeof value !== 'boolean' && (value === null || typeof value !== 'object' || Array.isArray(value))) throw new Error('Invalid schema document');
      if (createHash('sha256').update(snapshot.json).digest('hex') !== snapshot.hash) throw new Error('Invalid snapshot hash');
      db.prepare('INSERT INTO schema_versions (hash,json) VALUES (?,?) ON CONFLICT(hash) DO NOTHING').run(snapshot.hash,snapshot.json);
      return snapshot.hash;
    },
    getSchema(hash: string) {
      const row = db.prepare('SELECT hash,json FROM schema_versions WHERE hash = ?').get(hash);
      return row ? { hash: String(row.hash), json: String(row.json) } : undefined;
    },
    addProvider(provider: { id: string; name: string; website: string }) {
      const url = new URL(provider.website);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !provider.id.trim() || !provider.name.trim()) throw new Error('Invalid provider');
      db.prepare('INSERT INTO providers (id,name,website) VALUES (?,?,?)').run(provider.id,provider.name,url.href);
    },
    addLocation(location: { id: string; providerId: string; name: string }) {
      db.prepare('INSERT INTO locations (id,provider_id,name) VALUES (?,?,?)').run(location.id,location.providerId,location.name);
    },
    addOffering(offering: { id: string; providerId: string; name: string }) {
      db.prepare('INSERT INTO offerings (id,provider_id,name) VALUES (?,?,?)').run(offering.id,offering.providerId,offering.name);
    },
    associateOfferingLocation(link: { id: string; providerId: string; offeringId: string; locationId: string }) {
      db.prepare('INSERT INTO offering_locations (id,provider_id,offering_id,location_id) VALUES (?,?,?,?)').run(link.id,link.providerId,link.offeringId,link.locationId);
    },
    getProvider(id: string) {
      return db.prepare('SELECT id,name,website FROM providers WHERE id = ?').get(id);
    },
    close() { db.close(); }
  };
}
