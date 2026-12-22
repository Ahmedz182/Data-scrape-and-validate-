// Turn a rules document (Excel with any number of sheets, Word, Markdown, text, CSV
// or PDF) into a draft AI template. Files are read locally; only the extracted text
// is sent to the AI connection the user picked, and the result is a draft the user
// reviews and saves. Nothing is applied automatically.
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { z } from 'zod';
import type { DocumentRuntime } from '../../../packages/crawler/src/documents.js';
import type { ExtractionAdapter } from '../../../packages/extraction/src/index.js';

export const RULE_FILE_LIMIT = 8 * 1024 * 1024;
const TEXT_LIMIT = 200_000; // characters kept from a document
const CHUNK = 45_000; // characters sent per AI request
const MAX_CHUNKS = 4;
const MAX_FIELDS = 100;

// Plain Errors with a short, capitalised message reach the user unchanged.
const fail = (message: string): never => { throw new Error(message); };

export interface RuleSheet { name: string; rows: string[][] }
export interface RuleDocument { kind: 'spreadsheet' | 'word' | 'text' | 'pdf'; text: string; sheets: RuleSheet[]; truncated: boolean }

// ---------- ZIP (xlsx/docx are zip files) ----------
const ZIP_ENTRY_LIMIT = 4000;
const ZIP_INFLATE_LIMIT = 40 * 1024 * 1024;
function unzip(bytes: Buffer, wanted: (name: string) => boolean) {
  const files = new Map<string, Buffer>();
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) fail('This file looks damaged. Save it again and retry.');
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  if (count > ZIP_ENTRY_LIMIT) fail('This file has too many parts to read.');
  let inflated = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== 0x02014b50) fail('This file looks damaged. Save it again and retry.');
    const method = bytes.readUInt16LE(at + 10);
    const flags = bytes.readUInt16LE(at + 8);
    const compressed = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extra = bytes.readUInt16LE(at + 30);
    const comment = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    at += 46 + nameLength + extra + comment;
    if (!wanted(name)) continue;
    if (flags & 1) fail('This file is password protected. Remove the password and try again.');
    if (local + 30 > bytes.length || bytes.readUInt32LE(local) !== 0x04034b50) fail('This file looks damaged. Save it again and retry.');
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + compressed);
    if (data.length !== compressed) fail('This file looks damaged. Save it again and retry.');
    const remaining = ZIP_INFLATE_LIMIT - inflated;
    if (size > remaining) fail('This file is too large to read.');
    let content: Buffer;
    if (method === 0) content = Buffer.from(data);
    else if (method === 8) {
      try { content = inflateRawSync(data, { maxOutputLength: Math.max(1, remaining) }); }
      catch { fail('This file is too large or damaged to read.'); }
    } else fail('This file uses a format that cannot be read. Save it again and retry.');
    inflated += content!.length;
    files.set(name, content!);
  }
  return files;
}

// ---------- XML helpers ----------
const entity = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, code: string) => {
  const c = code.toLowerCase();
  if (c === 'lt') return '<'; if (c === 'gt') return '>'; if (c === 'amp') return '&';
  if (c === 'quot') return '"'; if (c === 'apos') return "'";
  const n = c.startsWith('#x') ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
  return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
const attribute = (tag: string, name: string) => {
  const m = tag.match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')'));
  return m ? entity(m[2] ?? m[3] ?? '') : undefined;
};
const textRuns = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => entity(m[1]!)).join('');
const column = (ref: string | undefined) => {
  const letters = /^[A-Z]+/i.exec(ref ?? '')?.[0]?.toUpperCase();
  if (!letters) return -1;
  let n = 0;
  for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
};

export function readXlsx(bytes: Buffer): RuleSheet[] {
  const files = unzip(bytes, (name) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name));
  const book = files.get('xl/workbook.xml')?.toString('utf8') ?? fail('This is not an Excel workbook. Save it as .xlsx and try again.');
  const rels = new Map<string, string>();
  for (const [tag] of (files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attribute(tag, 'Id'), target = attribute(tag, 'Target');
    if (id && target) rels.set(id, target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, ''));
  }
  const shared = [...(files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textRuns(m[1]!));
  const sheets: RuleSheet[] = [];
  for (const [tag] of book.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attribute(tag, 'name') ?? 'Sheet ' + (sheets.length + 1);
    const id = attribute(tag, 'r:id') ?? attribute(tag, 'id');
    const xml = files.get(rels.get(id ?? '') ?? '')?.toString('utf8');
    if (!xml) continue;
    const rows: string[][] = [];
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (rows.length >= 5000) break;
      const cells: string[] = [];
      let next = 0;
      for (const cell of row[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cell[1]!, body = cell[2] ?? '';
        const at = column(attribute(attrs, 'r'));
        const index = at >= 0 ? at : next;
        next = index + 1;
        if (index > 200) continue;
        const type = attribute(attrs, 't');
        const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value = '';
        if (type === 's') value = shared[Number(raw)] ?? '';
        else if (type === 'inlineStr') value = textRuns(body);
        else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
        else if (raw !== undefined) value = entity(raw);
        cells[index] = value.replace(/\s+/g, ' ').trim();
      }
      const filled = Array.from(cells, (c) => c ?? '');
      while (filled.length && !filled[filled.length - 1]) filled.pop();
      if (filled.some(Boolean)) rows.push(filled);
    }
    sheets.push({ name, rows });
  }
  if (!sheets.length) fail('No sheets with content were found in this workbook.');
  return sheets;
}

