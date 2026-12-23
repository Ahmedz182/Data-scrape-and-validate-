import {buildReviewZip} from './review-zip.js';
import {workbook,priorities,taxonomy,eventSlots} from './workbook-rules.js';
import {collectionLimits} from '../../../packages/contracts/src/collection-limits.js';
import {localCalendarDate,creationDateBlock,publishedCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import {createGeocodingService,type GeocodingFetch} from './geocoding.js';
import {createFirecrawlService,type FirecrawlFetch} from './firecrawl.js';
import {appDefaults,defaultDomainRules,builtInSkills} from './app-defaults.js';
import {extractAutomaticCatalog} from './catalog-auto.js';
import type{DocumentRuntime}from'../../../packages/crawler/src/documents.js';
import {auditCatalog} from './catalog-quality.js';
import {
  structuredFieldTemplates,
  buildExtractionTarget,
  resolveCatalogValues,
  projectCatalogFields,
  catalogMappingTargets,
  type CatalogKind
} from '../../../packages/contracts/src/index.js';
import { matchesBrowserPolicy } from './browser-runtime.js';
import type { CollectionBrowserRuntime } from './browser-runtime.js';
import { createStaticRun, collectWebsite } from './collection.js';
import { discoverHtmlRecords, htmlDiscoverySchema } from '../../../packages/crawler/src/html-discovery.js';
import { discoverStructuredData } from '../../../packages/crawler/src/structured-discovery.js';
import { classifyPage } from '../../../packages/crawler/src/classification.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planCleanup, runCleanup } from './storage-cleanup.js';
import { openPostgresStorage } from '../../../packages/storage/src/index.js';
import { openPostgres } from '../../../packages/storage/src/sql.js';
import { postgresUrl, writeChoice, describeUrl, type DatabaseStatus } from './database-choice.js';
import { compareReviewValues } from './review-comparison.js';
import { draftRules, readRuleDocument, RULE_FILE_LIMIT } from './rule-import.js';
import { workspaceSettings } from './workspace-settings.js';
import { createScanQueue, websiteAddresses, type QueueItem } from './scan-queue.js';
import { readXlsx } from './rule-import.js';
import { catalogSummary, catalogWorkbook } from './xlsx-export.js';
import { createTemplateChecks } from './template-checks.js';
import { z } from 'zod';
import { createConfigurationSnapshot } from '../../../packages/configuration/src/index.js';
import {
  createProviderAdapter,
  providerProfileSnapshot
} from '../../../packages/providers/src/index.js';
import type { VerificationDependencies } from '../../../packages/providers/src/verification.js';
import {
  prepareExtractionPlan,
  scheduleExtraction,
  processNextExtraction
} from '../../../packages/orchestration/src/index.js';
import { processNextJob } from '../../../packages/crawler/src/worker.js';
import { guardedTransport } from '../../../packages/crawler/src/network.js';
import { createManagedTransport } from '../../../packages/crawler/src/robots.js';
import { parseHtml } from '../../../packages/crawler/src/html.js';
import type { GuardedTransport } from '../../../packages/crawler/src/http.js';
import { parseExtractionSnapshot } from '../../../packages/storage/src/extractions.js';
import type {
  openStorage,
  openSnapshots
} from '../../../packages/storage/src/index.js';
type Storage = ReturnType<typeof openStorage>;
type Snapshots = ReturnType<typeof openSnapshots>;
type Task = {
  controller: AbortController;
  task: Promise<void>;
  profileId?: string;
  status: string;
};
const id = z.string().min(1).max(200);
// A stored website may be empty or malformed (older imports); never let one bad row break lookups.
const siteHost = (website: unknown) => {
  try { return new URL(String(website)).hostname.replace(/^www\./, ''); } catch { return null; }
};
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export function createWorkspaceService(options: {
  storage: Storage;
  database?: DatabaseStatus | undefined;
  snapshots?: Snapshots | undefined;
  environment: Record<string, string | undefined>;
  dependencies?:
    Omit<VerificationDependencies, 'environment' | 'signal'> | undefined;
  crawlTransport?: GuardedTransport | undefined;
  browserRuntime?: CollectionBrowserRuntime | undefined;
  documentRuntime?:DocumentRuntime|undefined;
  geocodingFetch?:GeocodingFetch|undefined;
  firecrawlFetch?:FirecrawlFetch|undefined;
  domainBaseline?: unknown;
  referenceHierarchy?: unknown;
}) {
  const db = options.storage;
  db.recoverWorkspaceRuns();
  db.saveConfiguration(appDefaults);
  const geocoding=createGeocodingService(db,options.environment,options.geocodingFetch);
  const firecrawl=createFirecrawlService(options.environment,options.firecrawlFetch);
  const fallbackFetch=(url:string,signal?:AbortSignal)=>firecrawl.fetchHtml(url,signal);
  const crawls = new Map<string, Task>();
  const catalogBusy = new Map<string,Task>();
  const extractionStartFailures = new Set<string>();
  let databaseChoice: 'local' | 'cloud' | null = null, databaseHost: string | null = null;
  // Reads a cloud database without changing it: reachable? empty, Scraper's, or something else?
  const inspectCloudDatabase = (url: string) => {
    let sql;
    try { sql = openPostgres(url, { timeoutMs: 25_000 }); }
    catch (error) { throw new Error('Could not connect: ' + (error instanceof Error ? error.message : String(error))); }
    try {
      const version = String(sql.prepare("SELECT current_setting('server_version') AS version").get()?.version ?? '');
      const tables = (sql.prepare("SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema()").all() as { name: string }[]).map((t) => t.name);
      const state = !tables.length ? 'empty' : tables.includes('scraper_meta') ? 'scraper' : 'other';
      const records = state === 'scraper' ? Number(sql.prepare('SELECT COUNT(*) AS n FROM catalog_records').get()?.n ?? 0) : 0;
      if (Number.parseInt(version, 10) < 14) throw new Error('Scraper needs Postgres 14 or newer; this server runs ' + version + '.');
      return { ok: true, version, state, records, host: describeUrl(url) };
    } finally { sql.close(); }
  };
  // Sites with no built-in layout get a layout recipe from the first AI connection that is turned on.
  const recipeAdapter = () => {
    const selected = db.listProviderProfiles().find((entry) => entry.profile.enabled);
    return selected ? createProviderAdapter(selected.profile, { ...options.dependencies, environment: options.environment }) : undefined;
  };
  const runAutomatic = async(providerId:string,parentSignal?:AbortSignal,crawlRunId?:string)=>{
    if(catalogBusy.has(providerId))throw Error('Catalog extraction already running');
    const controller=new AbortController();
    const operation:Task={controller,task:Promise.resolve(),status:'extracting'};
    catalogBusy.set(providerId,operation);
    let result:Awaited<ReturnType<typeof extractAutomaticCatalog>>|undefined;
    operation.task=(async()=>{result=await extractAutomaticCatalog(db,snapshots(),providerId,parentSignal?AbortSignal.any([parentSignal,controller.signal]):controller.signal,stage=>{operation.status=stage;},signal=>geocoding.run(providerId,signal),crawlRunId,recipeAdapter);})();
    try{await operation.task;return result!;}finally{catalogBusy.delete(providerId);}
  };
  const extractions = new Map<string, Task>();
  const adapters = new Map<string, ReturnType<typeof createProviderAdapter>>();
  let ruleImportBusy = false;
  // Held records that passed every automatic check and need no human decision.
  const readyToApprove = (providerId: string) => {
    const records = db.listCatalogRecords(providerId, localCalendarDate());
    // The click itself is the person's source confirmation, so only that item is set aside.
    const flagged = new Set(auditCatalog(records).issues.filter((i) => i.code !== 'confirmation_required').map((i) => i.recordId));
    for (const id of ruleFlagged(providerId)) flagged.add(id);
    const open = scanComparison(providerId);
    for (const d of (open?.differs ?? []) as { id: string }[]) flagged.add(d.id);
    return records.filter((r) => r.onHold && !r.effectiveDiscarded && !r.expired && !flagged.has(r.id));
  };
  const templateChecks = createTemplateChecks(db);
  const templateIssues = (providerId: string) => templateChecks.check(db.listCatalogRecords(providerId, localCalendarDate()));
  const ruleFlagged = (providerId: string): string[] => templateIssues(providerId).map((i) => i.recordId);
  const dismissedChanges = workspaceSettings(db, 'workspace-dismissed-changes-v1', { reports: {} as Record<string, string[]> });
  // The latest scan's comparison, minus differences already handled: a record
  // edited since the scan (version moved on) or dismissed with "Keep mine".
  const scanComparison = (providerId: string) => {
    const report = db.latestCatalogExtraction(providerId);
    const changes = report?.changes;
    if (!report || !changes?.compared) return null;
    const records = new Map(db.listCatalogRecords(providerId).map((r) => [r.id, r]));
    const dismissed = new Set(dismissedChanges.read().reports[report.id] ?? []);
    const differs = (changes.differs as { id: string; version: number }[]).filter((d) => records.get(d.id)?.version === d.version && !dismissed.has(d.id));
    return { reportId: report.id, finishedAt: report.finishedAt ?? null, added: changes.added, updated: changes.updated, missing: (changes.missing as { id: string }[]).filter((m) => records.has(m.id) && !records.get(m.id)!.effectiveDiscarded), differs };
  };
  const snapshots = () => {
    if (!options.snapshots) throw new Error('Snapshots are unavailable');
    return options.snapshots;
  };
  const provider = (providerId: string) => {
    const p = db.getProvider(providerId);
    if (!p) throw new Error('Unknown provider');
    return p;
  };
  const run = (providerId: string, runId: string) => {
    const result = db.getRun(runId);
    if (
      !result ||
      result.provider_id !== providerId ||
      !db.listWorkspaceRuns(providerId).some((row) => row.id === runId)
    )
      throw new Error('Unknown provider run');
    return result;
  };
  // Collect run rows once per request; portals are child runs reported under their root crawl.
  const workspaceRuns = (providerId: string) => {
    const all = db.listWorkspaceRuns(providerId);
    const portals = db.listPortals(providerId);
    const portalRoot = new Map(portals.map((p) => [String(p.id), String(p.rootRunId)]));
    const summaries = db.crawlExtractionSummaries(providerId);
    const sum = (rows: typeof all, key: 'total' | 'done' | 'needsBrowser' | 'failed') =>
      rows.reduce((n, r) => n + Number(r[key]), 0);
    return all.filter((row) => !portalRoot.has(String(row.id))).map((row) => {
      const group = [row, ...all.filter((child) => portalRoot.get(String(child.id)) === String(row.id))];
      const jobs = group.flatMap((r) => db.listCrawlJobs(String(r.id)));
      const failedJobs = jobs.filter((j) => j.state === 'failed');
      return {
        ...row,
        failureCodes: [...new Set(failedJobs.filter((j) => j.failureCode).map((j) => String(j.failureCode)))],
        total: sum(group, 'total'),
        done: sum(group, 'done'),
        needsBrowser: sum(group, 'needsBrowser'),
        failed: sum(group, 'failed'),
        recovered: failedJobs.filter((j) => db.isCrawlJobRecovered(providerId, String(j.id))).length,
        extraction: extractionStartFailures.has(row.id) ? { state: 'start_failed' } : summaries?.get(row.id) ?? null,
        operationStatus: crawls.get(String(row.id))?.status ?? null,
        active: crawls.has(String(row.id))
      };
    });
  };
  // One plain status per provider for the home screen. Combines the newest website
  // crawl (and its booking-portal children), the running catalog build and the
  // newest automatic report, so the screen never has to piece this together.
  const catalogStages: Record<string, string> = {
    extracting: 'finding', building_catalog: 'finding', geocoding: 'addresses', checking_quality: 'checking'
  };
  const scanStatus = (providerId: string) => {
    const all = db.listWorkspaceRuns(providerId);
    const portals = db.listPortals(providerId);
    const portalRoot = new Map(portals.map((p) => [String(p.id), String(p.rootRunId)]));
    const latest = all.find((row) => !portalRoot.has(String(row.id)));
    const group = latest ? [latest, ...all.filter((r) => portalRoot.get(String(r.id)) === String(latest.id))] : [];
    const pagesRead = group.reduce((n, r) => n + Number(r.done), 0);
    const pagesTotal = group.reduce((n, r) => n + Number(r.total), 0);
    const pagesFailed = group.reduce((n, r) => n + Number(r.failed), 0);
    // Why pages failed, in the words Home needs: the site blocked automated visits,
    // or Firecrawl (the fallback reader) refused or was unavailable.
    const codes = pagesFailed ? group.flatMap((r) => db.listCrawlJobs(String(r.id))).filter((j) => j.state === 'failed').map((j) => String(j.failureCode ?? '')) : [];
    const blockedPages = codes.filter((c) => /^(http_status_(403|429|503)|access_challenge|firecrawl_)/.test(c)).length;
    const firecrawlProblem = codes.includes('firecrawl_account_or_quota') ? 'account_or_quota' : codes.includes('firecrawl_unavailable') ? 'unavailable' : null;
    const report = db.latestCatalogExtraction(providerId);
    const reportForLatest = report && (!latest || report.crawlRunId === latest.id || !report.crawlRunId || (report.startedAt ?? 0) >= (latest.finishedAt ?? latest.startedAt ?? 0));
    const building = catalogBusy.get(providerId);
    const crawling = latest ? crawls.get(String(latest.id)) : undefined;
    let phase: string;
    if (building) phase = catalogStages[building.status] ?? 'finding';
    else if (crawling) phase = latest!.state === 'running' && crawling.status !== 'extracting' ? 'reading' : 'finding';
    else if (!latest && !report) phase = 'new';
    else if (latest && extractionStartFailures.has(String(latest.id))) phase = 'failed';
    else if (latest?.state === 'paused') phase = 'paused';
    else if (latest?.state === 'running') phase = 'interrupted';
    else if (latest && !reportForLatest) phase = latest.state === 'cancelled' ? 'stopped' : latest.state === 'failed' && !pagesRead ? 'unreachable' : 'interrupted';
    else if (report?.state === 'running') phase = 'interrupted';
    else if (report?.state === 'review_needed') phase = 'ready';
    else if (report?.state === 'needs_configuration') phase = report.reasonCode === 'no_readable_sources' ? 'unreachable' : 'nothing_found';
    else if (report?.state === 'cancelled' || latest?.state === 'cancelled') phase = 'stopped';
    else phase = 'failed';
    const quality = reportForLatest ? report?.quality : null;
    return {
      phase,
      runId: latest ? String(latest.id) : null,
      pagesRead, pagesTotal, pagesFailed, blockedPages, firecrawlProblem,
      startedAt: latest?.startedAt ?? report?.startedAt ?? null,
      finishedAt: reportForLatest ? report?.finishedAt ?? null : latest?.finishedAt ?? null,
      created: reportForLatest ? report?.created ?? 0 : 0,
      updated: reportForLatest ? report?.updated ?? 0 : 0,
      toCheck: quality?.state === 'completed' ? Number(quality.errors) + Number(quality.reviewItems) + templateIssues(providerId).length : null,
      schedulesToCheck: reportForLatest ? report?.scheduleReview?.length ?? 0 : 0,
      notes: reportForLatest ? (report?.warnings ?? []).slice(0, 5) : []
    };
  };
  // Bulk and scheduled scans go through the same collect endpoint as a single scan.
  const queueMessages: Record<string, string> = {
    website_url_invalid: 'This is not a valid https website address.',
    provider_archived: 'This provider is archived. Restore it to scan again.',
    renderer_not_configured: 'Extra browser support is not set up.'
  };
  const scanQueue = createScanQueue(db, async (item: QueueItem) => {
    if (crawls.size >= 2) return 'busy';
    try {
      await service.handle('/api/workspace/collect', 'POST', new URLSearchParams(), {
        url: item.url, ...(item.name ? { name: item.name } : {}), consent: true, renderJavascript: !!options.browserRuntime
      });
      return 'started';
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'crawl_busy') return crawls.size >= 2 ? 'busy' : 'later';
      if (code === 'catalog_busy') return 'later';
      return { failed: queueMessages[code] ?? (code && /^[A-Z]/.test(code) && code.length < 200 ? code : 'The scan could not start.') };
    }
  });
  const lastScanAt = (providerId: string) => db.listWorkspaceRuns(providerId)[0]?.startedAt ?? null;
  const queueTick = () => {
    try {
      scanQueue.dueRescans(db.listProviders().map((p) => ({ id: p.id, website: p.website, lastScanAt: lastScanAt(p.id),
        active: catalogBusy.has(p.id) || db.listWorkspaceRuns(p.id).some((row) => crawls.has(String(row.id))) })));
      void scanQueue.pump();
    } catch { /* storage closed or busy; try again next tick */ }
  };
  const queueTimer = setInterval(queueTick, 60_000);
  queueTimer.unref?.();
  setImmediate(queueTick);
  const service = {
    invalidateProfiles(profileId?: string) {
      adapters.clear();
      for (const [jobId, operation] of extractions)
        if (!profileId || operation.profileId === profileId) {
          operation.controller.abort();
          operation.status = 'cancelling';
        }
    },
    async close() {
      clearInterval(queueTimer);
      await geocoding.close();
      for (const [id, task] of crawls) {
        db.setWorkspaceRunState(id, 'paused');
        task.controller.abort();
      }
      for (const task of [...extractions.values(),...catalogBusy.values()]) task.controller.abort();
      await Promise.allSettled(
        [...crawls.values(), ...extractions.values(),...catalogBusy.values()].map((task) => task.task)
      );
    },
    async handle(
      path: string,
      method: string,
      search: URLSearchParams,
      body: unknown
    ): Promise<
      | {
          status: number;
          data: unknown;
          contentType?: string;
          fileName?: string;
        }
      | undefined
    > {
      if (!path.startsWith('/api/workspace/')) return undefined;
      const respond = (data: unknown, status = 200) => ({ status, data });
      if(path==='/api/workspace/geocoding'&&method==='GET')return respond(geocoding.state());
      if(path==='/api/workspace/geocoding'&&method==='PUT')return respond(geocoding.save(body));
      if(path==='/api/workspace/geocoding/forget'&&method==='POST')return respond(geocoding.forget(body));
      if(path==='/api/workspace/firecrawl'&&method==='GET')return respond(firecrawl.state());
      if(path==='/api/workspace/firecrawl'&&method==='PUT')return respond(firecrawl.save(body));
      if(path==='/api/workspace/firecrawl/forget'&&method==='POST')return respond(firecrawl.forget());
      if (method === 'POST' && path === '/api/workspace/discovery/scan') {
        const input = z
          .strictObject({
            providerId: z.uuid(),
            pageIds: z.array(id).min(1).max(5),
            html: htmlDiscoverySchema.optional()
          })
          .parse(body);
        if (new Set(input.pageIds).size !== input.pageIds.length)
          throw new Error('Choose unique source pages');
        provider(input.providerId);
        const pages = db.listPages(input.providerId, Infinity),
          candidates: unknown[] = [],
          warnings: string[] = [],
          sources: unknown[] = [];
        let remaining = 5000000;
        for (const pageId of input.pageIds) {
          const page = db.getPageObservation(input.providerId, pageId),
            metadata = pages.find((p) => p.id === pageId);
          if (!page || !metadata)
            throw new Error('Unknown or cross-provider discovery source');
          if (remaining < 1)
            throw new Error('Discovery source byte budget exceeded');
          const bytes = await snapshots().read(page.snapshotHash, remaining);
          remaining -= bytes.byteLength;
          const discovered = input.html ? discoverHtmlRecords(bytes.toString('utf8'),page.sourceUrl,input.html) : discoverStructuredData(bytes.toString('utf8'),page.sourceUrl);
          const source = {
            ...page,
            sourceKind: metadata.sourceKind,
            observedAt: metadata.observedAt
          };
          sources.push(source);
          warnings.push(
            ...discovered.warnings.map((w) => page.sourceUrl + ': ' + w)
          );
          for (const candidate of discovered.candidates) {
            if (candidates.length >= 50) break;
            candidates.push({ ...candidate, source });
          }
          if (candidates.length >= 50) {
            warnings.push(
              'Scan limited to 50 candidates; additional pages/nodes may not be included.'
            );
            break;
          }
        }
        const report = {
          formatVersion: 1,
          kind: 'structured_discovery',
          providerId: input.providerId,
          sources,
          candidates,
          warnings
        };
        const snapshot = createConfigurationSnapshot(
          JSON.parse(JSON.stringify(report))
        );
        db.saveConfiguration(snapshot);
        return respond({ ...report, scanHash: snapshot.hash }, 201);
      }
      if (method === 'POST' && path === '/api/workspace/discovery/create') {
        const input = z
          .strictObject({
            providerId: z.uuid(),
            scanHash: hash,
            candidateKey: hash,
            locationId: z.uuid().nullable().default(null),
            offeringId: z.uuid().nullable().default(null),
            activity: z
              .enum(['sports', 'classes', 'parties', 'camps', 'photographers'])
              .optional(),
            reason: z.string().trim().min(1).max(255)
          })
          .parse(body);
        const snapshot = db.getConfiguration(input.scanHash);
        if (
          !snapshot ||
          createConfigurationSnapshot(JSON.parse(snapshot.json)).hash !==
            input.scanHash
        )
          throw new Error('Unknown discovery scan');
        const report = JSON.parse(snapshot.json);
        if (
          report.kind !== 'structured_discovery' ||
          report.formatVersion !== 1 ||
          report.providerId !== input.providerId
        )
          throw new Error('Cross-provider discovery scan');
        const candidate = report.candidates.find(
          (c: { key: string }) => c.key === input.candidateKey
        );
        if (!candidate) throw new Error('Unknown discovery candidate');
        const page = db.getPageObservation(
          input.providerId,
          candidate.source.pageVersionId
        );
        if (
          !page ||
          page.snapshotHash !== candidate.source.snapshotHash ||
          page.sourceUrl !== candidate.source.sourceUrl
        )
          throw new Error('Discovery source changed; refresh and scan again');
        await snapshots().read(page.snapshotHash, 5000000);
        if (
          (candidate.kind === 'location' &&
            (input.locationId || input.offeringId)) ||
          (candidate.kind === 'offering' &&
            (!input.locationId || input.offeringId)) ||
          (candidate.kind === 'session' &&
            (!input.locationId || !input.offeringId))
        )
          throw new Error('Choose the required parents for this record type');
        if (candidate.kind === 'offering' && !input.activity)
          throw new Error('Choose an activity for this offering');
        if (candidate.kind !== 'offering' && input.activity)
          throw new Error('Unexpected activity selection');
        if (candidate.kind === 'offering' && candidate.identityUri) {
          const children = report.candidates.filter((child: {kind:string;observations?:{offeringId?:string}}) =>
            child.kind === 'session' && child.observations?.offeringId === candidate.identityUri);
          const today = localCalendarDate();
          if (children.length && children.every((child: {fields: Record<string,unknown>; observations: Record<string,unknown>}) =>
            creationDateBlock(child.fields, today, child.observations))) throw Error('offering_expired');
        }
        const schedule = eventSlots(candidate.observations?.startDate,candidate.observations?.endDate);
        const fields = {
          ...candidate.fields,
          ...(candidate.kind==='session'&&schedule?{timeslots:schedule}:{}),
          ...(candidate.kind==='session'?Object.fromEntries([['startDate','start_date'],['endDate','end_date']].flatMap(([from,to])=>{const date=publishedCalendarDate(candidate.observations?.[from!]);return date?[[to!,date]]:[];})):{}),
          ...(candidate.kind === 'offering'
            ? { activity: input.activity }
            : {}),
          source_url: page.sourceUrl,
          raw_extraction: {
            method: candidate.method==='html'?'html-review-v1':'jsonld-review-v1',
            scanHash: input.scanHash,
            candidateKey: candidate.key,
            pageVersionId: page.pageVersionId,
            snapshotHash: page.snapshotHash,
            sourceKind: candidate.source.sourceKind,
            observedAt: candidate.source.observedAt,
            block: candidate.block,
            pointer: candidate.pointer,
            types: candidate.types,
            identityUri: candidate.identityUri,
            observations: candidate.observations
          }
        };
        const result = db.createDiscoveredRecord({
          providerId: input.providerId,
          candidateKey: candidate.key,
          kind: candidate.kind,
          identityUri: candidate.identityUri,
          fields,
          locationId: input.locationId,
          offeringId: input.offeringId,
          reason: input.reason
        });
        return respond(result, result.created ? 201 : 200);
      }
      if(method==='GET'&&path==='/api/workspace/catalog/quality/latest'){
        const providerId=z.uuid().parse(search.get('providerId'));provider(providerId);
        const latest=db.latestCatalogExtraction(providerId),hash=latest?.quality?.reportHash;
        if(!hash)return respond({error:'No automatic quality report yet'},404);
        const saved=db.getConfiguration(hash);if(!saved)return respond({error:'Quality snapshot unavailable'},404);
        const report=JSON.parse(saved.json);if(report.type!=='automatic-catalog-quality-v1'||report.providerId!==providerId)throw Error('Quality report ownership mismatch');
        const current=db.listCatalogRecords(providerId),versions=new Map(current.map(r=>[r.id,r.version]));
        return respond({...report,reportHash:hash,stale:report.defaultsHash!==appDefaults.hash||report.asOfDate!==localCalendarDate()||current.length!==report.recordVersions.length||report.recordVersions.some((r:{id:string;version:number})=>versions.get(r.id)!==r.version)});
      }
      if (method === 'GET' && path === '/api/workspace/catalog/quality') {
        const providerId = z.uuid().parse(search.get('providerId'));
        provider(providerId);
        return respond(auditCatalog(db.listCatalogRecords(providerId)));
      }
      if (method === 'GET' && path === '/api/workspace/catalog/effective') {
        const providerId = z.uuid().parse(search.get('providerId'));
        const recordId = z.uuid().parse(search.get('id'));
        return respond(
          resolveCatalogValues(db.listCatalogRecords(providerId), recordId)
        );
      }
      if (method === 'GET' && path === '/api/workspace/home') {
        const records = db.listCatalogRecords();
        const providers = db.listProviders().map((p) => {
          const mine = records.filter((r) => r.providerId === p.id);
          const root = mine.find((r) => r.kind === 'provider');
          const live = mine.filter((r) => r.kind !== 'provider' && !r.effectiveDiscarded && !r.expired);
          const count = (kind: string) => live.filter((r) => r.kind === kind).length;
          return {
            id: p.id, name: p.name, website: p.website,
            archived: !!root?.discarded,
            counts: { locations: count('location'), offerings: count('offering'), sessions: count('session') },
            onHold: live.filter((r) => r.onHold).length,
            updatedAt: Math.max(0, ...mine.map((r) => Number(r.updatedAt) || 0)),
            scan: (() => { const status = scanStatus(p.id); if (!['reading', 'finding', 'addresses', 'checking'].includes(status.phase) && scanQueue.has(p.website)) status.phase = 'queued'; return status; })(),
            readyToApprove: readyToApprove(p.id).length,
            rescan: scanQueue.schedule(p.id),
            nextScanAt: scanQueue.nextScanAt(p.id, lastScanAt(p.id)),
            changes: (() => { const c = scanComparison(p.id); return c ? { added: c.added.length, updated: c.updated.length, differs: c.differs.length, missing: c.missing.length } : null; })()
          };
        });
        const rank = (p: (typeof providers)[number]) => Math.max(p.scan.startedAt ?? 0, p.updatedAt);
        providers.sort((a, b) => rank(b) - rank(a));
        return respond({
          asOfDate: localCalendarDate(),
          browser: { configured: !!options.browserRuntime },
          documents: { configured: !!options.documentRuntime },
          firecrawl: firecrawl.state().credentialReady,
          busy: crawls.size >= 2,
          queue: scanQueue.items(),
          queueFailures: scanQueue.failures(),
          providers
        });
      }
      if (method === 'GET' && path === '/api/workspace/state') {
        const providerId = search.get('providerId');
        const records = db.listCatalogRecords(providerId ?? undefined);
        return respond({
          collectionLimits,
          asOfDate:localCalendarDate(),
          defaults:{priorities,taxonomy,tags:workbook.tags,hash:appDefaults.hash,rulesVersion:defaultDomainRules.version,skills:builtInSkills,automaticCatalog:true,automaticQuality:true},
          documents:{configured:!!options.documentRuntime},
          browser: {
            configured: !!options.browserRuntime,
            mode: 'isolated_container',
            code: options.browserRuntime ? 'configured' : 'not_provisioned'
          },
          providers: db.listProviders(),
          records,
          structuredFieldTemplates,
          catalogMappingTargets,
          recipes: db.listRecipes(),
          runs: providerId ? workspaceRuns(providerId) : [],
          portals: providerId
            ? db.listPortals(providerId).map(({ scopeJson, ...entry }) => entry)
            : [],
          coverage:providerId?db.crawlCoverage(providerId):null,
          automaticCatalog: providerId ? db.latestCatalogExtraction(providerId) : null,
          comparison: providerId ? scanComparison(providerId) : null,
          automaticCatalogActive:providerId?catalogBusy.has(providerId):false,
          sources: providerId ? db.listPages(providerId) : [],
          extractionJobs: providerId
            ? db.listExtractionJobs(providerId).map((row) => ({
                ...row,
                active: extractions.has(String(row.id)),
                operationStatus: extractions.get(String(row.id))?.status ?? null
              }))
            : [],
          drafts: providerId ? db.listDrafts(providerId) : []
        });
      }
      if (method === 'GET' && path === '/api/workspace/catalog/schedule-review') {
        const providerId=id.parse(search.get('providerId'));
        provider(providerId);
        const report=db.latestCatalogExtraction(providerId);
        return respond({programs:report?.scheduleReview??[],asOf:report?.asOfDate});
      }
      if (method === 'POST' && path === '/api/workspace/catalog/extract') {
        const input = z.strictObject({providerId:id,consent:z.literal(true)}).parse(body);
        provider(input.providerId);
        if (crawls.size || catalogBusy.has(input.providerId)) throw Error('Wait for active collection or extraction to finish');
        return respond(await runAutomatic(input.providerId),201);
      }
      if (method === 'POST' && path === '/api/workspace/catalog')
        return respond(db.saveCatalogRecord(body));
      if (method === 'POST' && path === '/api/workspace/catalog/import') {
        const input = z
          .strictObject({ document: z.unknown(), consent: z.literal(true) })
          .parse(body);
        return respond(db.importCatalogHierarchy(input.document));
      }
      if (method === 'GET' && path === '/api/workspace/catalog/history')
        return respond(db.catalogHistory(id.parse(search.get('id'))));
      if (method === 'GET' && path === '/api/workspace/rule-checks') {
        const providerId = search.get('providerId');
        const templates = templateChecks.plans();
        if (!providerId) return respond({ templates, issues: [] });
        provider(z.uuid().parse(providerId));
        return respond({ templates, issues: templateIssues(providerId) });
      }
      if (method === 'PUT' && path === '/api/workspace/rule-checks') {
        const input = z.strictObject({ recipeId: z.uuid(), enabled: z.boolean() }).parse(body);
        templateChecks.setEnabled(input.recipeId, input.enabled);
        return respond({ templates: templateChecks.plans() });
      }
      if (method === 'GET' && path === '/api/workspace/summary') {
        const providerId = z.uuid().parse(search.get('providerId'));
        provider(providerId);
        const records = db.listCatalogRecords(providerId, localCalendarDate());
        if (!records.some((r) => r.kind === 'provider')) throw new Error('This provider has no catalog yet. Scan its website first.');
        return respond({ text: catalogSummary(db, records, providerId) });
      }
      if (method === 'POST' && path === '/api/workspace/collect/bulk') {
        const input = z.strictObject({
          text: z.string().max(2_000_000).optional(),
          file: z.strictObject({ name: z.string().min(1).max(255), data: z.string().min(1).max(Math.ceil(RULE_FILE_LIMIT / 3) * 4 + 4).regex(/^[A-Za-z0-9+/]+=*$/) }).optional(),
          consent: z.literal(true)
        }).parse(body);
        let text = input.text ?? '';
        if (input.file) {
          const bytes = Buffer.from(input.file.data, 'base64');
          text += '\n' + (bytes.readUInt32LE(0) === 0x04034b50 ? readXlsx(bytes).flatMap((sheet) => sheet.rows.map((row) => row.join(' '))).join('\n') : bytes.toString('utf8'));
        }
        const { found, invalid } = websiteAddresses(text);
        if (!found.length) throw new Error('No website addresses were found. Put one address per line, like sunrisekids.com.');
        if (found.length > 200) throw new Error('Add up to 200 websites at a time.');
        const queued = scanQueue.add(found.map((url) => ({ url, reason: 'bulk' as const })));
        void scanQueue.pump();
        return respond({ found: found.length, queued, alreadyWaiting: found.length - queued, invalid: invalid.slice(0, 20) });
      }
      if (method === 'POST' && path === '/api/workspace/queue/remove') {
        const input = z.strictObject({ url: z.string().min(1).max(2048) }).parse(body);
        scanQueue.remove(input.url);
        return respond({ removed: true });
      }
      if (method === 'POST' && path === '/api/workspace/queue/clear') {
        scanQueue.clear();
        return respond({ cleared: true });
      }
      if (method === 'POST' && path === '/api/workspace/rescan-schedule') {
        const input = z.strictObject({ providerId: z.uuid(), every: z.enum(['off', 'weekly', 'monthly']) }).parse(body);
        provider(input.providerId);
        scanQueue.setSchedule(input.providerId, input.every);
        queueTick();
        return respond({ every: input.every, nextScanAt: scanQueue.nextScanAt(input.providerId, lastScanAt(input.providerId)) });
      }
      if (method === 'POST' && path === '/api/workspace/catalog/approve-ready') {
        const input = z.strictObject({ providerId: z.uuid(), consent: z.literal(true) }).parse(body);
        let approved = 0;
        for (const record of readyToApprove(input.providerId)) {
          db.saveCatalogRecord({ id: record.id, kind: record.kind, providerId: input.providerId, locationId: record.locationId, offeringId: record.offeringId,
            satelliteIds: record.satelliteIds, fields: record.fields, expectedVersion: record.version, onHold: false, reason: 'Approved in bulk: confirmed by the reviewer, no other issues' });
          approved++;
        }
        const left = db.listCatalogRecords(input.providerId, localCalendarDate()).filter((r) => r.onHold && !r.effectiveDiscarded && !r.expired).length;
        return respond({ approved, stillOnHold: left });
      }
      if (method === 'POST' && path === '/api/workspace/scan/compare') {
        // "Use new value" applies what the latest scan found to a record you kept;
        // "Keep mine" hides that difference. Applied records go back on hold.
        const input = z.strictObject({ providerId: z.uuid(), recordId: z.uuid(), action: z.enum(['use_new', 'keep']) }).parse(body);
        const comparison = scanComparison(input.providerId);
        const entry = (comparison?.differs as { id: string; version: number; fields: { field: string; after: unknown }[] }[] | undefined)?.find((d) => d.id === input.recordId);
        if (!comparison || !entry) throw new Error('This difference is no longer open. The record may have changed since the scan.');
        if (input.action === 'keep') {
          const value = dismissedChanges.read();
          const reports: Record<string, string[]> = { ...value.reports, [comparison.reportId]: [...(value.reports[comparison.reportId] ?? []), entry.id] };
          value.reports = Object.fromEntries(Object.entries(reports).slice(-50));
          dismissedChanges.write(value);
          return respond({ kept: true });
        }
        const record = db.listCatalogRecords(input.providerId).find((r) => r.id === entry.id)!;
        const fields = { ...record.fields };
        for (const change of entry.fields) { if (change.after === null) delete fields[change.field]; else fields[change.field] = change.after as never; }
        const saved = db.saveCatalogRecord({ id: record.id, kind: record.kind, providerId: input.providerId, locationId: record.locationId, offeringId: record.offeringId,
          satelliteIds: record.satelliteIds, fields, expectedVersion: record.version, onHold: true, reason: 'Used values found in the latest website scan' });
        return respond({ record: saved });
      }
      if (method === 'POST' && path === '/api/workspace/rules/import') {
        // Reads a rules file locally, then asks the chosen AI connection to draft a
        // template. Returns a draft only; saving goes through the recipes endpoint.
        const input = z.strictObject({
          fileName: z.string().trim().min(1).max(255),
          data: z.string().min(1).max(Math.ceil(RULE_FILE_LIMIT / 3) * 4 + 4).regex(/^[A-Za-z0-9+/]+=*$/),
          profileId: z.string().min(1).max(200),
          consent: z.literal(true)
        }).parse(body);
        const selected = db.listProviderProfiles().find((entry) => entry.profile.id === input.profileId);
        if (!selected?.profile.enabled) throw new Error('Choose an AI connection that is turned on in Settings.');
        if (ruleImportBusy) throw new Error('Another file is being read. Wait for it to finish, then try again.');
        ruleImportBusy = true;
        try {
          const bytes = Buffer.from(input.data, 'base64');
          const document = await readRuleDocument(input.fileName, bytes, options.documentRuntime);
          const adapter = createProviderAdapter(selected.profile, { ...options.dependencies, environment: options.environment });
          const result = await draftRules(input.fileName, document, adapter, { maxCalls: adapter.usage().maxCalls });
          return respond({
            ...result,
            fileName: input.fileName,
            kind: document.kind,
            characters: document.text.length,
            sheets: document.sheets.map((sheet) => ({ name: sheet.name, rows: sheet.rows.length }))
          });
        } finally {
          ruleImportBusy = false;
        }
      }
      if (method === 'PUT' && path === '/api/workspace/recipes') {
        const input = z
          .strictObject({
            id: z.uuid().optional(),
            expectedHash: hash.nullable(),
            recipe: z.unknown()
          })
          .parse(body);
        return respond(
          db.saveRecipe(
            input.recipe,
            input.id ?? randomUUID(),
            input.expectedHash
          )
        );
      }
      if (method === 'GET' && path === '/api/workspace/domain')
        return respond({
          workbook,baseline: options.domainBaseline ?? defaultDomainRules,
          example: options.referenceHierarchy ?? null,
          limitations: [
            'Bounded list and structured schedule extraction is supported. Workbook definitions are available for review. External publishing remains disabled.',
            'Catalog editing/import is local. Nothing is sent to Povio.'
          ]
        });
      if (method === 'POST' && path === '/api/workspace/sources') {
        const input = z
          .strictObject({
            providerId: id,
            url: z.url(),
            html: z.string().min(1).max(200000)
          })
          .parse(body);
        const owner = provider(input.providerId);
        const url = new URL(input.url);
        if (
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          url.origin !== new URL(String(owner.website)).origin
        )
          throw new Error('Source URL must match the provider website origin');
        const bytes = Buffer.from(input.html);
        if (bytes.length > 250000) throw new Error('Source is too large');
        const runId = randomUUID(),
          pageId = randomUUID();
        const configuration = createConfigurationSnapshot({
          sourceKind: 'manual_upload'
        });
        db.saveConfiguration(configuration);
        db.createRun({
          id: runId,
          providerId: input.providerId,
          configurationHash: configuration.hash
        });
        db.enqueueJob({
          id: pageId,
          providerId: input.providerId,
          runId,
          url: url.href,
          maxAttempts: 1,
          now: Date.now()
        });
        const job = db.claimJob(Date.now(), 60000, runId)!;
        try {
          const saved = await snapshots().save(bytes);
          if (
            !db.publishPage(pageId, String(job.lease_token), Date.now(), {
              finalUrl: url.href,
              hash: saved,
              rawHash: saved,
              etag: null,
              lastModified: null
            })
          )
            throw new Error('Source lease expired');
          db.markManualSource(pageId);
          db.recordPageClassification(
            input.providerId,
            pageId,
            classifyPage(input.html).kind
          );
        } catch (error) {
          db.finishJob(pageId, String(job.lease_token), Date.now(), false);
          throw error;
        }
        return respond({ id: pageId, sourceKind: 'manual_upload' }, 201);
      }
      if (method === 'GET' && path === '/api/workspace/source') {
        const providerId = id.parse(search.get('providerId'));
        const pageId = id.parse(search.get('id'));
        const page = db.getPageObservation(providerId, pageId);
        if (!page) throw new Error('Unknown source');
        const bytes = await snapshots().read(page.snapshotHash, 5000000);
        const html = bytes.toString('utf8');
        const classification = classifyPage(html);
        db.recordPageClassification(providerId, pageId, classification.kind);
        const parsed = parseHtml(html, page.sourceUrl, [
          new URL(page.sourceUrl).origin
        ]);
        const listed = db.listPages(providerId, Infinity).find((p) => p.id === pageId);
        return respond({
          ...page,
          rawHash: listed?.rawHash ?? null,
          document: JSON.parse(String(listed?.documentJson ?? 'null')),
          title: parsed.title,
          classification,
          text: parsed.text.slice(0, 40000),
          previewTruncated: parsed.text.length > 40000
        });
      }
      if (method === 'POST' && path === '/api/workspace/collect') {
        const input = z
          .strictObject({
            name: z.string().trim().min(1).max(255).optional(),
            url: z.string().trim().min(1).max(2048),
            maxPages: z.number().int().min(1).max(collectionLimits.maxPages).default(collectionLimits.defaultPages),
            maxDepth: z.number().int().min(0).max(collectionLimits.maxDepth).default(collectionLimits.defaultDepth),
            renderJavascript: z.boolean().default(false),
            includeImageDocuments:z.boolean().default(false),
            autoExtract:z.literal(true).default(true),
            consent: z.literal(true)
          })
          .parse(body);
        snapshots();
        if (input.renderJavascript && !options.browserRuntime)
          throw new Error('renderer_not_configured');
        if (crawls.size >= 2) throw new Error('crawl_busy');
        const url = new URL(
          input.url.includes('://') ? input.url : 'https://' + input.url
        );
        if (
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          (url.port && url.port !== '443')
        )
          throw new Error('website_url_invalid');
        url.hash = '';
        let owner = db
          .listProviders()
          .find((p) => siteHost(p.website) === url.hostname.replace(/^www\./, ''));
        if (
          owner &&
          db
            .listCatalogRecords(owner.id)
            .some((r) => r.kind === 'provider' && r.discarded)
        )
          throw new Error('provider_archived');
        if(owner && catalogBusy.has(owner.id))throw Error('catalog_busy');
        if (
          owner &&
          db
            .listWorkspaceRuns(owner.id)
            .some((row) => crawls.has(String(row.id)))
        )
          throw new Error('crawl_busy');
        if (!owner) {
          const saved = db.saveCatalogRecord({
            kind: 'provider',
            fields: {
              name: input.name ?? url.hostname.replace(/^www\./, ''),
              website_url: url.origin
            },
            expectedVersion: null,
            reason: input.name ? 'Created from provider name and website' : 'Created from website URL; name awaits review'
          });
          owner = {
            id: saved.id,
            name: String(saved.fields.name),
            website: url.origin
          };
        }
        const rootRunId = createStaticRun(db, {
          providerId: owner.id,
          url: url.href,
          maxPages: input.maxPages,
          maxDepth: input.maxDepth,
          websiteAliases: true,
          autoExtract: input.autoExtract,
          documents:options.documentRuntime?.policy,includeImages:input.includeImageDocuments,
          browser: input.renderJavascript
            ? options.browserRuntime?.policy
            : undefined
        });
        db.registerCollection(rootRunId, input.maxPages, input.maxDepth);
        await service.handle(
          '/api/workspace/run/control',
          'POST',
          new URLSearchParams(),
          {
            providerId: owner.id,
            id: rootRunId,
            action: 'start',
            consent: true
          }
        );
        return respond(
          { providerId: owner.id, id: rootRunId, state: 'running' },
          202
        );
      }
      if (method === 'POST' && path === '/api/workspace/runs') {
        const input = z
          .strictObject({
            providerId: id,
            seedUrl: z.url(),
            maxPages: z.number().int().min(1).max(collectionLimits.maxPages),
            maxDepth: z.number().int().min(0).max(collectionLimits.maxDepth),
            consent: z.literal(true)
          })
          .parse(body);
        const owner = provider(input.providerId);
        const seed = new URL(input.seedUrl);
        const allowedOrigin = new URL(String(owner.website)).origin;
        if (
          seed.protocol !== 'https:' ||
          seed.username ||
          seed.password ||
          seed.origin !== allowedOrigin
        )
          throw new Error('Seed URL must match the provider website origin');
        const policy = {
          autoExtract: true,
          http: {
            allowedOrigins: [allowedOrigin],
            timeoutMs: 15000,
            maxBytes: 1000000,
            maxRedirects: 3
          },
          intervalMs: 1000,
          leaseMs: 25000,
          retryDelayMs: 0,
          discovery: {
            maxDepth: input.maxDepth,
            maxPages: input.maxPages,
            maxAttempts: 2
          },
          browser: null
        };
        const configuration = createConfigurationSnapshot(policy);
        db.saveConfiguration(configuration);
        const runId = randomUUID();
        db.createRun({
          id: runId,
          providerId: input.providerId,
          configurationHash: configuration.hash
        });
        db.enqueueJob({
          id: randomUUID(),
          providerId: input.providerId,
          runId,
          url: seed.href,
          maxAttempts: 2,
          now: Date.now()
        });
        db.registerWorkspaceRun(runId);
        return respond({ id: runId }, 201);
      }
      if (method === 'GET' && path === '/api/workspace/run') {
        const providerId = id.parse(search.get('providerId'));
        const runId = id.parse(search.get('id'));
        run(providerId, runId);
        return respond({ run:db.listWorkspaceRuns(providerId).find(r=>r.id===runId),jobs: db.listCrawlJobs(runId).map(j=>({...j,recovered:j.state==='failed'&&db.isCrawlJobRecovered(providerId,String(j.id))})) });
      }
      if (method === 'POST' && path === '/api/workspace/run/control') {
        const input = z
          .strictObject({
            providerId: id,
            id,
            action: z.enum(['start', 'pause', 'cancel']),
            consent: z.boolean().optional()
          })
          .parse(body);
        const stored = run(input.providerId, input.id);
        const control = db
          .listWorkspaceRuns(input.providerId)
          .find((row) => row.id === input.id)!;
        if (db.listPortals(input.providerId).some((p) => p.id === input.id))
          throw new Error('Control booking portals through their parent crawl');
        if (input.action === 'cancel') {
          db.setWorkspaceRunState(input.id, 'cancelled');
          for (const portal of db
            .listPortals(input.providerId)
            .filter((p) => p.rootRunId === input.id))
            db.setWorkspaceRunState(String(portal.id), 'cancelled');
          crawls.get(input.id)?.controller.abort();
          return respond({ state: 'cancelled' });
        }
        if (input.action === 'pause') {
          db.setWorkspaceRunState(input.id, 'paused');
          return respond({
            state: 'paused',
            afterCurrentPage: crawls.has(input.id)
          });
        }
        if (
          !input.consent ||
          control.state === 'cancelled' ||
          catalogBusy.has(input.providerId) ||
          db.listWorkspaceRuns(input.providerId).some(row=>crawls.has(row.id)) ||
          crawls.size >= 2
        )
          throw new Error('Run cannot start: check consent or active work');
        const configuration = db.getConfiguration(
          String(stored.configuration_hash)
        );
        if (!configuration) throw new Error('Run policy missing');
        const policy = JSON.parse(configuration.json);
        if (
          policy.browser &&
          !matchesBrowserPolicy(policy.browser, options.browserRuntime)
        )
          throw new Error('renderer_changed');
        if(policy.documents&&policy.documents.runtimeIdentity!==options.documentRuntime?.policy.runtimeIdentity)throw Error('document_runtime_changed');
        const controller = new AbortController();
        const operation: Task = {
          controller,
          task: Promise.resolve(),
          status: 'running'
        };
        extractionStartFailures.delete(input.id);
        crawls.set(input.id, operation);
        db.setWorkspaceRunState(input.id, 'running');
        operation.task = (async () => {
          try {
            if (db.getCollection(input.id)) {
              await collectWebsite({
                db,
                snapshots: snapshots(),
                rootRunId: input.id,
                providerId: input.providerId,
                signal: controller.signal,
                transport: options.crawlTransport,
                documentRuntime:options.documentRuntime,
                fallbackFetch,
                browserRuntime: policy.browser
                  ? options.browserRuntime
                  : undefined
              });
              return;
            }
            const raw = options.crawlTransport ?? guardedTransport;
            const transport = createManagedTransport(
              (url, init) =>
                raw(url, {
                  ...init,
                  signal: AbortSignal.any([
                    controller.signal,
                    ...(init.signal ? [init.signal] : [])
                  ])
                }),
              policy.intervalMs,
              { allowedRedirectOrigins: policy.http.allowedOrigins }
            );
            const scoped = {
              ...db,
              claimJob: (now: number, leaseMs: number) =>
                db.claimJob(now, leaseMs, input.id)
            };
            for (let n = 0; n < Math.min(collectionLimits.maxPages*2,(policy.discovery?.maxPages??collectionLimits.defaultPages)*2); n++) {
              if (
                controller.signal.aborted ||
                db
                  .listWorkspaceRuns(input.providerId)
                  .find((row) => row.id === input.id)?.state !== 'running'
              )
                break;
              const result = await processNextJob(
                scoped,
                snapshots(),
                policy.http,
                transport,
                {
                  requireRun: true,
                  autoExtract:policy.autoExtract??false,
                  intervalMs: policy.intervalMs,
                  leaseMs: policy.leaseMs,
                  retryDelayMs: policy.retryDelayMs,
                  discovery: policy.discovery,
                  fallbackFetch
                }
              );
              if (result.state === 'idle') {
                const jobs = db.listCrawlJobs(input.id);
                db.setWorkspaceRunState(
                  input.id,
                  jobs.some((job) =>
                    ['queued', 'leased'].includes(String(job.state))
                  )
                    ? 'paused'
                    : jobs.some((job) => job.state === 'failed')
                      ? 'failed'
                      : 'completed'
                );
                break;
              }
            }
            if (
              db
                .listWorkspaceRuns(input.providerId)
                .find((row) => row.id === input.id)?.state === 'running'
            )
              db.setWorkspaceRunState(input.id, 'paused');
          } catch {
            const current = db
              .listWorkspaceRuns(input.providerId)
              .find((row) => row.id === input.id)?.state;
            if (current === 'running')
              db.setWorkspaceRunState(
                input.id,
                controller.signal.aborted ? 'paused' : 'failed'
              );
          } finally {
            // Both URL collections and standalone crawls enter here. A partial crawl
            // can still have useful sources. Legacy standalone runs lack autoExtract.
            try {
              const state=db.getWorkspaceRunState(input.id);
              if (policy.autoExtract !== false && !controller.signal.aborted &&
                  (state==='completed' || state==='failed')) {
                operation.status='extracting';
                await runAutomatic(input.providerId,controller.signal,input.id);
              }
            } catch {
              // A startup failure may occur before a report can be persisted.
              extractionStartFailures.add(input.id);
            } finally {
              crawls.delete(input.id);
              setImmediate(() => void scanQueue.pump().catch(() => undefined));
            }
          }
        })();
        return respond({ state: 'running' }, 202);
      }
      if (
        method === 'POST' &&
        path === '/api/workspace/extractions/batch/preview'
      ) {
        const rowSchema = z.strictObject({
          recordKey: z.uuid(),
          recipeId: id,
          profileId: id,
          pageIds: z.array(id).min(1).max(20),
          recipeHash: hash,
          profileHash: hash,
          recordVersion: z.number().int().min(1)
        });
        const input = z
          .strictObject({
            providerId: z.uuid(),
            rows: z.array(rowSchema).min(1).max(25)
          })
          .parse(body);
        if (
          new Set(input.rows.map((row) => row.recordKey)).size !==
          input.rows.length
        )
          throw new Error('Choose each catalog record once per batch');
        const records = db.listCatalogRecords(input.providerId),
          recipes = db.listRecipes(),
          profiles = db.listProviderProfiles();
        const entries = input.rows.map((row) => {
          const record = records.find((r) => r.id === row.recordKey);
          const recipe = recipes.find((r) => r.id === row.recipeId);
          const profile = profiles.find((p) => p.profile.id === row.profileId);
          if (!record)
            throw new Error('Unknown or cross-provider catalog record');
          if (record.effectiveDiscarded || record.version !== row.recordVersion)
            throw new Error(
              'Catalog record changed or is archived; refresh and rebuild this batch row'
            );
          if (!recipe || recipe.configurationHash !== row.recipeHash)
            throw new Error(
              'Recipe changed; refresh and rebuild this batch row'
            );
          if (
            !profile?.profile.enabled ||
            profile.configurationHash !== row.profileHash
          )
            throw new Error(
              'AI connection changed; refresh and rebuild this batch row'
            );
          if (
            recipe.catalogMapping &&
            recipe.catalogMapping.targetKind !== record.kind
          )
            throw new Error(
              'Choose a matching catalog record for this mapped recipe'
            );
          const plan = prepareExtractionPlan(db, {
            target: buildExtractionTarget(records, record.id),
            providerId: input.providerId,
            pageVersionIds: row.pageIds,
            schema: recipe.schema,
            rules: recipe.rules,
            context: recipe.context,
            ...(recipe.catalogMapping
              ? { catalogMapping: recipe.catalogMapping }
              : {}),
            timeoutMs: profile.profile.timeoutMs,
            generation: db.nextExtractionGeneration(input.providerId, record.id)
          });
          return {
            id: randomUUID(),
            providerId: input.providerId,
            recordKey: record.id,
            adapterId: profile.adapterId,
            maxAttempts: Math.min(3, profile.profile.maxCalls),
            configuration: createConfigurationSnapshot(
              JSON.parse(JSON.stringify(plan))
            ),
            recordVersion: record.version,
            profileId: profile.profile.id,
            profileHash: profile.configurationHash,
            summary: {
              recordName: String(record.fields.name),
              recordKind: record.kind,
              recipeName: recipe.name,
              recipeHash: recipe.configurationHash,
              profileId: profile.profile.id,
              model: profile.profile.model,
              sourceUrls: plan.sources.map((s) => s.sourceUrl),
              mappedFields: plan.catalogMapping?.fields ?? []
            }
          };
        });
        const snapshot = createConfigurationSnapshot(
          JSON.parse(
            JSON.stringify({
              formatVersion: 1,
              kind: 'workspace_extraction_batch',
              providerId: input.providerId,
              entries
            })
          )
        );
        db.saveConfiguration(snapshot);
        return respond(
          {
            previewHash: snapshot.hash,
            rows: entries.map((e) => e.summary),
            count: entries.length
          },
          201
        );
      }
      if (method === 'POST' && path === '/api/workspace/extractions/batch') {
        const input = z
          .strictObject({ providerId: z.uuid(), previewHash: hash })
          .parse(body);
        const snapshot = db.getConfiguration(input.previewHash);
        if (
          !snapshot ||
          createConfigurationSnapshot(JSON.parse(snapshot.json)).hash !==
            input.previewHash
        )
          throw new Error('Missing or invalid batch preview');
        const batch = JSON.parse(snapshot.json);
        if (
          batch.kind !== 'workspace_extraction_batch' ||
          batch.formatVersion !== 1 ||
          batch.providerId !== input.providerId ||
          !Array.isArray(batch.entries) ||
          !batch.entries.length ||
          batch.entries.length > 25
        )
          throw new Error('Invalid or cross-provider batch preview');
        const records = db.listCatalogRecords(input.providerId),
          profiles = db.listProviderProfiles();
        for (const entry of batch.entries) {
          if (entry.providerId !== input.providerId)
            throw new Error('Cross-provider batch entry');
          // A retry returns the same job IDs even after those jobs have run or been cancelled.
          if (db.getExtractionJob(input.providerId, entry.id)) continue;
          const record = records.find((r) => r.id === entry.recordKey),
            profile = profiles.find((p) => p.profile.id === entry.profileId);
          if (
            !record ||
            record.effectiveDiscarded ||
            record.version !== entry.recordVersion
          )
            throw new Error(
              'Catalog record changed; refresh and preview the batch again'
            );
          if (
            !profile?.profile.enabled ||
            profile.configurationHash !== entry.profileHash ||
            profile.adapterId !== entry.adapterId
          )
            throw new Error(
              'AI connection changed; refresh and preview the batch again'
            );
        }
        const jobs = db.enqueueExtractionBatch(batch.entries);
        return respond(
          { previewHash: input.previewHash, jobs, count: jobs.length },
          201
        );
      }
      if (method === 'POST' && path === '/api/workspace/extractions') {
        const input = z
          .strictObject({
            providerId: id,
            profileId: id,
            recipeId: id,
            pageIds: z.array(id).min(1).max(20),
            recordKey: id
          })
          .parse(body);
        provider(input.providerId);
        const selected = db
          .listProviderProfiles()
          .find((entry) => entry.profile.id === input.profileId);
        if (!selected?.profile.enabled)
          throw new Error('Choose an enabled AI connection');
        const recipe = db
          .listRecipes()
          .find((entry) => entry.id === input.recipeId);
        if (!recipe) throw new Error('Choose a saved recipe');
        if (
          recipe.catalogMapping &&
          !db
            .listCatalogRecords(input.providerId)
            .some(
              (record) =>
                record.id === input.recordKey &&
                record.kind === recipe.catalogMapping!.targetKind
            )
        )
          throw new Error(
            'Choose a matching catalog record for this mapped recipe'
          );
        const generation = db.nextExtractionGeneration(
          input.providerId,
          input.recordKey
        );
        const jobId = randomUUID();
        const result = scheduleExtraction(db, {
          target: buildExtractionTarget(
            db.listCatalogRecords(input.providerId),
            input.recordKey
          ),
          id: jobId,
          providerId: input.providerId,
          recordKey: input.recordKey,
          adapterId: selected.adapterId,
          ...(recipe.catalogMapping
            ? { catalogMapping: recipe.catalogMapping }
            : {}),
          schema: recipe.schema,
          rules: recipe.rules,
          context: recipe.context,
          pageVersionIds: input.pageIds,
          timeoutMs: selected.profile.timeoutMs,
          maxAttempts: Math.min(3, selected.profile.maxCalls),
          generation
        });
        return respond({ ...result, id: jobId }, 201);
      }
      if (method === 'POST' && path === '/api/workspace/extraction/control') {
        const input = z
          .strictObject({
            providerId: id,
            id,
            profileId: id.optional(),
            action: z.enum(['start', 'cancel']),
            consent: z.boolean().optional()
          })
          .parse(body);
        const job = db.getExtractionJob(input.providerId, input.id);
        if (!job) throw new Error('Unknown extraction job');
        if (input.action === 'cancel') {
          db.cancelExtractionJob(input.providerId, input.id);
          extractions.get(input.id)?.controller.abort();
          return respond({ state: 'cancelled' });
        }
        if (
          !input.consent ||
          extractions.has(input.id) ||
          extractions.size >= 2 ||
          job.state === 'done' ||
          job.state === 'failed'
        )
          throw new Error(
            'Extraction cannot start: check consent or job state'
          );
        const selected = db
          .listProviderProfiles()
          .find((entry) => entry.profile.id === input.profileId);
        if (!selected?.profile.enabled || selected.adapterId !== job.adapterId)
          throw new Error('AI connection changed; create a new extraction');
        let adapter = adapters.get(selected.configurationHash);
        if (!adapter) {
          adapter = createProviderAdapter(selected.profile, {
            ...options.dependencies,
            environment: options.environment
          });
          adapters.set(selected.configurationHash, adapter);
        }
        const controller = new AbortController();
        const operation: Task = {
          controller,
          task: Promise.resolve(),
          profileId: selected.profile.id,
          status: 'running'
        };
        extractions.set(input.id, operation);
        const scoped = {
          ...db,
          claimExtractionJob: (
            adapterId: string,
            now: number,
            leaseMs: number
          ) => db.claimExtractionJob(adapterId, now, leaseMs, input.id)
        };
        operation.task = (async () => {
          try {
            const result = await processNextExtraction(
              scoped,
              snapshots(),
              adapter,
              {
                leaseMs: selected.profile.timeoutMs + 15000,
                retryDelayMs: 0,
                signal: controller.signal
              }
            );
            operation.status = result.state;
          } catch {
            operation.status = 'failed';
          } finally {
            extractions.delete(input.id);
          }
        })();
        return respond({ state: 'running' }, 202);
      }
      if (method === 'GET' && path === '/api/workspace/draft/source') {
        const providerId = id.parse(search.get('providerId')),
          revisionId = hash.parse(search.get('id')),
          pageId = id.parse(search.get('pageId')),
          fieldPath = id.parse(search.get('field'));
        const snapshot = db.getExtractionRevision(providerId, revisionId);
        if (!snapshot) throw new Error('Unknown draft');
        const { document, sources } = parseExtractionSnapshot(snapshot);
        const source = sources.find((s) => s.pageVersionId === pageId);
        const fact = document.facts.find(
          (f: { fieldPath: string }) => f.fieldPath === fieldPath
        );
        const evidence = fact?.evidence.filter(
          (e: { pageVersionId: string; sourceUrl: string }) =>
            e.pageVersionId === pageId && e.sourceUrl === source?.sourceUrl
        );
        if (!source || !evidence?.length)
          throw new Error('Source is not evidence for this draft field');
        const page = db.getPageObservation(providerId, pageId);
        if (!page || page.sourceUrl !== source.sourceUrl)
          throw new Error('draft_source_unavailable');
        let bytes: Buffer;
        try {
          bytes = await snapshots().read(page.snapshotHash, 5000000);
        } catch {
          throw new Error('draft_source_unavailable');
        }
        const parsed = parseHtml(bytes.toString('utf8'), source.sourceUrl, [
          new URL(source.sourceUrl).origin
        ]);
        const sourceDocument = document.sources.find(
          (s: { pageVersionId: string }) => s.pageVersionId === pageId
        );
        const textSha256 = createHash('sha256')
          .update(parsed.text)
          .digest('hex');
        if (
          !sourceDocument ||
          parsed.text.length > 100000 ||
          textSha256 !== sourceDocument.textSha256
        )
          throw new Error('draft_source_mismatch');
        const quotes = evidence.map((entry: { snippet: string }) => {
          const start = parsed.text.indexOf(entry.snippet);
          if (!entry.snippet || start < 0)
            throw new Error('draft_quote_missing');
          return {
            snippet: entry.snippet,
            start,
            end: start + entry.snippet.length
          };
        });
        return respond({
          revisionId,
          fieldPath,
          pageVersionId: pageId,
          sourceUrl: source.sourceUrl,
          textSha256,
          integrityVerified: true,
          text: parsed.text,
          quotes
        });
      }
      if (method === 'GET' && path === '/api/workspace/draft') {
        const providerId = id.parse(search.get('providerId'));
        const revisionId = hash.parse(search.get('id'));
        const snapshot = db.getExtractionRevision(providerId, revisionId);
        if (!snapshot) throw new Error('Unknown draft');
        const { document } = parseExtractionSnapshot(snapshot);
        const approved = JSON.parse(
          db.exportApprovedRecords(providerId).json
        ).records;
        const baseline =
          approved.find(
            (row: { recordKey: string }) => row.recordKey === document.recordKey
          ) ?? null;
        const comparison = compareReviewValues(
          document,
          baseline,
          baseline?.revisionId ?? null
        );
        let catalogPreview: unknown = null;
        if (document.catalogMapping) {
          try {
            const record = db
              .listCatalogRecords(providerId)
              .find((row) => row.id === document.recordKey);
            if (!record) throw new Error('Matching catalog record is missing');
            const projection = projectCatalogFields(
              record.fields,
              document.data,
              document.catalogMapping,
              record.kind as CatalogKind
            );
            catalogPreview = {
              recordId: record.id,
              expectedVersion: record.version,
              changes: projection.changes
            };
          } catch (error) {
            catalogPreview = {
              error:
                error instanceof Error ? error.message : 'Preview unavailable'
            };
          }
        }
        return respond({
          comparison,
          catalogPreview,
          hash: revisionId,
          document,
          reviews: db.listExtractionReviews(providerId, document.recordKey),
          currentApprovedRevision:
            approved.find(
              (row: { recordKey: string }) =>
                row.recordKey === document.recordKey
            )?.revisionId ?? null
        });
      }
      if (method === 'POST' && path === '/api/workspace/reviews') {
        const input = z
          .strictObject({
            providerId: id,
            revisionId: hash,
            decision: z.enum(['approve', 'reject']),
            reviewer: z.string().trim().min(1).max(200),
            reason: z.string().trim().min(1).max(10000),
            expectedApprovedRevision: hash.nullable(),
            allowInferred: z.boolean()
          })
          .parse(body);
        return respond(
          db.reviewExtractionRevision({ ...input, id: randomUUID() })
        );
      }
      if (method === 'POST' && path === '/api/workspace/catalog/apply') {
        const input = z
          .strictObject({
            providerId: id,
            recordId: z.uuid(),
            revisionId: hash,
            expectedVersion: z.number().int().min(1)
          })
          .parse(body);
        const record = db
          .listCatalogRecords(input.providerId)
          .find((row) => row.id === input.recordId);
        if (!record) throw new Error('Unknown catalog record');
        const approved = JSON.parse(
          db.exportApprovedRecords(input.providerId).json
        ).records.find(
          (row: { revisionId: string; recordKey: string }) =>
            row.revisionId === input.revisionId &&
            row.recordKey === input.recordId
        );
        if (
          !approved ||
          (!approved.catalogMapping &&
            Object.keys(approved.data).some((key) =>
              [
                'msa',
                'editorial',
                'source_identity',
                'program_identity',
                'source_url',
                'scraped_at',
                'raw_extraction'
              ].includes(key)
            ))
        )
          throw new Error(
            'Only approved matching record fields can be applied'
          );
        if (record.version !== input.expectedVersion)
          throw new Error('Catalog record changed; refresh before applying');
        const fields = approved.catalogMapping
          ? projectCatalogFields(
              record.fields,
              approved.data,
              approved.catalogMapping,
              record.kind as CatalogKind
            ).fields
          : { ...record.fields, ...approved.data };
        if (JSON.stringify(fields) === JSON.stringify(record.fields))
          return respond({ ...record, unchanged: true });
        return respond(
          db.saveCatalogRecord({
            id: record.id,
            kind: record.kind,
            providerId: record.providerId,
            locationId: record.locationId,
            offeringId: record.offeringId,
            satelliteIds: record.satelliteIds,
            fields,
            onHold: record.onHold,
            discarded: record.discarded,
            expectedVersion: input.expectedVersion,
            reason: 'Applied approved extraction ' + input.revisionId
          })
        );
      }
      if (method === 'GET' && path === '/api/workspace/database/status') {
        const status = options.database;
        return respond({ active: status?.active ?? (db.dialect === 'postgres' ? 'cloud' : 'local'), chosen: databaseChoice ?? status?.chosen ?? 'local',
          host: databaseHost ?? status?.host ?? null, fromEnvironment: status?.fromEnvironment ?? false, error: status?.error ?? null,
          canChange: !!status && !status.fromEnvironment, restartNeeded: databaseChoice !== null && databaseChoice !== (status?.active ?? 'local') });
      }
      if (method === 'POST' && path === '/api/workspace/database/test') {
        const input = z.strictObject({ url: postgresUrl }).parse(body);
        return respond(inspectCloudDatabase(input.url));
      }
      if (method === 'POST' && path === '/api/workspace/database/use') {
        const input = z.discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('local'), consent: z.literal(true) }),
          z.strictObject({ kind: z.literal('cloud'), url: postgresUrl, copy: z.boolean(), consent: z.literal(true) })
        ]).parse(body);
        const status = options.database;
        if (!status) throw new Error('The database choice is not available in this mode.');
        if (status.fromEnvironment) throw new Error('SCRAPER_DATABASE_URL is set in your settings file, so the database is chosen there. Remove it to choose here.');
        if (crawls.size || catalogBusy.size || extractions.size) throw new Error('A scan or AI task is running. Wait for it to finish, then change the database.');
        let copied: { tables: number; rows: number } | null = null;
        if (input.kind === 'cloud') {
          const check = inspectCloudDatabase(input.url);
          if (input.copy && check.state !== 'empty') throw new Error(check.state === 'scraper' ? 'This cloud database already has Scraper data. Turn off copying to use its data as it is, or choose an empty database.' : 'This cloud database has other tables. Choose an empty database.');
          if (!input.copy && check.state === 'other') throw new Error('This cloud database has other tables. Choose an empty database.');
          const target = openPostgresStorage(input.url, { timeoutMs: 600_000 });
          try { if (input.copy) copied = db.copyTo(target); } finally { target.close(); }
          writeChoice(status.configPath, { kind: 'cloud', url: input.url });
          databaseHost = describeUrl(input.url);
        } else {
          writeChoice(status.configPath, { kind: 'local' });
          databaseHost = null;
        }
        databaseChoice = input.kind;
        return respond({ chosen: input.kind, copied, restartNeeded: input.kind !== status.active });
      }
      if (method === 'GET' && path === '/api/workspace/storage') {
        return respond(await planCleanup(db, snapshots()));
      }
      if (method === 'POST' && path === '/api/workspace/storage/clean') {
        z.strictObject({ consent: z.literal(true) }).parse(body);
        if (crawls.size || catalogBusy.size || extractions.size)
          throw new Error('A scan or AI task is running. Wait for it to finish, then free up space.');
        return respond(await runCleanup(db, snapshots()));
      }
      if (method === 'GET' && path === '/api/workspace/database') {
        const dir = await mkdtemp(join(tmpdir(), 'scraper-export-'));
        try {
          const file = join(dir, 'scraper.sqlite');
          db.exportDatabase(file);
          const day = new Date().toISOString().slice(0, 10);
          return { status: 200, data: await readFile(file), contentType: 'application/vnd.sqlite3', fileName: 'scraper-database-' + day + '.sqlite' };
        } finally { await rm(dir, { recursive: true, force: true }); }
      }
      if (method === 'GET' && path === '/api/workspace/export') {
        const providerId = id.parse(search.get('providerId'));
        provider(providerId);
        if (search.get('kind') === 'approved')
          return respond(db.exportApprovedRecords(providerId));
        if (search.get('kind') === 'xlsx') {
          if (catalogBusy.has(providerId) || db.listWorkspaceRuns(providerId).some((row) => crawls.has(String(row.id)))) return respond({ error: 'crawl_busy' }, 409);
          const records = db.listCatalogRecords(providerId, localCalendarDate());
          const root = records.find((r) => r.kind === 'provider');
          if (!root) throw new Error('No Gaggle catalog provider exists');
          const base = String(root.fields.name ?? 'Provider').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'Provider';
          return { status: 200, data: catalogWorkbook(db, records, providerId, templateIssues(providerId)), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName: base + '-catalog.xlsx' };
        }
        const review=search.get('kind')==='review';
        if(review && (catalogBusy.has(providerId)||db.listWorkspaceRuns(providerId).some(row=>crawls.has(String(row.id)))))
          return respond({error:'crawl_busy'},409);
        const includeExpired=!review && search.get('includeExpired')==='true';
        const records = db.listCatalogRecords(providerId).filter(r=>(includeExpired||!r.expired)&&(!review||!r.effectiveDiscarded));
        const root = records.find((row) => row.kind === 'provider');
        if (!root) throw new Error('No Gaggle catalog provider exists');
        const node = (record: typeof root) => ({
          id: record.id,
          ...record.fields,
          _system: {
            expired:record.expired,
            expiry_date:record.expiryDate,
            as_of_date:record.asOfDate,
            on_hold: record.onHold,
            discarded_at: record.discardedAt,
            version: record.version,
            updated_at: record.updatedAt
          },
          satellite_locations: record.satelliteIds
        });
        const locations = records
          .filter((row) => row.kind === 'location')
          .map((location) => ({
            ...node(location),
            offerings: records
              .filter(
                (row) =>
                  row.kind === 'offering' && row.locationId === location.id
              )
              .map((offering) => ({
                ...node(offering),
                sessions: records
                  .filter(
                    (row) =>
                      row.kind === 'session' && row.offeringId === offering.id
                  )
                  .map((session) => ({
                    ...node(session),
                    location_id: session.locationId
                  }))
              }))
          }));
        const catalog=createConfigurationSnapshot(JSON.parse(JSON.stringify({
          _readme:'Internal Gaggle catalog snapshot; provisional field validation. Not a Povio import payload.',
          provider:{...node(root),locations}
        })));
        if(review)return respond(await buildReviewZip(db,options.snapshots,records,providerId,catalog.json));
        return respond(catalog);
      }
      return respond({ error: 'not_found' }, 404);
    }
  };
  return service;
}
