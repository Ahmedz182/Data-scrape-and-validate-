import { access, constants } from 'node:fs/promises';
import type { ExtractionAdapter } from '../../extraction/src/index.js';
import { providerProfileSnapshot } from './profile.js';
import { apiAdapter } from './api.js';
import { cliAdapter, runCli } from './cli.js';
import type { CliRunner } from './cli.js';

export { parseProviderProfile, providerProfileSnapshot } from './profile.js';
export type { ProviderProfile } from './profile.js';
export type { CliRunner, CliInvocation } from './cli.js';

export async function providerReadiness(input: unknown, environment: Record<string, string | undefined> = process.env) {
  const { profile, adapterId } = providerProfileSnapshot(input);
  if (!profile.enabled) return { ready: false, adapterId, reason: 'disabled' as const };
  if (profile.kind === 'api') return { ready: !!environment[profile.credentialEnv], adapterId, reason: environment[profile.credentialEnv] ? 'credential_present' as const : 'credential_missing' as const };
  try { await access(profile.executable, constants.X_OK); return { ready: true, adapterId, reason: 'executable_present' as const }; }
  catch { return { ready: false, adapterId, reason: 'executable_missing' as const }; }
}

export function createProviderAdapter(input: unknown, dependencies: {
  environment?: Record<string, string | undefined>; fetch?: typeof fetch; runCli?: CliRunner;
} = {}): ExtractionAdapter & { usage(): { calls: number; maxCalls: number } } {
  const { profile, adapterId } = providerProfileSnapshot(input);
  if (!profile.enabled) throw new Error('Provider profile is disabled');
  const environment = dependencies.environment ?? process.env;
  const adapter = profile.kind === 'api' ? apiAdapter(profile, adapterId, environment, dependencies.fetch ?? fetch)
    : cliAdapter(profile, adapterId, environment, dependencies.runCli ?? runCli);
  let calls = 0;
  return { id: adapter.id, usage: () => ({ calls, maxCalls: profile.maxCalls }), async extract(request, options) {
    options.signal.throwIfAborted();
    if (calls >= profile.maxCalls) throw new Error('Provider instance call budget exhausted');
    calls++;
    const signal = AbortSignal.any([options.signal, AbortSignal.timeout(profile.timeoutMs)]);
    let onAbort: () => void = () => {};
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Error('Provider request cancelled or timed out'));
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
    try { return await Promise.race([adapter.extract(request, { signal }), cancelled]); }
    catch (error) {
      const reason = error && typeof error === 'object' && 'code' in error && ['cli_incompatible', 'network_unavailable', 'sandbox_blocked'].includes(String(error.code)) ? String(error.code) : undefined;
      throw Object.assign(new Error('Provider extraction failed; check configuration, limits and authentication'), reason ? { code: reason } : {});
    }
    finally { signal.removeEventListener('abort', onAbort); }
  } };
}
