import { request, notify, initializeConnections } from './app.js';
const $ = s => document.querySelector(s);
const routes = { overview: 'Overview', catalog: 'Catalog', sources: 'Sources & crawls', recipes: 'Extraction recipes', jobs: 'Extraction jobs', review: 'Review & exports', model: 'Model & rules', connections: 'AI connections' };
let state, profiles = [], providerId = '', route, editing = null, recipeId = '', detail = null;
const api = (path, method = 'GET', body) => request('/api/workspace/' + path, method, body);
const query = () => '?providerId=' + encodeURIComponent(providerId);
function el(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined)
    n.textContent = String(text); if (cls)
    n.className = cls; return n; }
function button(text, action, cls = 'secondary') { const b = el('button', text, cls); b.type = 'button'; b.addEventListener('click', () => run(action)); return b; }
async function run(action) { try {
    await action();
}
catch (e) {
    notify(e.message, true);
} }
function field(form, label, name, value = '', type = 'text', required = false) { const l = el('label', label), n = el(type === 'textarea' ? 'textarea' : 'input'); n.name = name; if (type !== 'textarea')
    n.type = type; n.value = value ?? ''; n.required = required; l.append(n); form.append(l); return n; }
function select(form, label, name, items, value = '') { const l = el('label', label), n = el('select'); n.name = name; for (const [id, title] of items) {
    const o = el('option', title);
    o.value = id;
    n.append(o);
} n.value = value; if (n.selectedIndex < 0)
    n.selectedIndex = 0; l.append(n); form.append(l); return n; }
function check(form, label, name, checked = false) { const l = el('label', undefined, 'consent-row'), n = el('input'); n.type = 'checkbox'; n.name = name; n.checked = checked; l.append(n, document.createTextNode(label)); form.append(l); return n; }
function submit(form, text, action) { const b = el('button', text, 'primary'); b.type = 'submit'; form.append(b); form.addEventListener('submit', e => { e.preventDefault(); run(() => action(Object.fromEntries(new FormData(form)), form)); }); }
function json(text, label = 'JSON') { try {
    return JSON.parse(text);
}
catch {
    throw new Error(label + ' must be valid JSON.');
} }
function pre(value) { const n = el('pre', typeof value === 'string' ? value : JSON.stringify(value, null, 2), 'json-preview'); return n; }
function panel(title, parent) { const n = el('section', undefined, 'work-panel'); n.append(el('h2', title)); parent.append(n); return n; }
function table(headers, rows, parent) { if (!rows.length) {
    parent.append(el('p', 'Nothing here yet.', 'empty-list'));
    return;
} const wrap = el('div', undefined, 'table-wrap'), t = el('table'), head = el('tr'); for (const h of headers)
    head.append(el('th', h)); t.append(head); for (const row of rows) {
    const tr = el('tr');
    for (const value of row) {
        const td = el('td');
        if (value instanceof Node)
            td.append(value);
        else
            td.textContent = String(value ?? '—');
        tr.append(td);
    }
    t.append(tr);
} wrap.append(t); parent.append(wrap); }
function actions(...items) { const n = el('div', undefined, 'row-actions'); n.append(...items); return n; }
function fileInput(parent, label, accept, action) { const n = field(parent, label, 'upload', '', 'file'); n.accept = accept; n.addEventListener('change', () => run(async () => { if (n.files[0])
    await action(n.files[0]); n.value = ''; })); }
