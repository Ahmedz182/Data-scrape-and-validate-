// "Compared with the previous scan": what a re-scan added, refreshed, could not
// find, and where the website now disagrees with a record you kept.
const LABELS = { age_range: 'Ages', pricing: 'Price', booking_url: 'Booking link', start_date: 'Start date', end_date: 'End date', timeslots: 'Times', availability: 'Availability', description: 'Description', name: 'Name' };
const label = (field) => LABELS[field] ?? field.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const money = (n) => typeof n === 'number' ? '$' + (Number.isInteger(n) ? n : n.toFixed(2)) : null;
export function showValue(field, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number' || typeof value === 'string') return String(value).length > 220 ? String(value).slice(0, 220) + '…' : String(value);
  if (field === 'pricing' && typeof value === 'object' && 'baseCost' in value) return money(value.baseCost) ?? '—';
  if (field === 'age_range' && typeof value === 'object') {
    const years = (m) => (m % 12 ? (m / 12).toFixed(1) : m / 12);
    if (value.minMonths != null && value.maxMonths != null) return 'Ages ' + years(value.minMonths) + '–' + years(value.maxMonths);
  }
  if (field === 'description' && typeof value === 'object' && value.overview) return showValue('', value.overview);
  const text = JSON.stringify(value);
  return text.length > 160 ? text.slice(0, 160) + '…' : text;
}

export function changeSummary(c) {
  const parts = [];
  if (c.added) parts.push(c.added + ' new');
  if (c.updated) parts.push(c.updated + ' updated');
  if (c.differs) parts.push(c.differs + ' to compare');
  if (c.missing) parts.push(c.missing + ' not found');
  return parts.join(' · ');
}

export function renderComparison(root, comparison, { el, button, api, refresh, notify, providerId }) {
  const counts = { added: comparison.added.length, updated: comparison.updated.length, differs: comparison.differs.length, missing: comparison.missing.length };
  const section = el('section', undefined, 'work-panel scan-compare');
  section.id = 'scan-compare';
  section.append(el('h2', 'Compared with the previous scan'));
  if (!counts.added && !counts.updated && !counts.differs && !counts.missing) {
    section.append(el('p', 'Nothing changed since the previous scan.'));
    root.append(section);
    return;
  }
  section.append(el('p', changeSummary(counts) + '.', 'compare-summary'));
  const link = (item) => { const a = el('a', item.name); a.href = '#catalog/' + item.kind + '/' + item.id; return a; };
  const kindLabel = (kind) => ({ location: 'Location', offering: 'Program', session: 'Session' })[kind] ?? kind;
  const valueTable = (fields, headers, keys) => {
    const wrap = el('div', undefined, 'table-wrap compare-table');
    const table = el('table');
    const head = el('tr');
    for (const h of headers) head.append(el('th', h));
    table.append(head);
    for (const f of fields) {
      const row = el('tr');
      row.append(el('td', label(f.field)), el('td', showValue(f.field, f[keys[0]]), 'compare-old'), el('td', showValue(f.field, f[keys[1]]), 'compare-new'));
      table.append(row);
    }
    wrap.append(table);
    return wrap;
  };
  const group = (title, open, note) => {
    const d = el('details', undefined, 'compare-group');
    d.open = open;
    d.append(el('summary', title));
    if (note) d.append(el('p', note, 'field-note'));
    section.append(d);
    return d;
  };
  if (counts.differs) {
    const d = group('Website now says something different (' + counts.differs + ')', true,
      'You reviewed or edited these, so the scan kept your version. Compare and choose which to keep.');
    for (const item of comparison.differs) {
      const card = el('article', undefined, 'compare-card');
      const head = el('div', undefined, 'compare-card-head');
      head.append(link(item), el('span', kindLabel(item.kind), 'badge neutral'));
      card.append(head, valueTable(item.fields, ['Detail', 'You have', 'Website now says'], ['before', 'after']));
      const actions = el('div', undefined, 'actions');
      actions.append(
        button('Use new value', async () => { await api('scan/compare', 'POST', { providerId, recordId: item.id, action: 'use_new' }); notify('Updated “' + item.name + '”. It is back on hold for review.'); await refresh(); }, 'primary'),
        button('Keep mine', async () => { await api('scan/compare', 'POST', { providerId, recordId: item.id, action: 'keep' }); await refresh(); })
      );
      card.append(actions);
      d.append(card);
    }
  }
  if (counts.updated) {
    const d = group('Updated automatically (' + counts.updated + ')', false, 'These had not been reviewed yet, so they were refreshed from the website.');
    for (const item of comparison.updated) {
      const card = el('article', undefined, 'compare-card');
      const head = el('div', undefined, 'compare-card-head');
      head.append(link(item), el('span', kindLabel(item.kind), 'badge neutral'));
      card.append(head, valueTable(item.fields, ['Detail', 'Before', 'Now'], ['before', 'after']));
      d.append(card);
    }
  }
  const list = (title, items, note) => {
    if (!items.length) return;
    const d = group(title + ' (' + items.length + ')', false, note);
    const ul = el('ul', undefined, 'compare-list');
    for (const item of items) { const li = el('li'); li.append(link(item), el('span', ' · ' + kindLabel(item.kind), 'muted')); ul.append(li); }
    d.append(ul);
  };
  list('New', comparison.added, 'Found for the first time and held for review.');
  list('Not found this time', comparison.missing, 'These may have ended or moved. They are kept until you archive them.');
  root.append(section);
}
