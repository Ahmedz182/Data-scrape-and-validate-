import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';
import type { DocumentRuntime } from '../../../packages/crawler/src/documents.js';
const runtime: DocumentRuntime = { policy: { runtimeIdentity: 'a'.repeat(64), timeoutMs: 1000 }, reader: { read: async (_bytes, kind) => ({ pages: [{ page: 1, text: kind === 'pdf' ? 'Workshop date July 12 price 250' : 'Image flyer registration July 20', method: kind === 'pdf' ? 'pdf-text' : 'image-ocr', confidence: kind === 'pdf' ? null : 55 }], warnings: kind === 'pdf' ? [] : ['Review low-confidence OCR'], needsReview: kind === 'image' }) } };
it('collects PDFs and explicitly selected embedded images as original-backed, reviewable sources', async () => {
    const env = await workspaceFixture(async (url) => url.endsWith('robots.txt') ? new Response('User-agent: *\nAllow: /') : url.endsWith('.pdf') ? new Response('%PDF-test', { headers: { 'content-type': 'application/pdf' } }) : url.endsWith('.png') ? new Response('image fixture', { headers: { 'content-type': 'image/png' } }) : new Response('<a href="/guide.pdf">Guide</a><img src="/flyer.png">', { headers: { 'content-type': 'text/html' } }), undefined, runtime);
    try {
        const result = await env.call('collect', 'POST', { url: 'https://example.com/', maxPages: 3, maxDepth: 1, includeImageDocuments: true, consent: true });
        expect(result.status).toBe(202);
        const { providerId, id } = result.data;
        for (let n = 0; n < 100 && env.db.getWorkspaceRunState(id) === 'running'; n++)
            await new Promise(r => setTimeout(r, 20));
        expect(env.db.getWorkspaceRunState(id)).toBe('completed');
        const pages = env.db.listPages(providerId);
        expect(pages).toHaveLength(3);
        const doc = pages.find(p => String(p.finalUrl).endsWith('.pdf'))!, image = pages.find(p => String(p.finalUrl).endsWith('.png'))!;
        expect(doc.rawHash).not.toBe(doc.hash);
        expect(JSON.parse(String(image.documentJson))).toMatchObject({ kind: 'image', needsReview: true });
        const preview = await env.call('source?providerId=' + providerId + '&id=' + doc.id);
        expect(preview.data.text).toContain('Workshop date July 12');
        expect(preview.data.document.pages[0].page).toBe(1);
        expect(env.calls()).toBe(0);
    }
    finally {
        await env.close();
    }
});
it('records a specific missing-reader failure for PDF-only crawls', async () => {
    const env = await workspaceFixture(async (url) => url.endsWith('robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response('%PDF-test', { headers: { 'content-type': 'application/pdf' } }));
    try {
        const result = await env.call('collect', 'POST', { url: 'https://example.com/guide.pdf', maxPages: 1, maxDepth: 0, consent: true });
        const { providerId, id } = result.data;
        for (let n = 0; n < 100 && env.db.getWorkspaceRunState(id) === 'running'; n++)
            await new Promise(r => setTimeout(r, 20));
        const report = await env.call('run?providerId=' + providerId + '&id=' + id);
        expect(report.data.jobs[0]).toMatchObject({ state: 'failed', failureCode: 'document_reader_not_configured' });
    }
    finally {
        await env.close();
    }
});
