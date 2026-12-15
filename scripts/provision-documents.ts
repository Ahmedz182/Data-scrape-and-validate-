import { textPdf } from '../packages/crawler/src/pdf-fixture.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { documentConfigSchema, createDocumentRuntime } from '../packages/crawler/src/documents.js';
import { CONTAINER_SECCOMP_SHA256, dockerEnvironment } from '../packages/crawler/src/container-renderer.js';
const exec = promisify(execFile), docker = [process.env.DOCKER_EXECUTABLE, '/Applications/Docker.app/Contents/Resources/bin/docker', '/usr/bin/docker'].find(p => p && existsSync(p))!;
if (!docker)
    throw Error('Start Docker before provisioning document extraction');
const base = 'ubuntu:24.04';
console.log('Preparing local PDF and OCR tools…');
await exec(docker, ['pull', base], { env: dockerEnvironment(), timeout: 600000, maxBuffer: 2000000 });
const image = JSON.parse((await exec(docker, ['image', 'inspect', base], { env: dockerEnvironment(), maxBuffer: 1000000 })).stdout)[0];
const pinned = image.RepoDigests?.find((v: string) => /^ubuntu@sha256:[a-f0-9]{64}$/.test(v));
if (!pinned)
    throw Error('Official Ubuntu digest missing');
await exec(docker, ['build', '--build-arg', 'BASE_IMAGE=' + pinned, '--tag', 'scraper-documents:local', resolve('packages/crawler/documents')], { env: dockerEnvironment(), timeout: 600000, maxBuffer: 4000000 });
const id = (await exec(docker, ['image', 'inspect', 'scraper-documents:local', '--format', '{{.Id}}'], { env: dockerEnvironment() })).stdout.trim();
const config = documentConfigSchema.parse({ formatVersion: 1, imageId: id, workerSha256: createHash('sha256').update(await readFile('packages/crawler/documents/reader.py')).digest('hex'), seccompSha256: CONTAINER_SECCOMP_SHA256 });
const runtime = createDocumentRuntime(config, docker, resolve('packages/crawler/container/seccomp.json'));
const check = await runtime.reader.read(textPdf('Document reader self check ready'), 'pdf', AbortSignal.timeout(60000));
if (!check.pages[0]?.text.includes('self check ready'))
    throw Error('Document reader acceptance failed');
const dataDirectory=resolve(process.env.SCRAPER_DATA_DIRECTORY??'data/settings');
await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
await writeFile(resolve(dataDirectory,'document-runtime.json'), JSON.stringify(config, null, 2), { mode: 0o600 });
console.log('Document extraction image pinned. Run document acceptance checks before relying on OCR.');
