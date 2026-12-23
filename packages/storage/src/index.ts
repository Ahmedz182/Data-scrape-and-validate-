import { openSqlite, openPostgres, jsonValue, jsonText, jsonNumber, type SqlDatabase } from './sql.js';
import { postgresSchema, postgresUpgrades, POSTGRES_SCHEMA_VERSION } from './postgres-schema.js';
import { createHash, randomUUID } from 'node:crypto';
import { extractionStorage } from './extractions.js';
import { reviewStorage } from './reviews.js';
import { extractionJobStorage } from './extraction-jobs.js';
import { entityStorage } from './entities.js';
import { providerProfileStorage } from './provider-profiles.js';
import { verificationStorage } from './verifications.js';
import { catalogStorage } from './catalog.js';
import { workspaceStorage } from './workspace.js';

export function openStorage(path: string): Storage {
  // Test-only: run the whole suite on an in-memory Postgres to check both databases behave alike.
  if (process.env.SCRAPER_TEST_DATABASE === 'pglite') return openPostgresStorage('pglite:' + (path === ':memory:' ? '' : path + '.pglite'));
  const db = openSqlite(path);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    db.exec('BEGIN IMMEDIATE');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version > 19) throw new Error('Unsupported database version');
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
    if (version < 3) {
      db.exec(`CREATE TABLE crawl_jobs (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL, provider_id TEXT NOT NULL REFERENCES providers(id),
        url TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','leased','done','failed')),
        attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL CHECK(max_attempts > 0),
        available_at INTEGER NOT NULL, lease_until INTEGER, lease_token TEXT,
        UNIQUE(run_id,provider_id,url)
      ) STRICT;
      CREATE INDEX crawl_jobs_ready ON crawl_jobs(state,available_at,lease_until);
      PRAGMA user_version = 3;`);
    }
    if (version < 4) {
      db.exec(`CREATE TABLE page_observations (
        job_id TEXT PRIMARY KEY REFERENCES crawl_jobs(id), provider_id TEXT NOT NULL REFERENCES providers(id),
        url TEXT NOT NULL, final_url TEXT NOT NULL, hash TEXT NOT NULL, etag TEXT, last_modified TEXT,
        observed_at INTEGER NOT NULL, changed INTEGER NOT NULL CHECK(changed IN (0,1))
      ) STRICT;
      CREATE INDEX page_history ON page_observations(provider_id,url,observed_at);
      PRAGMA user_version = 4;`);
    }
    if (version < 5) {
      db.exec('ALTER TABLE crawl_jobs ADD COLUMN depth INTEGER NOT NULL DEFAULT 0 CHECK(depth>=0); PRAGMA user_version=5;');
    }
    if (version < 6) {
      db.exec(`CREATE TABLE crawl_runs (id TEXT PRIMARY KEY, provider_id TEXT NOT NULL REFERENCES providers(id), configuration_hash TEXT NOT NULL REFERENCES configuration_versions(hash)) STRICT;
      CREATE TRIGGER crawl_runs_no_update BEFORE UPDATE ON crawl_runs BEGIN SELECT RAISE(ABORT,'Immutable run'); END;
      CREATE TRIGGER crawl_runs_no_delete BEFORE DELETE ON crawl_runs BEGIN SELECT RAISE(ABORT,'Immutable run'); END;
      ALTER TABLE page_observations ADD COLUMN raw_hash TEXT;
      ALTER TABLE page_observations ADD COLUMN rendered_hash TEXT;
      PRAGMA user_version=6;`);
    }
    if (version < 7) {
      db.exec(`CREATE UNIQUE INDEX page_observation_source ON page_observations(provider_id,job_id,final_url);
      CREATE TABLE extraction_entities (
        id TEXT PRIMARY KEY, provider_id TEXT NOT NULL REFERENCES providers(id), record_key TEXT NOT NULL,
        UNIQUE(provider_id,record_key)
      ) STRICT;
      CREATE TABLE extraction_revisions (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL UNIQUE,
        entity_id TEXT NOT NULL REFERENCES extraction_entities(id), json TEXT NOT NULL,
        created_at INTEGER NOT NULL CHECK(created_at>=0)
      ) STRICT;
      CREATE TABLE extraction_revision_sources (
        revision_hash TEXT NOT NULL REFERENCES extraction_revisions(hash),
        provider_id TEXT NOT NULL, page_version_id TEXT NOT NULL, source_url TEXT NOT NULL,
        PRIMARY KEY(revision_hash,page_version_id),
        FOREIGN KEY(provider_id,page_version_id,source_url) REFERENCES page_observations(provider_id,job_id,final_url)
      ) STRICT;
      CREATE INDEX extraction_history ON extraction_revisions(entity_id,sequence);
      PRAGMA user_version=7;`);
      for (const table of ['extraction_entities', 'extraction_revisions', 'extraction_revision_sources']) {
        db.exec(`CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'Immutable extraction'); END;
          CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'Immutable extraction'); END;`);
      }
    }
    if (version < 8) {
      db.exec(`CREATE TABLE extraction_reviews (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
        revision_hash TEXT NOT NULL REFERENCES extraction_revisions(hash),
        decision TEXT NOT NULL CHECK(decision IN ('approve','reject')),
        reviewer TEXT NOT NULL, reason TEXT NOT NULL,
        allow_inferred INTEGER NOT NULL CHECK(allow_inferred IN (0,1)),
        expected_approved_hash TEXT REFERENCES extraction_revisions(hash),
        created_at INTEGER NOT NULL CHECK(created_at>=0)
      ) STRICT;
      CREATE INDEX extraction_review_history ON extraction_reviews(revision_hash,sequence);
      CREATE TRIGGER extraction_reviews_no_update BEFORE UPDATE ON extraction_reviews BEGIN SELECT RAISE(ABORT,'Immutable review'); END;
      CREATE TRIGGER extraction_reviews_no_delete BEFORE DELETE ON extraction_reviews BEGIN SELECT RAISE(ABORT,'Immutable review'); END;
      PRAGMA user_version=8;`);
    }
    if (version < 9) {
      db.exec(`CREATE TABLE extraction_jobs (
        id TEXT PRIMARY KEY, provider_id TEXT NOT NULL REFERENCES providers(id), record_key TEXT NOT NULL,
        adapter_id TEXT NOT NULL, configuration_hash TEXT NOT NULL REFERENCES configuration_versions(hash),
        state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','leased','done','failed')),
        attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND max_attempts), max_attempts INTEGER NOT NULL CHECK(max_attempts BETWEEN 1 AND 10),
        available_at INTEGER NOT NULL CHECK(available_at>=0), lease_until INTEGER, lease_token TEXT,
        result_revision_hash TEXT REFERENCES extraction_revisions(hash),
        last_error TEXT CHECK(last_error IN ('lease_expired','invalid_plan','source_unavailable','extraction_failed','publication_failed')),
        CHECK((state='leased' AND lease_until IS NOT NULL AND lease_token IS NOT NULL) OR (state<>'leased' AND lease_until IS NULL AND lease_token IS NULL)),
        CHECK((state='done' AND result_revision_hash IS NOT NULL) OR (state<>'done' AND result_revision_hash IS NULL)),
        UNIQUE(provider_id,record_key,adapter_id,configuration_hash)
      ) STRICT;
      CREATE INDEX extraction_jobs_ready ON extraction_jobs(adapter_id,state,available_at,lease_until);
      CREATE TRIGGER extraction_job_identity BEFORE UPDATE OF id,provider_id,record_key,adapter_id,configuration_hash,max_attempts ON extraction_jobs
        BEGIN SELECT RAISE(ABORT,'Immutable extraction job identity'); END;
      PRAGMA user_version=9;`);
    }
    if (version < 10) {
      db.exec(`CREATE TABLE entity_identity_types (
        entity_id TEXT PRIMARY KEY REFERENCES extraction_entities(id), entity_type TEXT NOT NULL,
        UNIQUE(entity_id,entity_type)
      ) STRICT;
      CREATE UNIQUE INDEX extraction_entity_scope ON extraction_entities(provider_id,id);
      CREATE TABLE entity_identity_keys (
        provider_id TEXT NOT NULL, entity_type TEXT NOT NULL,
        key_kind TEXT NOT NULL CHECK(key_kind IN ('external_id','canonical_url')), key_value TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        PRIMARY KEY(provider_id,entity_type,key_kind,key_value),
        FOREIGN KEY(provider_id,entity_id) REFERENCES extraction_entities(provider_id,id),
        FOREIGN KEY(entity_id,entity_type) REFERENCES entity_identity_types(entity_id,entity_type)
      ) STRICT;
      PRAGMA user_version=10;`);
      for (const table of ['entity_identity_types', 'entity_identity_keys']) {
        db.exec(`CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'Immutable entity identity'); END;
          CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'Immutable entity identity'); END;`);
      }
    }
    if (version < 11) {
      db.exec(`CREATE TABLE provider_profiles (
        id TEXT PRIMARY KEY, configuration_hash TEXT NOT NULL REFERENCES configuration_versions(hash)
      ) STRICT; PRAGMA user_version=11;`);
    }
    if (version < 12) {
      db.exec(`CREATE TABLE provider_verifications (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
        configuration_hash TEXT NOT NULL REFERENCES configuration_versions(hash),
        kind TEXT NOT NULL CHECK(kind IN ('authentication','live')),
        status TEXT NOT NULL CHECK(status IN ('passed','failed','blocked')), code TEXT NOT NULL,
        checked_at INTEGER NOT NULL CHECK(checked_at>=0)
      ) STRICT;
      CREATE INDEX provider_verification_history ON provider_verifications(configuration_hash,sequence);
      CREATE TRIGGER provider_verifications_no_update BEFORE UPDATE ON provider_verifications BEGIN SELECT RAISE(ABORT,'Immutable provider verification'); END;
      CREATE TRIGGER provider_verifications_no_delete BEFORE DELETE ON provider_verifications BEGIN SELECT RAISE(ABORT,'Immutable provider verification'); END;
      PRAGMA user_version=12;`);
    }
    if (version < 13) {
      db.exec(`CREATE TABLE catalog_records (
        id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('provider','location','offering','session')),
        provider_id TEXT NOT NULL REFERENCES providers(id),location_id TEXT REFERENCES catalog_records(id),offering_id TEXT REFERENCES catalog_records(id),
        satellite_ids TEXT NOT NULL,fields TEXT NOT NULL,on_hold INTEGER NOT NULL CHECK(on_hold IN (0,1)),discarded_at INTEGER,
        version INTEGER NOT NULL CHECK(version>0),updated_at INTEGER NOT NULL,identity_scope TEXT NOT NULL,source_identity TEXT
      ) STRICT;
      CREATE UNIQUE INDEX catalog_source_identity ON catalog_records(kind,identity_scope,source_identity) WHERE source_identity IS NOT NULL;
      CREATE TABLE catalog_history(record_id TEXT NOT NULL REFERENCES catalog_records(id),version INTEGER NOT NULL,json TEXT NOT NULL,reason TEXT NOT NULL,changed_at INTEGER NOT NULL,PRIMARY KEY(record_id,version)) STRICT;
      CREATE TRIGGER catalog_history_no_update BEFORE UPDATE ON catalog_history BEGIN SELECT RAISE(ABORT,'Immutable catalog history'); END;
      CREATE TRIGGER catalog_history_no_delete BEFORE DELETE ON catalog_history BEGIN SELECT RAISE(ABORT,'Immutable catalog history'); END;
      CREATE TABLE workspace_recipes(id TEXT PRIMARY KEY,configuration_hash TEXT NOT NULL REFERENCES configuration_versions(hash)) STRICT;
      CREATE TABLE workspace_runs(run_id TEXT PRIMARY KEY REFERENCES crawl_runs(id),state TEXT NOT NULL CHECK(state IN ('running','paused','cancelled','completed','failed'))) STRICT;
      CREATE TABLE workspace_manual_sources(page_id TEXT PRIMARY KEY REFERENCES page_observations(job_id)) STRICT;
      CREATE TABLE workspace_cancellations(id TEXT PRIMARY KEY REFERENCES extraction_jobs(id),cancelled_at INTEGER NOT NULL) STRICT;
      PRAGMA user_version=13;`);
    }
    if (version < 14) {
      db.exec(`CREATE TABLE workspace_collections(root_run_id TEXT PRIMARY KEY REFERENCES crawl_runs(id),max_pages INTEGER NOT NULL,max_depth INTEGER NOT NULL) STRICT;
      CREATE TABLE workspace_portals(run_id TEXT PRIMARY KEY REFERENCES crawl_runs(id),root_run_id TEXT NOT NULL REFERENCES workspace_collections(root_run_id),source_page_id TEXT NOT NULL REFERENCES page_observations(job_id),url TEXT NOT NULL,vendor TEXT NOT NULL,scope_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',UNIQUE(root_run_id,scope_json)) STRICT;
      PRAGMA user_version=14;`);
    }
    if (version < 15) {
      db.exec(`CREATE TABLE workspace_page_classifications(page_id TEXT PRIMARY KEY REFERENCES page_observations(job_id),kind TEXT NOT NULL CHECK(kind IN ('static','dynamic_candidate','blocked'))) STRICT;
      PRAGMA user_version=15;`);
    }
    if(version < 16) db.exec('ALTER TABLE crawl_jobs ADD COLUMN failure_code TEXT; ALTER TABLE page_observations ADD COLUMN document_json TEXT; PRAGMA user_version=16;');
    if(version < 17)db.exec(`CREATE TABLE google_place_cache(
      record_id TEXT PRIMARY KEY REFERENCES catalog_records(id),record_version INTEGER NOT NULL,place_id TEXT NOT NULL,
      latitude REAL NOT NULL CHECK(latitude BETWEEN -90 AND 90),longitude REAL NOT NULL CHECK(longitude BETWEEN -180 AND 180),
      checked_at INTEGER NOT NULL,expires_at INTEGER NOT NULL CHECK(expires_at>checked_at AND expires_at<=checked_at+2505600000),attributions_json TEXT NOT NULL
    ) STRICT; PRAGMA user_version=17;`);
    if(version < 18)db.exec(`ALTER TABLE workspace_runs ADD COLUMN created_at INTEGER;
      ALTER TABLE workspace_runs ADD COLUMN started_at INTEGER;
      ALTER TABLE workspace_runs ADD COLUMN finished_at INTEGER;
      ALTER TABLE workspace_runs ADD COLUMN last_started_at INTEGER;
      ALTER TABLE workspace_runs ADD COLUMN elapsed_ms INTEGER;
      ALTER TABLE workspace_runs ADD COLUMN timing_interrupted INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version=18;`);
    // Older copies of a page whose file was deleted by the storage cleanup.
    if(version < 19){
      // Idempotent: a database rebuilt from an older copy may already have the column.
      if(!db.prepare("SELECT 1 AS found FROM pragma_table_info('page_observations') WHERE name='file_removed_at'").get())db.exec('ALTER TABLE page_observations ADD COLUMN file_removed_at INTEGER');
      db.exec('PRAGMA user_version=19;');
    }
    db.exec('COMMIT');
  } catch (error) {
    db.close();
    throw error;
  }
  return buildStorage(db);
}

