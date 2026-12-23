import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';
await mkdir('dist/settings', { recursive: true });
await build({ entryPoints: ['apps/settings/src/start.ts'], outfile: 'dist/settings/server.mjs', bundle: true,
  platform: 'node', target: 'node24', format: 'esm', packages: 'external' });
await build({ entryPoints: ['scripts/provision-container-renderer.ts'], outfile: 'dist/settings/provision-renderer.mjs', bundle: true, platform: 'node', target: 'node24', format: 'esm', packages: 'external' });
await cp('apps/settings/public', 'dist/settings/public', { recursive: true });
await cp('packages/storage/src/postgres-worker.mjs', 'dist/settings/postgres-worker.mjs');
console.log('Settings app built.');

await build({entryPoints:['scripts/provision-documents.ts'],outfile:'dist/settings/provision-documents.mjs',bundle:true,platform:'node',target:'node24',format:'esm',packages:'external'});
