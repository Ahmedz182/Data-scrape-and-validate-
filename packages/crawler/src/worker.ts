import { createHash } from 'node:crypto';
import {documentKind,documentHtml,type DocumentRuntime} from './documents.js';
import { fetchPage } from './http.js';
import type { GuardedTransport, HttpPolicy, CacheValidators } from './http.js';
import { parseHtml } from './html.js';
import { escalatePage } from './browser.js';
import type { BrowserRenderer } from './browser.js';
import { classifyPage } from './classification.js';

type Row = Record<string, unknown>;
interface Queue {
  getRun?(id: string): Row | undefined;
  claimJob(now: number, leaseMs: number): Row | undefined;
  latestPage(providerId: string, url: string): Row | undefined;
  publishPage(
    id: string,
    token: string,
    now: number,
    page: {
      finalUrl: string;
      hash: string;
      etag: string | null;
      lastModified: string | null;
      rawHash?: string;
      renderedHash?: string;
      document?:Record<string,unknown>;
    },
    discovery?: {
      links: readonly string[];
      maxDepth: number;
      maxPages: number;
      maxAttempts: number;
    }
  ): boolean;
  finishJob(
    id: string,
    token: string,
    now: number,
    success: boolean,
    retryDelayMs?: number,
    failureCode?: string
  ): boolean;
}
interface Snapshots {
  save(body: Uint8Array): Promise<string>;
  read(hash: string): Promise<Uint8Array>;
}
export async function processNextJob(
  queue: Queue,
  snapshots: Snapshots,
  policy: HttpPolicy,
  transport: GuardedTransport,
  options: {
    signal?: AbortSignal;
    leaseMs: number;
    retryDelayMs: number;
    now?: () => number;
    requireRun?: boolean;
    autoExtract?: boolean;
    intervalMs?: number;
    browser?: {
      renderer: BrowserRenderer;
      timeoutMs: number;
      maxBytes: number;
      expectedSha256?: string;
      runtimeIdentity?: string;
      keepRawOnFailure?: boolean;
    };
    documents?:DocumentRuntime;
    includeImages?:boolean;
    // Tried once when the site answers 403/429/503 or serves an access challenge; null means it could not help either.
    fallbackFetch?:(url:string,signal?:AbortSignal)=>Promise<Uint8Array|null>;
    discovery?: { maxDepth: number; maxPages: number; maxAttempts: number };
  }
) {
  const now = options.now ?? Date.now;
  if (options.leaseMs <= policy.timeoutMs + (options.browser?.timeoutMs ?? 0) + (options.documents?.policy.timeoutMs ?? 0))
    throw new Error('Lease must exceed HTTP timeout');
  options.signal?.throwIfAborted();
  const job = queue.claimJob(now(), options.leaseMs);
  if (!job) return { state: 'idle' as const };
  const id = String(job.id),
    token = String(job.lease_token),
    url = String(job.url);
  try {
    if (options.requireRun) {
      const run = queue.getRun?.(String(job.run_id));
      if (
        !run ||
        run.provider_id !== job.provider_id ||
        typeof run.json !== 'string'
      )
        throw new Error('Missing immutable run policy');
      const stored = JSON.parse(run.json);
      const expected = {
        ...(stored.autoExtract!==undefined?{autoExtract:options.autoExtract??false}:{}),
        ...(stored.documents!==undefined||options.documents ? {documents:options.documents?.policy??null,includeImages:options.includeImages??false}:{}),
        http: policy,
        intervalMs: options.intervalMs,
        leaseMs: options.leaseMs,
        retryDelayMs: options.retryDelayMs,
        discovery: options.discovery ?? null,
        browser: options.browser
          ? {
              timeoutMs: options.browser.timeoutMs,
              maxBytes: options.browser.maxBytes,
              expectedSha256: options.browser.expectedSha256,
              ...(options.browser.runtimeIdentity
                ? { runtimeIdentity: options.browser.runtimeIdentity }
                : {}),
              ...(options.browser.keepRawOnFailure !== undefined
                ? { keepRawOnFailure: options.browser.keepRawOnFailure }
                : {})
            }
          : null
      };
      const canonical = (value: unknown): string => {
        if (Array.isArray(value))
          return '[' + value.map(canonical).join(',') + ']';
        if (value !== null && typeof value === 'object')
          return (
            '{' +
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
              .join(',') +
            '}'
          );
        return JSON.stringify(value);
      };
      if (canonical(stored) !== canonical(expected))
        throw new Error('Run policy mismatch');
    }
    const previous = queue.latestPage(String(job.provider_id), url);
    const validators: CacheValidators = {};
    if (!options.browser && !previous?.document_json && previous?.final_url === url) {
      if (typeof previous.etag === 'string') validators.etag = previous.etag;
      if (typeof previous.last_modified === 'string')
        validators.lastModified = previous.last_modified;
    }
    const viaFallback=async()=>{
      const bytes=await options.fallbackFetch?.(url,options.signal);
      if(!bytes)return null;
      if(bytes.byteLength>policy.maxBytes)throw new Error('response_size_limit');
      return Buffer.from(bytes);
    };
    let usedFallback=false;
    let result: Awaited<ReturnType<typeof fetchPage>>;
    try {
      result = await fetchPage(url, policy, transport, validators);
    } catch (error) {
      const body=error instanceof Error&&/^http_status_(?:403|429|503)$/.test(error.message)?await viaFallback():null;
      if(!body)throw error;
      usedFallback=true;
      result={url,status:200,etag:null,lastModified:null,contentType:'text/html',notModified:false as const,body,hash:createHash('sha256').update(body).digest('hex')};
    }
    const type=result.contentType??'';
    const kind=!result.notModified?documentKind(result.body,type):null;
    if(!kind&&!result.notModified&&options.documents&&result.body.length>1000000)throw Error('html_size_limit');
    if(kind&&!options.documents)throw Error('document_reader_not_configured');
    if(!kind&&!result.notModified&&/^(?:audio\/|video\/|font\/|application\/(?:octet-stream|zip)(?:;|$))/i.test(type))throw Error('unsupported_content_type');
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
    let document:Record<string,unknown>|undefined;
    let rawHash = hash;
    if(kind&&options.documents){
      const result=await options.documents.reader.read(body,kind,options.signal??AbortSignal.timeout(options.documents.policy.timeoutMs));
      body=Buffer.from(documentHtml(result,kind));hash=await snapshots.save(body);
      document={kind,pages:result.pages.map(({text,...page})=>({...page,characters:text.length})),warnings:result.warnings,needsReview:result.needsReview,runtimeIdentity:options.documents.policy.runtimeIdentity};
    }
    let finalUrl = result.url;
    let rendered = false;
    let html = Buffer.from(body).toString('utf8');
    if (classifyPage(html).kind === 'blocked') {
      const replacement=usedFallback?null:await viaFallback();
      if(!replacement)throw new Error('access_challenge');
      rawHash=hash=await snapshots.save(replacement);
      html=replacement.toString('utf8');
    }
    const rawHtml = html;
    if (options.browser && !document) {
      try {
        const page = await escalatePage(
          { url: finalUrl, html },
          options.browser.renderer,
          {
            allowedOrigins: policy.allowedOrigins,
            timeoutMs: options.browser.timeoutMs,
            maxBytes: options.browser.maxBytes,
            ...(options.signal ? { signal: options.signal } : {})
          }
        );
        if (page.classification.kind === 'blocked')
          throw new Error('access_challenge');
        if (page.rendered) {
          rendered = true;
          finalUrl = page.url;
          html = page.html;
          hash = await snapshots.save(Buffer.from(html));
        }
      } catch (error) {
        if (!options.browser.keepRawOnFailure || options.signal?.aborted)
          throw error;
        rendered = false;
        html = rawHtml;
        finalUrl = result.url;
        hash = rawHash;
      }
    }
    const parsed = parseHtml(html, finalUrl, policy.allowedOrigins,options.includeImages??false);
    const published = queue.publishPage(
      id,
      token,
      now(),
      {
        finalUrl,
        hash,
        rawHash,
        ...(document?{document}:{}),
        ...(rendered ? { renderedHash: hash } : {}),
        etag: rendered
          ? null
          : (result.etag ??
            (result.notModified ? (validators.etag ?? null) : null)),
        lastModified: rendered
          ? null
          : (result.lastModified ??
            (result.notModified ? (validators.lastModified ?? null) : null))
      },
      options.discovery
        ? { ...options.discovery, links: parsed.accepted }
        : undefined
    );
    return published
      ? { state: 'done' as const, id, hash, links: parsed.accepted }
      : { state: 'lease_lost' as const, id };
  } catch (error) {
    const code=error instanceof Error&&/^[a-z][a-z0-9_]{0,79}$/.test(error.message)?error.message:error instanceof Error&&/robots/i.test(error.message)?'robots_disallowed':error instanceof Error&&['TimeoutError','AbortError'].includes(error.name)?'request_timeout':'collection_failed';
    const recorded = queue.finishJob(
      id,
      token,
      now(),
      false,
      options.retryDelayMs,
      code
    );
    return {
      state: recorded ? ('attempt_failed' as const) : ('lease_lost' as const),
      id
    };
  }
}