export function readDocx(bytes: Buffer) {
  const xml = unzip(bytes, (name) => name === 'word/document.xml').get('word/document.xml')?.toString('utf8') ?? fail('This is not a Word document. Save it as .docx and try again.');
  return xml.split(/<\/w:p>/).map((p) => textRuns(p.replace(/<w:tab\/>/g, '<w:t>\t</w:t>'))).filter((line) => line.trim()).join('\n');
}

const decodeText = (bytes: Buffer) => {
  const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
  if (text.includes('\u0000')) fail('This file is not readable text. Use Excel, Word, Markdown, text, CSV or PDF.');
  return text;
};

export async function readRuleDocument(fileName: string, bytes: Buffer, documentRuntime?: DocumentRuntime, signal?: AbortSignal): Promise<RuleDocument> {
  if (!bytes.length) fail('This file is empty.');
  if (bytes.length > RULE_FILE_LIMIT) fail('Choose a file smaller than 8 MB.');
  const extension = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() ?? '';
  const isZip = bytes.readUInt32LE(0) === 0x04034b50;
  const isPdf = bytes.subarray(0, 5).toString() === '%PDF-';
  let kind: RuleDocument['kind'] = 'text', sheets: RuleSheet[] = [], text: string;
  if (['xls', 'doc'].includes(extension) && !isZip) fail('This is an older Office file. Save it as .' + extension + 'x and try again.');
  const zipKind = !isZip ? null : extension === 'docx' ? 'word' : ['xlsx', 'xlsm'].includes(extension) ? 'spreadsheet' :
    unzip(bytes, (n) => n === 'xl/workbook.xml').size ? 'spreadsheet' : unzip(bytes, (n) => n === 'word/document.xml').size ? 'word' :
    fail('This file type cannot be read. Use Excel, Word, Markdown, text, CSV or PDF.');
  if (zipKind === 'spreadsheet') {
    kind = 'spreadsheet';
    sheets = readXlsx(bytes);
    text = sheets.map((sheet) => '## Sheet: ' + sheet.name + '\n' + sheet.rows.map((row) => row.join(' | ')).join('\n')).join('\n\n');
  } else if (zipKind === 'word') {
    kind = 'word';
    text = readDocx(bytes);
  } else if (isPdf || extension === 'pdf') {
    kind = 'pdf';
    if (!isPdf) fail('This PDF looks damaged. Save it again and retry.');
    const runtime = documentRuntime ?? fail('Turn on the document reader in Settings to read PDFs, or upload the rules as Excel, Word or text.');
    const result = await runtime.reader.read(new Uint8Array(bytes), 'pdf', signal ?? AbortSignal.timeout(runtime.policy.timeoutMs));
    text = result.pages.map((page) => page.text).join('\n\n');
  } else {
    text = decodeText(bytes);
  }
  text = text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) fail('No readable text was found in this file.');
  const truncated = text.length > TEXT_LIMIT;
  return { kind, text: truncated ? text.slice(0, TEXT_LIMIT) : text, sheets, truncated };
}

// ---------- AI drafting ----------
const DRAFT_INSTRUCTION = `The source is a document that describes data-collection rules. It may contain several sheets, tables or sections. Turn each distinct field or rule it describes into one entry of template.fields.
name: short snake_case name (letters, digits and underscores, starting with a letter), e.g. registration_deadline.
type: "string" unless the rule clearly describes a decimal number ("number"), a whole number ("integer") or a yes/no value ("boolean").
required: true when the document marks it required, mandatory, must-have or high priority.
instruction: one or two plain sentences telling a data collector what to find and how, keeping the document's conditions, formats, units, allowed values and examples.
allowGuess: true only when the document allows estimating or inferring the value.
template.name: a short title for the whole rule set.
Do not invent rules the document does not state. Return status "inferred" and quote one short line copied exactly from the document as evidence.`;

