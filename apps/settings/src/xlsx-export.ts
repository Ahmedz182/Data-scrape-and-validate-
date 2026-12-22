// Excel download: Summary, Locations, Programs, Sessions and Checks sheets with
// readable values. Uses only catalog fields (never temporary Google coordinates).
import { zipSync } from 'fflate';
import type { openStorage } from '../../../packages/storage/src/index.js';
import { auditCatalog } from './catalog-quality.js';
import { creditLine } from './credit.js';

type Storage = ReturnType<typeof openStorage>;
type Records = ReturnType<Storage['listCatalogRecords']>;
type Cell = string | number | boolean | null | undefined;
export type Sheet = { name: string; headers: string[]; rows: Cell[][]; widths?: number[] };

const xml = (value: string) => value
  // Characters XML 1.0 cannot hold are dropped rather than producing a broken file.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const column = (n: number) => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const sheetName = (name: string, used: Set<string>) => {
  let base = name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Sheet';
  for (let n = 2; used.has(base.toLowerCase()); n++) base = base.slice(0, 28) + ' ' + n;
  used.add(base.toLowerCase());
  return base;
};

function cell(ref: string, value: Cell, style = 0) {
  const s = style ? ' s="' + style + '"' : '';
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number' && Number.isFinite(value)) return '<c r="' + ref + '"' + s + '><v>' + value + '</v></c>';
  if (typeof value === 'boolean') return '<c r="' + ref + '"' + s + ' t="b"><v>' + (value ? 1 : 0) + '</v></c>';
  const text = String(value).slice(0, 32_000); // Excel's cell limit is 32,767 characters
  return '<c r="' + ref + '"' + s + ' t="inlineStr"><is><t xml:space="preserve">' + xml(text) + '</t></is></c>';
}

