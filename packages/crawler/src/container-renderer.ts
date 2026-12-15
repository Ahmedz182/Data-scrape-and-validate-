import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { z } from 'zod';
import { createPlaywrightRenderer } from './playwright.js';
import type { GuardedTransport } from './http.js';
const exec = promisify(execFile);
export const CONTAINER_SECCOMP_SHA256 =
  'd72b32818fd5d2bcdc69eba920dce0c5a94ff8d4a20364cf40b3453e2e7f55ce';
export const containerRuntimeSchema = z.strictObject({
  formatVersion: z.literal(1),
  playwright: z.literal('1.58.2'),
  imageId: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  browserPath: z
    .string()
    .regex(/^\/ms-playwright\/chromium-[0-9]+\/chrome-linux(?:64)?\/chrome$/),
  browserSha256: z.string().regex(/^[a-f0-9]{64}$/),
  seccompSha256: z.literal(CONTAINER_SECCOMP_SHA256),
  verified: z.literal(true)
});
export type ContainerRuntime = z.infer<typeof containerRuntimeSchema>;
export function runtimeIdentity(input: ContainerRuntime) {
  const c = containerRuntimeSchema.parse(input);
  return createHash('sha256').update(JSON.stringify(c)).digest('hex');
}
export function dockerEnvironment() {
  const names = [
    'PATH',
    'HOME',
    'USER',
    'TMPDIR',
    'DOCKER_CONTEXT',
    'DOCKER_HOST',
    'DOCKER_CONFIG'
  ];
  return Object.fromEntries(
    names.flatMap((name) =>
      process.env[name] === undefined ? [] : [[name, process.env[name]!]]
    )
  );
}
export function containerArguments(
  config: ContainerRuntime,
  name: string,
  profile: string,
  entrypoint = 'node'
) {
  containerRuntimeSchema.parse(config);
  if (!/^scraper-renderer-[a-f0-9-]{36}$/.test(name) || !isAbsolute(profile))
    throw new Error('Invalid container invocation');
  return [
    'run',
    '--rm',
    '--pull=never',
    '--init',
    '--interactive',
    '--name',
    name,
    '--network=none',
    '--read-only',
    '--user=1000:1000',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--security-opt=seccomp=' + profile,
    '--memory=1g',
    '--cpus=1',
    '--pids-limit=256',
    '--shm-size=256m',
    '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=512m,mode=1777',
    '--tmpfs=/home/pwuser:rw,noexec,nosuid,nodev,size=32m,uid=1000,gid=1000,mode=700',
    '--env=HOME=/home/pwuser',
    '--entrypoint=' + entrypoint,
    config.imageId
  ];
}
// Runs inside the networkless container before Chromium. No host directories or credentials are mounted.
export function browserEntrypoint(config: ContainerRuntime) {
  containerRuntimeSchema.parse(config);
  return `const fs=require('node:fs'),os=require('node:os'),crypto=require('node:crypto'),cp=require('node:child_process');
const status=fs.readFileSync('/proc/self/status','utf8');
if(process.platform!=='linux'||process.getuid()!==1000||!/^NoNewPrivs:\\s+1$/m.test(status)||!/^CapEff:\\s+0+$/m.test(status)||Object.keys(os.networkInterfaces()).some(key=>key!=='lo'))throw new Error('Container isolation check failed');
const binary=${JSON.stringify(config.browserPath)},expected=${JSON.stringify(config.browserSha256)};
function fileDigest(path){const fd=fs.openSync(path,'r'),block=Buffer.allocUnsafe(1048576),hash=crypto.createHash('sha256');try{for(let n;(n=fs.readSync(fd,block,0,block.length,null))>0;)hash.update(block.subarray(0,n));return hash.digest('hex');}finally{fs.closeSync(fd);}}
if(fileDigest(binary)!==expected)throw new Error('Browser checksum mismatch');
const args=process.argv.slice(1).map(value=>value.startsWith('--user-data-dir=')?'--user-data-dir=/tmp/chromium-profile':value);
if(args.some(value=>value==='--no-sandbox'||value==='--disable-setuid-sandbox'||value==='--disable-seccomp-filter-sandbox'))throw new Error('Unsafe browser launch');
const child=cp.spawn(binary,args,{stdio:['ignore',2,2,0,1]});setTimeout(()=>{child.kill('SIGKILL');process.exit(1)},60000).unref();child.on('error',()=>process.exit(1));child.on('exit',(code)=>process.exit(code??1));for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal));`;
}
export interface ContainerDependencies {
  exec?: typeof exec;
  readFile?: typeof readFile;
}
export async function createContainerLauncher(
  config: ContainerRuntime,
  docker: string,
  profilePath: string,
  signal: AbortSignal,
  dependencies: ContainerDependencies = {}
) {
  containerRuntimeSchema.parse(config);
  if (!isAbsolute(docker) || /[\x00-\x1f]/.test(docker))
    throw new Error('Absolute Docker CLI path required');
  signal.throwIfAborted();
  const profile = await (dependencies.readFile ?? readFile)(profilePath);
  if (
    createHash('sha256').update(profile).digest('hex') !==
    CONTAINER_SECCOMP_SHA256
  )
    throw new Error('Container security profile changed');
  const command = dependencies.exec ?? exec;
  const inspected = await command(
    docker,
    ['image', 'inspect', config.imageId, '--format', '{{.Id}}'],
    { env: dockerEnvironment(), timeout: 10000, maxBuffer: 32768, signal }
  );
  if (String(inspected.stdout).trim() !== config.imageId)
    throw new Error('Pinned renderer image missing');
  const directory = await mkdtemp(join(tmpdir(), 'scraper-renderer-')),
    name = 'scraper-renderer-' + randomUUID(),
    path = join(directory, 'launch.cjs');
  // Copy only the pinned syscall policy. The container receives no filesystem mounts.
  const profileCopy = join(directory, 'seccomp.json');
  await writeFile(profileCopy, profile, { mode: 0o600 });
  const args = [
    ...containerArguments(config, name, profileCopy),
    '-e',
    browserEntrypoint(config),
    '--'
  ];
  const source = `#!${process.execPath}\nconst{spawn}=require('node:child_process'),net=require('node:net');
const child=spawn(${JSON.stringify(docker)},${JSON.stringify(args)}.concat(process.argv.slice(2)),{stdio:['pipe','pipe','pipe'],env:${JSON.stringify(dockerEnvironment())}});
const input=new net.Socket({fd:3,readable:true,writable:false}),output=new net.Socket({fd:4,readable:false,writable:true});
for(const stream of [input,output,child.stdin,child.stdout,child.stderr])stream.on('error',()=>{});
let incoming=0,outgoing=0,errors=0;const maxProtocol=64*1024*1024;
const stop=()=>{input.destroy();output.destroy();child.kill('SIGTERM');process.exitCode=1;};
input.on('data',chunk=>{incoming+=chunk.length;if(incoming>maxProtocol)stop();});child.stdout.on('data',chunk=>{outgoing+=chunk.length;if(outgoing>maxProtocol)stop();});child.stderr.on('data',chunk=>{errors+=chunk.length;if(errors<=131072)process.stderr.write(chunk);});
input.pipe(child.stdin);child.stdout.pipe(output);
child.on('error',()=>process.exit(1));child.on('close',code=>{input.destroy();const status=code??1;output.end(()=>process.exit(status));setTimeout(()=>process.exit(status),1000).unref();});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal));\n`;
  try {
    await writeFile(path, source, { mode: 0o700, flag: 'wx' });
    await chmod(path, 0o700);
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  let removed = false;
  let cleaned = false;
  let closing: Promise<void> | undefined;
  return {
    name,
    path,
    async close() {
      if (removed && cleaned) return;
      if (closing) return closing;
      closing = (async () => {
        try {
          await command(docker, ['rm', '--force', name], {
            env: dockerEnvironment(),
            timeout: 5000,
            maxBuffer: 32768
          });
          removed = true;
        } catch {
          /* A retry remains possible if launch and cancellation raced. */
        } finally {
          if (!cleaned) {
            await rm(directory, { recursive: true, force: true });
            cleaned = true;
          }
          closing = undefined;
        }
      })();
      return closing;
    }
  };
}
export function createContainerRenderer(
  transport: GuardedTransport,
  config: ContainerRuntime,
  docker: string,
  profilePath: string
) {
  containerRuntimeSchema.parse(config);
  return createPlaywrightRenderer(transport, undefined, (signal) =>
    createContainerLauncher(config, docker, profilePath, signal)
  );
}
