import { expect, it, vi } from 'vitest';
import { verifyProviderAuthentication, verifyProviderLive } from './verification.js';

const profile = { id: 'check', kind: 'api', provider: 'openai', enabled: true, model: 'fixture-model', credentialEnv: 'TEST_KEY' };
const environment = { TEST_KEY: 'private-fixture-key' };

it.each(['openai', 'anthropic', 'gemini'])('checks %s API credentials using model metadata without generating content', async provider => {
  const transport = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(init?.method).toBe('GET'); expect(init?.body).toBeUndefined(); expect(init?.redirect).toBe('error');
    expect(String(url)).toContain('models/fixture-model');
    return Response.json({ id: 'fixture-model' });
  });
  expect(await verifyProviderAuthentication({ ...profile, provider, enabled: false }, { environment, fetch: transport })).toEqual({ status: 'passed', code: 'authenticated' });
  expect(transport).toHaveBeenCalledTimes(1);
});

it.each([[401, 'authentication_failed'], [403, 'authentication_failed'], [404, 'model_unavailable'], [429, 'request_blocked']])('reports safe status for HTTP %s without returning raw errors', async (status, code) => {
  const result = await verifyProviderAuthentication(profile, { environment, fetch: async () => new Response('sensitive diagnostics', { status: Number(status) }) });
  expect(result.code).toBe(code); expect(JSON.stringify(result)).not.toContain('sensitive');
});

it('does not mistake missing credentials or an executable for authenticated access', async () => {
  const fetch = vi.fn();
  expect(await verifyProviderAuthentication(profile, { environment: {}, fetch })).toMatchObject({ status: 'blocked', code: 'credential_missing' });
  expect(fetch).not.toHaveBeenCalled();
  expect(await verifyProviderAuthentication({ id: 'cli', kind: 'cli', provider: 'openai', model: 'fixture', executable: '/missing/binary' })).toMatchObject({ code: 'executable_missing' });
});

it('uses native CLI status commands and does not imply Gemini authentication from installation', async () => {
  const cli = { id: 'cli', kind: 'cli', model: 'unused-for-auth', executable: process.execPath };
  expect(await verifyProviderAuthentication({ ...cli, provider: 'openai' }, { runCli: async input => { expect(input.args).toEqual(['login', 'status']); return ''; } })).toMatchObject({ status: 'passed' });
  expect(await verifyProviderAuthentication({ ...cli, provider: 'anthropic' }, { runCli: async input => { expect(input.args).toEqual(['auth', 'status', '--json']); return '{"loggedIn":false}'; } })).toMatchObject({ status: 'failed' });
  expect(await verifyProviderAuthentication({ ...cli, provider: 'gemini' })).toMatchObject({ status: 'blocked', code: 'auth_check_unavailable' });
});

it('verifies live extraction only when the synthetic value, evidence and schema pass', async () => {
  const fetch: typeof globalThis.fetch = async () => Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ facts: [{
    recordKey: 'practice-camp', fieldPath: 'price', status: 'observed', value: 40, confidence: null,
    evidence: [{ sourceUrl: 'https://example.com/practice-camp', pageVersionId: 'synthetic-connection-check-v1', snippet: '40 dollars' }]
  }] }) }] }] });
  expect(await verifyProviderLive(profile, { environment, fetch })).toEqual({ status: 'passed', code: 'live_passed' });
  expect(await verifyProviderLive({ ...profile, enabled: false }, { environment, fetch })).toMatchObject({ code: 'disabled' });
  expect(await verifyProviderLive(profile, { environment, fetch: async () => Response.json({ status: 'incomplete', output: [] }) })).toMatchObject({ code: 'live_failed' });
});

it('preserves a sanitized CLI compatibility blocker without exposing diagnostics', async () => {
  const cli = { id: 'cli', kind: 'cli', provider: 'openai', enabled: true, model: 'fixture', executable: process.execPath };
  const result = await verifyProviderLive(cli, { runCli: async () => { throw Object.assign(new Error('private diagnostics'), { code: 'cli_incompatible' }); } });
  expect(result).toEqual({ status: 'blocked', code: 'cli_incompatible' });
  expect(JSON.stringify(result)).not.toContain('private');
});
