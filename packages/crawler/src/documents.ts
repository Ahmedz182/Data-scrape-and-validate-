import { createHash, randomUUID } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { z } from 'zod';
import { CONTAINER_SECCOMP_SHA256, dockerEnvironment } from './container-renderer.js';
const exec = promisify(execFile);
export const documentConfigSchema = z.strictObject({ formatVersion: z.literal(1), imageId: z.string().regex(/^sha256:[a-f0-9]{64}$/), workerSha256: z.string().regex(/^[a-f0-9]{64}$/), seccompSha256: z.literal(CONTAINER_SECCOMP_SHA256) });
export const documentResultSchema = z.strictObject({ pages: z.array(z.strictObject({ page: z.number().int().min(1).max(40), text: z.string().max(250000), method: z.enum(['pdf-text', 'pdf-ocr', 'image-ocr']), confidence: z.number().min(0).max(100).nullable() })).min(1).max(40), warnings: z.array(z.string().max(1000)).max(80), needsReview: z.boolean() });
export type DocumentResult = z.infer<typeof documentResultSchema>;
export interface DocumentReader {
    read(bytes: Uint8Array, kind: 'pdf' | 'image', signal: AbortSignal): Promise<DocumentResult>;
}
export interface DocumentRuntime {
    policy: {
        runtimeIdentity: string;
        timeoutMs: number;
    };
    reader: DocumentReader;
}
export function documentKind(bytes: Uint8Array, contentType: string | null): 'pdf' | 'image' | null {
    if (Buffer.from(bytes.subarray(0, 5)).toString() === '%PDF-')
        return 'pdf';
    if (contentType?.toLowerCase().startsWith('application/pdf'))
        return 'pdf';
    const signature = Buffer.from(bytes.subarray(0, 12));
    if (signature.subarray(0, 3).equals(Buffer.from([255, 216, 255])) || signature.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || ['GIF8', 'II*\x00', 'MM\x00*'].includes(signature.subarray(0, 4).toString('latin1')) || signature.subarray(0, 2).toString() === 'BM' || (signature.subarray(0, 4).toString() === 'RIFF' && signature.subarray(8, 12).toString() === 'WEBP'))
        return 'image';
    return contentType?.toLowerCase().startsWith('image/') ? 'image' : null;
}
export function documentHtml(result: DocumentResult, kind: 'pdf' | 'image') {
    documentResultSchema.parse(result);
    const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
    return '<!doctype html><html><head><meta name="source-document" content="' + kind + '"><title>' + (kind === 'pdf' ? 'PDF document' : 'Image OCR') + '</title></head><body><main><p>Extracted document text; verify against the original. OCR can contain errors.</p>' + result.pages.map(p => '<section data-page="' + p.page + '"><h2>Page ' + p.page + '</h2><pre>' + escape(p.text) + '</pre></section>').join('') + result.warnings.map(w => '<p>' + escape(w) + '</p>').join('') + '</main></body></html>';
}
export function documentArguments(imageId: string, name: string, profile: string) {
    if (!/^sha256:[a-f0-9]{64}$/.test(imageId) || !/^scraper-document-[a-f0-9-]{36}$/.test(name) || !isAbsolute(profile))
        throw Error('Invalid document invocation');
    return ['run', '--rm', '--pull=never', '--interactive', '--name', name, '--network=none', '--read-only', '--user=1000:1000', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--security-opt=seccomp=' + profile, '--memory=512m', '--cpus=1', '--pids-limit=64', '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777', imageId];
}
export function createDocumentRuntime(input: unknown, docker: string, profilePath: string): DocumentRuntime {
    const config = documentConfigSchema.parse(input);
    if (!isAbsolute(docker) || /[\x00-\x1f]/.test(docker))
        throw Error('Absolute Docker executable required');
    return { policy: { runtimeIdentity: createHash('sha256').update(JSON.stringify(config)).digest('hex'), timeoutMs: 60000 }, reader: { async read(bytes, kind, signal) {
                signal.throwIfAborted();
                if (bytes.length > 8000000)
                    throw Error('document_input_limit');
                const profile = await readFile(profilePath);
                if (createHash('sha256').update(profile).digest('hex') !== config.seccompSha256)
                    throw Error('Document security profile changed');
                const folder = await mkdtemp(join(tmpdir(), 'scraper-document-')), copy = join(folder, 'seccomp.json'), name = 'scraper-document-' + randomUUID();
                let child: ReturnType<typeof spawn> | undefined, interrupted=false;
                try {
                    await writeFile(copy, profile, { mode: 0o600 });
                    const output = await new Promise<string>((resolve, reject) => {
                        child = spawn(docker, documentArguments(config.imageId, name, copy), { stdio: ['pipe', 'pipe', 'pipe'], env: dockerEnvironment() });
                        let size = 0;
                        const chunks: Buffer[] = [];
                        const stop = (error: Error) => { interrupted=true; child?.kill('SIGTERM'); reject(error); };
                        const timeout = setTimeout(() => stop(Error('document_timeout')), 60000), abort = () => stop(Error('document_cancelled'));
                        signal.addEventListener('abort', abort, { once: true });
                        if (signal.aborted)
                            abort();
                        child.on('error', () => stop(Error('document_runtime_unavailable')));
                        child.stdout!.on('data', chunk => { size += chunk.length; if (size > 2000000)
                            stop(Error('document_output_limit'));
                        else
                            chunks.push(Buffer.from(chunk)); });
                        child.stderr!.resume();
                        child.stdin!.on('error', () => { });
                        child.on('close', code => { const text = Buffer.concat(chunks).toString('utf8'); clearTimeout(timeout); signal.removeEventListener('abort', abort); if (code === 0)
                            resolve(text);
                        else {
                            let reason = 'document_parse_failed';
                            try {
                                const parsed = JSON.parse(text);
                                if (/^document_[a-z_]+$/.test(parsed.error))
                                    reason = parsed.error;
                            }
                            catch { }
                            reject(Error(reason));
                        } });
                        child.stdin!.end(JSON.stringify({ kind, expectedWorkerSha256: config.workerSha256, data: Buffer.from(bytes).toString('base64') }));
                    });
                    const result = documentResultSchema.parse(JSON.parse(output));
                    if (result.pages.reduce((n, p) => n + p.text.length, 0) > 250000)
                        throw Error('document_text_limit');
                    return result;
                }
                finally {
                    child?.kill('SIGTERM');
                    // An interrupted Docker client can exit before the daemon finishes
                    // creating the container. Retry only our per-read random name.
                    for (const wait of interrupted ? [0, 150, 350, 750] : [0]) {
                        if (wait) await delay(wait);
                        try {
                            const result=await exec(docker, ['rm', '--force', name], { env: dockerEnvironment(), timeout: 5000, maxBuffer: 32768 });
                            // --force can report success for a name that does not exist yet.
                            // Only a matching removal receipt ends cancellation cleanup early.
                            if(result.stdout.trim()===name)break;
                        } catch { /* Already auto-removed or still being created. */ }
                    }
                    await rm(folder, { recursive: true, force: true });
                }
            } } };
}
