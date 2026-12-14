import { expect, it } from 'vitest';
import { documentHtml, documentKind, documentArguments } from './documents.js';
it('escapes document text and preserves page boundaries without executable markup', () => {
    const html = documentHtml({ pages: [{ page: 1, text: '<script>alert(1)</script>', method: 'pdf-text', confidence: null }, { page: 2, text: 'Second page', method: 'pdf-ocr', confidence: 70 }], warnings: [], needsReview: false }, 'pdf');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('data-page="2"');
    expect(documentKind(Buffer.from('%PDF-1.7'), null)).toBe('pdf');
    expect(documentKind(Buffer.from('image'), 'image/png')).toBe('image');
});
it('requires a pinned image and keeps the document runner offline and unprivileged', () => {
    const args = documentArguments('sha256:' + 'a'.repeat(64), 'scraper-document-00000000-0000-4000-8000-000000000000', '/tmp/seccomp.json');
    for (const flag of ['--network=none', '--read-only', '--user=1000:1000', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--memory=512m', '--pids-limit=64'])
        expect(args).toContain(flag);
    expect(args.some(arg => arg.startsWith('--volume') || arg === '--privileged')).toBe(false);
    expect(() => documentArguments('latest', 'bad', 'relative')).toThrow();
});
