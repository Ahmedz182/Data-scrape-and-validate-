import {discoverConnections,listAccountModels,type ConnectionDiscovery} from './connection-discovery.js';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { access } from 'node:fs/promises';
import { constants, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { providerReadiness } from '../../../packages/providers/src/index.js';
import { verifyProviderAuthentication, verifyProviderLive } from '../../../packages/providers/src/verification.js';
import type { VerificationDependencies, VerificationResult } from '../../../packages/providers/src/verification.js';
import type { openStorage } from '../../../packages/storage/src/index.js';

import type { DatabaseStatus } from './database-choice.js';
import { createWorkspaceService } from './workspace-service.js';

type Storage = ReturnType<typeof openStorage>;
type Operation = { id: string; profileId: string; kind: 'authentication' | 'live'; state: 'running' | 'finished'; result?: VerificationResult; controller: AbortController; task: Promise<void> };
const same = (a: string, b: string) => { const left = Buffer.from(a), right = Buffer.from(b); return left.length === right.length && timingSafeEqual(left, right); };
const token = () => randomBytes(32).toString('hex');
const defaultCredentialEnv = { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY' } as const;
const workspaceCodes = new Set(['session_expired', 'offering_expired', 'past_start_unconfirmed', 'draft_source_unavailable', 'draft_source_mismatch', 'draft_quote_missing', 'crawl_busy', 'catalog_busy', 'provider_archived', 'website_url_invalid', 'renderer_not_configured', 'renderer_changed', 'document_runtime_changed']);
// Messages our own code throws with `Error('…')` are written for people and safe to show.
// Validation, JSON and SQLite errors carry internals, so they stay behind a generic code.
function userMessage(error: unknown) {
  if (!(error instanceof Error) || error.constructor !== Error || 'code' in error) return undefined;
  const message = error.message.trim();
  return message && message.length <= 200 && !/sqlite|constraint|undefined|null|\bat \w|[{}<>]/i.test(message) && /^[A-Z]/.test(message) ? message : undefined;
}

// Replace the private file atomically. A simultaneous open must never see
// a partially written URL, and the desktop launcher reads the same file.
function writeLaunchFile(path: string, url: string) {
  const temporary = path + '.' + randomUUID();
  const html = `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${url}"><title>Open Scraper</title><a href="${url}">Open Scraper</a>`;
  try {
    writeFileSync(temporary, html, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function createSettingsServer(options: {
  launchPath?: string;
  storage: Storage; database?: DatabaseStatus | undefined; staticDirectory: string; environment?: Record<string, string | undefined>;
  snapshots?: Parameters<typeof createWorkspaceService>[0]['snapshots'];
  crawlTransport?: Parameters<typeof createWorkspaceService>[0]['crawlTransport'];
  browserRuntime?: Parameters<typeof createWorkspaceService>[0]['browserRuntime'];
  documentRuntime?:Parameters<typeof createWorkspaceService>[0]['documentRuntime'];
  geocodingFetch?:Parameters<typeof createWorkspaceService>[0]['geocodingFetch'];
  firecrawlFetch?:Parameters<typeof createWorkspaceService>[0]['firecrawlFetch'];
  domainBaseline?: unknown; referenceHierarchy?: unknown;
  verificationDependencies?: Omit<VerificationDependencies, 'environment' | 'signal'>;
  connectionDiscovery?:()=>Promise<ConnectionDiscovery[]>;
}) {
  const environment = { ...(options.environment ?? process.env) };
  const originalKeys=new Map<string,string|undefined>();
  const keySource=(name:string)=>originalKeys.has(name)?'session':environment[name]?.trim()?'environment':'missing';
  const workspace = createWorkspaceService({ ...options, environment, dependencies: options.verificationDependencies });
  let connectCode = token();
  const session = token();
  let origin = '';
  const launchUrl = (code: string) => origin + '/connect?code=' + code;
  let liveCalls = 0;
  const operations = new Map<string, Operation>();
  const active = new Map<string, string>();
  const currentResults = new Set<string>();
  const credentialEpochs = new Map<string, number>();
  const profileById = (id: string, hash?: string) => {
    const found = options.storage.listProviderProfiles().find(entry => entry.profile.id === id);
    if (!found) throw new Error('profile_missing');
    if (hash && found.configurationHash !== hash) throw new Error('profile_changed');
    return found;
  };
  let discoveryCache:{at:number;value:ConnectionDiscovery[]}|undefined;
  async function discover(force=false){if(!force&&discoveryCache&&Date.now()-discoveryCache.at<15000)return discoveryCache.value;const value=await (options.connectionDiscovery?.()??discoverConnections(environment));discoveryCache={at:Date.now(),value};return value;}
      const assets: Record<string, [string, string]> = { '/google-maps-logo.svg':['google-maps-logo.svg','image/svg+xml'], '/logo.svg':['logo.svg','image/svg+xml'], '/storage.js':['storage.js','text/javascript'], '/fonts/geist.woff2':['fonts/geist.woff2','font/woff2'], '/': ['index.html', 'text/html'], '/settings': ['index.html', 'text/html'], '/discovery.js': ['discovery.js', 'text/javascript'], '/home.js': ['home.js', 'text/javascript'], '/compare.js': ['compare.js', 'text/javascript'], '/ui-kit.js': ['ui-kit.js', 'text/javascript'], '/downloads.js': ['downloads.js', 'text/javascript'], '/template-rules.js': ['template-rules.js', 'text/javascript'], '/catalog.js': ['catalog.js', 'text/javascript'], '/catalog-pricing.js': ['catalog-pricing.js','text/javascript'], '/catalog-overview.js':['catalog-overview.js','text/javascript'], '/catalog-values.js':['catalog-values.js','text/javascript'], '/workspace.js': ['workspace.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'] };
  // Keep assets aligned with the server code even if a new build is written while this process runs.
  const assetBodies = new Map(Object.values(assets).map(([file]) => [file, readFileSync(join(options.staticDirectory, file))]));
  const server = createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
    try {
      if (!origin || req.headers.host !== new URL(origin).host || (req.socket.remoteAddress !== '127.0.0.1' && req.socket.remoteAddress !== '::ffff:127.0.0.1')) { send(403, { error: 'local_access_required' }); return; }
      const url = new URL(req.url ?? '/', origin);
      const cookie = (req.headers.cookie ?? '').split(';').map(item => item.trim()).find(item => item.startsWith('scraper_session='))?.slice('scraper_session='.length) ?? '';
      if (req.method === 'GET' && url.pathname === '/connect') {
        if (same(cookie, session)) { res.writeHead(303, { location: '/' }); res.end(); return; }
        const code = url.searchParams.get('code') ?? '';
        if (!connectCode || !same(code, connectCode)) {
          if (req.headers.accept?.includes('text/html')) {
            res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' });
            res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
              <title>Reconnect to Scraper</title><link rel="stylesheet" href="/styles.css">
              <main class="notice"><h1>This link is no longer valid</h1>
              <p>Open <strong>open-settings.html</strong> again from your Scraper workspace. Each sign-in needs a fresh link.</p>
              <p>Already connected in this browser? <a href="/">Open your workspace</a></p></main>`);
          } else send(401, { error: 'invalid_launch_link' });
          return;
        }
        // Consume before issuing a replacement. Only the private file gets the new code.
        connectCode = '';
        if (options.launchPath) {
          const next = token();
          try {
            writeLaunchFile(options.launchPath, launchUrl(next));
            connectCode = next;
          } catch {
            console.warn('Could not refresh open-settings.html. Check workspace permissions and restart Scraper to connect another browser.');
          }
        }
        res.writeHead(303, { 'set-cookie': `scraper_session=${session}; HttpOnly; SameSite=Strict; Path=/`, location: '/' }); res.end(); return;
      }
      if (req.method === 'GET' && assets[url.pathname]) {
        const [file, type] = assets[url.pathname]!;
        const body = assetBodies.get(file)!;
        res.writeHead(200, { 'content-type': type + '; charset=utf-8' }); res.end(body); return;
      }
      if (!url.pathname.startsWith('/api/')) { send(404, { error: 'not_found' }); return; }
      if (!same(cookie, session)) { send(401, { error: 'session_required' }); return; }
      if ((req.headers.origin && req.headers.origin !== origin) || (req.method !== 'GET' && req.headers.origin !== origin)) { send(403, { error: 'origin_rejected' }); return; }
      if (req.headers['sec-fetch-site'] === 'cross-site') { send(403, { error: 'origin_rejected' }); return; }
      let body: unknown = {};
      if (req.method !== 'GET') {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') { send(415, { error: 'json_required' }); return; }
        const chunks: Buffer[] = []; let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > (url.pathname === '/api/workspace/rules/import' ? 11_300_000 : url.pathname.startsWith('/api/workspace/') ? 524_288 : 32_768)) { send(413, { error: 'request_too_large' }); return; }
          chunks.push(chunk);
        }
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      }
      const result = await workspace.handle(url.pathname, req.method ?? 'GET', url.searchParams, body);
      if (result && Buffer.isBuffer(result.data)) {
        const file = result as { contentType?: string; fileName?: string };
        const fileName = String(file.fileName ?? 'provider-review.zip').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 120);
        res.writeHead(result.status,{'content-type':file.contentType ?? 'application/zip','content-disposition':'attachment; filename="' + fileName + '"','x-content-type-options':'nosniff'});
        res.end(result.data);
        return;
      }
      if (result) { send(result.status, result.data); return; }
      if(req.method==='GET'&&url.pathname==='/api/discovery'){send(200,await discover(true));return;}
      if(req.method==='POST'&&url.pathname==='/api/models'){
        const input=z.strictObject({provider:z.enum(['openai','anthropic','gemini']),credentialEnv:z.string().regex(/^[A-Z_][A-Z0-9_]{0,127}$/),secret:z.string().max(16384).optional()}).parse(body);
        // Only read a variable that is already a credential for this provider; any other
        // environment value (tokens for unrelated services) must never be sent to a model host.
        const knownVariable=input.credentialEnv===defaultCredentialEnv[input.provider]||options.storage.listProviderProfiles()
          .some(entry=>entry.profile.kind==='api'&&entry.profile.provider===input.provider&&entry.profile.credentialEnv===input.credentialEnv);
        const key=input.secret?.trim()||(knownVariable?environment[input.credentialEnv]:undefined);
        if(!key){send(400,{error:'credential_missing'});return;}
        try{send(200,await listAccountModels(input.provider,key,options.verificationDependencies?.fetch??fetch));}catch{send(400,{error:'model_list_unavailable'});}return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const profiles = await Promise.all(options.storage.listProviderProfiles().map(async entry => {
          const verifications = options.storage.listProviderVerifications(entry.configurationHash);
          return { ...entry, credentialSource:entry.profile.kind==='api'?keySource(entry.profile.credentialEnv):undefined, readiness: await providerReadiness({ ...entry.profile, enabled: true }, environment), verifications,
            currentVerifications: verifications.filter(result => currentResults.has(result.id)), activeOperation: active.get(entry.profile.id) ?? null };
        }));
        send(200, { profiles, apiKeySources:{openai:keySource('OPENAI_API_KEY'),anthropic:keySource('ANTHROPIC_API_KEY'),gemini:keySource('GEMINI_API_KEY')}, discovery: await discover(), liveCallsRemaining: Math.max(0, 10 - liveCalls) }); return;
      }
      if (req.method === 'PUT' && url.pathname === '/api/profiles') {
        const input = z.strictObject({ profile: z.unknown(), expectedConfigurationHash: z.string().regex(/^[a-f0-9]{64}$/).nullable() }).parse(body);
        const saved = options.storage.saveProviderProfile(input.profile, input.expectedConfigurationHash);
        workspace.invalidateProfiles(); send(200, saved); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/credentials') {
        const input = z.strictObject({ profileId: z.string(), configurationHash: z.string(), secret: z.string().max(16_384) }).parse(body);
        const selected = profileById(input.profileId, input.configurationHash);
        if (selected.profile.kind !== 'api') { send(400, { error: 'api_profile_required' }); return; }
        const secret = input.secret.trim();
        if (/[\x00-\x1f]/.test(secret)) { send(400, { error: 'invalid_credential' }); return; }
        const keyName=selected.profile.credentialEnv;
        if(secret){
          if(!originalKeys.has(keyName))originalKeys.set(keyName,environment[keyName]);
          environment[keyName]=secret;
        }else if(originalKeys.has(keyName)){
          const original=originalKeys.get(keyName);
          if(original===undefined)delete environment[keyName];
          else environment[keyName]=original;
          originalKeys.delete(keyName);
        }
        workspace.invalidateProfiles();
        credentialEpochs.set(selected.profile.credentialEnv, (credentialEpochs.get(selected.profile.credentialEnv) ?? 0) + 1);
        for (const entry of options.storage.listProviderProfiles()) {
          if (entry.profile.kind === 'api' && entry.profile.credentialEnv === selected.profile.credentialEnv) {
            for (const result of options.storage.listProviderVerifications(entry.configurationHash)) currentResults.delete(result.id);
            const running = active.get(entry.profile.id);
            if (running) operations.get(running)?.controller.abort();
          }
        }
        send(200, { available: keySource(keyName)!=='missing' }); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/verifications') {
        const input = z.strictObject({ profileId: z.string(), configurationHash: z.string(), kind: z.enum(['authentication', 'live']), consent: z.boolean().optional() }).parse(body);
        const selected = profileById(input.profileId, input.configurationHash);
        if (active.has(input.profileId) || active.size >= 2) { send(409, { error: 'verification_busy' }); return; }
        if (input.kind === 'live' && (!input.consent || !selected.profile.enabled)) { send(400, { error: input.consent ? 'profile_disabled' : 'live_consent_required' }); return; }
        if (input.kind === 'live' && liveCalls >= 10) { send(429, { error: 'session_live_limit' }); return; }
        if (input.kind === 'live') liveCalls++;
        const id = randomUUID();
        const controller = new AbortController();
        const credentialEnv = selected.profile.kind === 'api' ? selected.profile.credentialEnv : null;
        const credentialEpoch = credentialEnv ? credentialEpochs.get(credentialEnv) ?? 0 : 0;
        const operation: Operation = { id, profileId: input.profileId, kind: input.kind, state: 'running', controller, task: Promise.resolve() };
        operations.set(id, operation); active.set(input.profileId, id);
        operation.task = (async () => {
          let result: VerificationResult;
          try {
            const dependencies = { ...options.verificationDependencies, environment, signal: controller.signal };
            result = await (input.kind === 'live' ? verifyProviderLive : verifyProviderAuthentication)(selected.profile, dependencies);
          } catch { result = { status: 'blocked', code: 'request_blocked' }; }
          if (credentialEnv && (credentialEpochs.get(credentialEnv) ?? 0) !== credentialEpoch) result = { status: 'blocked', code: 'cancelled' };
          operation.result = result; operation.state = 'finished';
          try { options.storage.saveProviderVerification({ ...result, id, kind: input.kind, configurationHash: selected.configurationHash, checkedAt: Date.now() }); }
          catch { operation.result = { status: 'blocked', code: 'request_blocked' }; }
          if (!credentialEnv || (credentialEpochs.get(credentialEnv) ?? 0) === credentialEpoch) currentResults.add(id);
          active.delete(input.profileId);
          if (operations.size > 100) for (const [key, value] of operations) { if (value.state === 'finished' && key !== id) { operations.delete(key); break; } }
        })();
        send(202, { id }); return;
      }
      const match = /^\/api\/verifications\/([a-f0-9-]+)(\/cancel)?$/.exec(url.pathname);
      if (match) {
        const operation = operations.get(match[1]!);
        if (!operation) { send(404, { error: 'verification_missing' }); return; }
        if (req.method === 'POST' && match[2]) { operation.controller.abort(); send(200, { cancelled: true }); return; }
        if (req.method === 'GET' && !match[2]) { send(200, { id: operation.id, state: operation.state, kind: operation.kind, result: operation.result }); return; }
      }
      send(404, { error: 'not_found' });
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      const conflict = error instanceof Error && (error.message.includes('refresh') || error.message === 'profile_changed');
      const workspaceCode = error instanceof Error && workspaceCodes.has(error.message) ? error.message : 'invalid_request';
      const message = conflict || workspaceCode !== 'invalid_request' ? undefined : userMessage(error);
      send(conflict ? 409 : 400, { error: conflict ? (req.url?.startsWith('/api/workspace/') ? 'workspace_changed' : 'profile_changed') : workspaceCode, ...(message ? { message } : {}) });
    }
  });
  server.requestTimeout = 15_000; server.headersTimeout = 10_000;
  return {
    async listen(port = 0) {
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); }); });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Settings server address unavailable');
      origin = 'http://127.0.0.1:' + address.port;
      const connectUrl = launchUrl(connectCode);
      if (options.launchPath) {
        try { writeLaunchFile(options.launchPath, connectUrl); }
        catch (error) { server.close(); throw error; }
      }
      return { origin, connectUrl };
    },
    async close() {
      await workspace.close();
      for (const operation of operations.values()) operation.controller.abort();
      await Promise.allSettled([...operations.values()].map(operation => operation.task));
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  };
}
