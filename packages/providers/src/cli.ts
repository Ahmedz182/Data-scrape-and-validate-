import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExtractionAdapter } from '../../extraction/src/index.js';
import type { ProviderProfile } from './profile.js';
import { extractionPrompt, parseFactResponse } from './protocol.js';

export interface CliInvocation {
  executable: string; args: string[]; input: string; cwd: string;
  env: Record<string, string>; signal: AbortSignal; maxBytes: number;
}
export type CliRunner = (invocation: CliInvocation) => Promise<string>;
export type CliFailureCode = 'cli_incompatible' | 'network_unavailable' | 'sandbox_blocked';
export function cliFailureCode(text: string): CliFailureCode | undefined {
  if (/code.mode.{0,80}(unavailable|disabled)|unexpected argument|unrecognized (option|argument|feature)|unknown (option|feature)/i.test(text)) return 'cli_incompatible';
  if (/operation not permitted|permission denied|sandbox.{0,60}(failed|denied)/i.test(text)) return 'sandbox_blocked';
  if (/ENOTFOUND|ECONN|could not resolve|error sending request|failed to connect|network.{0,40}(error|fail)|connection (refused|reset)/i.test(text)) return 'network_unavailable';
  return undefined;
}
function failure(message: string, code?: CliFailureCode) { return Object.assign(new Error(message), code ? { code } : {}); }

export function cliEnvironment(environment: Record<string, string | undefined>) {
  const env: Record<string, string> = {};
  for (const key of ['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', 'SYSTEMROOT', 'APPDATA', 'LOCALAPPDATA', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'GEMINI_CLI_HOME']) {
    if (environment[key]) env[key] = environment[key]!;
  }
  env.CI = '1'; env.NO_COLOR = '1';
  return env;
}

export const runCli: CliRunner = invocation => new Promise((resolve, reject) => {
  invocation.signal.throwIfAborted();
  const grouped = process.platform !== 'win32';
  const child = spawn(invocation.executable, invocation.args, {
    cwd: invocation.cwd, env: invocation.env, shell: false, detached: grouped, stdio: ['pipe', 'pipe', 'pipe']
  });
  const output: Buffer[] = [];
  let bytes = 0;
  let failure: string | undefined;
  let reason: CliFailureCode | undefined;
  const stop = () => {
    try { if (grouped && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* Already exited. */ }
  };
  const abort = () => { failure = 'CLI request cancelled or timed out'; stop(); };
  invocation.signal.addEventListener('abort', abort, { once: true });
  if (invocation.signal.aborted) abort();
  child.stdout.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > invocation.maxBytes) { failure = 'CLI output byte budget exceeded'; stop(); }
    else output.push(chunk);
  });
  // Count stderr without retaining potentially sensitive diagnostics.
  child.stderr.on('data', (chunk: Buffer) => {
    reason = cliFailureCode(chunk.toString('utf8')) ?? reason;
    bytes += chunk.length;
    if (bytes > invocation.maxBytes) { failure = 'CLI output byte budget exceeded'; stop(); }
  });
  child.on('error', () => { failure = 'CLI executable could not be started'; });
  child.stdin.on('error', () => { failure ??= 'CLI input failed'; stop(); });
  child.on('close', code => {
    invocation.signal.removeEventListener('abort', abort);
    if (failure || code !== 0) reject(Object.assign(new Error(failure ?? 'CLI request failed'), reason ? { code: reason } : {}));
    else resolve(Buffer.concat(output).toString('utf8'));
  });
  child.stdin.end(invocation.input);
});

export function cliAdapter(profile: Extract<ProviderProfile, { kind: 'cli' }>, id: string,
  environment: Record<string, string | undefined>, runner: CliRunner): ExtractionAdapter {
  return { id, async extract(request, options) {
    const input = extractionPrompt(request);
    if (Buffer.byteLength(input) > profile.maxInputBytes) throw new Error('CLI input byte budget exceeded');
    const directory = await mkdtemp(join(tmpdir(), 'extraction-cli-'));
    try {
      const env = cliEnvironment(environment);
      const modelArgs=profile.model==='default'?[]:['--model',profile.model];
      let args: string[];
      if (profile.provider === 'openai') {
        args = ['exec', '--ignore-user-config', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only',
          '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'code_mode_host', '--disable', 'multi_agent',
          '--disable', 'apps', '--disable', 'plugins', '-c', 'web_search="disabled"', '-c', 'mcp_servers={}',
          ...modelArgs, '--json', '-'];
      } else if (profile.provider === 'anthropic') {
        args = ['--restricted', '--print', '--output-format', 'json', ...modelArgs,
          '--tools', '', '--disallowedTools', 'mcp__*', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
          '--settings', '{"disableAllHooks":true}', '--no-session-persistence', '--max-turns', '1'];
      } else {
        const policy = join(directory, 'deny-tools.toml');
        await writeFile(policy, '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n\n[[rule]]\ntoolName = "*"\nmcpName = "*"\ndecision = "deny"\npriority = 999\n', { mode: 0o600 });
        args = ['--sandbox', '--policy', policy, ...modelArgs, '--output-format', 'json',
          '--prompt', 'Extract candidate facts from the JSON supplied on stdin. Return only the requested JSON. Do not use tools.'];
      }
      const stdout = await runner({ executable: profile.executable, args, input, cwd: directory, env,
        signal: options.signal, maxBytes: profile.maxResponseBytes });
      if (Buffer.byteLength(stdout) > profile.maxResponseBytes) throw new Error('CLI output byte budget exceeded');
      let text: string;
      if (profile.provider === 'openai') {
        const events = stdout.trim().split('\n').map(line => JSON.parse(line));
        // Codex reports features we disabled (e.g. code mode) as an error item before the turn starts; that is a notice, not a failure.
        const started = events.findIndex(event => event.type === 'turn.started');
        const notice = (event: { type?: string; item?: { type?: string } }, index: number) => index < started && event.type === 'item.completed' && event.item?.type === 'error';
        if (!events.some(event => event.type === 'turn.completed') || events.some((event, index) => !notice(event, index) && (
          ['error', 'turn.failed'].includes(event.type) || (event.item && !['agent_message', 'reasoning'].includes(event.item.type))))) throw failure('CLI failed or attempted tool execution', cliFailureCode(stdout));
        text = events.filter(event => event.type === 'item.completed' && event.item?.type === 'agent_message').at(-1)?.item.text;
      } else {
        const response = JSON.parse(stdout);
        if (response.error || response.is_error || response.stats?.tools?.totalCalls > 0 || response.permission_denials?.length) throw new Error('CLI failed or attempted tool execution');
        text = profile.provider === 'anthropic' ? (response.structured_output ? JSON.stringify(response.structured_output) : response.result) : response.response;
      }
      if (typeof text !== 'string') throw new Error('CLI returned no final text');
      return parseFactResponse(text);
    } finally { await rm(directory, { recursive: true, force: true }); }
  } };
}
