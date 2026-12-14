// Small generated text PDF for parser self-checks and acceptance tests; no downloaded provider data.
export function textPdf(text: string, pages = 1) {
    const fontId = 3 + pages * 2, objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count ' + pages + ' /Kids [' + Array.from({ length: pages }, (_, i) => (3 + 2 * i) + ' 0 R').join(' ') + '] >>'];
    for (let i = 0; i < pages; i++) {
        const content = 'BT /F1 20 Tf 30 700 Td (' + text.replace(/[()\\]/g, '\\$&') + ') Tj ET';
        objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ' + fontId + ' 0 R >> >> /Contents ' + (4 + 2 * i) + ' 0 R >>', '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
    }
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    let output = '%PDF-1.4\n', offsets = [0];
    for (const [i, obj] of objects.entries()) {
        offsets.push(Buffer.byteLength(output));
        output += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
    }
    const xref = Buffer.byteLength(output);
    output += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
    return Buffer.from(output);
}
