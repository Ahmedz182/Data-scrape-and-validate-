import { createPlaywrightRenderer } from './playwright.js';
import { randomUUID } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import {
  createContainerRenderer,
  createContainerLauncher,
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

async function liveRuntime() {
  const config = containerRuntimeSchema.parse(
    JSON.parse(
      await readFile(resolve('data/settings/browser-runtime.json'), 'utf8')
    )
  );
  const docker =
    process.env.DOCKER_EXECUTABLE ??
    (process.platform === 'darwin'
      ? '/Applications/Docker.app/Contents/Resources/bin/docker'
      : '/usr/bin/docker');
  return {
    config,
    docker,
    profile: resolve('packages/crawler/container/seccomp.json')
  };
}
it.skipIf(!enabled)(
  'enforces unprivileged execution, read-only storage, filtered syscalls and credential separation inside the live container',
  async () => {
    const { config, docker, profile } = await liveRuntime(),
      name = 'scraper-renderer-' + randomUUID();
    const probe = String.raw`const fs=require('node:fs'),os=require('node:os');const status=fs.readFileSync('/proc/self/status','utf8');const mounts=fs.readFileSync('/proc/mounts','utf8').trim().split('\n').map(line=>line.split(' '));const flags=path=>(mounts.find(row=>row[1]===path)?.[3]||'').split(',');let rootWriteBlocked=false;try{fs.writeFileSync('/scraper-readonly-probe','x',{flag:'wx'});}catch(error){rootWriteBlocked=['EROFS','EACCES'].includes(error.code);}fs.writeFileSync('/tmp/scraper-writable-probe','x',{flag:'wx'});console.log(JSON.stringify({uid:process.getuid(),noNewPrivileges:/^NoNewPrivs:\s+1$/m.test(status),zeroCapabilities:/^CapEff:\s+0+$/m.test(status),seccompFilter:/^Seccomp:\s+2$/m.test(status),loopbackOnly:Object.keys(os.networkInterfaces()).every(key=>key==='lo'),rootReadOnly:flags('/').includes('ro'),rootWriteBlocked,tmpWritable:fs.readFileSync('/tmp/scraper-writable-probe','utf8')==='x',tmpNoExec:flags('/tmp').includes('noexec'),tmpNoSuid:flags('/tmp').includes('nosuid'),tmpNoDev:flags('/tmp').includes('nodev'),dockerSocketAbsent:!fs.existsSync('/var/run/docker.sock'),hostSecretAbsent:!process.env.SCRAPER_TEST_HOST_SECRET}));`;
    try {
      const result = await exec(
        docker,
        [...containerArguments(config, name, profile), '-e', probe],
        {
          env: {
            ...dockerEnvironment(),
            SCRAPER_TEST_HOST_SECRET: 'fixture-' + randomUUID()
          },
          timeout: 15000,
          maxBuffer: 32768
        }
      );
      expect(JSON.parse(result.stdout)).toEqual({
        uid: 1000,
        noNewPrivileges: true,
        zeroCapabilities: true,
        seccompFilter: true,
        loopbackOnly: true,
        rootReadOnly: true,
        rootWriteBlocked: true,
        tmpWritable: true,
        tmpNoExec: true,
        tmpNoSuid: true,
        tmpNoDev: true,
        dockerSocketAbsent: true,
        hostSecretAbsent: true
      });
    } finally {
      await exec(docker, ['rm', '--force', name], {
        env: dockerEnvironment(),
        timeout: 5000,
        maxBuffer: 32768
      }).catch(() => {});
    }
  },
  20000
);
it.skipIf(!enabled)(
  'cancels an in-flight live browser request and removes only its own operation container',
  async () => {
    const { config, docker, profile } = await liveRuntime();
    const controller = new AbortController(),
      signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]);
    let launcher:
      Awaited<ReturnType<typeof createContainerLauncher>> | undefined;
    let reached!: () => void;
    const pageReached = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const renderer = createPlaywrightRenderer(
      async (_url, request) => {
        const requestSignal = request.signal;
        if (!requestSignal)
          throw new Error('Missing request cancellation signal');
        reached();
        return new Promise<Response>((_resolve, reject) => {
          const abort = () => reject(requestSignal.reason);
          if (requestSignal.aborted) abort();
          else requestSignal.addEventListener('abort', abort, { once: true });
        });
      },
      undefined,
      async (launchSignal) => {
        launcher = await createContainerLauncher(
          config,
          docker,
          profile,
          launchSignal
        );
        return launcher;
      }
    );
    const outcome = renderer
      .render('https://fixture.invalid/cancel', {
        signal,
        maxBytes: 200000,
        allowedOrigins: ['https://fixture.invalid']
      })
      .then(
        (value) => ({ value, error: null }),
        (error) => ({ value: null, error })
      );
    try {
      await Promise.race([
        pageReached,
        outcome.then((result) => {
          throw (
            result.error ?? new Error('Rendering completed before cancellation')
          );
        })
      ]);
      expect(launcher?.name).toMatch(/^scraper-renderer-/);
      controller.abort(new Error('Fixture cancellation'));
      const result = await outcome;
      expect(result.error).toBeTruthy();
      expect(result.value).toBeNull();
      let inspectionError: unknown;
      try {
        await exec(docker, ['container', 'inspect', launcher!.name], {
          env: dockerEnvironment(),
          timeout: 5000,
          maxBuffer: 32768
        });
      } catch (error) {
        inspectionError = error;
      }
      expect(String((inspectionError as { stderr?: string })?.stderr)).toMatch(
        /No such (object|container)/i
      );
    } finally {
      controller.abort();
      await outcome;
      await launcher?.close();
    }
  },
  60000
);

it.skipIf(!enabled)(
  'reports Chromium namespace and seccomp sandboxing enabled inside the protected container',
  async () => {
    const { config, docker, profile } = await liveRuntime();
    const controller = new AbortController(),
      signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]);
    const launcher = await createContainerLauncher(
      config,
      docker,
      profile,
      signal
    );
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      browser = await chromium.launch({
        headless: true,
        chromiumSandbox: true,
        executablePath: launcher.path,
        timeout: 30000
      });
      const page = await browser.newPage();
      await page.goto('chrome://sandbox');
      const status = await page.locator('body').innerText();
      expect(status).toMatch(/PID namespaces\s+Yes/);
      expect(status).toMatch(/Network namespaces\s+Yes/);
      expect(status).toMatch(/Seccomp-BPF sandbox\s+Yes/);
      await mkdir('data/settings', { recursive: true });
      await page.screenshot({
        path: 'data/settings/qa-container-sandbox.png',
        fullPage: true
      });
      await page.goto('chrome://version');
      const version = await page.locator('body').innerText();
      expect(version).not.toContain('--no-sandbox');
      expect(version).not.toContain('--disable-setuid-sandbox');
    } finally {
      controller.abort();
      await browser?.close().catch(() => {});
      await launcher.close();
    }
  },
  60000
);
