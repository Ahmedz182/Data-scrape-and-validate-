import { createHash } from 'node:crypto';
import { canonicalizeUrl } from './index.js';

export interface HttpPolicy {
  allowedOrigins: readonly string[];
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
}
export interface CacheValidators { etag?: string; lastModified?: string }
export type GuardedTransport = (url: string, init: RequestInit & { renderResourceType?: string }) => Promise<Response>;

export async function fetchPage(input: string, policy: HttpPolicy, transport: GuardedTransport, validators: CacheValidators = {}) {
  if (![policy.timeoutMs, policy.maxBytes, policy.maxRedirects].every(Number.isSafeInteger) || policy.timeoutMs <= 0 || policy.maxBytes <= 0 || policy.maxRedirects < 0) throw new Error('Invalid HTTP limits');
  const allowed = new Set(policy.allowedOrigins.map(origin => new URL(canonicalizeUrl(origin)).origin));
  let url = canonicalizeUrl(input);
  const signal = AbortSignal.timeout(policy.timeoutMs);
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    if (!allowed.has(new URL(url).origin)) throw new Error('Outside crawl scope');
    const headers = new Headers();
    if (redirects === 0) {
      if (validators.etag) headers.set('If-None-Match', validators.etag);
      if (validators.lastModified) headers.set('If-Modified-Since', validators.lastModified);
    }
    const response = await transport(url, { method: 'GET', redirect: 'manual', headers, signal });
    if (response.redirected) {
      await response.body?.cancel();
      throw new Error('Transport followed redirect');
    }
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location || redirects >= policy.maxRedirects) throw new Error('Redirect limit or missing location');
      url = canonicalizeUrl(location, url);
      continue;
    }
    const metadata = { url, status: response.status, etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified'), contentType: response.headers.get('content-type') };
    if (response.status === 304) {
      await response.body?.cancel();
      if (redirects !== 0 || (!validators.etag && !validators.lastModified)) throw new Error('Unexpected 304');
      return { ...metadata, notModified: true as const };
    }
    if (!response.ok || Number(response.headers.get('content-length')) > policy.maxBytes) {
      await response.body?.cancel();
      throw new Error(!response.ok?'http_status_'+response.status:'response_size_limit');
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body?.getReader();
    if (reader) {
      try {
        while (true) {
          signal.throwIfAborted();
          const next = await reader.read();
          if (next.done) break;
          size += next.value.byteLength;
          if (size > policy.maxBytes) throw new Error('response_size_limit');
          chunks.push(next.value);
        }
      } finally {
        await reader.cancel();
        reader.releaseLock();
      }
    }
    signal.throwIfAborted();
    const body = Buffer.concat(chunks);
    return { ...metadata, notModified: false as const, body, hash: createHash('sha256').update(body).digest('hex') };
  }
}