const draftSchema = {
  type: 'object', properties: {
    template: { type: 'object', properties: {
      name: { type: 'string' },
      fields: { type: 'array', items: { type: 'object', properties: {
        name: { type: 'string' },
        type: { type: 'string', enum: ['string', 'number', 'integer', 'boolean'] },
        required: { type: 'boolean' },
        instruction: { type: 'string' },
        allowGuess: { type: 'boolean' }
      } } }
    } }
  }
};
const draftValue = z.object({
  name: z.string().max(500).optional(),
  fields: z.array(z.object({
    name: z.string().max(200),
    type: z.string().max(20).optional(),
    required: z.boolean().optional(),
    instruction: z.string().max(4000).optional(),
    allowGuess: z.boolean().optional()
  }).passthrough()).max(500)
}).passthrough();
const factList = z.array(z.object({ fieldPath: z.string(), value: z.unknown().optional() }).passthrough());

export function fieldName(input: string) {
  const name = input.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  return !name ? '' : /^[a-z]/.test(name) ? name : 'field_' + name;
}

export function splitForAi(text: string) {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length && chunks.length < MAX_CHUNKS) {
    if (rest.length <= CHUNK) { chunks.push(rest); rest = ''; break; }
    // Prefer to cut at a sheet heading, then a blank line, then any line break.
    const window = rest.slice(0, CHUNK);
    const cut = [window.lastIndexOf('\n## Sheet: '), window.lastIndexOf('\n\n'), window.lastIndexOf('\n')].find((i) => i > CHUNK / 2) ?? CHUNK;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return { chunks, skipped: rest.length };
}

export interface RuleDraft {
  name: string;
  schema: { type: 'object'; properties: Record<string, { type: [string, 'null'] }>; required: string[]; additionalProperties: false };
  rules: { id: string; fieldPath: string; instruction: string; mandatory: boolean; allowInference: boolean }[];
  context: { maxCharacters: number; entries: [] };
}

export async function draftRules(fileName: string, document: RuleDocument, adapter: ExtractionAdapter, options: { maxCalls: number; signal?: AbortSignal }) {
  const { chunks, skipped } = splitForAi(document.text);
  const used = chunks.slice(0, Math.max(1, options.maxCalls));
  const fields = new Map<string, { type: string; required: boolean; instruction: string; allowGuess: boolean }>();
  let title = '';
  for (const [index, text] of used.entries()) {
    const request = {
      recordKey: 'rule-import',
      schema: draftSchema,
      sources: [{ sourceUrl: 'https://rules.local.invalid/' + encodeURIComponent(fileName), pageVersionId: 'rules-' + createHash('sha256').update(text).digest('hex').slice(0, 24), text }],
      rules: [{ id: 'rule-template', fieldPath: 'template', instruction: DRAFT_INSTRUCTION + (used.length > 1 ? `\nThis is part ${index + 1} of ${used.length} of the document.` : ''), mandatory: true, allowInference: true }]
    };
    let response: unknown;
    try {
      response = await adapter.extract(request, { signal: options.signal ?? AbortSignal.timeout(180_000) });
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
      fail(code === 'network_unavailable' ? 'The AI service could not be reached. Check your internet connection and try again.' :
        'The AI connection could not read this file. Check the connection in Settings and try again.');
    }
    const facts = factList.safeParse(response);
    const value = facts.success ? facts.data.find((fact) => fact.fieldPath === 'template')?.value : undefined;
    const parsed = draftValue.safeParse(value);
    if (!parsed.success) continue;
    title ||= parsed.data.name?.trim() ?? '';
    for (const item of parsed.data.fields) {
      let name = fieldName(item.name);
      const instruction = (item.instruction ?? '').replace(/\s+/g, ' ').trim().slice(0, 2000);
      if (!name || !instruction || ['__proto__', 'prototype', 'constructor'].includes(name)) continue;
      const existing = fields.get(name);
      if (existing && existing.instruction === instruction) continue;
      for (let n = 2; fields.has(name); n++) name = fieldName(item.name).slice(0, 56) + '_' + n;
      if (fields.size >= MAX_FIELDS) break;
      fields.set(name, {
        type: ['string', 'number', 'integer', 'boolean'].includes(item.type ?? '') ? item.type! : 'string',
        required: item.required ?? false,
        instruction,
        allowGuess: item.allowGuess ?? false
      });
    }
  }
  if (!fields.size) fail('The AI found no rules in this file. Check that it describes the details to collect, then try again.');
  const draft: RuleDraft = {
    name: (title || fileName.replace(/\.[a-z0-9]+$/i, '')).replace(/\s+/g, ' ').trim().slice(0, 120) || 'Imported rules',
    schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    rules: [],
    context: { maxCharacters: 4000, entries: [] }
  };
  for (const [name, field] of fields) {
    draft.schema.properties[name] = { type: [field.type, 'null'] };
    if (field.required) draft.schema.required.push(name);
    draft.rules.push({ id: 'rule-' + name, fieldPath: name, instruction: field.instruction, mandatory: true, allowInference: field.allowGuess });
  }
  const unread = skipped + chunks.slice(used.length).reduce((n, c) => n + c.length, 0);
  return { draft, calls: used.length, complete: !unread && !document.truncated };
}
