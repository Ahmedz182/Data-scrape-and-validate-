import { parseExtractionTarget, type ExtractionTarget, type CatalogMapping } from '../../contracts/src/index.js';
import { createHash } from 'node:crypto';
import { createConfigurationSnapshot } from '../../configuration/src/index.js';
import { parseHtml } from '../../crawler/src/html.js';
import { extractRecord } from '../../extraction/src/index.js';
import type { ExtractionAdapter } from '../../extraction/src/index.js';
import type { ExtractionRule } from '../../rule-engine/src/index.js';
import type { openStorage } from '../../storage/src/index.js';
import { parseExtractionPlan } from '../../storage/src/extraction-plan.js';
import type { ContextPolicy } from '../../context-engine/src/index.js';
import type { EntityIdentity } from '../../entity-resolution/src/index.js';
import { createProviderAdapter, providerReadiness } from '../../providers/src/index.js';

type Storage = ReturnType<typeof openStorage>;
type Queue = Pick<Storage, 'getPageObservation' | 'saveConfiguration' | 'getConfiguration' | 'enqueueExtractionJob' | 'claimExtractionJob' | 'failExtractionJob' | 'publishExtractionJob' | 'resolveEntity'>;

/** Prepare an immutable plan without queueing work or calling a model. */
export function prepareExtractionPlan(queue: Pick<Queue, 'getPageObservation'>, input: {
 providerId: string; pageVersionIds: readonly string[]; schema: unknown; rules: readonly ExtractionRule[];
 timeoutMs?: number; maxHtmlBytes?: number; generation?: number; target?: ExtractionTarget; catalogMapping?: CatalogMapping; context?: ContextPolicy;
}) {
  if (input.pageVersionIds.length < 1 || input.pageVersionIds.length > 20 ||
      new Set(input.pageVersionIds).size !== input.pageVersionIds.length) throw new Error('Invalid extraction page versions');
  const sources = input.pageVersionIds.map(id => {
    const page = queue.getPageObservation(input.providerId, id);
    if (!page) throw new Error('Missing or cross-provider source page');
    return page;
  }).sort((a, b) => a.pageVersionId.localeCompare(b.pageVersionId));
  return parseExtractionPlan(JSON.stringify({
    formatVersion: 1, generation: input.generation ?? 1, schema: input.schema, rules: input.rules, sources,
    timeoutMs: input.timeoutMs ?? 30_000, maxHtmlBytes: input.maxHtmlBytes ?? 1_000_000,
    ...(input.target ? { target: parseExtractionTarget(input.target, input.providerId) } : {}),
    ...(input.catalogMapping ? { catalogMapping: input.catalogMapping } : {}),
    ...(input.context ? { context: input.context } : {})
  }));
}

export function scheduleExtraction(queue: Queue, input: {
  id: string; providerId: string; recordKey?: string; adapterId: string;
  schema: unknown; rules: readonly ExtractionRule[]; pageVersionIds: readonly string[];
  timeoutMs?: number; maxHtmlBytes?: number; maxAttempts?: number; generation?: number; now?: number;
  target?: ExtractionTarget;
  catalogMapping?: CatalogMapping;
  context?: ContextPolicy;
  identity?: EntityIdentity;
}) {
  const plan = prepareExtractionPlan(queue, input);
  const snapshot = createConfigurationSnapshot(JSON.parse(JSON.stringify(plan)));
  let recordKey = input.recordKey;
  if (input.identity) {
    const identity = queue.resolveEntity(input.providerId, input.identity, recordKey);
    if (identity.state === 'conflict') throw new Error('Conflicting entity identity requires review');
    recordKey = identity.recordKey;
  }
  if (!recordKey) throw new Error('Record key or strong entity identity required');
  if (plan.target) parseExtractionTarget(plan.target, input.providerId, recordKey);
  queue.saveConfiguration(snapshot);
  const inserted = queue.enqueueExtractionJob({ id: input.id, providerId: input.providerId, recordKey,
    adapterId: input.adapterId, configurationHash: snapshot.hash, maxAttempts: input.maxAttempts ?? 3, now: input.now ?? Date.now() });
  return { configurationHash: snapshot.hash, recordKey, inserted };
}

