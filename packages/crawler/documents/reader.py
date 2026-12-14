import base64, hashlib, io, json, os, re, resource, socket, subprocess, sys, tempfile
from PIL import Image
Image.MAX_IMAGE_PIXELS = 16_000_000
MAX_TEXT = 250_000

def command(args, seconds=12):
    with tempfile.TemporaryFile() as output:
        subprocess.run(args, stdout=output, stderr=subprocess.DEVNULL, check=True, timeout=seconds)
        if output.tell() > 4_000_000:
            raise ValueError('document_output_limit')
        output.seek(0)
        return output.read().decode('utf-8', errors='replace')

def ocr(path):
    text = command(['tesseract', path, 'stdout', '-l', 'eng', '--psm', '3', 'tsv'])
    rows = [line.split('\t', 11) for line in text.splitlines()[1:]]
    words = [row for row in rows if len(row) == 12 and row[11].strip() and float(row[10]) >= 0]
    confidence = sum(float(row[10]) for row in words) / len(words) if words else 0
    lines, current, items = [], None, []
    for row in words:
        group = tuple(row[1:5])
        if group != current and items:
            lines.append(' '.join(items)); items = []
        current = group; items.append(row[11])
    if items: lines.append(' '.join(items))
    return '\n'.join(lines), round(confidence, 1)

def main():
    status = open('/proc/self/status').read()
    active_interfaces = [name for _, name in socket.if_nameindex() if name != 'lo' and int(open('/sys/class/net/' + name + '/flags').read(), 16) & 1]
    if os.getuid() != 1000 or not re.search(r'NoNewPrivs:\s+1', status) or not re.search(r'CapEff:\s+0+\n', status) or active_interfaces or not re.search(r'Seccomp:\s+2', status):
        raise ValueError('document_isolation_failed')
    payload = sys.stdin.buffer.read(12_000_001)
    if len(payload) > 12_000_000: raise ValueError('document_input_limit')
    request = json.loads(payload)
    if hashlib.sha256(open(__file__, 'rb').read()).hexdigest() != request.get('expectedWorkerSha256'): raise ValueError('document_worker_changed')
    data = base64.b64decode(request['data'], validate=True)
    if len(data) > 8_000_000: raise ValueError('document_input_limit')
    resource.setrlimit(resource.RLIMIT_FSIZE, (16_000_000, 16_000_000))
    os.environ['OMP_THREAD_LIMIT'] = '1'
    pages, warnings = [], []
    with tempfile.TemporaryDirectory() as folder:
        path = folder + '/source'
        with open(path, 'wb') as output: output.write(data)
        if request['kind'] == 'pdf':
            if not data.startswith(b'%PDF-'): raise ValueError('invalid_pdf')
            info = command(['pdfinfo', path], 5)
            match = re.search(r'^Pages:\s+(\d+)', info, re.M)
            if not match: raise ValueError('invalid_pdf')
            count = int(match[1])
            if count < 1 or count > 40: raise ValueError('document_page_limit')
            if re.search(r'^Encrypted:\s+yes', info, re.M): raise ValueError('document_password_required')
            for number in range(1, count + 1):
                text = command(['pdftotext', '-f', str(number), '-l', str(number), '-layout', '-enc', 'UTF-8', path, '-'])
                method, confidence = 'pdf-text', None
                if len(text.strip()) < 20:
                    prefix = folder + '/page'
                    command(['pdftoppm', '-f', str(number), '-l', str(number), '-singlefile', '-scale-to', '1800', '-png', path, prefix])
                    text, confidence = ocr(prefix + '.png'); method = 'pdf-ocr'
                    os.unlink(prefix + '.png')
                pages.append({'page': number, 'text': text.strip(), 'method': method, 'confidence': confidence})
                if sum(len(p['text']) for p in pages) > MAX_TEXT: raise ValueError('document_text_limit')
        elif request['kind'] == 'image':
            with Image.open(path) as image:
                if image.format not in ('PNG', 'JPEG', 'TIFF', 'BMP', 'WEBP', 'GIF'): raise ValueError('document_image_format_unsupported')
                if image.width * image.height > 16_000_000: raise ValueError('document_pixel_limit')
                if getattr(image, 'n_frames', 1) != 1: raise ValueError('document_multiframe_requires_review')
                image.thumbnail((2400, 2400))
                image.convert('RGB').save(folder + '/image.png')
            text, confidence = ocr(folder + '/image.png')
            pages.append({'page': 1, 'text': text, 'method': 'image-ocr', 'confidence': confidence})
        else: raise ValueError('unsupported_document')
    for page in pages:
        if page['confidence'] is not None and page['confidence'] < 60: warnings.append('Page %s has low OCR confidence; review the original.' % page['page'])
        if not page['text']: warnings.append('Page %s has no readable text.' % page['page'])
    if not any(p['text'] for p in pages): raise ValueError('document_no_text')
    if sum(len(p['text']) for p in pages) > MAX_TEXT: raise ValueError('document_text_limit')
    print(json.dumps({'pages': pages, 'warnings': warnings, 'needsReview': bool(warnings)}))

try:
    main()
except Exception as error:
    message = str(error)
    code = message if re.fullmatch(r'(?:document_|invalid_|unsupported_)[a-z_]+', message) else 'document_parse_failed'
    print(json.dumps({'error': code}))
    sys.exit(1)
