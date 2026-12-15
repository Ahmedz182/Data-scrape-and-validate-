import{createDocumentRuntime,documentConfigSchema}from'../../../packages/crawler/src/documents.js';
import { createHash } from 'node:crypto';
import {
  containerRuntimeSchema,
  CONTAINER_SECCOMP_SHA256,
  runtimeIdentity,
  createContainerRenderer
} from '../../../packages/crawler/src/container-renderer.js';
import type { CollectionBrowserRuntime } from './browser-runtime.js';
import { mkdir, writeFile, chmod, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  openStorage,
  openSnapshots
} from '../../../packages/storage/src/index.js';
import { createSettingsServer } from './server.js';

const dataDirectory = resolve(process.env.SCRAPER_DATA_DIRECTORY??'data/settings');
const envPath=process.env.SCRAPER_DATA_DIRECTORY?resolve(dataDirectory,'.env'):resolve('.env');
const environment = {
  ...(existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : {}),
  ...process.env
};
await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
await chmod(dataDirectory, 0o700);
const storage = openStorage(resolve(dataDirectory, 'settings.sqlite'));
await chmod(resolve(dataDirectory, 'settings.sqlite'), 0o600);
const snapshots = await openSnapshots(resolve(dataDirectory, 'snapshots'));
const domainBaseline = JSON.parse(
  readFileSync('fixtures/domain/gaggle-rules.json', 'utf8')
);
const referenceHierarchy = JSON.parse(
  readFileSync('docs/reference/gaggle_provider_complete_hierarchy.json', 'utf8')
);
let browserRuntime: CollectionBrowserRuntime | undefined;
try {
  const path = resolve(dataDirectory, 'browser-runtime.json');
  if (existsSync(path)) {
    const config = containerRuntimeSchema.parse(
      JSON.parse(readFileSync(path, 'utf8'))
    );
    const profile = resolve('packages/crawler/container/seccomp.json');
    if (
      createHash('sha256').update(readFileSync(profile)).digest('hex') !==
      CONTAINER_SECCOMP_SHA256
    )
      throw new Error('Security profile changed');
    const docker =
      environment.DOCKER_EXECUTABLE ??
      [
        '/Applications/Docker.app/Contents/Resources/bin/docker',
        '/usr/local/bin/docker',
        '/usr/bin/docker'
      ].find(existsSync);
    if (!docker) throw new Error('Docker CLI missing');
    browserRuntime = {
      policy: {
        timeoutMs: 45000,
        maxBytes: 8000000,
        expectedSha256: config.browserSha256,
        runtimeIdentity: runtimeIdentity(config),
        keepRawOnFailure: true
      },
      createRenderer: (transport) =>
        createContainerRenderer(transport, config, docker, profile)
    };
  }
} catch {
  console.warn(
    'Isolated renderer is not configured correctly. HTML collection remains available.'
  );
}
const documentPath=resolve(dataDirectory,'document-runtime.json');
const documentDocker=environment.DOCKER_EXECUTABLE??['/Applications/Docker.app/Contents/Resources/bin/docker','/usr/bin/docker'].find(existsSync);
const documentRuntime=existsSync(documentPath)&&documentDocker?createDocumentRuntime(documentConfigSchema.parse(JSON.parse(readFileSync(documentPath,'utf8'))),documentDocker,resolve('packages/crawler/container/seccomp.json')):undefined;
const app = createSettingsServer({
  documentRuntime,
  storage,
  snapshots,
  ...(browserRuntime ? { browserRuntime } : {}),
  domainBaseline,
  referenceHierarchy,
  environment,
  staticDirectory: fileURLToPath(new URL('./public/', import.meta.url))
});
const address = await app.listen(Number(process.env.SETTINGS_PORT ?? 4317));
const launchPath = resolve(dataDirectory, 'open-settings.html');
await writeFile(
  launchPath,
  `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${address.connectUrl}"><title>Open Scraper settings</title><a href="${address.connectUrl}">Open Scraper settings</a>`,
  { mode: 0o600 }
);
await chmod(launchPath, 0o600);
console.log('Settings app: ' + address.origin);
console.log('Open this private launch file to connect: ' + launchPath);
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    void app.close().finally(async () => {
      storage.close();
      await rm(launchPath, { force: true });
    });
  });