function download(snapshot, name) { const blob = new Blob([snapshot.json ?? JSON.stringify(snapshot, null, 2)], { type: 'application/json' }), url = URL.createObjectURL(blob), a = el('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
async function refresh() { state = await api('state' + query()); profiles = (await request('/api/state')).profiles; if (!providerId && state.providers.length) {
    providerId = state.providers[0].id;
    state = await api('state' + query());
} render(); }
async function navigate() { route = Object.hasOwn(routes, location.hash.slice(1)) ? location.hash.slice(1) : location.pathname === '/settings' ? 'connections' : 'overview'; editing = null; detail = null; $('#workspace').hidden = route !== 'connections'; $('#connections-heading').hidden = route !== 'connections'; $('#workbench').hidden = route === 'connections'; try {
    await refresh();
    $('#session-gate').hidden = true;
    if (route === 'connections')
        await initializeConnections();
}
catch (e) {
    notify(e.message, true);
} }
function render() {
    const nav = $('#workspace-nav');
    nav.replaceChildren();
    for (const [id, label] of Object.entries(routes)) {
        const a = el('a', label);
        a.href = '#' + id;
        if (id === route)
            a.setAttribute('aria-current', 'page');
        nav.append(a);
    }
    const root = $('#workbench');
    root.replaceChildren();
    if (route === 'connections')
        return;
    const heading = el('div', undefined, 'page-heading');
    const intro = el('div');
    intro.append(el('p', 'LOCAL WORKSPACE', 'eyebrow'), el('h1', routes[route]));
    heading.append(intro);
    root.append(heading);
    const toolbar = el('div', undefined, 'work-toolbar');
    const s = select(toolbar, 'Business provider', 'provider', [['', 'Choose a provider'], ...state.providers.map(p => [p.id, p.name])], providerId);
    s.addEventListener('change', () => run(async () => { providerId = s.value; editing = null; detail = null; await refresh(); }));
    toolbar.append(button('Refresh', refresh));
    root.append(toolbar);
    ({ overview, catalog, sources, recipes, jobs, review, model })[route](root);
}
function needProvider(root) { if (providerId)
    return false; root.append(el('p', 'Add a business provider in Catalog to get started.', 'notice')); return true; }
function overview(root) { root.append(el('p', 'Collect source pages, extract fields, review evidence, and maintain your local catalog.', 'intro')); const grid = el('div', undefined, 'metric-grid'); for (const [n, label] of [[state.records.length, 'Catalog records'], [state.sources.length, 'Saved pages'], [state.extractionJobs.filter(j => j.state === 'queued').length, 'Queued extractions'], [state.drafts.length, 'Draft revisions']]) {
    const box = el('div', undefined, 'metric');
    box.append(el('strong', n), el('span', label));
    grid.append(box);
} root.append(grid); const p = panel('Your workflow', root); for (const [hash, text] of [['catalog', '1. Add a provider, then its locations, offerings and sessions.'], ['sources', '2. Save HTML or start a bounded website crawl.'], ['connections', '3. Configure an API account or a signed-in CLI.'], ['recipes', '4. Define the scalar fields and evidence rules.'], ['jobs', '5. Queue an extraction and confirm before sending pages.'], ['review', '6. Review the draft, approve it and download the result.']]) {
    const a = el('a', text, 'workflow-link');
    a.href = '#' + hash;
    p.append(a);
} const note = panel('Current boundaries', root); note.append(el('p', 'All catalog records start on hold. No jobs start automatically. Exports are local files; there is no Povio publishing connection. AI extraction currently supports flat scalar fields. Full nested model validation is pending.')); }
function catalog(root) {
    const p = panel('Catalog records', root);
    p.append(button('New record', () => { editing = { kind: 'provider', fields: {}, onHold: true, satelliteIds: [] }; render(); }));
    if (providerId)
        p.append(button('Download hierarchy', async () => download(await api('export' + query() + '&kind=catalog'), 'gaggle-catalog.json')));
    fileInput(p, 'Import a nested Gaggle JSON file', '.json', async (file) => { const document = json(await file.text()); if (!confirm('Import this hierarchy locally? Every imported record will be held for review. Existing IDs cannot be overwritten.'))
        return; const result = await api('catalog/import', 'POST', { document, consent: true }); providerId = result.providerId; await refresh(); notify(result.imported + ' records imported on hold.'); });
    table(['Record', 'Kind', 'State', 'Version', 'Actions'], state.records.map(r => [r.fields.name, r.kind, r.effectiveDiscarded ? 'Archived' : r.effectiveHold ? 'On hold' : 'Ready', r.version, actions(button('Edit', () => { editing = r; render(); }), button('History', async () => { detail = await api('catalog/history?id=' + encodeURIComponent(r.id)); render(); }))]), p);
    if (detail) {
        const d = panel('Record history', root);
        d.append(pre(detail), button('Close history', () => { detail = null; render(); }));
    }
    if (!editing)
        return;
    const e = editing, p2 = panel(e.id ? 'Edit record' : 'Create record', root), f = el('form', undefined, 'work-form');
    p2.append(f);
    const kind = select(f, 'Record type', 'kind', Object.keys({ provider: 1, location: 1, offering: 1, session: 1 }).map(k => [k, k]), e.kind);
    kind.disabled = !!e.id;
    kind.addEventListener('change', () => { editing = { kind: kind.value, fields: {}, onHold: true, satelliteIds: [] }; render(); });
    field(f, 'Name', 'name', e.fields.name ?? '', 'text', true);
    if (e.kind === 'provider')
        field(f, 'Website (HTTPS)', 'website', e.fields.website_url ?? '', 'url', true);
    else if (!providerId) {
        f.append(el('p', 'Choose an existing provider above.'));
        return;
    }
    if (['offering', 'session'].includes(e.kind)) {
        select(f, e.kind === 'session' ? 'Venue location' : 'Primary location', 'locationId', [['', 'Choose a location'], ...state.records.filter(r => r.kind === 'location').map(r => [r.id, r.fields.name])], e.locationId ?? '');
        const satellites = select(f, 'Satellite locations (optional; select multiple)', 'satellites', state.records.filter(r => r.kind === 'location').map(r => [r.id, r.fields.name]));
        satellites.multiple = true;
        for (const option of satellites.options)
            option.selected = e.satelliteIds.includes(option.value);
    }
    if (e.kind === 'session')
        select(f, 'Parent offering', 'offeringId', [['', 'Choose an offering'], ...state.records.filter(r => r.kind === 'offering').map(r => [r.id, r.fields.name])], e.offeringId ?? '');
    if (e.kind === 'offering')
        select(f, 'Activity', 'activity', ['sports', 'classes', 'parties', 'camps'].map(k => [k, k]), e.fields.activity ?? 'camps');
    const extra = { ...e.fields };
    delete extra.name;
    delete extra.website_url;
    delete extra.activity;
    field(f, 'Additional model fields (JSON; null keeps inheritance)', 'fields', JSON.stringify(extra, null, 2), 'textarea', true);
    check(f, 'Keep on hold', 'hold', e.onHold);
    check(f, 'Archive this record (restore by clearing)', 'discarded', e.discarded);
    field(f, 'Reason for this change', 'reason', '', 'text', true);
    submit(f, 'Save record', async (v, form) => { const fields = json(v.fields); fields.name = v.name; if (e.kind === 'provider')
        fields.website_url = v.website; if (e.kind === 'offering')
        fields.activity = v.activity; const body = { ...(e.id ? { id: e.id } : {}), kind: e.kind, ...(e.kind !== 'provider' ? { providerId } : {}), locationId: v.locationId || null, offeringId: v.offeringId || null, satelliteIds: form.elements.satellites ? Array.from(form.elements.satellites.selectedOptions, o => o.value) : [], fields, onHold: form.elements.hold.checked, discarded: form.elements.discarded.checked, expectedVersion: e.version ?? null, reason: v.reason }; const saved = await api('catalog', 'POST', body); if (e.kind === 'provider')
        providerId = saved.id; editing = null; await refresh(); notify('Catalog record saved.'); });
    f.append(button('Cancel edit', () => { editing = null; render(); }));
}
function sources(root) {
    if (needProvider(root))
        return;
    const provider = state.providers.find(p => p.id === providerId);
    const p = panel('Save source HTML', root);
    p.append(el('p', 'Upload a page you saved or paste HTML. This records a manual source; it does not claim a website visit. Only URLs from this provider’s website are accepted.'));
    const f = el('form', undefined, 'work-form');
    p.append(f);
    field(f, 'Original page URL', 'url', provider?.website, 'url', true);
    const html = field(f, 'Page HTML', 'html', '', 'textarea', true);
    fileInput(f, 'Load an HTML file', '.html,.htm', async (file) => { if (file.size > 250000)
        throw new Error('Choose an HTML file below 250 KB.'); html.value = await file.text(); });
    submit(f, 'Save source', async (v) => { await api('sources', 'POST', { providerId, url: v.url, html: v.html }); await refresh(); notify('Source saved.'); });
    const crawl = panel('Website crawl', root);
    crawl.append(el('p', 'Reads public HTTPS pages with robots checks and one-second pacing. Browser rendering is unavailable. A new crawl is paused until you start it.'));
    const c = el('form', undefined, 'work-form');
    crawl.append(c);
    field(c, 'Starting URL', 'url', provider?.website, 'url', true);
    const max = field(c, 'Maximum pages', 'pages', 10, 'number', true);
    max.min = 1;
    max.max = 100;
    const depth = field(c, 'Link depth', 'depth', 1, 'number', true);
    depth.min = 0;
    depth.max = 5;
    check(c, 'I authorize collecting pages from this provider’s website.', 'consent');
    submit(c, 'Create paused crawl', async (v, form) => { if (!form.elements.consent.checked)
        throw new Error('Confirm website collection first.'); await api('runs', 'POST', { providerId, seedUrl: v.url, maxPages: Number(v.pages), maxDepth: Number(v.depth), consent: true }); await refresh(); });
    table(['State', 'Pages saved / total', 'Failed', 'Actions'], state.runs.map(r => [r.state, r.done + ' / ' + r.total, r.failed, actions(...(r.state !== 'cancelled' ? [button(r.active ? 'Pause' : 'Start', async () => { const action = r.active ? 'pause' : 'start'; if (action === 'start' && !confirm('Start collecting pages from this provider’s website?'))
                return; await api('run/control', 'POST', { providerId, id: r.id, action, consent: true }); await refresh(); }), button('Cancel', async () => { await api('run/control', 'POST', { providerId, id: r.id, action: 'cancel' }); await refresh(); })] : []), button('Details', async () => { detail = await api('run' + query() + '&id=' + encodeURIComponent(r.id)); render(); }))]), crawl);
    const pages = panel('Saved pages', root);
    table(['URL', 'Source', 'Observed', 'Actions'], state.sources.map(s => [s.finalUrl, s.sourceKind, new Date(s.observedAt).toLocaleString(), button('Preview', async () => { detail = await api('source' + query() + '&id=' + encodeURIComponent(s.id)); render(); })]), pages);
    if (detail) {
        const d = panel('Source details', root);
        d.append(pre(detail), button('Close details', () => { detail = null; render(); }));
    }
}
function recipes(root) {
    const p = panel('Saved recipes', root);
    p.append(el('p', 'A recipe freezes its schema, rules, and context for each queued job. Fields currently support text, number, integer and boolean values.'));
    p.append(button('New recipe', () => { recipeId = ''; editing = {}; render(); }));
    table(['Name', 'Fields', 'Actions'], state.recipes.map(r => [r.name, Object.keys(r.schema.properties ?? {}).join(', '), button('Edit', () => { recipeId = r.id; editing = r; render(); })]), p);
    if (!editing)
        return;
    const e = editing, f = el('form', undefined, 'work-form'), editor = panel('Recipe editor', root);
    editor.append(f);
    field(f, 'Recipe name', 'name', e.name ?? '', 'text', true);
    const fields = el('div', undefined, 'recipe-fields');
    f.append(fields);
    function addField(name = '', type = 'string', required = true, instruction = '', mandatory = true, inference = false) { const row = el('div', undefined, 'recipe-field'); field(row, 'Field name', 'field', name, 'text', true); select(row, 'Value type', 'type', ['string', 'number', 'integer', 'boolean'].map(t => [t, t]), type); check(row, 'Required', 'required', required); field(row, 'Evidence instruction', 'instruction', instruction, 'text', true); check(row, 'Mandatory rule', 'mandatory', mandatory); check(row, 'Allow inference (requires reviewer acknowledgement)', 'inference', inference); row.append(button('Remove field', () => row.remove(), 'text-button')); fields.append(row); }
    for (const [name, definition] of Object.entries(e.schema?.properties ?? { name: { type: 'string' } })) {
        const rule = e.rules?.find(r => r.fieldPath === name);
        addField(name, Array.isArray(definition.type) ? definition.type.find(t => t !== 'null') : definition.type, e.schema?.required?.includes(name) ?? true, rule?.instruction ?? 'Copy the value only when supported by a direct source quote.', rule?.mandatory ?? true, rule?.allowInference ?? false);
    }
    f.append(button('Add field', () => addField()));
    field(f, 'Shared context', 'context', e.context?.entries?.map(x => x.text).join('\n\n') ?? '', 'textarea');
    field(f, 'Context character budget', 'budget', e.context?.maxCharacters ?? 4000, 'number', true);
    submit(f, 'Save recipe', async (v) => { const properties = {}, required = [], rules = []; for (const row of fields.children) {
        const value = n => row.querySelector('[name="' + n + '"]').value, name = value('field');
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || Object.hasOwn(properties, name))
            throw new Error('Use unique field names with letters, numbers and underscores.');
        properties[name] = { type: [value('type'), 'null'] };
        if (row.querySelector('[name="required"]').checked)
            required.push(name);
        rules.push({ id: 'rule-' + name, fieldPath: name, instruction: value('instruction'), mandatory: row.querySelector('[name="mandatory"]').checked, allowInference: row.querySelector('[name="inference"]').checked });
    } await api('recipes', 'PUT', { ...(recipeId ? { id: recipeId } : {}), expectedHash: e.configurationHash ?? null, recipe: { name: v.name, schema: { type: 'object', properties, required, additionalProperties: false }, rules, context: { maxCharacters: Number(v.budget), entries: v.context.trim() ? [{ id: 'workspace-context', source: 'workspace recipe', text: v.context }] : [] } } }); editing = null; await refresh(); notify('Recipe saved.'); });
}
function jobs(root) {
    if (needProvider(root))
        return;
    const p = panel('Queue an extraction', root), f = el('form', undefined, 'work-form');
    p.append(el('p', 'Queueing saves a plan. Starting sends selected source text to your chosen AI account and uses its credits or subscription quota.'));
    p.append(f);
    select(f, 'AI connection', 'profileId', [['', 'Choose an enabled connection'], ...profiles.filter(p => p.profile.enabled).map(p => [p.profile.id, p.profile.id + ' · ' + p.profile.model])]);
    select(f, 'Recipe', 'recipeId', [['', 'Choose a recipe'], ...state.recipes.map(r => [r.id, r.name])]);
    select(f, 'Catalog record', 'recordKey', [['', 'Choose a catalog record'], ...state.records.map(r => [r.id, r.kind + ' · ' + r.fields.name])]);
    const pages = el('fieldset');
    pages.append(el('legend', 'Source pages (up to 20)'));
    for (const source of state.sources)
        check(pages, source.finalUrl, 'source-' + source.id);
    f.append(pages);
    submit(f, 'Queue extraction', async (v, form) => { const pageIds = state.sources.filter(s => form.elements['source-' + s.id].checked).map(s => s.id); if (!v.profileId || !v.recipeId || !v.recordKey || !pageIds.length)
        throw new Error('Choose a connection, recipe, record, and at least one page.'); await api('extractions', 'POST', { providerId, profileId: v.profileId, recipeId: v.recipeId, recordKey: v.recordKey, pageIds }); await refresh(); notify('Extraction queued. No AI call has run yet.'); });
    const list = panel('Jobs', root);
    table(['Record', 'State', 'Attempts', 'Last result', 'Actions'], state.extractionJobs.map(j => [state.records.find(r => r.id === j.recordKey)?.fields.name ?? j.recordKey, j.cancelled ? 'cancelled' : j.active ? 'running' : j.state, j.attempts + ' / ' + j.maxAttempts, j.lastError ?? '—', actions(...(['queued', 'leased'].includes(j.state) && !j.active ? [button('Start', async () => { const profile = profiles.find(p => p.adapterId === j.adapterId && p.profile.enabled); if (!profile)
                throw new Error('The original connection changed or is disabled. Queue a new extraction.'); if (!confirm('Send the saved pages for this job to ' + profile.profile.id + '? This uses your AI account quota.'))
                return; await api('extraction/control', 'POST', { providerId, id: j.id, profileId: profile.profile.id, action: 'start', consent: true }); await refresh(); })] : []), ...(['queued', 'leased'].includes(j.state) ? [button('Cancel', async () => { await api('extraction/control', 'POST', { providerId, id: j.id, action: 'cancel' }); await refresh(); })] : []))]), list);
}
function review(root) {
    if (needProvider(root))
        return;
    const p = panel('Draft revisions', root);
    table(['Record', 'Checks', 'Issues', 'Actions'], state.drafts.map(d => [state.records.find(r => r.id === d.recordKey)?.fields.name ?? d.recordKey, d.status, d.issueCount, button('Review', async () => { detail = await api('draft' + query() + '&id=' + d.hash); render(); })]), p);
    if (detail) {
        const d = detail.document, record = state.records.find(r => r.id === d.recordKey), r = panel('Review source evidence', root);
        r.append(el('p', 'Draft: ' + detail.hash), el('p', 'Previous approved revision: ' + (detail.currentApprovedRevision ?? 'none')));
        table(['Field', 'Current catalog value', 'Draft value'], Object.entries(d.data).map(([key, value]) => [key, JSON.stringify(record?.fields[key] ?? null), JSON.stringify(value)]), r);
        const evidence = el('details');
        evidence.append(el('summary', 'Facts, source quotes, validation and review history'), pre({ facts: d.facts, issues: d.issues, validation: d.validation, reviews: detail.reviews }));
        r.append(evidence);
        const f = el('form', undefined, 'work-form');
        r.append(f);
        field(f, 'Reviewer name', 'reviewer', '', 'text', true);
        field(f, 'Reason', 'reason', '', 'textarea', true);
        select(f, 'Decision', 'decision', [['approve', 'Approve'], ['reject', 'Reject']]);
        check(f, 'I acknowledge and accept inferred values in this revision.', 'inferred');
        submit(f, 'Record decision', async (v, form) => { await api('reviews', 'POST', { providerId, revisionId: detail.hash, decision: v.decision, reviewer: v.reviewer, reason: v.reason, expectedApprovedRevision: detail.currentApprovedRevision, allowInferred: form.elements.inferred.checked }); detail = await api('draft' + query() + '&id=' + detail.hash); await refresh(); notify('Review decision recorded.'); });
        if (record && detail.currentApprovedRevision === detail.hash)
            r.append(button('Apply approved fields to catalog', async () => { if (!confirm('Apply these approved fields to the matching catalog record? Hold and archive settings are preserved.'))
                return; await api('catalog/apply', 'POST', { providerId, recordId: record.id, revisionId: detail.hash, expectedVersion: record.version }); await refresh(); notify('Approved fields applied.'); }));
    }
    const exports = panel('Local exports', root);
    exports.append(el('p', 'Approved extraction records and the internal catalog are separate downloads. Neither is a Povio import payload.'));
    exports.append(button('Download approved records', async () => download(await api('export' + query() + '&kind=approved'), 'approved-records.json')), button('Download catalog hierarchy', async () => download(await api('export' + query() + '&kind=catalog'), 'gaggle-catalog.json')));
}
function model(root) { const p = panel('Current model & rules', root); p.append(el('p', 'Provider → Location → Offering → Session. Sessions have a parent offering and a venue location. Null, false and empty values remain distinct. Records start on hold, and archive actions can be reversed.')); p.append(el('p', 'Catalog validation is provisional. AI extraction supports flat scalar fields only. Nested field mapping, full Gaggle conformance and Povio publishing are pending. The reference hierarchy contains illustrative data.')); p.append(button('Read rule baseline', async () => { detail = await api('domain'); render(); })); if (detail)
    p.append(pre(detail)); }
window.addEventListener('hashchange', () => run(navigate));
await navigate();
// Poll only while work is active, and preserve forms and detailed review state.
setInterval(() => { if (state && (state.runs.some(r => r.active) || state.extractionJobs.some(j => j.active)) && ['jobs', 'sources'].includes(route) && !$('#workbench input:focus, #workbench textarea:focus, #workbench select:focus'))
    run(refresh); }, 2500);
