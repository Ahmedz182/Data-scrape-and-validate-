import { expect, it, vi } from 'vitest';
import { mkdtemp, writeFile, chmod, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProviderAdapter, providerReadiness, providerProfileSnapshot, parseProviderProfile } from './index.js';
import { runCli, cliFailureCode } from './cli.js';
import type { CliInvocation } from './cli.js';
import { extractRecord } from '../../extraction/src/index.js';

const source = { sourceUrl: 'https://example.com/', pageVersionId: 'page', text: 'Camp costs 40 dollars.' };
const input = { providerId: 'p', recordKey: 'camp', schema: { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] }, sources: [source], rules: [] };
const facts = { facts: [{ recordKey: 'camp', fieldPath: 'price', value: 40, status: 'observed', confidence: null,
  evidence: [{ sourceUrl: source.sourceUrl, pageVersionId: 'page', snippet: '40 dollars' }] }] };
const apiProfile = { id: 'test', provider: 'openai', kind: 'api', enabled: true, model: 'test-model', credentialEnv: 'TEST_API_KEY' };
const cliProfile = { id: 'cli', provider: 'openai', kind: 'cli', enabled: true, model: 'test-model', executable: '/fake/provider' };
const options = { signal: AbortSignal.timeout(10000) };

it.each(['openai', 'anthropic', 'gemini'] as const)('runs %s API output through the same evidence and schema checks', async provider => {
  const transport = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toMatch(/^https:\/\//);
    expect(init?.redirect).toBe('error');
    const body = JSON.parse(String(init?.body));
    expect(body.tools ?? []).toEqual([]);
    expect(String(init?.body)).not.toContain('secret-test-key');
    const response = provider === 'openai' ? { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(facts) }] }] }
      : provider === 'anthropic' ? { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(facts) }] }
      : { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(facts) }] } }] };
    return Response.json(response);
  });
  const adapter = createProviderAdapter({ ...apiProfile, provider }, { environment: { TEST_API_KEY: 'secret-test-key' }, fetch: transport });
  const result = await extractRecord(input, adapter);
  expect(result.data).toEqual({ price: 40 });
  expect(result.status).toBe('validated');
  expect(transport).toHaveBeenCalledTimes(1);
  expect(adapter.usage()).toEqual({ calls: 1, maxCalls: 1 });
  await expect(extractRecord(input, adapter)).rejects.toThrow('call budget');
  expect(transport).toHaveBeenCalledTimes(1);
});

it('changes adapter identity with model, backend or budget configuration and rejects secret fields', () => {
  const first = providerProfileSnapshot(apiProfile);
  expect(providerProfileSnapshot(apiProfile).adapterId).toBe(first.adapterId);
  expect(providerProfileSnapshot({ ...apiProfile, model: 'different-model' }).adapterId).not.toBe(first.adapterId);
  expect(providerProfileSnapshot({ ...apiProfile, maxOutputTokens: 1024 }).adapterId).not.toBe(first.adapterId);
  expect(() => parseProviderProfile({ ...apiProfile, apiKey: 'must-not-be-stored' })).toThrow();
  expect(() => parseProviderProfile({ ...cliProfile, executable: 'command --dangerous-flags' })).toThrow();
  expect(() => createProviderAdapter({ ...apiProfile, enabled: false })).toThrow('disabled');
  expect(() => createProviderAdapter(apiProfile, { environment: {} })).toThrow('credential');
});

it('preflights readiness without a remote request or CLI login', async () => {
  expect(await providerReadiness(apiProfile, {})).toMatchObject({ ready: false, reason: 'credential_missing' });
  expect(await providerReadiness(apiProfile, { TEST_API_KEY: 'configured' })).toMatchObject({ ready: true });
  expect(await providerReadiness(cliProfile)).toMatchObject({ ready: false, reason: 'executable_missing' });
  expect(await providerReadiness({ ...cliProfile, executable: process.execPath })).toMatchObject({ ready: true });
});

it('rejects oversized input before fetching and never exposes raw API errors', async () => {
  const transport = vi.fn(async () => new Response('sensitive provider error', { status: 401 }));
  const small = createProviderAdapter({ ...apiProfile, maxInputBytes: 256 }, { environment: { TEST_API_KEY: 'secret' }, fetch: transport });
  await expect(extractRecord(input, small)).rejects.toThrow('Provider extraction failed');
  expect(transport).not.toHaveBeenCalled();
  const denied = createProviderAdapter(apiProfile, { environment: { TEST_API_KEY: 'secret' }, fetch: transport });
  await expect(extractRecord(input, denied)).rejects.toThrow('Provider extraction failed');
});

it.each([
  { status: 'incomplete', output: [] },
  { status: 'completed', output: [{ type: 'function_call' }] },
  { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] },
  { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'not JSON' }] }] }
])('rejects incomplete, refused, tool-calling or invalid API responses', async response => {
  const adapter = createProviderAdapter(apiProfile, { environment: { TEST_API_KEY: 'secret' }, fetch: async () => Response.json(response) });
  await expect(extractRecord(input, adapter)).rejects.toThrow('Provider extraction failed');
});

