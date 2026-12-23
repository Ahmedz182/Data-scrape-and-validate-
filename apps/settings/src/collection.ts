import type{DocumentRuntime}from'../../../packages/crawler/src/documents.js';
import { matchesBrowserPolicy } from './browser-runtime.js';
import type {
  CollectionBrowserRuntime,
  CollectionBrowserPolicy
} from './browser-runtime.js';
import { randomUUID } from 'node:crypto';
import { collectionLimits } from '../../../packages/contracts/src/collection-limits.js';
import { createConfigurationSnapshot } from '../../../packages/configuration/src/index.js';
import { processNextJob } from '../../../packages/crawler/src/worker.js';
import { guardedTransport } from '../../../packages/crawler/src/network.js';
import { createManagedTransport } from '../../../packages/crawler/src/robots.js';
import {
  discoverPortals,
  portalAllows,
  portalAllowsResource
} from '../../../packages/crawler/src/portals.js';
import type { PortalScope } from '../../../packages/crawler/src/portals.js';
import { classifyPage } from '../../../packages/crawler/src/classification.js';
import type { GuardedTransport } from '../../../packages/crawler/src/http.js';
import type {
  openStorage,
  openSnapshots
} from '../../../packages/storage/src/index.js';
type Storage = ReturnType<typeof openStorage>;
type Snapshots = ReturnType<typeof openSnapshots>;
export function createStaticRun(
  db: Storage,
  input: {
    providerId: string;
    url: string;
    maxPages: number;
    maxDepth: number;
    websiteAliases?: boolean;
    autoExtract?: boolean;
    documents?:DocumentRuntime['policy']|undefined;
    includeImages?:boolean;
    browser?: CollectionBrowserPolicy | undefined;
  }
) {
  const seed = new URL(input.url);
  const origins = [seed.origin];
  if (
    input.websiteAliases &&
    /^[a-z0-9.-]+$/i.test(seed.hostname) &&
    seed.hostname.includes('.')
  ) {
    const alias = new URL(seed.origin);
    alias.hostname = seed.hostname.startsWith('www.')
      ? seed.hostname.slice(4)
      : 'www.' + seed.hostname;
    origins.push(alias.origin);
  }
  const policy = {
    autoExtract:input.autoExtract??false,
    documents:input.documents??null,includeImages:input.includeImages??false,
    http: {
      allowedOrigins: origins,
      timeoutMs: 15000,
      maxBytes: input.documents?8000000:1000000,
      maxRedirects: 3
    },
    intervalMs: 1000,
    leaseMs: 25000+(input.browser?.timeoutMs??0)+(input.documents?.timeoutMs??0),
    retryDelayMs: 0,
    discovery: {
      maxPages: input.maxPages,
      maxDepth: input.maxDepth,
      maxAttempts: 2
    },
    browser: input.browser ? { ...input.browser } : null
  };
  const config = createConfigurationSnapshot(policy);
  db.saveConfiguration(config);
  const id = randomUUID();
  db.createRun({
    id,
    providerId: input.providerId,
    configurationHash: config.hash
  });
  db.enqueueJob({
    id: randomUUID(),
    providerId: input.providerId,
    runId: id,
    url: input.url,
    maxAttempts: 2,
    now: Date.now()
  });
  db.registerWorkspaceRun(id);
  return id;
}
export async function collectWebsite(options: {
  db: Storage;
  snapshots: Snapshots;
  rootRunId: string;
  providerId: string;
  signal: AbortSignal;
  transport?: GuardedTransport | undefined;
  browserRuntime?: CollectionBrowserRuntime | undefined;
  documentRuntime?:DocumentRuntime|undefined;
  fallbackFetch?:((url:string,signal?:AbortSignal)=>Promise<Uint8Array|null>)|undefined;
}) {
  const { db, snapshots, rootRunId, providerId, signal } = options,
    collection = db.getCollection(rootRunId)!;
  const rootPolicy = JSON.parse(String(db.getRun(rootRunId)!.json));
  if (
    rootPolicy.browser &&
    !matchesBrowserPolicy(rootPolicy.browser, options.browserRuntime)
  )
    throw new Error('renderer_changed');
  if(rootPolicy.documents?.runtimeIdentity!==options.documentRuntime?.policy.runtimeIdentity && rootPolicy.documents)throw Error('document_runtime_changed');
  const portals = () =>
    db.listPortals(providerId).filter((p) => p.rootRunId === rootRunId);
  const groupIds = () => [rootRunId, ...portals().map((p) => String(p.id))];
  const count = () =>
    groupIds().reduce((n, id) => n + db.listCrawlJobs(id).length, 0);
  const raw = options.transport ?? guardedTransport;
  const websiteOrigins: string[] = JSON.parse(
    String(db.getRun(rootRunId)!.json)
  ).http.allowedOrigins;
  const managed = createManagedTransport(
    (url, init) =>
      raw(url, {
        ...init,
        signal: AbortSignal.any([signal, ...(init.signal ? [init.signal] : [])])
      }),
    1000,
    {
      allowedRedirectOrigins: (origin) =>
        websiteOrigins.includes(origin) ? websiteOrigins : [origin]
    }
  );
  const running = () =>
    !signal.aborted && db.getWorkspaceRunState(rootRunId) === 'running';
  try {
    // All website and portal jobs share this total page/attempt budget and one cancellation signal.
    for (let n = 0; n < Number(collection.maxPages) * 2 && running(); n++) {
      const candidates = groupIds();
      let current = candidates.find((id) =>
        db
          .listCrawlJobs(id)
          .some((j) => j.state === 'queued' || j.state === 'leased')
      );
      if (!current) {
        // A blocked seed cannot supply discovery links. Only restart discovery at
        // the original website root, never at a booking portal or an alternate path.
        const jobs = db.listCrawlJobs(rootRunId);
        const seed = jobs[0];
        if (jobs.length !== 1 || !seed || seed.state !== 'failed' ||
            seed.failureCode !== 'robots_disallowed' || Number(collection.maxDepth) < 1 ||
            count() >= Number(collection.maxPages) || portals().length) break;
        const url = new URL(String(seed.url));
        if (url.pathname === '/' || url.protocol !== 'https:' ||
            url.origin !== websiteOrigins[0]) break;
        db.enqueueJob({
          id: randomUUID(), runId: rootRunId, providerId,
          url: url.origin + '/', maxAttempts: rootPolicy.discovery.maxAttempts, now: Date.now()
        });
        current = rootRunId;
      }
      const portal = portals().find((p) => p.id === current),
        stored = db.getRun(current)!;
      const policy = JSON.parse(String(stored.json));
      const scope: PortalScope | undefined = portal
        ? JSON.parse(String(portal.scopeJson))
        : undefined;
      const transport: GuardedTransport = (url, init) => {
        if (
          scope &&
          new URL(url).pathname !== '/robots.txt' &&
          !portalAllows(scope, url) &&
          !portalAllowsResource(scope, url, init.renderResourceType)
        )
          throw new Error('Outside linked portal tenant');
        return managed(url, init);
      };
      let pageHtml = '';
      const saved = {
        ...snapshots,
        save: async (bytes: Uint8Array) => {
          pageHtml = Buffer.from(bytes).toString('utf8');
          return snapshots.save(bytes);
        }
      };
      const scoped = {
        ...db,
        claimJob: (now: number, lease: number) =>
          db.claimJob(now, lease, current),
        publishPage: (...args: Parameters<Storage['publishPage']>) => {
          const discovery = args[4];
          if (discovery) {
            const reserve = portal
              ? 0
              : Math.min(
                  collectionLimits.maxPortals - portals().length,
                  discoverPortals(pageHtml, args[3].finalUrl).length
                );
            const remaining = Math.max(
              0,
              Number(collection.maxPages) - count() - reserve
            );
            const known = new Set(groupIds().flatMap(id => db.listCrawlJobs(id).map(job => String(job.url))));
            args[4] = {
              ...discovery,
              links: discovery.links
                .filter((url) => (!scope || portalAllows(scope, url)) && !known.has(url))
                .slice(0, remaining)
            };
          }
          return db.publishPage(...args);
        }
      };
      if (portal) {
        db.setWorkspaceRunState(current, 'running');
        if (portal.status !== 'needs_browser')
          db.setPortalStatus(current, 'collecting');
      }
      const result = await processNextJob(
        scoped,
        saved,
        policy.http,
        transport,
        {
          requireRun: true,
          autoExtract:policy.autoExtract??false,
          intervalMs: policy.intervalMs,
          leaseMs: policy.leaseMs,
          retryDelayMs: 0,
          discovery: policy.discovery,
          signal,
          ...(options.fallbackFetch?{fallbackFetch:options.fallbackFetch}:{}),
          ...(policy.documents&&options.documentRuntime?{documents:options.documentRuntime}:{}),
          includeImages:policy.includeImages??false,
          ...(policy.browser && options.browserRuntime
            ? {
                browser: {
                  ...policy.browser,
                  renderer: options.browserRuntime.createRenderer(transport)
                }
              }
            : {})
        }
      );
      if (result.state === 'idle') break;
      if (result.state === 'done' && running()) {
        const html = (await snapshots.read(result.hash)).toString('utf8');
        const classification = classifyPage(html).kind;
        db.recordPageClassification(providerId, result.id, classification);
        if (portal && classification === 'dynamic_candidate')
          db.setPortalStatus(current, 'needs_browser');
        if (!portal)
          for (const candidate of discoverPortals(
            html,
            String(db.getPageObservation(providerId, result.id)!.sourceUrl)
          )) {
            if (
              !running() ||
              portals().length >= collectionLimits.maxPortals ||
              count() >= Number(collection.maxPages)
            )
              break;
            if (
              portals().some(
                (p) => p.scopeJson === JSON.stringify(candidate.scope)
              )
            )
              continue;
            const child = createStaticRun(db, {
              providerId,
              url: candidate.url,
              maxPages: Number(collection.maxPages),
              maxDepth: Number(collection.maxDepth),
              documents:rootPolicy.documents??undefined,includeImages:rootPolicy.includeImages??false,
              browser: rootPolicy.browser ?? undefined
            });
            db.addPortal({
              runId: child,
              rootRunId,
              sourcePageId: result.id,
              url: candidate.url,
              vendor: candidate.vendor,
              scope: candidate.scope
            });
          }
      }
      if (
        portal &&
        db.getWorkspaceRunState(current) !== 'cancelled' &&
        !db
          .listCrawlJobs(current)
          .some((j) => j.state === 'queued' || j.state === 'leased')
      ) {
        const failed = db
          .listCrawlJobs(current)
          .some((j) => j.state === 'failed');
        db.setWorkspaceRunState(current, failed ? 'failed' : 'completed');
        if (portals().find((p) => p.id === current)?.status !== 'needs_browser')
          db.setPortalStatus(current, failed ? 'failed' : 'collected');
      }
    }
    if (db.getWorkspaceRunState(rootRunId) === 'running') {
      const jobs = groupIds().flatMap((id) => db.listCrawlJobs(id));
      db.setWorkspaceRunState(
        rootRunId,
        jobs.some((j) => ['queued', 'leased'].includes(String(j.state)))
          ? 'paused'
          : !jobs.some((j) => j.state === 'done') || jobs.some((j) => j.state === 'failed' && j.failureCode !== 'robots_disallowed')
            ? 'failed'
            : 'completed'
      );
    }
  } catch {
    if (db.getWorkspaceRunState(rootRunId) === 'running')
      db.setWorkspaceRunState(rootRunId, signal.aborted ? 'paused' : 'failed');
  } finally {
    for (const p of portals())
      if (db.getWorkspaceRunState(String(p.id)) === 'running')
        db.setWorkspaceRunState(String(p.id), 'paused');
  }
}