// Cloud database: the same storage on Postgres (Supabase, Neon or any Postgres 14+).
export function openPostgresStorage(url: string, options: { timeoutMs?: number } = {}) {
  const db = openPostgres(url, options);
  try {
    db.exec('BEGIN');
    try {
      db.exec('CREATE TABLE IF NOT EXISTS scraper_meta(key TEXT COLLATE "C" PRIMARY KEY, value TEXT NOT NULL)');
      // Only one Scraper may upgrade a shared database at a time.
      db.exec('LOCK TABLE scraper_meta IN EXCLUSIVE MODE');
      const row = db.prepare("SELECT value FROM scraper_meta WHERE key='schema_version'").get();
      let version = row ? Number(row.value) : 0;
      if (version > POSTGRES_SCHEMA_VERSION) throw new Error('This cloud database was set up by a newer version of Scraper. Update Scraper to use it.');
      if (version === 0) {
        if (db.prepare("SELECT 1 AS found FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='catalog_records'").get())
          throw new Error('This cloud database already has tables that Scraper did not create. Use an empty database.');
        db.exec(postgresSchema);
        version = POSTGRES_SCHEMA_VERSION;
      }
      while (version < POSTGRES_SCHEMA_VERSION) { version++; const step = postgresUpgrades[version]; if (step) db.exec(step); }
      db.prepare("INSERT INTO scraper_meta(key,value) VALUES ('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(version));
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } catch (error) {
    db.close();
    throw error;
  }
  return buildStorage(db);
}

// Tables in creation order, so every row's references already exist when it is copied.
const TABLES = [...postgresSchema.matchAll(/CREATE TABLE ([a-z_]+)\(/g)].map((m) => m[1]!).filter((t) => t !== 'scraper_meta');
const ROWID_TABLES = new Set(['configuration_versions','page_observations','workspace_portals','crawl_runs','crawl_jobs','extraction_jobs']);
const IDENTITY_COLUMNS: Record<string, string> = { extraction_revisions: 'sequence', extraction_reviews: 'sequence', provider_verifications: 'sequence' };

// Copy every row from one database into an empty one, keeping row order. Used to move local
// data to the cloud and to download a cloud database as a single SQLite file.
export function copyDatabase(from: SqlDatabase, to: SqlDatabase, progress?: (table: string, rows: number) => void) {
  if (Number(to.prepare('SELECT COUNT(*) AS n FROM catalog_records').get()?.n) || Number(to.prepare('SELECT COUNT(*) AS n FROM configuration_versions').get()?.n))
    throw new Error('The target database is not empty. Use a new, empty database.');
  if (to.dialect === 'sqlite') to.exec('PRAGMA foreign_keys = OFF');
  to.exec(to.dialect === 'sqlite' ? 'BEGIN IMMEDIATE' : 'BEGIN');
  let total = 0;
  try {
    for (const table of TABLES) {
      // Parents first inside the catalog, which refers to itself.
      const order = table === 'catalog_records'
        ? "ORDER BY CASE kind WHEN 'provider' THEN 0 WHEN 'location' THEN 1 WHEN 'offering' THEN 2 ELSE 3 END, " + (from.dialect === 'sqlite' || ROWID_TABLES.has(table) ? 'rowid' : 'id')
        : from.dialect === 'sqlite' || ROWID_TABLES.has(table) ? 'ORDER BY rowid' : '';
      const rows = from.prepare(`SELECT * FROM ${table} ${order}`).all() as Record<string, unknown>[];
      if (!rows.length) continue;
      const columns = Object.keys(rows[0]!).filter((c) => c !== 'rowid');
      const batch = Math.max(1, Math.floor(900 / columns.length));
      for (let i = 0; i < rows.length; i += batch) {
        const part = rows.slice(i, i + batch);
        const values = part.map(() => '(' + columns.map(() => '?').join(',') + ')').join(',');
        to.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES ${values}`).run(...part.flatMap((row) => columns.map((c) => row[c] as string | number | null)));
      }
      const identity = IDENTITY_COLUMNS[table];
      if (identity && to.dialect === 'postgres') to.prepare(`SELECT setval(pg_get_serial_sequence('${table}','${identity}'), (SELECT MAX(${identity}) FROM ${table}))`).get();
      total += rows.length;
      progress?.(table, rows.length);
    }
    to.exec('COMMIT');
  } catch (error) { to.exec('ROLLBACK'); throw error; }
  finally { if (to.dialect === 'sqlite') to.exec('PRAGMA foreign_keys = ON'); }
  return { tables: TABLES.length, rows: total };
}

export type Storage = ReturnType<typeof buildStorage>;
function buildStorage(db: SqlDatabase) {
  return {
    dialect: db.dialect,
    // A consistent single-file SQLite copy to share or back up, from either database. Cached
    // Google coordinates are left out because Google's terms do not allow keeping them.
    exportDatabase(path: string) {
      if (db.dialect === 'sqlite') {
        db.prepare('VACUUM INTO ?').run(path);
        const copy = openSqlite(path);
        try { copy.exec('PRAGMA journal_mode=DELETE; DELETE FROM google_place_cache; VACUUM'); } finally { copy.close(); }
        return;
      }
      const target = openStorage(path);
      target.close();
      const copy = openSqlite(path);
      try { copyDatabase(db, copy); copy.exec('DELETE FROM google_place_cache; PRAGMA journal_mode=DELETE; VACUUM'); } finally { copy.close(); }
    },
    copyTo(target: { sql: SqlDatabase }, progress?: (table: string, rows: number) => void) { return copyDatabase(db, target.sql, progress); },
    sql: db,
    ...extractionStorage(db),
    ...reviewStorage(db),
    ...extractionJobStorage(db),
    ...entityStorage(db),
    ...providerProfileStorage(db),
    ...verificationStorage(db),
    ...catalogStorage(db),
    ...workspaceStorage(db),
    saveConfiguration(snapshot: { hash: string; json: string }) {
      JSON.parse(snapshot.json);
      if (createHash('sha256').update(snapshot.json).digest('hex') !== snapshot.hash) throw new Error('Invalid snapshot hash');
      db.prepare('INSERT INTO configuration_versions (hash, json) VALUES (?, ?) ON CONFLICT(hash) DO NOTHING').run(snapshot.hash, snapshot.json);
      return snapshot.hash;
    },
    latestConfiguration(type: string) {
      const row = db.prepare("SELECT hash,json FROM configuration_versions WHERE "+jsonText(db,'json','type')+"=? ORDER BY rowid DESC LIMIT 1").get(type);
      return row ? {hash:String(row.hash),json:String(row.json)} : undefined;
    },
    crawlExtractionSummaries(providerId: string) {
      // Each stage is an immutable snapshot. Select the last snapshot for each crawl.
      if (db.dialect === 'postgres') {
        const reports = db.prepare(`SELECT json FROM configuration_versions WHERE rowid IN (
          SELECT max(rowid) FROM configuration_versions WHERE ${jsonText(db,'json','type')}='automatic-catalog-report-v1'
            AND ${jsonText(db,'json','providerId')}=? AND ${jsonText(db,'json','crawlRunId')} IS NOT NULL
          GROUP BY ${jsonText(db,'json','crawlRunId')})`).all(providerId);
        const rows = reports.map(({ json }) => ({
          runId: jsonValue(json, ['crawlRunId']), state: jsonValue(json, ['state']), stage: jsonValue(json, ['stage']),
          reasonCode: jsonValue(json, ['reasonCode']), created: jsonValue(json, ['created']), reused: jsonValue(json, ['reused']),
          updated: jsonValue(json, ['updated']), quality: jsonValue(json, ['quality', 'state'])
        }));
        return new Map(rows.map(row=>[String(row.runId),row]));
      }
      const rows = db.prepare(`
        SELECT json_extract(json,'$.crawlRunId') AS runId,
               json_extract(json,'$.state') AS state, json_extract(json,'$.stage') AS stage,
               json_extract(json,'$.reasonCode') AS reasonCode,
               json_extract(json,'$.created') AS created, json_extract(json,'$.reused') AS reused, json_extract(json,'$.updated') AS updated,
               json_extract(json,'$.quality.state') AS quality
        FROM configuration_versions WHERE rowid IN (
          SELECT max(rowid) FROM configuration_versions
          WHERE json_extract(json,'$.type')='automatic-catalog-report-v1'
            AND json_extract(json,'$.providerId')=?
            AND json_extract(json,'$.crawlRunId') IS NOT NULL
          GROUP BY json_extract(json,'$.crawlRunId')
        )`).all(providerId);
      return new Map(rows.map(row=>[String(row.runId),row]));
    },
    latestCatalogExtraction(providerId: string) {
      const row = db.prepare("SELECT hash,json FROM configuration_versions WHERE "+jsonText(db,'json','type')+"='automatic-catalog-report-v1' AND "+jsonText(db,'json','providerId')+"=? ORDER BY rowid DESC LIMIT 1").get(providerId);
      return row ? { ...JSON.parse(String(row.json)), reportHash:String(row.hash) } : null;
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
    createRun(run: { id: string; providerId: string; configurationHash: string }) {
      db.prepare('INSERT INTO crawl_runs(id,provider_id,configuration_hash) VALUES (?,?,?)').run(run.id,run.providerId,run.configurationHash);
    },
    getRun(id: string) {
      return db.prepare('SELECT r.*,c.json FROM crawl_runs r JOIN configuration_versions c ON c.hash=r.configuration_hash WHERE r.id=?').get(id);
    },
    enqueueJob(job: { id: string; runId: string; providerId: string; url: string; maxAttempts: number; now: number }) {
      if (!Number.isSafeInteger(job.maxAttempts) || job.maxAttempts < 1 || !Number.isSafeInteger(job.now)) throw new Error('Invalid job limits');
      const run = db.prepare('SELECT provider_id FROM crawl_runs WHERE id=?').get(job.runId);
      if (run && run.provider_id!==job.providerId) throw new Error('Run provider mismatch');
      const url = new URL(job.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid job URL');
      url.hash = '';
      return db.prepare('INSERT INTO crawl_jobs (id,run_id,provider_id,url,max_attempts,available_at) VALUES (?,?,?,?,?,?) ON CONFLICT(run_id,provider_id,url) DO NOTHING').run(job.id,job.runId,job.providerId,url.href,job.maxAttempts,job.now).changes === 1;
    },
    claimJob(now: number, leaseMs: number, runId?: string) {
      if (!Number.isSafeInteger(now) || !Number.isSafeInteger(leaseMs) || leaseMs <= 0 || !Number.isSafeInteger(now + leaseMs)) throw new Error('Invalid lease');
      db.prepare("UPDATE crawl_jobs SET state='failed',lease_token=NULL,lease_until=NULL WHERE state='leased' AND lease_until<=? AND attempts>=max_attempts AND (? IS NULL OR run_id=?)").run(now,runId??null,runId??null);
      const token = randomUUID();
      return db.prepare(`UPDATE crawl_jobs SET state='leased',attempts=attempts+1,lease_token=?,lease_until=?
        WHERE id=(SELECT id FROM crawl_jobs WHERE attempts<max_attempts AND ((state='queued' AND available_at<=?) OR (state='leased' AND lease_until<=?)) AND (? IS NULL OR run_id=?) ORDER BY available_at,id LIMIT 1)
        RETURNING id,url,run_id,provider_id,attempts,lease_token,lease_until,depth`).get(token,now+leaseMs,now,now,runId??null,runId??null);
    },
    heartbeatJob(id: string, token: string, now: number, leaseMs: number) {
      if (!Number.isSafeInteger(now) || !Number.isSafeInteger(leaseMs) || leaseMs<=0 || !Number.isSafeInteger(now+leaseMs)) throw new Error('Invalid lease');
      return db.prepare("UPDATE crawl_jobs SET lease_until=MAX(lease_until,?) WHERE id=? AND state='leased' AND lease_token=? AND lease_until>?").run(now+leaseMs,id,token,now).changes===1;
    },
    finishJob(id: string, token: string, now: number, success: boolean, retryDelayMs = 0, failureCode?: string) {
      if (!Number.isSafeInteger(now) || !Number.isSafeInteger(retryDelayMs) || retryDelayMs<0 || !Number.isSafeInteger(now+retryDelayMs)) throw new Error('Invalid retry delay');
      return db.prepare(`UPDATE crawl_jobs SET state=CASE WHEN ?=1 THEN 'done' WHEN attempts>=max_attempts THEN 'failed' ELSE 'queued' END,
        available_at=?,failure_code=?,lease_token=NULL,lease_until=NULL WHERE id=? AND state='leased' AND lease_token=? AND lease_until>?`).run(success?1:0,now+retryDelayMs,success?null:(failureCode&&/^[a-z][a-z0-9_]{0,79}$/.test(failureCode)?failureCode:'collection_failed'),id,token,now).changes===1;
    },
    latestPage(providerId: string, url: string) {
      return db.prepare('SELECT * FROM page_observations WHERE provider_id=? AND url=? ORDER BY observed_at DESC, rowid DESC LIMIT 1').get(providerId,url);
    },
    publishPage(id: string, token: string, now: number, page: { finalUrl: string; hash: string; etag: string | null; lastModified: string | null; rawHash?: string; renderedHash?: string; document?: Record<string,unknown> }, discovery?: { links: readonly string[]; maxDepth: number; maxPages: number; maxAttempts: number }) {
      if (!Number.isSafeInteger(now) || !/^[a-f0-9]{64}$/.test(page.hash)) throw new Error('Invalid page metadata');
      db.exec('BEGIN IMMEDIATE');
      try {
        const job = db.prepare("SELECT provider_id,url,run_id,depth FROM crawl_jobs WHERE id=? AND state='leased' AND lease_token=? AND lease_until>?").get(id,token,now);
        if (!job) { db.exec('ROLLBACK'); return false; }
        const previous = db.prepare('SELECT hash FROM page_observations WHERE provider_id=? AND url=? ORDER BY observed_at DESC,rowid DESC LIMIT 1').get(job.provider_id!,job.url!);
        db.prepare('INSERT INTO page_observations (job_id,provider_id,url,final_url,hash,etag,last_modified,observed_at,changed) VALUES (?,?,?,?,?,?,?,?,?)').run(id,job.provider_id!,job.url!,page.finalUrl,page.hash,page.etag,page.lastModified,now,previous?.hash===page.hash?0:1);
        if (page.rawHash || page.renderedHash) {
          if (!page.rawHash || !/^[a-f0-9]{64}$/.test(page.rawHash) || (page.renderedHash && (!/^[a-f0-9]{64}$/.test(page.renderedHash) || page.renderedHash!==page.hash)) || (!page.renderedHash && !page.document && page.rawHash!==page.hash)) throw new Error('Invalid snapshot provenance');
          db.prepare('UPDATE page_observations SET raw_hash=?,rendered_hash=? WHERE job_id=?').run(page.rawHash,page.renderedHash??null,id);
        }
        if(page.document){const json=JSON.stringify(page.document);if(json.length>30000||!['pdf','image'].includes(String(page.document.kind)))throw Error('Invalid document metadata');db.prepare('UPDATE page_observations SET document_json=? WHERE job_id=?').run(json,id);}
        if (discovery) {
          if (![discovery.maxDepth,discovery.maxPages,discovery.maxAttempts].every(Number.isSafeInteger) || discovery.maxDepth<0 || discovery.maxPages<1 || discovery.maxAttempts<1) throw new Error('Invalid crawl budget');
          const depth = Number(job.depth)+1;
          if (depth<=discovery.maxDepth) {
            let count = Number(db.prepare('SELECT count(*) AS total FROM crawl_jobs WHERE run_id=? AND provider_id=?').get(job.run_id!,job.provider_id!)?.total);
            for (const input of discovery.links) {
              if (count>=discovery.maxPages) break;
              const url = new URL(input);
              if (url.protocol!=='https:' || url.username || url.password) continue;
              url.hash='';
              count += Number(db.prepare('INSERT INTO crawl_jobs (id,run_id,provider_id,url,max_attempts,available_at,depth) VALUES (?,?,?,?,?,?,?) ON CONFLICT(run_id,provider_id,url) DO NOTHING').run(randomUUID(),job.run_id!,job.provider_id!,url.href,discovery.maxAttempts,now,depth).changes);
            }
          }
        }
        db.prepare("UPDATE crawl_jobs SET state='done',failure_code=NULL,lease_token=NULL,lease_until=NULL WHERE id=?").run(id);
        db.exec('COMMIT');
        return true;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    close() { db.close(); }
  };
}

export { openSnapshots } from './snapshots.js';
