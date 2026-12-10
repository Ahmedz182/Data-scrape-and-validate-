import { Script } from 'node:vm';
import { mkdtemp, readFile, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import {
  containerArguments,
  browserEntrypoint,
  containerRuntimeSchema,
  CONTAINER_SECCOMP_SHA256,
  createContainerLauncher,
  dockerEnvironment,
  runtimeIdentity
} from './container-renderer.js';
import type {
  ContainerDependencies,
  ContainerRuntime
} from './container-renderer.js';
const config: ContainerRuntime = {
  formatVersion: 1,
  playwright: '1.58.2',
  imageId: 'sha256:' + 'a'.repeat(64),
  browserPath: '/ms-playwright/chromium-1208/chrome-linux64/chrome',
  browserSha256: 'b'.repeat(64),
  seccompSha256: CONTAINER_SECCOMP_SHA256,
  verified: true
};
const profile = resolve('packages/crawler/container/seccomp.json');
it('requires immutable runtime identities and keeps the container offline, unprivileged and separate from host files', () => {
  expect(() =>
    containerRuntimeSchema.parse({
      ...config,
      imageId: 'mcr.microsoft.com/playwright:latest'
    })
  ).toThrow();
  expect(() =>
    containerRuntimeSchema.parse({ ...config, browserPath: '/bin/sh' })
  ).toThrow();
  expect(() =>
    containerRuntimeSchema.parse({ ...config, verified: false })
  ).toThrow();
  expect(() => new Script(browserEntrypoint(config))).not.toThrow();
  const args = containerArguments(
    config,
    'scraper-renderer-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    profile
  );
  for (const flag of [
    '--network=none',
    '--read-only',
    '--user=1000:1000',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--pull=never'
  ])
    expect(args).toContain(flag);
  expect(
    args.some((value) =>
      /^(--privileged|--volume|--mount|--publish|--ipc=host|--network=host|--cap-add)/.test(
        value
      )
    )
  ).toBe(false);
  expect(
    args
      .filter((value) => value.startsWith('--tmpfs='))
      .every(
        (value) =>
          value.includes('noexec') &&
          value.includes('nosuid') &&
          value.includes('nodev')
      )
  ).toBe(true);
  expect(runtimeIdentity(config)).not.toBe(
    runtimeIdentity({ ...config, imageId: 'sha256:' + 'c'.repeat(64) })
  );
  expect(browserEntrypoint(config)).toContain('Browser checksum mismatch');
  expect(browserEntrypoint(config)).toContain(
    'Container isolation check failed'
  );
});
it('does not pass provider, git or cloud secrets into Docker CLI environment', () => {
  const old = process.env.TEST_PROVIDER_SECRET;
  process.env.TEST_PROVIDER_SECRET = 'not-forwarded';
  try {
    expect(dockerEnvironment()).not.toHaveProperty('TEST_PROVIDER_SECRET');
    expect(dockerEnvironment()).not.toHaveProperty('git_token');
  } finally {
    if (old === undefined) delete process.env.TEST_PROVIDER_SECRET;
    else process.env.TEST_PROVIDER_SECRET = old;
  }
});
it('fails before launch when the security profile is changed or the image is missing', async () => {
  const command = vi.fn(async () => ({
    stdout: config.imageId + '\n',
    stderr: ''
  }));
  const deps = {
    exec: command as unknown as NonNullable<ContainerDependencies['exec']>,
    readFile: vi.fn(async () => Buffer.from('{}')) as unknown as typeof readFile
  };
  await expect(
    createContainerLauncher(
      config,
      '/usr/bin/docker',
      profile,
      new AbortController().signal,
      deps
    )
  ).rejects.toThrow('security profile changed');
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue({ stdout: 'sha256:' + 'd'.repeat(64), stderr: '' });
  await expect(
    createContainerLauncher(
      config,
      '/usr/bin/docker',
      profile,
      new AbortController().signal,
      { exec: command as unknown as NonNullable<ContainerDependencies['exec']> }
    )
  ).rejects.toThrow('Pinned renderer image missing');
});
it('bridges the Chromium protocol pipes and removes only its own temporary runtime', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'renderer-pipe-test-'));
  let child: ReturnType<typeof spawn> | undefined;
  const command = vi.fn(async () => ({
    stdout: config.imageId + '\n',
    stderr: ''
  }));
  let launcher: Awaited<ReturnType<typeof createContainerLauncher>> | undefined;
  try {
    const fake = join(dir, 'docker');
    await writeFile(
      fake,
      `#!${process.execPath}\nprocess.stdin.on('data',data=>{process.stdout.write('echo:'+data);process.exitCode=0;});process.stdin.on('end',()=>process.exit());\n`,
      { mode: 0o700 }
    );
    launcher = await createContainerLauncher(
      config,
      fake,
      profile,
      new AbortController().signal,
      { exec: command as unknown as NonNullable<ContainerDependencies['exec']> }
    );
    const source = await readFile(launcher.path, 'utf8');
    expect(source).not.toContain('TEST_PROVIDER_SECRET');
    child = spawn(launcher.path, [], {
      stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe']
    });
    const input = child.stdio[3] as NodeJS.WritableStream,
      output = child.stdio[4] as NodeJS.ReadableStream;
    const echoed = new Promise<string>((resolve, reject) => {
      let text = '';
      const timeout = setTimeout(
        () => reject(new Error('Protocol pipe timed out')),
        5000
      );
      output.on('data', (data) => {
        text += String(data);
        if (text.includes('echo:ping')) {
          clearTimeout(timeout);
          resolve(text);
        }
      });
      child!.once('error', reject);
    });
    input.write('ping');
    expect(await echoed).toContain('echo:ping');
    child.kill('SIGTERM');
    await launcher.close();
    await launcher.close();
    expect(
      command.mock.calls.filter(
        (call) =>
          (call as unknown[])[1] instanceof Array &&
          ((call as unknown[])[1] as string[])[0] === 'rm'
      )
    ).toHaveLength(1);
    await expect(access(launcher.path)).rejects.toThrow();
  } finally {
    child?.kill('SIGKILL');
    await launcher?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('can retry container cleanup when an early removal raced with startup', async () => {
  let removes = 0;
  const command = vi.fn(async (_file: string, args: string[]) => {
    if (args[0] === 'rm') {
      if (++removes === 1) throw new Error('not yet created');
    }
    return { stdout: config.imageId + '\n', stderr: '' };
  });
  const launcher = await createContainerLauncher(
    config,
    '/usr/bin/docker',
    profile,
    new AbortController().signal,
    { exec: command as unknown as NonNullable<ContainerDependencies['exec']> }
  );
  await launcher.close();
  await launcher.close();
  expect(removes).toBe(2);
  await expect(access(launcher.path)).rejects.toThrow();
});