export function buildWorkbook(sheets: Sheet[]) {
  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  const files: Record<string, Uint8Array> = {};
  const put = (path: string, text: string) => { files[path] = Buffer.from(text, 'utf8'); };
  put('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>');
  put('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  put('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    names.map((n, i) => '<sheet name="' + xml(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets>' +
    '<definedNames>' + sheets.map((s, i) => s.rows.length ? '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + xml(names[i]!.replaceAll("'", "''")) + '\'!$A$1:$' + column(s.headers.length - 1) + '$' + (s.rows.length + 1) + '</definedName>' : '').join('') + '</definedNames></workbook>');
  put('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
    '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  // Style 1: bold header on a light fill. Style 2: wrapped text.
  put('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EFEC"/></patternFill></fill></fills>' +
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>' +
    '<cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  sheets.forEach((sheet, i) => {
    const widths = sheet.headers.map((h, c) => sheet.widths?.[c] ?? Math.min(60, Math.max(10, h.length + 2, ...sheet.rows.slice(0, 200).map((r) => String(r[c] ?? '').length + 2))));
    const rows = [sheet.headers, ...sheet.rows].map((row, r) => '<row r="' + (r + 1) + '">' + row.map((v, c) => cell(column(c) + (r + 1), v, r === 0 ? 1 : String(v ?? '').length > 60 ? 2 : 0)).join('') + '</row>');
    put('xl/worksheets/sheet' + (i + 1) + '.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"' + (i === 0 ? ' tabSelected="1"' : '') + '><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<cols>' + widths.map((w, c) => '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' +
      '<sheetData>' + rows.join('') + '</sheetData>' +
      (sheet.rows.length ? '<autoFilter ref="A1:' + column(sheet.headers.length - 1) + (sheet.rows.length + 1) + '"/>' : '') + '</worksheet>');
  });
  return Buffer.from(zipSync(files, { level: 6 }));
}

// ---- Readable values ----
const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const text = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ');
  const o = obj(v);
  if (typeof o.overview === 'string') return o.overview;
  if (typeof o.name === 'string') return o.name;
  return JSON.stringify(v);
};
const years = (m: unknown) => typeof m === 'number' ? (m % 12 ? (m / 12).toFixed(1) : String(m / 12)) : '';
export const ages = (v: unknown) => {
  const a = obj(v);
  if (a.minMonths == null && a.maxMonths == null) return text(v);
  if (a.minMonths != null && a.maxMonths != null) return years(a.minMonths) + '–' + years(a.maxMonths);
  return a.minMonths != null ? years(a.minMonths) + '+' : 'Up to ' + years(a.maxMonths);
};
const address = (location: Record<string, unknown>) => {
  const k = obj(location.kind), a = obj(k.address);
  return [a.line1, a.line2, a.city, a.stateOrRegion, a.postalCode].filter(Boolean).map(String).join(', ') || (k.kind === 'VIRTUAL' ? 'Online' : '');
};
const times = (v: unknown) => Array.isArray(v) ? v.map((t) => { const o = obj(t); return [text(o.days ?? o.day), [o.start ?? o.startTime, o.end ?? o.endTime].filter(Boolean).join('–')].filter(Boolean).join(' '); }).filter(Boolean).join('; ') : text(v);
const status = (r: Records[number]) => r.effectiveDiscarded ? 'Archived' : r.expired ? 'Ended' : r.onHold || r.effectiveHold ? 'On hold' : 'Approved';

export function catalogWorkbook(db: Storage, records: Records, providerId: string, extraIssues: { recordId: string; field: string; message: string }[] = []) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const provider = byId.get(providerId)!;
  const live = records.filter((r) => !r.effectiveDiscarded);
  const locations = live.filter((r) => r.kind === 'location');
  const offerings = live.filter((r) => r.kind === 'offering');
  const sessions = live.filter((r) => r.kind === 'session');
  const quality = auditCatalog(records, provider.asOfDate);
  const name = (id: string | null | undefined) => (id && byId.get(id)?.fields.name) as string | undefined ?? '';
  const report = db.latestCatalogExtraction(providerId);
  const sessionCount = new Map<string, number>();
  for (const s of sessions) if (s.offeringId) sessionCount.set(s.offeringId, (sessionCount.get(s.offeringId) ?? 0) + 1);
  const sheets: Sheet[] = [
    { name: 'Summary', headers: ['Detail', 'Value'], widths: [28, 80], rows: [
      ['Provider', text(provider.fields.name)],
      ['Website', text(provider.fields.website_url)],
      ['Description', text(provider.fields.description)],
      ['Locations', locations.length], ['Programs', offerings.length], ['Sessions', sessions.length],
      ['On hold for review', live.filter((r) => r.kind !== 'provider' && (r.onHold || r.effectiveHold)).length],
      ['Problems to fix', quality.errors], ['Details to check', quality.reviewItems + extraIssues.length],
      ['Last scan', report?.finishedAt ? new Date(report.finishedAt).toISOString().slice(0, 16).replace('T', ' ') : ''],
      ['Downloaded', new Date().toISOString().slice(0, 16).replace('T', ' ')],
      ['Note', 'Includes records still on hold. Confirm dates, prices and availability before publishing.'],
      ['Made with Scraper', creditLine()]
    ] },
    { name: 'Locations', headers: ['Location', 'Address', 'Type', 'Latitude', 'Longitude', 'Programs', 'Status', 'Notes', 'Location ID'], rows: locations.map((l) => [
      text(l.fields.name), address(l.fields), text(obj(l.fields.kind).kind ?? l.fields.type), l.fields.latitude as Cell, l.fields.longitude as Cell,
      offerings.filter((o) => o.locationId === l.id).length, status(l), text(l.fields.notes), l.id]) },
    { name: 'Programs', headers: ['Program', 'Location', 'Activity', 'Category', 'Ages', 'Grades', 'Price', 'Currency', 'Price unit', 'Sessions', 'Minutes', 'Booking link', 'Description', 'Status', 'Program ID'], rows: offerings.map((o) => {
      const p = obj(o.fields.pricing);
      return [text(o.fields.name), name(o.locationId), text(o.fields.activity), text(o.fields.category), ages(o.fields.age_range), text(o.fields.grades),
        p.baseCost as Cell, text(p.currency), text(p.unit), sessionCount.get(o.id) ?? 0, o.fields.duration_minutes as Cell, text(o.fields.booking_url ?? o.fields.offering_url),
        text(o.fields.description), status(o), o.id];
    }) },
    { name: 'Sessions', headers: ['Program', 'Session', 'Location', 'Start date', 'End date', 'Times', 'Ages', 'Price', 'Currency', 'Availability', 'Status', 'Page', 'Session ID'], rows: sessions
      .slice().sort((a, b) => name(a.offeringId).localeCompare(name(b.offeringId)) || String(a.fields.start_date ?? '').localeCompare(String(b.fields.start_date ?? '')))
      .map((s) => {
        const p = obj(s.fields.pricing);
        return [name(s.offeringId), text(s.fields.name), name(s.locationId), text(s.fields.start_date), text(s.fields.end_date), times(s.fields.timeslots), ages(s.fields.age_range),
          p.baseCost as Cell, text(p.currency), text(s.fields.availability), status(s), text(s.fields.source_url), s.id];
      }) },
    { name: 'Checks', headers: ['Record', 'Type', 'Severity', 'Detail', 'Finding', 'Record ID'], rows: [...quality.issues, ...extraIssues.map((i) => ({ ...i, severity: 'review' as const }))].map((i) => {
      const r = byId.get(i.recordId);
      return [text(r?.fields.name), ({ provider: 'Provider', location: 'Location', offering: 'Program', session: 'Session' } as Record<string, string>)[r?.kind ?? ''] ?? '',
        i.severity === 'error' ? 'Problem to fix' : 'Check', i.field, i.message, i.recordId];
    }) }
  ];
  return buildWorkbook(sheets);
}

// Short plain-text overview of one provider, for copying into an email or printing.
export function catalogSummary(db: Storage, records: Records, providerId: string) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const provider = byId.get(providerId)!;
  const live = records.filter((r) => !r.effectiveDiscarded && !r.expired);
  const locations = live.filter((r) => r.kind === 'location');
  const offerings = live.filter((r) => r.kind === 'offering');
  const sessions = live.filter((r) => r.kind === 'session');
  const quality = auditCatalog(records, provider.asOfDate);
  const report = db.latestCatalogExtraction(providerId);
  const money = (p: Record<string, unknown>) => typeof p.baseCost === 'number' ? (p.currency && p.currency !== 'USD' ? p.currency + ' ' : '$') + p.baseCost + (p.unit ? ' per ' + String(p.unit).toLowerCase().replace(/^per_?/, '') : '') : '';
  const held = live.filter((r) => r.kind !== 'provider' && (r.onHold || r.effectiveHold)).length;
  const lines: string[] = [text(provider.fields.name), text(provider.fields.website_url)];
  const about = text(provider.fields.description);
  if (about) lines.push('', about.length > 400 ? about.slice(0, 400) + '…' : about);
  lines.push('', locations.length + ' location' + (locations.length === 1 ? '' : 's') + ' · ' + offerings.length + ' program' + (offerings.length === 1 ? '' : 's') + ' · ' + sessions.length + ' session' + (sessions.length === 1 ? '' : 's'));
  if (report?.finishedAt) lines.push('Last scanned ' + new Date(report.finishedAt).toISOString().slice(0, 10));
  if (locations.length) {
    lines.push('', 'LOCATIONS');
    for (const l of locations.slice(0, 40)) lines.push('• ' + text(l.fields.name) + (address(l.fields) ? ' — ' + address(l.fields) : ''));
    if (locations.length > 40) lines.push('…and ' + (locations.length - 40) + ' more');
  }
  if (offerings.length) {
    lines.push('', 'PROGRAMS');
    for (const o of offerings.slice(0, 60)) {
      const own = sessions.filter((s) => s.offeringId === o.id).map((s) => String(s.fields.start_date ?? '')).filter(Boolean).sort();
      const facts = [ages(o.fields.age_range) && 'ages ' + ages(o.fields.age_range), money(obj(o.fields.pricing)),
        own.length ? own.length + ' session' + (own.length === 1 ? '' : 's') + (own[0] ? ', ' + own[0] + (own.length > 1 && own.at(-1) !== own[0] ? ' to ' + own.at(-1) : '') : '') : ''].filter(Boolean);
      lines.push('• ' + text(o.fields.name) + (facts.length ? ' — ' + facts.join(', ') : ''));
    }
    if (offerings.length > 60) lines.push('…and ' + (offerings.length - 60) + ' more');
  }
  lines.push('', 'STATUS');
  lines.push(held ? held + ' record' + (held === 1 ? ' is' : 's are') + ' on hold for review.' : 'Everything has been reviewed.');
  if (quality.errors || quality.reviewItems) lines.push(quality.errors + ' problem' + (quality.errors === 1 ? '' : 's') + ' to fix, ' + quality.reviewItems + ' detail' + (quality.reviewItems === 1 ? '' : 's') + ' to check.');
  lines.push('', 'Collected from the public website. Confirm dates, prices and availability before publishing.');
  lines.push('Made with Scraper · ' + creditLine());
  return lines.join('\n');
}
