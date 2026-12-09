import { mkdir, writeFile, chmod, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { openStorage, openSnapshots } from '../../../packages/storage/src/index.js';
import { createSettingsServer } from './server.js';

const environment = { ...(existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {}), ...process.env };
const dataDirectory = resolve('data/settings');
await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
await chmod(dataDirectory, 0o700);
const storage = openStorage(resolve(dataDirectory, 'settings.sqlite'));
await chmod(resolve(dataDirectory, 'settings.sqlite'), 0o600);
const snapshots = await openSnapshots(resolve(dataDirectory, 'snapshots'));
const domainBaseline = JSON.parse(readFileSync('fixtures/domain/gaggle-rules.json', 'utf8'));
const referenceHierarchy = JSON.parse(readFileSync('docs/reference/gaggle_provider_complete_hierarchy.json', 'utf8'));
const app = createSettingsServer({ storage, snapshots, domainBaseline, referenceHierarchy, environment, staticDirectory: fileURLToPath(new URL('./public/', import.meta.url)) });
const address = await app.listen(Number(process.env.SETTINGS_PORT ?? 4317));
const launchPath = resolve(dataDirectory, 'open-settings.html');
await writeFile(launchPath, `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${address.connectUrl}"><title>Open Scraper settings</title><a href="${address.connectUrl}">Open Scraper settings</a>`, { mode: 0o600 });
await chmod(launchPath, 0o600);
console.log('Settings app: ' + address.origin);
console.log('Open this private launch file to connect: ' + launchPath);
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
  if (stopping) return; stopping = true;
  void app.close().finally(async () => { storage.close(); await rm(launchPath, { force: true }); });
});
