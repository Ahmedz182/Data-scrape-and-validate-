import { collectionLimits,catalogMappingSchema, parseCatalogMapping } from '../../contracts/src/index.js';
import { DatabaseSync } from 'node:sqlite';
import { createConfigurationSnapshot } from '../../configuration/src/index.js';
import {
  compileSchema,
  buildExtractionFields
} from '../../schema-engine/src/index.js';
import { selectRules } from '../../rule-engine/src/index.js';
import { selectContext } from '../../context-engine/src/index.js';
import { parseExtractionSnapshot } from './extractions.js';
import { z } from 'zod';
export const recipeSchema = z.strictObject({
  catalogMapping: catalogMappingSchema.optional(),
  name: z.string().trim().min(1).max(200),
  schema: z.record(z.string(), z.unknown()),
  rules: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        fieldPath: z.string().min(1),
        instruction: z.string().min(1).max(8192),
        mandatory: z.boolean(),
        allowInference: z.boolean()
      })
    )
    .max(100),
  context: z.strictObject({
    entries: z
      .array(
        z.strictObject({
          id: z.string().min(1),
          source: z.string().min(1),
          text: z.string().min(1).max(50000)
        })
      )
      .max(100),
    maxCharacters: z.number().int().min(0).max(50000)
  })
});
export function workspaceStorage(db: DatabaseSync) {
  return {
    registerCollection(rootRunId: string, maxPages: number, maxDepth: number) {
      db.prepare('INSERT INTO workspace_collections VALUES (?,?,?)').run(
        rootRunId,
        maxPages,
        maxDepth
      );
    },
    getCollection(rootRunId: string) {
      return db
        .prepare(
          'SELECT root_run_id AS id,max_pages AS maxPages,max_depth AS maxDepth FROM workspace_collections WHERE root_run_id=?'
        )
        .get(rootRunId);
    },
    getWorkspaceRunState(runId: string) {
      return String(
        db.prepare('SELECT state FROM workspace_runs WHERE run_id=?').get(runId)
          ?.state ?? 'missing'
      );
    },
    addPortal(input: {
      runId: string;
      rootRunId: string;
      sourcePageId: string;
      url: string;
      vendor: string;
      scope: unknown;
    }) {
      if (
        !db
          .prepare(
            'SELECT 1 FROM crawl_runs root JOIN crawl_runs child ON child.provider_id=root.provider_id JOIN page_observations source ON source.provider_id=root.provider_id WHERE root.id=? AND child.id=? AND source.job_id=?'
          )
          .get(input.rootRunId, input.runId, input.sourcePageId)
      )
        throw new Error('Cross-provider portal provenance');
      db.prepare(
        'INSERT INTO workspace_portals(run_id,root_run_id,source_page_id,url,vendor,scope_json) VALUES (?,?,?,?,?,?)'
      ).run(
        input.runId,
        input.rootRunId,
        input.sourcePageId,
        input.url,
        input.vendor,
        JSON.stringify(input.scope)
      );
    },
    setPortalStatus(runId: string, status: string) {
      if (
        ![
          'queued',
          'collecting',
          'collected',
          'needs_browser',
          'failed'
        ].includes(status)
      )
        throw new Error('Invalid portal status');
      db.prepare('UPDATE workspace_portals SET status=? WHERE run_id=?').run(
        status,
        runId
      );
    },
    listPortals(providerId: string) {
      return db
        .prepare(
          `SELECT p.run_id AS id,p.root_run_id AS rootRunId,p.source_page_id AS sourcePageId,p.url,p.vendor,p.scope_json AS scopeJson,p.status,w.state,
          (SELECT count(*) FROM crawl_jobs j WHERE j.run_id=p.run_id) AS total,(SELECT count(*) FROM crawl_jobs j WHERE j.run_id=p.run_id AND j.state='done') AS done
          FROM workspace_portals p JOIN crawl_runs r ON r.id=p.run_id JOIN workspace_runs w ON w.run_id=p.run_id WHERE r.provider_id=? ORDER BY p.rowid`
        )
        .all(providerId);
    },
    listProviders() {
      return db
        .prepare('SELECT id,name,website FROM providers ORDER BY name,id')
        .all()
        .map((row) => ({
          id: String(row.id),
          name: String(row.name),
          website: String(row.website)
        }));
    },
    saveRecipe(input: unknown, id: string, expectedHash: string | null) {
      const recipe = recipeSchema.parse(input);
      compileSchema(recipe.schema);
      const fields = buildExtractionFields(recipe.schema);
      if (
        !fields.length ||
        fields.length > 100 ||
        fields.some(
          (field) =>
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(field.path) ||
            ['__proto__', 'prototype', 'constructor'].includes(field.path) ||
            !field.types.length
        )
      )
        throw new Error('Only declared root extraction fields are supported');
      if (recipe.catalogMapping) parseCatalogMapping(recipe.catalogMapping, fields);
      selectRules(
        recipe.rules,
        fields.map((field) => field.path)
      );
      selectContext(recipe.context);
      const snapshot = createConfigurationSnapshot(
        JSON.parse(JSON.stringify(recipe))
      );
      db.exec('BEGIN IMMEDIATE');
      try {
        const old = db
          .prepare(
            'SELECT configuration_hash FROM workspace_recipes WHERE id=?'
          )
          .get(id);
        if ((old?.configuration_hash ?? null) !== expectedHash)
          throw new Error('Recipe changed; refresh before saving');
        db.prepare(
          'INSERT INTO configuration_versions(hash,json) VALUES (?,?) ON CONFLICT(hash) DO NOTHING'
        ).run(snapshot.hash, snapshot.json);
        db.prepare(
          'INSERT INTO workspace_recipes(id,configuration_hash) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET configuration_hash=excluded.configuration_hash'
        ).run(id, snapshot.hash);
        db.exec('COMMIT');
        return { id, configurationHash: snapshot.hash, ...recipe };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    listRecipes() {
      return db
        .prepare(
          'SELECT w.id,w.configuration_hash,c.json FROM workspace_recipes w JOIN configuration_versions c ON c.hash=w.configuration_hash ORDER BY w.id'
        )
        .all()
        .map((row) => ({
          id: String(row.id),
          configurationHash: String(row.configuration_hash),
          ...recipeSchema.parse(JSON.parse(String(row.json)))
        }));
    },
    // Every saved page row, newest first within each provider and address.
    listPageFiles() {
      return db.prepare('SELECT job_id AS id,provider_id AS providerId,url,hash,raw_hash AS rawHash,rendered_hash AS renderedHash,file_removed_at AS removedAt FROM page_observations ORDER BY provider_id,url,observed_at DESC,rowid DESC').all() as {id:string;providerId:string;url:string;hash:string;rawHash:string|null;renderedHash:string|null;removedAt:number|null}[];
    },
    // Fingerprints and ids mentioned anywhere outside the page tables: catalog records and
    // history, AI tasks and results, scan reports, manual uploads and booking-site links.
    fileReferences() {
      const skip=new Set(['page_observations','crawl_jobs','workspace_page_classifications']);
      const tokens=new Set<string>();
      const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as {name:string}[];
      for(const {name} of tables){
        if(skip.has(name)||!/^[a-z_]+$/.test(name))continue;
        for(const row of db.prepare('SELECT * FROM '+name).iterate() as Iterable<Record<string,unknown>>)
          for(const value of Object.values(row))
            if(typeof value==='string'){if(value.length<=200)tokens.add(value.toLowerCase());for(const token of value.match(/[a-f0-9]{64}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)??[])tokens.add(token.toLowerCase());}
      }
      return tokens;
    },
    // A consistent single-file copy of the database to share. Cached Google coordinates
    // are removed from the copy because Google's terms do not allow keeping them.
    exportDatabase(path: string) {
      db.prepare('VACUUM INTO ?').run(path);
      const copy = new DatabaseSync(path);
      try {
        copy.exec('PRAGMA journal_mode=DELETE');
        if (copy.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='google_place_cache'").get()) copy.exec('DELETE FROM google_place_cache');
        copy.exec('VACUUM');
      } finally { copy.close(); }
    },
    markPageFilesRemoved(ids: string[], now: number) {
      const update=db.prepare('UPDATE page_observations SET file_removed_at=? WHERE job_id=? AND file_removed_at IS NULL');
      let changed=0;for(const id of ids)changed+=Number(update.run(now,id).changes);return changed;
    },
    listPages(providerId: string, limit: number = collectionLimits.savedSources) {
      return db
        .prepare(
          `SELECT p.job_id AS id,p.url,p.final_url AS finalUrl,p.hash,p.observed_at AS observedAt,p.changed,p.raw_hash AS rawHash,p.document_json AS documentJson,c.kind AS classification,
      CASE WHEN m.page_id IS NULL THEN 'http' ELSE 'manual_upload' END AS sourceKind FROM page_observations p LEFT JOIN workspace_manual_sources m ON m.page_id=p.job_id LEFT JOIN workspace_page_classifications c ON c.page_id=p.job_id
      WHERE p.provider_id=? AND p.file_removed_at IS NULL ORDER BY p.observed_at DESC,p.rowid DESC LIMIT ?`
        )
        .all(providerId, Number.isFinite(limit) ? limit : -1);
    },
    recordPageClassification(
      providerId: string,
      pageId: string,
      kind: 'static' | 'dynamic_candidate' | 'blocked'
    ) {
      if (!['static', 'dynamic_candidate', 'blocked'].includes(kind))
        throw new Error('Invalid page classification');
      const result = db
        .prepare(
          `INSERT INTO workspace_page_classifications(page_id,kind) SELECT job_id,? FROM page_observations WHERE job_id=? AND provider_id=? ON CONFLICT(page_id) DO UPDATE SET kind=excluded.kind`
        )
        .run(kind, pageId, providerId);
      if (result.changes !== 1)
        throw new Error('Missing or cross-provider source page');
    },
    markManualSource(pageId: string) {
      db.prepare(
        'INSERT INTO workspace_manual_sources(page_id) VALUES (?)'
      ).run(pageId);
    },
    registerWorkspaceRun(id: string, now=Date.now()) {
      db.prepare(
        "INSERT INTO workspace_runs(run_id,state,created_at,elapsed_ms) VALUES (?,'paused',?,0)"
      ).run(id,now);
    },
    setWorkspaceRunState(
      id: string,
      state: 'running' | 'paused' | 'cancelled' | 'completed' | 'failed',
      now=Date.now()
    ) {
      if (
        !['running', 'paused', 'cancelled', 'completed', 'failed'].includes(
          state
        )
      )
        throw new Error('Invalid run state');
      if(!Number.isSafeInteger(now)||now<0)throw Error('Invalid run time');
      const previous=db.prepare('SELECT * FROM workspace_runs WHERE run_id=?').get(id);
      if(!previous)throw Error('Unknown workspace run');
      if(previous.state===state)return;
      if (state === 'cancelled')
        db.prepare("UPDATE crawl_jobs SET state='failed',lease_token=NULL,lease_until=NULL WHERE run_id=? AND state IN ('queued','leased')").run(id);
      let elapsed=previous.elapsed_ms===null?0:Number(previous.elapsed_ms);
      if(previous.state==='running'&&previous.last_started_at!==null)elapsed+=Math.max(0,now-Number(previous.last_started_at));
      const started=previous.started_at??(state==='running'?now:null),finished=['completed','failed','cancelled'].includes(state)?now:null;
      db.prepare('UPDATE workspace_runs SET state=?,started_at=?,finished_at=?,last_started_at=?,elapsed_ms=? WHERE run_id=?').run(state,started,finished,state==='running'?now:null,elapsed,id);
    },
    recoverWorkspaceRuns() {
      // A restart cannot establish when the previous process stopped. Keep known time as a lower bound.
      db.prepare("UPDATE workspace_runs SET state='paused',last_started_at=NULL,timing_interrupted=1 WHERE state='running'").run();
    },
    listWorkspaceRuns(providerId: string,now=Date.now()) {
      return db
        .prepare(
          `SELECT r.id,r.configuration_hash AS configurationHash,w.state,
      w.created_at AS createdAt,w.started_at AS startedAt,w.finished_at AS finishedAt,w.elapsed_ms AS elapsedMs,w.last_started_at AS lastStartedAt,w.timing_interrupted AS timingInterrupted,
      (SELECT count(*) FROM crawl_jobs j WHERE j.run_id=r.id) AS total,
      (SELECT count(*) FROM crawl_jobs j WHERE j.run_id=r.id AND j.state='done') AS done,
      (SELECT count(*) FROM crawl_jobs j WHERE j.run_id=r.id AND j.state='failed') AS failed,
      (SELECT count(*) FROM crawl_jobs j JOIN workspace_page_classifications c ON c.page_id=j.id WHERE j.run_id=r.id AND c.kind='dynamic_candidate') AS needsBrowser
      FROM crawl_runs r JOIN workspace_runs w ON w.run_id=r.id WHERE r.provider_id=? ORDER BY r.rowid DESC LIMIT 100`
        )
        .all(providerId).map(row=>({
          id:String(row.id),configurationHash:String(row.configurationHash),state:String(row.state),total:Number(row.total),done:Number(row.done),failed:Number(row.failed),needsBrowser:Number(row.needsBrowser),
          createdAt:row.createdAt===null?null:Number(row.createdAt),startedAt:row.startedAt===null?null:Number(row.startedAt),finishedAt:row.finishedAt===null?null:Number(row.finishedAt),
          elapsedMs:row.elapsedMs===null?null:Number(row.elapsedMs)+(row.state==='running'&&row.lastStartedAt!==null?Math.max(0,now-Number(row.lastStartedAt)):0),
          timingAsOf:now,timingStatus:row.createdAt===null?'legacy':row.timingInterrupted?'interrupted':'recorded'
        }));
    },
    crawlCoverage(providerId:string){
      const rows=db.prepare('SELECT url,MAX(rowid) latest FROM crawl_jobs WHERE provider_id=? GROUP BY url').all(providerId);
      const unread=rows.filter(row=>!db.prepare('SELECT 1 FROM page_observations WHERE provider_id=? AND url=? LIMIT 1').get(providerId,row.url!));
      return{requested:rows.length,available:rows.length-unread.length,unread:unread.length};
    },
    isCrawlJobRecovered(providerId:string,jobId:string){
      return !!db.prepare('SELECT 1 FROM crawl_jobs old JOIN page_observations p ON p.provider_id=old.provider_id AND p.url=old.url JOIN crawl_jobs newer ON newer.id=p.job_id WHERE old.id=? AND old.provider_id=? AND newer.rowid>old.rowid LIMIT 1').get(jobId,providerId);
    },
    listCrawlJobs(runId: string) {
      return db
        .prepare(
          'SELECT id,url,state,attempts,max_attempts AS maxAttempts,depth,failure_code AS failureCode FROM crawl_jobs WHERE run_id=? ORDER BY rowid LIMIT ?'
        )
        .all(runId,collectionLimits.maxPages);
    },
    listExtractionJobs(providerId: string) {
      return db
        .prepare(
          `SELECT j.id,j.record_key AS recordKey,j.adapter_id AS adapterId,j.state,j.attempts,j.max_attempts AS maxAttempts,
      j.configuration_hash AS configurationHash,j.result_revision_hash AS revisionId,j.last_error AS lastError,
      CASE WHEN c.id IS NULL THEN 0 ELSE 1 END AS cancelled FROM extraction_jobs j LEFT JOIN workspace_cancellations c ON c.id=j.id WHERE j.provider_id=? ORDER BY j.rowid DESC LIMIT 200`
        )
        .all(providerId);
    },
    cancelExtractionJob(providerId: string, id: string) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = db
          .prepare(
            "UPDATE extraction_jobs SET state='failed',lease_token=NULL,lease_until=NULL,last_error='extraction_failed' WHERE provider_id=? AND id=? AND state IN ('queued','leased')"
          )
          .run(providerId, id);
        if (result.changes)
          db.prepare(
            'INSERT INTO workspace_cancellations(id,cancelled_at) VALUES (?,?) ON CONFLICT(id) DO NOTHING'
          ).run(id, Date.now());
        db.exec('COMMIT');
        return result.changes === 1;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    nextExtractionGeneration(providerId: string, recordKey: string) {
      return Number(
        db
          .prepare(
            "SELECT COALESCE(MAX(json_extract(c.json,'$.generation')),0)+1 AS n FROM extraction_jobs j JOIN configuration_versions c ON c.hash=j.configuration_hash WHERE j.provider_id=? AND j.record_key=?"
          )
          .get(providerId, recordKey)?.n
      );
    },
    listDrafts(providerId: string) {
      return db
        .prepare(
          `SELECT r.hash,r.json,r.created_at AS createdAt FROM extraction_revisions r JOIN extraction_entities e ON e.id=r.entity_id WHERE e.provider_id=? ORDER BY r.sequence DESC LIMIT 200`
        )
        .all(providerId)
        .map((row) => {
          const document = parseExtractionSnapshot({
            hash: String(row.hash),
            json: String(row.json)
          });
          return {
            hash: String(row.hash),
            createdAt: Number(row.createdAt),
            recordKey: document.recordKey,
            status: document.document.status,
            issueCount: document.document.issues.length
          };
        });
    }
  };
}