it('bounds response bytes and propagates cancellation', async () => {
  const oversized = createProviderAdapter({ ...apiProfile, maxResponseBytes: 256 }, { environment: { TEST_API_KEY: 'secret' }, fetch: async () => new Response('x'.repeat(257)) });
  await expect(extractRecord(input, oversized)).rejects.toThrow('Provider extraction failed');
  const controller = new AbortController();
  const pendingAdapter = createProviderAdapter(apiProfile, { environment: { TEST_API_KEY: 'secret' }, fetch: async () => new Promise(() => {}) });
  const pending = pendingAdapter.extract({ recordKey: input.recordKey, schema: input.schema, sources: input.sources, rules: [] }, { signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toThrow('Provider extraction failed');
});

it('normalizes unresolved null placeholders without inventing a value', async () => {
  const adapter = createProviderAdapter({ ...cliProfile, provider: 'anthropic' }, { runCli: async () => JSON.stringify({
    result: JSON.stringify({ facts: [{ recordKey: 'camp', fieldPath: 'price', value: null, confidence: null, status: 'unknown', evidence: [] }] })
  }) });
  const result = await extractRecord(input, adapter);
  expect(result.data).not.toHaveProperty('price');
  expect(result.facts[0]).toMatchObject({ status: 'unknown' });
  expect(result.facts[0]).not.toHaveProperty('value');
  expect(result.status).toBe('needs_review');
});

it.each(['openai', 'anthropic', 'gemini'] as const)('supports the %s CLI profile without forwarding application secrets', async provider => {
  let invocation: CliInvocation | undefined;
  const adapter = createProviderAdapter({ ...cliProfile, provider }, {
    environment: { PATH: '/usr/bin', HOME: '/fake/auth-home', git_token: 'never-forward', OPENAI_API_KEY: 'never-forward' },
    runCli: async run => {
      invocation = run;
      expect(run.env).not.toHaveProperty('git_token'); expect(run.env).not.toHaveProperty('OPENAI_API_KEY');
      expect(run.args.join(' ')).not.toMatch(/bypass|yolo|danger-full-access/);
      expect(run.cwd).not.toBe(process.cwd());
      if (provider === 'openai') {
        expect(run.args).toContain('read-only');
        return JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(facts) } }) + '\n' + JSON.stringify({ type: 'turn.completed' });
      }
      if (provider === 'anthropic') { expect(run.args).toContain('--restricted'); return JSON.stringify({ result: JSON.stringify(facts), is_error: false }); }
      expect(run.args).toContain('--sandbox'); return JSON.stringify({ response: JSON.stringify(facts), stats: { tools: { totalCalls: 0 } } });
    }
  });
  expect((await extractRecord(input, adapter)).data.price).toBe(40);
  await expect(access(invocation!.cwd)).rejects.toThrow();
});

it('accepts a Codex start-up notice before the turn but not an error during it', async () => {
  const line = (event: unknown) => JSON.stringify(event);
  const notice = line({ type: 'item.completed', item: { type: 'error', message: 'Code Mode is unavailable because code-mode host is disabled.' } });
  const answer = line({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(facts) } });
  const ok = createProviderAdapter(cliProfile, { runCli: async () => [notice, line({ type: 'turn.started' }), answer, line({ type: 'turn.completed' })].join('\n') });
  expect((await extractRecord(input, ok)).data.price).toBe(40);
  const bad = createProviderAdapter(cliProfile, { runCli: async () => [line({ type: 'turn.started' }), notice, answer, line({ type: 'turn.completed' })].join('\n') });
  await expect(extractRecord(input, bad)).rejects.toThrow('Provider extraction failed');
});

it('rejects reported CLI tool activity and oversized CLI output', async () => {
  const tool = createProviderAdapter(cliProfile, { runCli: async () => JSON.stringify({ type: 'item.completed', item: { type: 'command_execution' } }) });
  await expect(extractRecord(input, tool)).rejects.toThrow('Provider extraction failed');
  const huge = createProviderAdapter({ ...cliProfile, maxResponseBytes: 256 }, { runCli: async () => 'x'.repeat(257) });
  await expect(extractRecord(input, huge)).rejects.toThrow('Provider extraction failed');
});

it('classifies only safe compatibility, network and sandbox categories', () => {
  expect(cliFailureCode('Code Mode is unavailable because code-mode host is disabled')).toBe('cli_incompatible');
  expect(cliFailureCode('error sending request')).toBe('network_unavailable');
  expect(cliFailureCode('Operation not permitted')).toBe('sandbox_blocked');
  expect(cliFailureCode('private unknown error')).toBeUndefined();
});

it('runs a local fixture process with stdin and bounded stdout/stderr, without a shell', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cli-runner-test-'));
  const executable = join(directory, 'fixture');
  try {
    await writeFile(executable, '#!' + process.execPath + '\nlet data="";process.stdin.on("data",c=>data+=c);process.stdin.on("end",()=>process.stdout.write(data));');
    await chmod(executable, 0o700);
    const invocation = { executable, args: [], input: 'safe input', cwd: directory, env: {}, signal: options.signal, maxBytes: 256 };
    expect(await runCli(invocation)).toBe('safe input');
    await expect(runCli({ ...invocation, input: 'x'.repeat(300) })).rejects.toThrow('budget');
    await writeFile(executable, '#!' + process.execPath + '\nsetInterval(()=>{},1000);');
    await expect(runCli({ ...invocation, signal: AbortSignal.timeout(20) })).rejects.toThrow('timed out');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it.each(['openai','anthropic','gemini'] as const)('uses the %s CLI default model without removing execution restrictions',async provider=>{
 const adapter=createProviderAdapter({...cliProfile,provider,model:'default'},{runCli:async invocation=>{
  expect(invocation.args).not.toContain('--model');
  if(provider==='openai'){expect(invocation.args).toContain('read-only');expect(invocation.args).toContain('--ignore-user-config');return JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(facts)}})+'\n'+JSON.stringify({type:'turn.completed'});}
  if(provider==='anthropic'){expect(invocation.args).toContain('--restricted');return JSON.stringify({result:JSON.stringify(facts),is_error:false});}
  expect(invocation.args).toContain('--sandbox');expect(invocation.args).toContain('--policy');return JSON.stringify({response:JSON.stringify(facts),stats:{tools:{totalCalls:0}}});
 }});expect((await extractRecord(input,adapter)).data.price).toBe(40);
});
