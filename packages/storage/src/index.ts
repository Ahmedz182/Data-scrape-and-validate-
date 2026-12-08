import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

export function openStorage(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    db.exec('BEGIN IMMEDIATE');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version > 1) throw new Error('Unsupported database version');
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
    close() { db.close(); }
  };
}
