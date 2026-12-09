import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProviderAdapter, providerReadiness } from './index.js';
import { parseProviderProfile } from './profile.js';
import { cliEnvironment, runCli } from './cli.js';
import type { CliRunner } from './cli.js';
import { extractRecord } from '../../extraction/src/index.js';

export interface VerificationResult {
  status: 'passed' | 'failed' | 'blocked';
  code: 'authenticated' | 'credential_missing' | 'executable_missing' | 'authentication_failed' | 'model_unavailable' | 'request_blocked' | 'auth_check_unavailable' | 'live_passed' | 'live_failed' | 'disabled' | 'cancelled' | 'cli_incompatible' | 'network_unavailable' | 'sandbox_blocked';
}
export interface VerificationDependencies {
  environment?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  runCli?: CliRunner;
  signal?: AbortSignal;
}

export async function verifyProviderAuthentication(input: unknown, dependencies: VerificationDependencies = {}): Promise<VerificationResult> {
  const profile = parseProviderProfile(input);
  const environment = dependencies.environment ?? process.env;
  const signal = AbortSignal.any([AbortSignal.timeout(15_000), ...(dependencies.signal ? [dependencies.signal] : [])]);
  if (signal.aborted) return { status: 'blocked', code: 'cancelled' };
  const ready = await providerReadiness({ ...profile, enabled: true }, environment);
  if (!ready.ready) return { status: 'blocked', code: profile.kind === 'api' ? 'credential_missing' : 'executable_missing' };
  if (profile.kind === 'api') {
    const key = environment[profile.credentialEnv]!;
    if (/[\r\n]/.test(key)) return { status: 'blocked', code: 'credential_missing' };
    const headers: Record<string, string> = {};
    let url: string;
    if (profile.provider === 'openai') {
      url = 'https://api.openai.com/v1/models/' + encodeURIComponent(profile.model);
      headers.authorization = 'Bearer ' + key;
    } else if (profile.provider === 'anthropic') {
      url = 'https://api.anthropic.com/v1/models/' + encodeURIComponent(profile.model);
      headers['x-api-key'] = key; headers['anthropic-version'] = '2023-06-01';
    } else {
      url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(profile.model);
      headers['x-goog-api-key'] = key;
    }
    try {
      const response = await (dependencies.fetch ?? fetch)(url, { method: 'GET', headers, signal, redirect: 'error' });
      await response.body?.cancel();
      if (response.ok) return { status: 'passed', code: 'authenticated' };
      if ([401, 403].includes(response.status)) return { status: 'failed', code: 'authentication_failed' };
      if (response.status === 404) return { status: 'blocked', code: 'model_unavailable' };
      return { status: 'blocked', code: 'request_blocked' };
    } catch { return { status: 'blocked', code: dependencies.signal?.aborted ? 'cancelled' : 'request_blocked' }; }
  }
  if (profile.provider === 'gemini') return { status: 'blocked', code: 'auth_check_unavailable' };
  const directory = await mkdtemp(join(tmpdir(), 'provider-auth-'));
  try {
    const output = await (dependencies.runCli ?? runCli)({ executable: profile.executable,
      args: profile.provider === 'openai' ? ['login', 'status'] : ['auth', 'status', '--json'],
      input: '', cwd: directory, env: cliEnvironment(environment), signal, maxBytes: 65_536 });
    if (profile.provider === 'anthropic' && JSON.parse(output).loggedIn !== true) return { status: 'failed', code: 'authentication_failed' };
    return { status: 'passed', code: 'authenticated' };
  } catch { return { status: 'blocked', code: signal.aborted ? 'cancelled' : 'authentication_failed' }; }
  finally { await rm(directory, { recursive: true, force: true }); }
}

export async function verifyProviderLive(input: unknown, dependencies: VerificationDependencies = {}): Promise<VerificationResult> {
  const profile = parseProviderProfile(input);
  if (!profile.enabled) return { status: 'blocked', code: 'disabled' };
  const ready = await providerReadiness(profile, dependencies.environment);
  if (!ready.ready) return { status: 'blocked', code: profile.kind === 'api' ? 'credential_missing' : 'executable_missing' };
  try {
    const adapter = createProviderAdapter(profile, dependencies);
    const result = await extractRecord({ providerId: 'connection-check', recordKey: 'practice-camp', timeoutMs: profile.timeoutMs,
      ...(dependencies.signal ? { signal: dependencies.signal } : {}),
      schema: { type: 'object', additionalProperties: false, properties: { price: { type: 'number' } }, required: ['price'] }, rules: [],
      sources: [{ sourceUrl: 'https://example.com/practice-camp', pageVersionId: 'synthetic-connection-check-v1', text: 'The price of the practice camp is 40 dollars.' }]
    }, adapter);
    return result.status === 'validated' && result.data.price === 40
      ? { status: 'passed', code: 'live_passed' } : { status: 'failed', code: 'live_failed' };
  } catch (error) {
    const reason = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    if (['cli_incompatible', 'network_unavailable', 'sandbox_blocked'].includes(reason)) return { status: 'blocked', code: reason as VerificationResult['code'] };
    return { status: 'blocked', code: dependencies.signal?.aborted ? 'cancelled' : 'live_failed' };
  }
}
