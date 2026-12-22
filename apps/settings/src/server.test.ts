import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { openStorage } from '../../../packages/storage/src/index.js';
import { createSettingsServer } from './server.js';
import { request as httpRequest } from 'node:http';

const profile = { id: 'api', kind: 'api', provider: 'openai', enabled: true, model: 'fixture-model', credentialEnv: 'TEST_KEY' };
const success: typeof fetch = async () => Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ facts: [{ recordKey: 'practice-camp', fieldPath: 'price', status: 'observed', value: 40, confidence: null,
  evidence: [{ sourceUrl: 'https://example.com/practice-camp', pageVersionId: 'synthetic-connection-check-v1', snippet: '40 dollars' }] }] }) }] }] });

async function setup(transport: typeof fetch = success, environment: Record<string, string> = { PATH: '' }) {
  const directory = await mkdtemp(join(tmpdir(), 'settings-http-'));
  const db = openStorage(join(directory, 'settings.sqlite'));
  const app = createSettingsServer({ storage: db, staticDirectory: resolve('apps/settings/public'), environment, verificationDependencies: { fetch: transport } });
  let address;
  try { address = await app.listen(); } catch (error) { db.close(); await rm(directory, { recursive: true, force: true }); throw error; }
  const connection = await fetch(address.connectUrl, { redirect: 'manual' });
  const cookie = connection.headers.get('set-cookie')!.split(';')[0]!;
  const call = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) => fetch(address.origin + path, {
    method, headers: { cookie, origin: address.origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { directory, db, app, address, cookie, call, cleanup: async () => { await app.close(); db.close(); await rm(directory, { recursive: true, force: true }); } };
}
async function finish(env: Awaited<ReturnType<typeof setup>>, id: string) {
  for (let n = 0; n < 100; n++) {
    const result = await (await env.call('/api/verifications/' + id)).json();
    if (result.state === 'finished') return result;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('Fixture verification did not finish');
}

it('requires a local session and protects the API against CSRF, host spoofing and launch-link replay', async () => {
  const env = await setup();
  try {
    expect((await fetch(env.address.origin + '/api/state')).status).toBe(401);
    expect((await fetch(env.address.connectUrl, { redirect: 'manual' })).status).toBe(401);
    expect((await fetch(env.address.connectUrl, { redirect: 'manual', headers: { cookie: env.cookie } })).status).toBe(303);
    const spoofed = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(env.address.origin + '/api/state', { headers: { host: 'attacker.example', cookie: env.cookie } }, response => { response.resume(); resolve(response.statusCode); });
      req.on('error', reject); req.end();
    });
    expect(spoofed).toBe(403);
    expect((await env.call('/api/profiles', 'PUT', { profile, expectedConfigurationHash: null }, { origin: 'https://attacker.example' })).status).toBe(403);
    expect((await fetch(env.address.origin + '/api/profiles', { method: 'PUT', headers: { cookie: env.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ profile, expectedConfigurationHash: null }) })).status).toBe(403);
    const root = await fetch(env.address.origin);
    expect(root.status).toBe(200); expect(root.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect((await env.call('/.env')).status).toBe(404);
  } finally { await env.cleanup(); }
});

it('saves profiles with optimistic settings checks and never returns pasted credentials', async () => {
  const env = await setup();
  try {
    const saved = await (await env.call('/api/profiles', 'PUT', { profile, expectedConfigurationHash: null })).json();
    expect((await env.call('/api/profiles', 'PUT', { profile, expectedConfigurationHash: null })).status).toBe(409);
    const secret = 'private-api-fixture-value';
    const entered = await env.call('/api/credentials', 'POST', { profileId: 'api', configurationHash: saved.configurationHash, secret });
    expect(await entered.json()).toEqual({ available: true });
    const state = await (await env.call('/api/state')).text();
    expect(state).not.toContain(secret); expect(JSON.parse(state).profiles[0].readiness.ready).toBe(true);
    expect(env.db.getConfiguration(saved.configurationHash)?.json).not.toContain(secret);
  } finally { await env.cleanup(); }
});

it('requires explicit live consent, persists real outcomes and invalidates current checks on credential changes', async () => {
  const env = await setup();
  try {
    const saved = env.db.saveProviderProfile(profile, null);
    await env.call('/api/credentials', 'POST', { profileId: 'api', configurationHash: saved.configurationHash, secret: 'fixture-key' });
    const input = { profileId: 'api', configurationHash: saved.configurationHash, kind: 'live' };
    expect((await env.call('/api/verifications', 'POST', input)).status).toBe(400);
    const started = await (await env.call('/api/verifications', 'POST', { ...input, consent: true })).json();
    expect((await finish(env, started.id)).result).toEqual({ status: 'passed', code: 'live_passed' });
    let state = await (await env.call('/api/state')).json();
    expect(state.profiles[0].currentVerifications).toHaveLength(1);
    await env.call('/api/credentials', 'POST', { profileId: 'api', configurationHash: saved.configurationHash, secret: '' });
    state = await (await env.call('/api/state')).json();
    expect(state.profiles[0].currentVerifications).toEqual([]);
    expect(state.profiles[0].verifications).toHaveLength(1);
    expect(state.profiles[0].readiness.ready).toBe(false);
  } finally { await env.cleanup(); }
});

it('supports cancelling a running check and rejects duplicate starts', async () => {
  const env = await setup(async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
  }));
  try {
    const saved = env.db.saveProviderProfile(profile, null);
    await env.call('/api/credentials', 'POST', { profileId: 'api', configurationHash: saved.configurationHash, secret: 'fixture-key' });
    const input = { profileId: 'api', configurationHash: saved.configurationHash, kind: 'live', consent: true };
    const started = await (await env.call('/api/verifications', 'POST', input)).json();
    expect((await env.call('/api/verifications', 'POST', input)).status).toBe(409);
    expect((await env.call('/api/verifications/' + started.id + '/cancel', 'POST', {})).status).toBe(200);
    expect((await finish(env, started.id)).result.code).toBe('cancelled');
  } finally { await env.cleanup(); }
});

