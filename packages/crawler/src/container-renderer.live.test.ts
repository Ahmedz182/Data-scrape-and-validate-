import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import {
  createContainerRenderer,
  containerRuntimeSchema,
  containerArguments,
  dockerEnvironment
} from './container-renderer.js';
const enabled = process.env.RUN_CONTAINER_BROWSER_TESTS === '1',
  exec = promisify(execFile);
// Explicit opt-in only: this suite requires a provisioned Linux image. Fixture tests do not prove these properties.
it.skipIf(!enabled)(
  'renders JavaScript inside the pinned networkless container and mediates all page requests',
  async () => {
    const config = containerRuntimeSchema.parse(
        JSON.parse(
          await readFile(resolve('data/settings/browser-runtime.json'), 'utf8')
        )
      ),
      requests: string[] = [];
    const docker =
      process.env.DOCKER_EXECUTABLE ??
      (process.platform === 'darwin'
        ? '/Applications/Docker.app/Contents/Resources/bin/docker'
        : '/usr/bin/docker');
    const renderer = createContainerRenderer(
      async (url, init) => {
        requests.push(url);
        expect(init.method).toBe('GET');
        if (url.endsWith('/app.js'))
          return new Response(
            `document.querySelector('#root').textContent='Container-rendered camp';fetch('https://outside.invalid/secret').catch(()=>{});fetch('http://127.0.0.1/private').catch(()=>{});fetch('/write',{method:'POST',body:'x'}).catch(()=>{});new WebSocket('wss://outside.invalid/socket');`,
            { headers: { 'content-type': 'text/javascript' } }
          );
        return new Response(
          '<div id="root"></div><script src="/app.js"></script>',
          { headers: { 'content-type': 'text/html' } }
        );
      },
      config,
      docker,
      resolve('packages/crawler/container/seccomp.json')
    );
    const result = await renderer.render('https://fixture.invalid/', {
      signal: AbortSignal.timeout(45000),
      maxBytes: 200000,
      allowedOrigins: ['https://fixture.invalid']
    });
    expect(result.html).toContain('Container-rendered camp</div>');
    expect(requests.sort()).toEqual([
      'https://fixture.invalid/',
      'https://fixture.invalid/app.js'
    ]);
  },
  60000
);
it.skipIf(!enabled)(
  'denies direct container egress at the operating-system boundary',
  async () => {
    const config = containerRuntimeSchema.parse(
        JSON.parse(
          await readFile(resolve('data/settings/browser-runtime.json'), 'utf8')
        )
      ),
      docker =
        process.env.DOCKER_EXECUTABLE ??
        (process.platform === 'darwin'
          ? '/Applications/Docker.app/Contents/Resources/bin/docker'
          : '/usr/bin/docker');
    const name = 'scraper-renderer-' + randomUUID();
    const probe = `const net=require('node:net'),os=require('node:os');if(Object.keys(os.networkInterfaces()).some(key=>key!=='lo'))process.exit(4);const socket=net.connect({host:'1.1.1.1',port:443});socket.setTimeout(2000);socket.on('connect',()=>process.exit(2));socket.on('error',error=>{if(!['ENETUNREACH','EHOSTUNREACH','ENETDOWN','EACCES'].includes(error.code))process.exit(5);console.log('egress blocked');process.exit(0)});socket.on('timeout',()=>{socket.destroy();process.exit(3)});`;
    try {
      const result = await exec(
        docker,
        [
          ...containerArguments(
            config,
            name,
            resolve('packages/crawler/container/seccomp.json')
          ),
          '-e',
          probe
        ],
        { env: dockerEnvironment(), timeout: 10000, maxBuffer: 32768 }
      );
      expect(result.stdout).toContain('egress blocked');
    } finally {
      await exec(docker, ['rm', '--force', name], {
        env: dockerEnvironment(),
        timeout: 5000,
        maxBuffer: 32768
      }).catch(() => {});
    }
  },
  15000
);