export async function processNextExtraction(queue: Queue, snapshots: { read(hash: string, maxBytes?: number): Promise<Uint8Array> },
  adapter: ExtractionAdapter, options: { leaseMs: number; retryDelayMs: number; signal?: AbortSignal; now?: () => number }) {
  const now = options.now ?? Date.now;
  if (!Number.isSafeInteger(options.retryDelayMs) || options.retryDelayMs < 0) throw new Error('Invalid extraction retry delay');
  options.signal?.throwIfAborted();
  const job = queue.claimExtractionJob(adapter.id, now(), options.leaseMs);
  if (!job) return { state: 'idle' as const };
  const token = job.leaseToken!;
  let code: 'invalid_plan' | 'source_unavailable' | 'extraction_failed' | 'publication_failed' = 'invalid_plan';
  try {
    const configuration = queue.getConfiguration(job.configurationHash);
    if (!configuration || createHash('sha256').update(configuration.json).digest('hex') !== job.configurationHash) throw new Error('Missing or corrupt extraction plan');
    const plan = parseExtractionPlan(configuration.json);
    if (options.leaseMs <= plan.timeoutMs) throw new Error('Extraction lease must exceed adapter timeout');
    code = 'source_unavailable';
    let remainingBytes = plan.maxHtmlBytes;
    const sources = [];
    for (const source of plan.sources) {
      options.signal?.throwIfAborted();
      const page = queue.getPageObservation(job.providerId, source.pageVersionId);
      if (!page || page.snapshotHash !== source.snapshotHash || page.sourceUrl !== source.sourceUrl) throw new Error('Extraction source changed');
      if (remainingBytes < 1) throw new Error('Extraction HTML budget exceeded');
      const body = await snapshots.read(source.snapshotHash, remainingBytes);
      if (body.byteLength > remainingBytes || createHash('sha256').update(body).digest('hex') !== source.snapshotHash) throw new Error('Extraction snapshot integrity or budget failure');
      remainingBytes -= body.byteLength;
      const parsed = parseHtml(Buffer.from(body).toString('utf8'), source.sourceUrl, [new URL(source.sourceUrl).origin]);
      sources.push({ pageVersionId: source.pageVersionId, sourceUrl: source.sourceUrl, text: parsed.text });
    }
    const remainingLeaseMs = job.leaseUntil! - now();
    if (remainingLeaseMs < 1) throw new Error('Extraction lease expired');
    const signal = AbortSignal.any([AbortSignal.timeout(Math.min(remainingLeaseMs, plan.timeoutMs)), ...(options.signal ? [options.signal] : [])]);
    code = 'extraction_failed';
    const result = await extractRecord({ providerId: job.providerId, recordKey: job.recordKey, schema: plan.schema,
      ...(plan.target ? { target: plan.target } : {}),
      ...(plan.catalogMapping ? { catalogMapping: plan.catalogMapping } : {}),
      rules: plan.rules, sources, timeoutMs: plan.timeoutMs, signal, ...(plan.context ? { context: plan.context } : {}) }, adapter);
    code = 'publication_failed';
    const published = queue.publishExtractionJob(job.id, token, now(), result.snapshot);
    return { state: published ? 'done' as const : 'lease_lost' as const, id: job.id, ...(published ? { revisionId: result.revisionId } : {}) };
  } catch {
    const recorded = queue.failExtractionJob(job.id, token, now(), options.retryDelayMs, code);
    return { state: recorded ? 'attempt_failed' as const : 'lease_lost' as const, id: job.id };
  }
}

// Application-facing controller. Recreate after settings change; never silently switch a queued plan's adapter.
export function createConfiguredExtractionWorker(storage: Storage,
  snapshots: { read(hash: string, maxBytes?: number): Promise<Uint8Array> }, profileId: string,
  dependencies: Parameters<typeof createProviderAdapter>[1] = {}) {
  const selected = storage.listProviderProfiles().find(entry => entry.profile.id === profileId);
  if (!selected) throw new Error('Unknown provider profile');
  const adapter = createProviderAdapter(selected.profile, dependencies);
  const requireCurrent = () => {
    const current = storage.listProviderProfiles().find(entry => entry.profile.id === profileId);
    if (!current || current.configurationHash !== selected.configurationHash) throw new Error('Provider settings changed; recreate the worker');
  };
  return {
    adapterId: adapter.id,
    usage: adapter.usage,
    readiness: () => { requireCurrent(); return providerReadiness(selected.profile, dependencies.environment); },
    schedule(input: Omit<Parameters<typeof scheduleExtraction>[1], 'adapterId'>) {
      requireCurrent();
      return scheduleExtraction(storage, { ...input, adapterId: adapter.id,
        timeoutMs: input.timeoutMs ?? selected.profile.timeoutMs,
        maxAttempts: input.maxAttempts ?? Math.min(3, selected.profile.maxCalls) });
    },
    process(options: Parameters<typeof processNextExtraction>[3]) {
      requireCurrent();
      return processNextExtraction(storage, snapshots, adapter, options);
    }
  };
}
