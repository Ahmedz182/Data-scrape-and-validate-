import { textPdf } from './pdf-fixture.js';
import { expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createDocumentRuntime, documentConfigSchema, documentArguments } from './documents.js';
import { dockerEnvironment } from './container-renderer.js';
const enabled = process.env.RUN_DOCUMENT_TESTS === '1', exec = promisify(execFile);
it.skipIf(!enabled)('reads digital PDFs, scanned PDFs and images offline, flags unreadable inputs and cancels owned containers', async () => {
    const config = documentConfigSchema.parse(JSON.parse(await readFile('data/settings/document-runtime.json', 'utf8'))), docker = process.env.DOCKER_EXECUTABLE ?? (process.platform === 'darwin' ? '/Applications/Docker.app/Contents/Resources/bin/docker' : '/usr/bin/docker'), profile = resolve('packages/crawler/container/seccomp.json');
    const fixtureCode = `from PIL import Image,ImageDraw,ImageFont\nimport io,json,base64\ni=Image.new('RGB',(1600,400),'white');ImageDraw.Draw(i).text((60,100),'SUMMER CAMP JULY 12 PRICE 250',font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',60),fill='black')\npng=io.BytesIO();i.save(png,format='PNG');pdf=io.BytesIO();i.save(pdf,format='PDF');print(json.dumps({'image':base64.b64encode(png.getvalue()).decode(),'scan':base64.b64encode(pdf.getvalue()).decode()}))`;
    const args = documentArguments(config.imageId, 'scraper-document-00000000-0000-4000-8000-000000000001', profile);
    args.splice(args.length - 1, 0, '--entrypoint=python3');
    const fixture = JSON.parse((await exec(docker, [...args, '-c', fixtureCode], { env: dockerEnvironment(), timeout: 30000, maxBuffer: 2000000 })).stdout);
    const runtime = createDocumentRuntime(config, docker, profile);
    const digital = await runtime.reader.read(textPdf('Digital workshop registration costs 250 dollars'), 'pdf', AbortSignal.timeout(60000));
    expect(digital.pages[0]?.text).toContain('Digital workshop');
    expect(digital.pages[0]?.method).toBe('pdf-text');
    await expect(runtime.reader.read(textPdf('Page limit', 41), 'pdf', AbortSignal.timeout(10000))).rejects.toThrow('document_page_limit');
    for (const [key, kind] of [['image', 'image'], ['scan', 'pdf']] as const) {
        const result = await runtime.reader.read(Buffer.from(fixture[key], 'base64'), kind, AbortSignal.timeout(60000));
        expect(result.pages[0]?.text).toContain('SUMMER CAMP');
        expect(result.pages[0]?.text).toContain('250');
        expect(result.pages[0]?.method).toBe(kind === 'pdf' ? 'pdf-ocr' : 'image-ocr');
    }
    await expect(runtime.reader.read(Buffer.from('not a PDF'), 'pdf', AbortSignal.timeout(10000))).rejects.toThrow();
    const before = (await exec(docker, ['ps', '--all', '--quiet', '--filter', 'name=^scraper-document-'], { env: dockerEnvironment() })).stdout.trim();
    const abort = new AbortController();
    const task = runtime.reader.read(Buffer.from(fixture.scan, 'base64'), 'pdf', abort.signal);
    setTimeout(() => abort.abort(), 100);
    await expect(task).rejects.toThrow();
    const after = (await exec(docker, ['ps', '--all', '--quiet', '--filter', 'name=^scraper-document-'], { env: dockerEnvironment() })).stdout.trim();
    expect(after).toBe(before);
}, 150000);
