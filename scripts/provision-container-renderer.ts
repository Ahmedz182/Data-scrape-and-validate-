import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';
import {
  createContainerRenderer,
  containerRuntimeSchema,
  CONTAINER_SECCOMP_SHA256,
  dockerEnvironment
} from '../packages/crawler/src/container-renderer.js';
const exec = promisify(execFile),
  image = 'mcr.microsoft.com/playwright:v1.58.2-noble';
const paths = [
  process.env.DOCKER_EXECUTABLE,
  '/Applications/Docker.app/Contents/Resources/bin/docker',
  '/usr/local/bin/docker',
  '/usr/bin/docker'
].filter((p): p is string => !!p);
let docker = '';
for (const path of paths)
  try {
    await access(path, constants.X_OK);
    docker = path;
    break;
  } catch {
    /* Try the next installed CLI. */
  }
if (!docker)
  throw new Error(
    'Install and start Docker before provisioning the isolated renderer'
  );
await exec(docker, ['info', '--format', '{{.OSType}}'], {
  env: dockerEnvironment(),
  timeout: 15000,
  maxBuffer: 32768
}).then((result) => {
  if (result.stdout.trim() !== 'linux')
    throw new Error('Linux container runtime required');
});
console.log('Pulling the version-matched official Playwright browser image…');
await exec(docker, ['pull', '--quiet', image], {
  env: dockerEnvironment(),
  timeout: 600000,
  maxBuffer: 2000000
});
const inspection = JSON.parse(
  (
    await exec(docker, ['image', 'inspect', image], {
      env: dockerEnvironment(),
      timeout: 10000,
      maxBuffer: 1000000
    })
  ).stdout
)[0];
if (
  !inspection.RepoDigests?.some((value: string) =>
    /^mcr\.microsoft\.com\/playwright@sha256:[a-f0-9]{64}$/.test(value)
  )
)
  throw new Error('Official image digest unavailable');
console.log('Image resolved. Verifying the Chromium executable…');
const probe = `const fs=require('node:fs'),crypto=require('node:crypto');function fileDigest(path){const fd=fs.openSync(path,'r'),block=Buffer.allocUnsafe(1048576),hash=crypto.createHash('sha256');try{for(let n;(n=fs.readSync(fd,block,0,block.length,null))>0;)hash.update(block.subarray(0,n));return hash.digest('hex');}finally{fs.closeSync(fd);}}const folder=fs.readdirSync('/ms-playwright').filter(n=>/^chromium-[0-9]+$/.test(n));const candidates=folder.flatMap(n=>['chrome-linux','chrome-linux64'].map(d=>'/ms-playwright/'+n+'/'+d+'/chrome')).filter(p=>fs.existsSync(p));if(candidates.length!==1)throw new Error('Expected one Chromium binary');console.log(JSON.stringify({path:candidates[0],sha256:fileDigest(candidates[0])}));`;
const result = await exec(
  docker,
  [
    'run',
    '--rm',
    '--pull=never',
    '--network=none',
    '--read-only',
    '--user=1000:1000',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--memory=1g',
    '--cpus=1',
    '--pids-limit=64',
    '--entrypoint=node',
    inspection.Id,
    '-e',
    probe
  ],
  { env: dockerEnvironment(), timeout: 30000, maxBuffer: 32768 }
);
const binary = JSON.parse(result.stdout);
const config = containerRuntimeSchema.parse({
  formatVersion: 1,
  playwright: '1.58.2',
  imageId: inspection.Id,
  browserPath: binary.path,
  browserSha256: binary.sha256,
  seccompSha256: CONTAINER_SECCOMP_SHA256,
  verified: true
});
const renderer = createContainerRenderer(
  async (url) => {
    if (url !== 'https://renderer-fixture.invalid/')
      throw new Error('Unexpected fixture request');
    return new Response(
      '<div id="root"></div><script>document.querySelector("#root").textContent="Isolated renderer ready"</script>',
      { headers: { 'content-type': 'text/html' } }
    );
  },
  config,
  docker,
  resolve('packages/crawler/container/seccomp.json')
);
console.log('Running the protected JavaScript self-check…');
const rendered = await renderer.render('https://renderer-fixture.invalid/', {
  signal: AbortSignal.timeout(45000),
  maxBytes: 200000,
  allowedOrigins: ['https://renderer-fixture.invalid']
});
if (!rendered.html.includes('Isolated renderer ready</div>'))
  throw new Error('Isolated JavaScript fixture failed');
const directory = resolve(process.env.SCRAPER_DATA_DIRECTORY??'data/settings');
await mkdir(directory, { recursive: true, mode: 0o700 });
const temp = resolve(directory, '.browser-runtime-' + randomUUID() + '.tmp');
try {
  await writeFile(temp, JSON.stringify(config, null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx'
  });
  await rename(temp, resolve(directory, 'browser-runtime.json'));
} finally {
  await rm(temp, { force: true });
}
console.log(
  'Isolated renderer verified. Restart the local app to make JavaScript collection available.'
);
