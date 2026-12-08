import { fetchPage } from './http.js';
import type { GuardedTransport, HttpPolicy, CacheValidators } from './http.js';
import { parseHtml } from './html.js';

type Row = Record<string, unknown>;
interface Queue {
  claimJob(now: number, leaseMs: number): Row | undefined;
  latestPage(providerId: string, url: string): Row | undefined;
  publishPage(id: string, token: string, now: number, page: { finalUrl: string; hash: string; etag: string | null; lastModified: string | null }, discovery?: { links: readonly string[]; maxDepth: number; maxPages: number; maxAttempts: number }): boolean;
  finishJob(id: string, token: string, now: number, success: boolean, retryDelayMs?: number): boolean;
}
interface Snapshots {
  save(body: Uint8Array): Promise<string>;
  read(hash: string): Promise<Uint8Array>;
}
export async function processNextJob(queue: Queue, snapshots: Snapshots, policy: HttpPolicy, transport: GuardedTransport, options: { leaseMs: number; retryDelayMs: number; now?: () => number; discovery?: { maxDepth: number; maxPages: number; maxAttempts: number } }) {
  const now = options.now ?? Date.now;
  if (options.leaseMs <= policy.timeoutMs) throw new Error('Lease must exceed HTTP timeout');
  const job = queue.claimJob(now(),options.leaseMs);
  if (!job) return { state: 'idle' as const };
  const id = String(job.id), token = String(job.lease_token), url = String(job.url);
  try {
    const previous = queue.latestPage(String(job.provider_id),url);
    const validators: CacheValidators = {};
    if (previous?.final_url === url) {
      if (typeof previous.etag === 'string') validators.etag = previous.etag;
      if (typeof previous.last_modified === 'string') validators.lastModified = previous.last_modified;
    }
    const result = await fetchPage(url,policy,transport,validators);
    let hash: string;
    let body: Uint8Array;
    if (result.notModified) {
      if (!previous) throw new Error('Missing cached page');
      hash = String(previous.hash);
      body = await snapshots.read(hash);
    } else {
      body = result.body;
      hash = await snapshots.save(body);
      if (hash !== result.hash) throw new Error('Snapshot hash mismatch');
    }
    const parsed = parseHtml(Buffer.from(body).toString('utf8'),result.url,policy.allowedOrigins);
    const published = queue.publishPage(id,token,now(),{ finalUrl: result.url, hash, etag: result.etag ?? (result.notModified ? validators.etag ?? null : null), lastModified: result.lastModified ?? (result.notModified ? validators.lastModified ?? null : null) }, options.discovery ? { ...options.discovery, links: parsed.accepted } : undefined);
    return published ? { state: 'done' as const, id, hash, links: parsed.accepted } : { state: 'lease_lost' as const,id };
  } catch {
    const recorded = queue.finishJob(id,token,now(),false,options.retryDelayMs);
    return { state: recorded ? 'attempt_failed' as const : 'lease_lost' as const,id };
  }
}