it('does not retain entered API keys after the app session closes', async () => {
  const env = await setup();
  const saved = env.db.saveProviderProfile(profile, null);
  await env.call('/api/credentials', 'POST', { profileId: 'api', configurationHash: saved.configurationHash, secret: 'session-only' });
  await env.app.close();
  const restarted = createSettingsServer({ storage: env.db, staticDirectory: resolve('apps/settings/public'), environment: {} });
  try {
    const address = await restarted.listen();
    const connected = await fetch(address.connectUrl, { redirect: 'manual' });
    const state = await (await fetch(address.origin + '/api/state', { headers: { cookie: connected.headers.get('set-cookie')!.split(';')[0]! } })).json();
    expect(state.profiles[0].readiness.ready).toBe(false);
    expect(state.profiles[0].currentVerifications).toEqual([]);
  } finally { await restarted.close(); env.db.close(); await rm(env.directory, { recursive: true, force: true }); }
});

it('refreshes the private launch file for another browser without allowing link replay', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'settings-launch-'));
  const launchPath = join(directory, 'open-settings.html');
  const db = openStorage(':memory:');
  const app = createSettingsServer({ storage: db, staticDirectory: resolve('apps/settings/public'), launchPath });
  const readLink = async () => (await readFile(launchPath, 'utf8')).match(/url=([^"]+)/)![1]!;
  const open = (url: string) => fetch(url, { redirect: 'manual' });
  try {
    const { origin, connectUrl } = await app.listen();
    expect(await readLink()).toBe(connectUrl);
    const first = await open(connectUrl);
    expect(first.status).toBe(303);
    const fresh = await readLink();
    expect(fresh).not.toBe(connectUrl);
    expect((await stat(launchPath)).mode & 0o777).toBe(0o600);
    const stale = await fetch(connectUrl, { headers: { accept: 'text/html' }, redirect: 'manual' });
    expect(stale.status).toBe(401);
    expect(stale.headers.has('set-cookie')).toBe(false);
    const message = await stale.text();
    expect(message).toContain('open-settings.html');
    expect(message).not.toContain('code=');
    expect(await readLink()).toBe(fresh);
    const attempts = await Promise.all([open(fresh), open(fresh)]);
    expect(attempts.map(r => r.status).sort()).toEqual([303, 401]);
    expect(await readLink()).not.toBe(fresh);
    for (const response of [first, attempts.find(r => r.status === 303)!]) {
      const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
      expect((await fetch(origin + '/api/state', { headers: { cookie } })).status).toBe(200);
    }
    expect((await open(origin + '/api/state')).status).toBe(401);
  } finally {
    await app.close();
    db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('lists account models only with a provider credential and never sends unrelated environment secrets', async () => {
  const seen: string[] = [];
  const models: typeof fetch = async (_url, init) => { seen.push(new Headers(init?.headers).get('authorization') ?? ''); return Response.json({ data: [{ id: 'gpt-fixture' }] }); };
  const env = await setup(models, { PATH: '', OPENAI_API_KEY: 'openai-fixture-key', GITHUB_TOKEN: 'unrelated-secret' });
  try {
    expect((await env.call('/api/models', 'POST', { provider: 'openai', credentialEnv: 'GITHUB_TOKEN' })).status).toBe(400);
    expect(seen.join(' ')).not.toContain('unrelated-secret');
    expect((await env.call('/api/models', 'POST', { provider: 'openai', credentialEnv: 'OPENAI_API_KEY' })).status).toBe(200);
    expect(seen.at(-1)).toContain('openai-fixture-key');
  } finally { await env.cleanup(); }
});

it('explains rejected workspace actions without exposing validation internals', async () => {
  const env = await setup();
  try {
    const unknown = await (await env.call('/api/workspace/catalog/quality?providerId=' + crypto.randomUUID())).json();
    expect(unknown).toEqual({ error: 'invalid_request', message: 'Unknown provider' });
    const malformed = await (await env.call('/api/workspace/catalog/quality?providerId=not-a-uuid')).json();
    expect(malformed).toEqual({ error: 'invalid_request' });
  } finally { await env.cleanup(); }
});
