import { createDiscoveryUI } from './discovery.js';
import { createCatalogUI } from './catalog.js';
import { createHomeUI } from './home.js';
import { renderComparison } from './compare.js';
import { request, notify, initializeConnections } from './app.js';
const $ = (s) => document.querySelector(s);
const routes = {
  overview:'Home', catalog:'Catalog', sources:'Website scans', quality:'Quality checks',
  review:'Review & exports', discovery:'Find missing records', recipes:'AI templates',
  jobs:'AI tasks', model:'Data rules', connections:'Settings'
};
const secondaryRoutes=new Set(['discovery','recipes','jobs','model','connections']);
let sourceDraft = {};
const extractionBatches = new Map();
let state,
  home = null,
  profiles = [],
  providerId = '',
  route,
  editing = null,
  recipeId = '',
  detail = null,
  catalogDirty = false,
  toolsOpen = null,
  previousHash = location.hash;
const catalogUI = createCatalogUI({
  defaults: () => state?.defaults,
  startProvider: async (name,url) => {
    const result=await api('collect','POST',{name,url,consent:true,renderJavascript:!!state.browser?.configured,includeImageDocuments:!!state.documents?.configured});
    sourceDraft={url};
    return result;
  },
  api: (...args) => api(...args),
  notify,
  helpers: {
    el,
    button,
    field,
    select,
    check,
    submit,
    panel,
    table,
    actions,
    json,
    pre,
    download,
    reviewButton
  },
  onProvider: (id) => {
    if(providerId!==id && route==='catalog' && !location.hash.startsWith('#catalog/new/provider'))sourceDraft={};
    providerId = id;
  },
  onDirty: (dirty) => {
    catalogDirty = dirty;
  }
});
const discoveryUI = createDiscoveryUI({
  api: (...args) => api(...args),
  notify,
  helpers: { el, button, field, select, check, submit, panel, table, pre },
  onChanged: () => refresh()
});
const homeUI = createHomeUI({
  api: (...args) => api(...args),
  notify,
  helpers: { el, reviewButton, excelButton, summaryButton },
  openProvider: (id, hash) => {
    providerId = id;
    sourceDraft = {};
    if (hash) location.hash = hash;
  },
  refresh: () => refresh(),
  isCurrent: () => route === 'overview' && document.visibilityState !== 'hidden'
});
const api = (path, method = 'GET', body) =>
  request('/api/workspace/' + path, method, body);
const query = () => '?providerId=' + encodeURIComponent(providerId);
function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
}
function button(text, action, cls = 'secondary') {
  const b = el('button', text, cls);
  b.type = 'button';
  b.addEventListener('click', () => run(action));
  return b;
}
async function run(action) {
  try {
    await action();
  } catch (e) {
    notify(e.message, true);
  }
}
function field(form, label, name, value = '', type = 'text', required = false) {
  const l = el('label', label),
    n = el(type === 'textarea' ? 'textarea' : 'input');
  n.name = name;
  if (type !== 'textarea') n.type = type;
  n.value = value ?? '';
  n.required = required;
  l.append(n);
  form.append(l);
  return n;
}
function select(form, label, name, items, value = '') {
  const l = el('label', label),
    n = el('select');
  n.name = name;
  n.setAttribute('aria-label', label);
  for (const [id, title] of items) {
    const o = el('option', title);
    o.value = id;
    n.append(o);
  }
  n.value = value;
  if (n.selectedIndex < 0) n.selectedIndex = 0;
  l.append(n);
  form.append(l);
  return n;
}
function check(form, label, name, checked = false) {
  const l = el('label', undefined, 'consent-row'),
    n = el('input');
  n.type = 'checkbox';
  n.name = name;
  n.checked = checked;
  l.append(n, document.createTextNode(label));
  form.append(l);
  return n;
}
function submit(form, text, action) {
  const b = el('button', text, 'primary');
  b.type = 'submit';
  form.append(b);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run(() => action(Object.fromEntries(new FormData(form)), form));
  });
}
function json(text, label = 'JSON') {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(label + ' must be valid JSON.');
  }
}
function pre(value) {
  const n = el(
    'pre',
    typeof value === 'string' ? value : JSON.stringify(value, null, 2),
    'json-preview'
  );
  return n;
}
function panel(title, parent) {
  const n = el('section', undefined, 'work-panel');
  n.append(el('h2', title));
  parent.append(n);
  return n;
}
function table(headers, rows, parent) {
  if (!rows.length) {
    parent.append(el('p', 'Nothing here yet.', 'empty-list'));
    return;
  }
  const wrap = el('div', undefined, 'table-wrap'),
    t = el('table'),
    head = el('tr');
  for (const h of headers) head.append(el('th', h));
  t.append(head);
  for (const row of rows) {
    const tr = el('tr');
    for (const value of row) {
      const td = el('td');
      if (value instanceof Node) td.append(value);
      else td.textContent = String(value ?? '—');
      tr.append(td);
    }
    t.append(tr);
  }
  wrap.append(t);
  parent.append(wrap);
}
function crawlTime(value,empty='Not recorded'){
 if(typeof value!=='number'||!Number.isFinite(value))return el('span',empty,'muted');
 const date=new Date(value),node=el('time',date.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'}));node.dateTime=date.toISOString();node.title=date.toLocaleString()+' · '+Intl.DateTimeFormat().resolvedOptions().timeZone;return node;
}
function crawlDurationText(ms){const seconds=Math.max(0,Math.floor(ms/1000)),hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60);return hours?hours+'h '+minutes+'m '+seconds%60+'s':minutes?minutes+'m '+seconds%60+'s':seconds+'s';}
function crawlDuration(run){
 if(run.timingStatus==='legacy'||run.elapsedMs==null)return el('span','Not recorded','muted');
 if(run.startedAt==null)return el('span','Not started','muted');
 const n=el('span',(run.timingStatus==='interrupted'?'≥ ':'')+crawlDurationText(run.elapsedMs),'crawl-duration');
 n.title=run.timingStatus==='interrupted'?'Known active time only; a previous app session was interrupted.':'Time spent reading pages; excludes pauses and checks.';
 if(run.state==='running'){n.dataset.crawlElapsed=String(run.elapsedMs);n.dataset.crawlAsOf=String(run.timingAsOf);n.dataset.crawlInterrupted=String(run.timingStatus==='interrupted');}
 return n;
}
function crawlStarted(run){const n=el('div',undefined,'crawl-timestamp');n.append(crawlTime(run.startedAt,run.createdAt==null?'Not recorded':'Not started'));if(run.finishedAt!=null){const end=el('small');end.append('Ended ',crawlTime(run.finishedAt));n.append(end);}return n;}
function crawlState(run){
 if(run.operationStatus==='extracting')return 'Finding programs';
 if(run.state==='completed'&&run.failureCodes?.includes('robots_disallowed'))return 'Done · the website blocked some pages';
 if(run.state==='failed'&&run.recovered===run.failed&&run.failed>0)return 'Earlier gaps recovered';
 if(run.state==='failed'&&run.failureCodes?.length===1&&run.failureCodes[0]==='robots_disallowed')return run.done>0?'Partly read · the website blocked some pages':'Blocked by the website';
 if(run.needsBrowser)return run.state==='completed'?'Page saved · Extra browser support needed':run.state+' · Extra browser support needed';
 return run.state==='failed'&&run.done>0?'Saved with gaps':run.state;
}

function actions(...items) {
  const n = el('div', undefined, 'row-actions');
  n.append(...items);
  return n;
}
function fileInput(parent, label, accept, action) {
  const n = field(parent, label, 'upload', '', 'file');
  n.accept = accept;
  n.addEventListener('change', () =>
    run(async () => {
      if (n.files[0]) await action(n.files[0]);
      n.value = '';
    })
  );
}
function reviewButton(id,name){
  const b=button('Download review ZIP',async()=>{
    b.disabled=true;
    b.textContent='Preparing files…';
    try{
      const response=await fetch('/api/workspace/export?kind=review&providerId='+encodeURIComponent(id),{credentials:'same-origin'});
      if(response.status===409)throw Error('The scan is still running. Download the results when it finishes.');
      if(response.status===401)throw Error('Reconnect using the private launch file.');
      if(!response.ok||response.headers.get('content-type')!=='application/zip')throw Error('Could not prepare the review files. Refresh and try again.');
      const url=URL.createObjectURL(await response.blob());
      const a=el('a');
      a.href=url;
      a.download=(String(name??'').replace(/[^a-z0-9]+/gi,'-').slice(0,80)||'Provider')+'-review.zip';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }finally{b.disabled=false;b.textContent='Download review ZIP';}
  });
  return b;
}
function excelButton(id,name){
  const label='Download Excel';
  const b=button(label,async()=>{
    b.disabled=true;
    b.textContent='Preparing…';
    try{
      const response=await fetch('/api/workspace/export?kind=xlsx&providerId='+encodeURIComponent(id),{credentials:'same-origin'});
      if(response.status===409)throw Error('The scan is still running. Download the results when it finishes.');
      if(response.status===401)throw Error('Reconnect using the private launch file.');
      if(!response.ok||!String(response.headers.get('content-type')).includes('spreadsheetml'))throw Error('Could not prepare the Excel file. Refresh and try again.');
      const url=URL.createObjectURL(await response.blob());
      const a=el('a');
      a.href=url;
      a.download=(String(name??'').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').slice(0,80)||'Provider')+'-catalog.xlsx';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }finally{b.disabled=false;b.textContent=label;}
  });
  return b;
}
// Plain-text overview in a dialog: copy it into an email, or print it.
function summaryButton(id){
  const b=button('Summary',async()=>{
    const {text}=await api('summary?providerId='+encodeURIComponent(id));
    const dialog=el('dialog',undefined,'summary-dialog');
    dialog.setAttribute('aria-labelledby','summary-title');
    const title=el('h2','Provider summary');
    title.id='summary-title';
    const body=el('pre',text,'summary-text');
    body.tabIndex=0;
    const actions=el('div',undefined,'actions');
    const copy=button('Copy',async()=>{
      try{await navigator.clipboard.writeText(text);}
      catch{const range=document.createRange();range.selectNodeContents(body);getSelection().removeAllRanges();getSelection().addRange(range);document.execCommand('copy');}
      copy.textContent='Copied';
      setTimeout(()=>{copy.textContent='Copy';},2000);
    },'primary');
    const print=button('Print',()=>{document.body.classList.add('printing-summary');window.print();});
    const close=button('Close',()=>dialog.close(),'text-button');
    actions.append(copy,print,close);
    dialog.append(title,body,actions);
    dialog.addEventListener('close',()=>{document.body.classList.remove('printing-summary');dialog.remove();});
    addEventListener('afterprint',()=>document.body.classList.remove('printing-summary'),{once:true});
    document.body.append(dialog);
    dialog.showModal();
    copy.focus();
  },'secondary');
  return b;
}
function download(snapshot, name) {
  const blob = new Blob([snapshot.json ?? JSON.stringify(snapshot, null, 2)], {
      type: 'application/json'
    }),
    url = URL.createObjectURL(blob),
    a = el('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function refresh() {
  if (route === 'overview') {
    home = await api('home');
    if (!providerId && home.providers.length) providerId = home.providers[0].id;
  } else if (route === 'catalog') {
    state = await api('state');
  } else {
    state = await api('state' + query());
    profiles = (await request('/api/state')).profiles;
    if (!providerId && state.providers.length) {
      providerId = state.providers[0].id;
      state = await api('state' + query());
    }
  }
  render();
}
async function navigate() {
  if (catalogDirty && !confirm('Discard unsaved record changes?')) {
    history.replaceState(null, '', previousHash || '/');
    return;
  }
  catalogDirty = false;
  toolsOpen = null;
  previousHash = location.hash;
  const section = location.hash.slice(1).split(/[/?]/)[0];
  route = Object.hasOwn(routes, section)
    ? section
    : location.pathname === '/settings'
      ? 'connections'
      : 'overview';
  editing = null;
  detail = null;
  $('#workspace').hidden = route !== 'connections';
  $('#connections-heading').hidden = route !== 'connections';
  $('#workbench').hidden = route === 'connections';
  try {
    await refresh();
    $('#session-gate').hidden = true;
    if (route === 'connections') await initializeConnections();
  } catch (e) {
    notify(e.message, true);
  }
}
window.addEventListener('beforeunload', (event) => {
  if (catalogDirty) {
    event.preventDefault();
    event.returnValue = '';
  }
});
function render() {
  // Sidebar: everyday screens stay visible, optional tools sit in a disclosure that
  // opens on its own when one of them is current, and Settings is pinned last.
  const nav = $('#workspace-nav');
  nav.replaceChildren();
  const link = (id) => {
    const a = el('a', routes[id], 'nav-link');
    a.href = '#' + id;
    if (id === route) a.setAttribute('aria-current', 'page');
    return a;
  };
  const primary = el('div', undefined, 'nav-group');
  const more = el('details', undefined, 'more-screens nav-group');
  const toggle = el('summary', 'More tools');
  const menu = el('div');
  more.append(toggle, menu);
  more.open = toolsOpen ?? (secondaryRoutes.has(route) && route !== 'connections');
  more.addEventListener('toggle', () => { toolsOpen = more.open; });
  for (const id of Object.keys(routes)) {
    if (id === 'connections') continue;
    (secondaryRoutes.has(id) ? menu : primary).append(link(id));
  }
  const pinned = el('div', undefined, 'nav-group nav-pinned');
  pinned.append(link('connections'));
  nav.append(primary, more, pinned);
  const mobileNav=el('label','Go to','workspace-mobile-nav'),mobileSelect=el('select');
  mobileSelect.setAttribute('aria-label','Workspace screen');
  for(const [id,label] of Object.entries(routes)){const option=el('option',label);option.value=id;option.selected=id===route;mobileSelect.append(option);}
  mobileSelect.addEventListener('change',()=>{location.hash='#'+mobileSelect.value;});mobileNav.append(mobileSelect);nav.append(mobileNav);
  const root = $('#workbench');
  root.dataset.route = route;
  root.replaceChildren();
  if (route === 'connections') return;
  if (route === 'catalog') {
    run(() => catalogUI.render(root, state));
    return;
  }
  if (route === 'overview') {
    homeUI.render(root, home);
    return;
  }
  const heading = el('div', undefined, 'page-heading');
  const intro = el('div');
  intro.append(el('h1', routes[route]));
  if(route==='sources'){
    const add=el('a','Add provider','primary');
    add.href='#catalog/new/provider';
    heading.append(add);
  }
  heading.prepend(intro);
  root.append(heading);
  const toolbar = el('div', undefined, 'work-toolbar');
  const s = select(
    toolbar,
    'Business provider',
    'provider',
    [['', 'Choose a provider'], ...state.providers.map((p) => [p.id, p.name])],
    providerId
  );
  if (route === 'sources' && !state.providers.length)
    s.parentElement.hidden = true;
  s.addEventListener('change', () =>
    run(async () => {
      providerId = s.value;
      sourceDraft = {};
      editing = null;
      detail = null;
      await refresh();
    })
  );
  toolbar.append(button('Refresh', refresh));
  if(!['model','recipes'].includes(route))root.append(toolbar);
  if (route === 'discovery') discoveryUI.render(root, state, providerId);
  else ({ sources, recipes, jobs, review, model, quality })[route](root);
}
function needProvider(root) {
  if (providerId) return false;
  root.append(
    el('p', 'Add a business provider in Catalog to get started.', 'notice')
  );
  return true;
}
const stages = {
  extracting:'Finding programs…',
  building_catalog:'Organising programs…',
  geocoding:'Looking up addresses…',
  checking_quality:'Checking results…'
};
function scanCounts(result) {
  const updated=result.updated??0;
  return result.created+' new · '+(updated?updated+' updated · ':'')+
    Math.max(0,result.reused-updated)+' unchanged';
}
function extractionStatus(r) {
  const result = r.extraction;
  if (r.state==='paused') return 'Paused';
  if (r.state==='cancelled') return 'Cancelled';
  if (r.state==='running') return 'After pages are read';
  if (!result) return r.active ? 'Starting…' : 'No results yet';
  if (result.state==='running') return r.active ? stages[result.stage] ?? 'Finding programs…' : 'Interrupted';
  if (result.state==='start_failed') return 'Could not start. Try again.';
  if (result.state==='failed') return result.quality==='failed' ? 'Quality check failed' : 'Could not find programs';
  if (result.state==='cancelled') return 'Cancelled';
  const summary = result.state==='needs_configuration' ? (result.reasonCode==='no_readable_sources'?'No pages could be read':'No programs found') :
    scanCounts(result);
  return summary+(result.quality==='completed' ? ' · Checked' : '');
}
function automaticSummary() {
  const active = state.runs.find(r=>r.active);
  if (active?.state==='running') return 'Reading pages… Programs and dates will be checked automatically.';
  if (active) return extractionStatus(active);
  const report = state.automaticCatalog;
  const latest = state.runs[0];
  if (latest?.extraction?.state==='start_failed' && (!report || report.startedAt<=latest.finishedAt))
    return extractionStatus(latest);
  if (!report) return 'No scan results yet.';
  if (report.state==='running') return state.automaticCatalogActive ? stages[report.stage] ?? 'Finding programs…' :
    'This scan was interrupted. Use “Finish with saved pages” below to continue.';
  if(report.state==='needs_configuration'){
    if(report.reasonCode==='no_readable_sources')return 'Done. None of the pages could be read.';
    if(report.scheduleReview?.length)return 'Done. Some schedules need a quick check before they can be added.';
    return 'Done. No programs or dates were found.';
  }
  const labels={review_needed:'Ready to review',failed:'Could not find programs',cancelled:'Stopped'};
  return (labels[report.state]??report.state)+' · '+scanCounts(report)+' · '+report.needsReview+' need review';
}
function sources(root) {
  const provider = state.providers.find((p) => p.id === providerId);
  const start = panel('Scan a website', root);
  start.append(
    el(
      'p',
      'We’ll check the website and linked booking pages for programs.'
    )
  );
  const c = el('form', undefined, 'work-form crawl-start-form');
  start.append(c);
  const providerName = field(c,'Provider name (optional)','name',sourceDraft.name??'');
  providerName.maxLength=255;
  const url = field(
    c,
    'Provider website URL',
    'url',
    sourceDraft.url ?? provider?.website ?? '',
    'text',
    true
  );
  url.placeholder = 'https://provider.com';
  url.autocomplete = 'url';
  const options=el('details',undefined,'catalog-advanced');
  options.append(el('summary','Reading options'));
  c.append(options);
  const renderer = check(
    options,
    'Read pages that load after opening',
    'renderJavascript',
    !!state.browser?.configured && (sourceDraft.renderJavascript ?? true)
  );
  renderer.addEventListener('change', () => {
    sourceDraft.renderJavascript = renderer.checked;
  });
  renderer.disabled = !state.browser?.configured;
  if (!state.browser?.configured)
    options.append(
      el(
        'p',
        'Extra browser support is off. Standard pages can still be read.',
        'field-note'
      )
    );
  c.append(el('p','Locations, programs and sessions are found and checked automatically.','catalog-notice'));
  const automatic=el('input');automatic.type='hidden';automatic.name='autoExtract';automatic.value='true';c.append(automatic);
  const limits = el('details', undefined, 'catalog-advanced');
  limits.append(el('summary', 'Page limits'));
  c.append(limits);
  limits.append(el('p','The default budget is 500 pages. You can choose up to 1,000 across the website and linked portals.','field-note'));
  const imageDocuments=check(options,'Read text in images','includeImageDocuments',sourceDraft.includeImageDocuments??false);
  imageDocuments.disabled=!state.documents?.configured;
  imageDocuments.addEventListener('change',()=>{sourceDraft.includeImageDocuments=imageDocuments.checked;});
  options.append(el('p',state.documents?.configured?'PDF text and scanned-PDF OCR are enabled. Image OCR is optional; selected documents share the crawl budget.':'Turn on the document reader in Settings to read PDFs and images.','field-note'));
  const max = field(
    limits,
    'Maximum pages (website + booking portals)',
    'pages',
    sourceDraft.pages ?? state.collectionLimits?.defaultPages ?? 500,
    'number',
    true
  );
  max.min = 1;
  max.max = state.collectionLimits?.maxPages ?? 1000;
  const depth = field(
    limits,
    'Link depth',
    'depth',
    sourceDraft.depth ?? 3,
    'number',
    true
  );
  depth.min = 0;
  depth.max = 5;
  c.append(
    el(
      'p',
      'Only public pages and up to three booking sites are checked. No bookings, publishing or AI calls are made.',
      'field-note'
    )
  );
  for (const input of [providerName, url, max, depth])
    input.addEventListener('input', () => {
      sourceDraft = {
        ...sourceDraft,
        name: providerName.value,
        url: url.value,
        pages: max.value,
        depth: depth.value
      };
    });
  submit(c, 'Start scan', async (v, form) => {
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    button.textContent = 'Starting…';
    try {
      const result = await api('collect', 'POST', {
        url: v.url,
        ...(v.name.trim()?{name:v.name.trim()}:{}),
        maxPages: Number(v.pages),
        maxDepth: Number(v.depth),
        consent: true,
        autoExtract:true,renderJavascript: form.elements.renderJavascript.checked,includeImageDocuments:form.elements.includeImageDocuments.checked
      });
      providerId = result.providerId;
      sourceDraft.name='';
      await refresh();
      notify(
        'Scan started. You can leave this screen while it runs.'
      );
    } finally {
      button.disabled = false;
      button.textContent = 'Start scan';
    }
  });
  if (!providerId) {
    start.append(
      el(
        'p',
        'A provider record will be created from the website URL and kept on hold for review.',
        'muted'
      )
    );
    return;
  }
  const draftCatalog = panel('Scan results',root);
  if(state.runs.length){
    const rescan=el('details',undefined,'catalog-advanced rescan');
    rescan.append(el('summary','Scan again or enter a different website'),start);
    draftCatalog.after(rescan);
  }
  const active=state.runs.find(r=>r.active);
  const report=active && active.id!==state.automaticCatalog?.crawlRunId ? null : state.automaticCatalog;
  draftCatalog.append(el('p',automaticSummary()));
  if(report?.state==='review_needed' && !report.created && !report.updated && report.reused)
    draftCatalog.append(el('p','Done. These programs were already saved, so your edits were kept.','field-note'));
  const countLabel=(n,label)=>n+' '+label+(n===1?'':'s');
  if(report){
    const when=time=>new Date(time).toLocaleString();
    draftCatalog.append(el('p','Started '+when(report.startedAt)+(report.finishedAt?' · Finished '+when(report.finishedAt):''),'field-note'));
    if(typeof report.sourcesRead==='number' && report.finishedAt){
      const counts=['location','offering','session'].map(kind=>countLabel(report.records?.filter(r=>r.kind===kind).length??0,kind));
      draftCatalog.append(el('p',countLabel(report.sourcesRead,'saved page')+' read · '+counts.join(' · '),'field-note'));
    }
    if(report.scheduleReview?.length){
      draftCatalog.append(el('p','Open the provider catalog to check '+countLabel(report.scheduleReview.length,'schedule')+' under “Schedules needing review”.','catalog-notice'));
    }else if(report.state==='needs_configuration'){
      const message=report.reasonCode==='no_readable_sources'?'Open Details in scan history to check which pages failed.':
        'Try scanning the direct schedule link or open Find missing records under More tools.';
      draftCatalog.append(el('p',message,'catalog-notice'));
    }
  }
  if(report?.expiredSessionsSkipped||report?.expiredOfferingsSkipped)draftCatalog.append(el('p',report.expiredSessionsSkipped+' sessions and '+report.expiredOfferingsSkipped+' camps or offerings excluded by the date rule. Current date: '+report.asOfDate+'.','catalog-notice'));
  if(report?.geocoding && report.geocoding.state!=='disabled'){
    const g=report.geocoding;
    const message=g.state==='completed'?g.updated+' locations updated · '+g.review+' to check':
      g.state==='credential_missing'?'Add a key in Settings.':'Check the scan notes.';
    draftCatalog.append(el('p','Address lookup · '+message,'field-note'));
  }
  if(report?.quality){
    const q=report.quality;
    if(q.state==='completed'){
      draftCatalog.append(el('p',countLabel(q.records,'record')+' checked · '+countLabel(q.errors,'error')+' · '+countLabel(q.reviewItems,'item')+' to review'),
        actions(button('Open provider catalog',()=>{location.hash='#catalog/provider/'+providerId;},'primary'),
          button('View quality results',()=>{location.hash='#quality';}),reviewButton(providerId,provider?.name)));
    }else if(q.state==='failed')draftCatalog.append(el('p','Quality checks could not finish. Open Quality checks to retry.','catalog-notice'));
  }
  if(report?.warnings?.length){
    const warnings=el('details',undefined,'catalog-advanced');
    warnings.append(el('summary',countLabel(report.warnings.length,'note')+' from this scan'));
    if(report.state==='needs_configuration')warnings.open=true;
    for(const warning of report.warnings)warnings.append(el('p',warning,'field-note'));
    draftCatalog.append(warnings);
  }
  const recovery=el('details',undefined,'catalog-advanced');recovery.append(el('summary','Retry with pages already saved'));draftCatalog.append(recovery);
  recovery.append(button('Finish with saved pages',async()=>{
    notify('Finding programs in saved pages…');
    await api('catalog/extract','POST',{providerId,consent:true});
    await refresh();
  }));
  if(report)recovery.append(button('Download scan report',()=>download(report,'catalog-extraction-report.json')));
  if(report?.quality?.state!=='completed')draftCatalog.append(button('Open provider catalog',()=>{location.hash='#catalog/provider/'+providerId;}));
  if (state.comparison) renderComparison(root, state.comparison, { el, button, api, refresh, notify, providerId });
  const crawl = panel('Scan history', root);
  if(state.coverage?.requested) crawl.append(el('p',state.coverage.available+' of '+state.coverage.requested+' requested pages saved across all scans · '+state.coverage.unread+' unread','field-note'));
  crawl.classList.add('crawl-progress');
  crawl.append(el('p','Times shown in '+Intl.DateTimeFormat().resolvedOptions().timeZone+'. Duration counts only time spent reading pages.','field-note'));
  if(state.runs.some(r=>r.timingStatus==='legacy'))crawl.append(el('p','Older scans have no recorded start or end time.','field-note'));
  if(state.runs.some(r=>r.failureCodes?.includes('robots_disallowed'))){const note=el('p','The site restricts some URLs. For a blocked starting page, new website crawls try the homepage if depth and page limits allow. Open Details to see skipped URLs. ','catalog-notice');let robots=null;try{robots=new URL('/robots.txt',provider.website).href;}catch{}if(robots){const link=el('a','View robots rules');link.href=robots;link.target='_blank';link.rel='noreferrer';note.append(link);}crawl.append(note);}
  const needsBrowser = state.sources.filter(
    (s) => s.classification === 'dynamic_candidate'
  ).length;
  if (needsBrowser)
    crawl.append(
      el(
        'p',
        needsBrowser +
          (needsBrowser === 1
            ? ' page needs extra browser support.'
            : ' pages need extra browser support.') +
          (state.browser?.configured
            ? ' Some pages still require rendering. Check Docker is running, or retry with rendering enabled.'
            : ' Some listings may be missing.'),
        'catalog-notice'
      )
    );
  if (state.runs.some((r) => r.state === 'failed'))
    crawl.append(
      el(
        'p',
        'Some URLs were not read in these runs. Open Details to see file types and recorded reasons. Saved sources remain available; older runs keep their original result after later recovery.',
        'field-note'
      )
    );
  const p = el('details', undefined, 'catalog-advanced');
  p.append(el('summary', 'Import saved HTML (optional)'));
  root.append(p);
  p.append(
    el(
      'p',
      'Upload a page you saved or paste HTML. This records a manual source; it does not claim a website visit. Only URLs from this provider’s website are accepted.'
    )
  );
  const f = el('form', undefined, 'work-form manual-source-form');
  p.append(f);
  field(f, 'Original page URL', 'url', provider?.website, 'url', true);
  const html = field(f, 'Page HTML', 'html', '', 'textarea', true);
  fileInput(f, 'Load an HTML file', '.html,.htm', async (file) => {
    if (file.size > 250000)
      throw new Error('Choose an HTML file below 250 KB.');
    html.value = await file.text();
  });
  submit(f, 'Save source', async (v) => {
    await api('sources', 'POST', { providerId, url: v.url, html: v.html });
    await refresh();
    notify('Source saved.');
  });
  table(
    ['Status','Catalog update','Started / ended','Duration', 'Pages saved', 'Failed','Recovered later', 'Actions'],
    state.runs.map((r) => [
      crawlState(r),extractionStatus(r),crawlStarted(r),crawlDuration(r),
      r.done + ' / ' + r.total,
      r.failed,
      r.recovered??0,
      actions(
        ...(!['cancelled', 'completed', 'failed'].includes(r.state)
          ? [
              button(r.active ? 'Pause' : 'Resume', async () => {
                const action = r.active ? 'pause' : 'start';
                if (
                  action === 'start' &&
                  !confirm(
                    'Start collecting pages from this provider’s website?'
                  )
                )
                  return;
                await api('run/control', 'POST', {
                  providerId,
                  id: r.id,
                  action,
                  consent: true
                });
                await refresh();
              }),
              button('Cancel', async () => {
                await api('run/control', 'POST', {
                  providerId,
                  id: r.id,
                  action: 'cancel'
                });
                await refresh();
              })
            ]
          : []),
        button('Details', async () => {
          detail = await api(
            'run' + query() + '&id=' + encodeURIComponent(r.id)
          );
          render();
        })
      )
    ]),
    crawl
  );
  if (state.portals?.length) {
    const portals = panel('Discovered booking portals', root);
    table(
      ['Service', 'Linked portal', 'Pages', 'Status'],
      state.portals.map((p) => [
        p.vendor,
        p.url,
        p.done + ' / ' + p.total,
        p.status === 'needs_browser'
          ? 'Extra browser support needed'
          : p.state === 'cancelled'
            ? 'Cancelled'
            : p.state === 'paused'
              ? 'Paused'
              : p.status === 'collected'
                ? 'Page saved'
                : p.status === 'failed'
                  ? 'Could not read public pages'
                  : p.status
      ]),
      portals
    );
    portals.append(
      el(
        'p',
        'Only public listings for this provider are checked. Pages that require sign-in are skipped.',
        'field-note'
      )
    );
  }
  const pages = panel('Saved pages', root);
  pages.append(el('p','Showing '+state.sources.length+' recent saved sources (up to '+(state.collectionLimits?.savedSources??1000)+').','field-note'));
  table(
    ['URL', 'Source', 'Content', 'Observed', 'Actions'],
    state.sources.map((s) => [
      s.finalUrl,
      s.documentJson ? (JSON.parse(s.documentJson).kind==='pdf'?'PDF text / OCR':'Image OCR') : s.sourceKind === 'manual_upload'
        ? 'Manual HTML'
        : state.portals?.some(
              (p) => new URL(p.url).origin === new URL(s.finalUrl).origin
            )
          ? 'Booking site'
          : 'Website',
      s.documentJson ? (JSON.parse(s.documentJson).needsReview?'Read · review OCR quality':'Document text available') : s.classification === 'dynamic_candidate'
        ? 'Extra browser support needed'
        : s.classification === 'blocked'
          ? 'Access challenge'
          : s.classification === 'static'
            ? 'Page available'
            : 'Not assessed',
      new Date(s.observedAt).toLocaleString(),
      button('Preview', async () => {
        detail = await api(
          'source' + query() + '&id=' + encodeURIComponent(s.id)
        );
        render();
      })
    ]),
    pages
  );
  if (detail) {
    const d = panel(detail.jobs?'Scan details':'Source details', root);
    if(detail.jobs) {
      if(detail.run){const r=detail.run,facts=el('dl',undefined,'crawl-run-facts');for(const [label,value] of [['Created',crawlTime(r.createdAt)],['Started',crawlTime(r.startedAt)],['Ended',crawlTime(r.finishedAt,r.state==='running'?'Still running':r.state==='paused'?'Paused':'Not recorded')],['Active duration',crawlDuration(r)]]){const pair=el('div');pair.append(el('dt',label),el('dd'));pair.lastChild.append(value);facts.append(pair);}d.append(el('p','Run '+r.id,'field-note'),facts);if(r.timingStatus==='interrupted')d.append(el('p','An earlier app session was interrupted. The duration is a lower bound.','field-note'));}
      const reasons={http_status_404:'Website returned 404 (file not found)',http_status_403:'Website denied access (403)',http_status_401:'Website requires sign-in (401)',http_status_429:'Website rate limit (429)',response_size_limit:'File was too large',robots_disallowed:'The website asked automated visitors not to read this page',request_timeout:'Request timed out',document_reader_not_configured:'PDF/image reader was not configured',document_timeout:'Document exceeded the time limit',document_input_limit:'Document exceeded the file-size limit',document_page_limit:'PDF exceeded the 40-page limit',document_no_text:'No readable text; review the original',document_parse_failed:'Document could not be decoded',document_password_required:'Password-protected PDF',unsupported_content_type:'Unsupported file type',collection_failed:'Request could not be completed'};
      table(['URL','Type','State','Reason','Attempts'],detail.jobs.map(j=>[j.url,/\.pdf(?:[?#]|$)/i.test(j.url)?'PDF':/\.(?:png|jpe?g|webp|tiff?)(?:[?#]|$)/i.test(j.url)?'Image':'Webpage',j.recovered?'Read in a later scan':({done:'Read',failed:'Not read',queued:'Waiting',leased:'Reading',pending:'Waiting'})[j.state]??j.state,j.recovered?'Original failure retained in history':j.failureCode?(reasons[j.failureCode]??j.failureCode.replaceAll('_',' ')):j.state==='failed'?'No reason recorded for this older run':'—',j.attempts+' / '+j.maxAttempts]),d);
    }
    d.append(
      ...(detail.jobs?[]:[pre(detail)]),
      button('Close details', () => {
        detail = null;
        render();
      })
    );
  }
}
// Import rules from any document: the file is read on this computer, its text goes
// to the chosen AI connection, and the answer opens as a draft template to check.
function ruleImport(root) {
  const box = panel('Make rules from a file', root);
  box.classList.add('rule-import');
  box.append(el('p', 'Upload your rules as an Excel workbook (every sheet is read), Word, Markdown, text, CSV or PDF file. The AI turns them into a template you can check and change before saving.'));
  const connections = profiles.filter((p) => p.profile.enabled);
  if (!connections.length) {
    const link = el('a', 'Add an AI connection in Settings', 'secondary');
    link.href = '#connections';
    box.append(el('p', 'You need an AI connection first.', 'field-note'), link);
    return;
  }
  const form = el('form', undefined, 'work-form rule-import-form');
  const fileLabel = el('label', 'Rules file');
  const file = el('input');
  Object.assign(file, { type: 'file', name: 'rulesFile', accept: '.xlsx,.xlsm,.docx,.md,.markdown,.txt,.csv,.pdf' });
  fileLabel.append(file);
  form.append(fileLabel);
  const connection = select(form, 'AI connection', 'ruleProfileId', connections.map((p) => [p.profile.id, p.profile.id + ' · ' + p.profile.model]));
  const go = el('button', 'Make rules', 'primary');
  go.type = 'submit';
  const status = el('p', '', 'field-note');
  status.setAttribute('role', 'status');
  form.append(go, status);
  box.append(form, el('p', 'Files up to 8 MB. PDFs need the document reader, which you can turn on in Settings.', 'field-note'));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(async () => {
      const chosen = file.files[0];
      if (!chosen) throw new Error('Choose a rules file first.');
      if (chosen.size > 8 * 1024 * 1024) throw new Error('Choose a file smaller than 8 MB.');
      if (!confirm('The text of “' + chosen.name + '” will be sent to ' + connection.value + ' to draft the rules. This uses your AI account. Continue?')) return;
      go.disabled = true;
      go.textContent = 'Reading the file…';
      status.textContent = 'Reading the file and asking the AI. Large files can take a minute.';
      try {
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
          reader.onerror = () => reject(new Error('The file could not be opened. Try choosing it again.'));
          reader.readAsDataURL(chosen);
        });
        const result = await api('rules/import', 'POST', { fileName: chosen.name, data, profileId: connection.value, consent: true });
        recipeId = '';
        editing = result.draft;
        const count = result.draft.rules.length;
        const sheets = result.sheets.length > 1 ? ' from ' + result.sheets.length + ' sheets' : '';
        render();
        notify(count + (count === 1 ? ' rule' : ' rules') + ' drafted' + sheets + '. Check them below, then press Save template.' +
          (result.complete ? '' : ' Only part of a long file was read; raise the connection’s call limit in Settings to read more.'));
        document.querySelector('.recipe-fields')?.closest('.work-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } finally {
        go.disabled = false;
        go.textContent = 'Make rules';
        status.textContent = '';
      }
    });
  });
}
function recipes(root) {
  const p = panel('Templates', root);
  p.append(
    el(
      'p',
      'A template tells the AI which extra details to look for, such as parking, age groups or what to bring. Website scans already find locations, programs, dates and prices without one.'
    )
  );
  p.append(
    button('New template', () => {
      recipeId = '';
      editing = {};
      render();
    })
  );
  table(
    ['Name', 'Details it looks for', 'Actions'],
    state.recipes.map((r) => [
      r.name,
      Object.keys(r.schema.properties ?? {}).join(', '),
      button('Edit', () => {
        recipeId = r.id;
        editing = r;
        render();
      })
    ]),
    p
  );
  ruleImport(root);
  if (!editing) return;
  const e = editing,
    f = el('form', undefined, 'work-form'),
    editor = panel(recipeId ? 'Edit template' : e.rules?.length ? 'Check the drafted template' : 'New template', root);
  editor.append(f);
  field(f, 'Template name', 'name', e.name ?? '', 'text', true);
  const targetKind = select(
    f,
    'Add results to',
    'targetKind',
    [
      ['', 'Nothing (review and download only)'],
      ...Object.keys(state.catalogMappingTargets).map((k) => [k, ({provider:'Provider details',location:'Locations',offering:'Programs',session:'Sessions'})[k] ?? k])
    ],
    e.catalogMapping?.targetKind ?? ''
  );
  f.append(
    el(
      'p',
      'For each detail, choose where it goes. Prices are in dollars and ages in months. Details without a place stay in the review and download.'
    )
  );
  const fields = el('div', undefined, 'recipe-fields');
  function destinations(row, value = '') {
    row.querySelector('[name="targetPath"]')?.closest('label').remove();
    select(
      row,
      'Save into',
      'targetPath',
      [
        ['', 'Review only'],
        ...(state.catalogMappingTargets[targetKind.value] ?? []).map((t) => [
          t.path,
          t.label
        ])
      ],
      value
    );
  }
  targetKind.addEventListener('change', () => {
    for (const row of fields.children) destinations(row);
  });
  f.append(fields);
  function addField(
    name = '',
    type = 'string',
    required = true,
    instruction = '',
    mandatory = true,
    inference = false,
    targetPath = ''
  ) {
    const row = el('div', undefined, 'recipe-field');
    field(row, 'Detail name (letters, numbers and _)', 'field', name, 'text', true);
    select(
      row,
      'Kind of value',
      'type',
      [['string','Text'],['number','Number'],['integer','Whole number'],['boolean','Yes or no'], ...Object.entries(state.structuredFieldTemplates).map(([key,schema])=>[key,schema.title])],
      type
    );
    check(row, 'Must be found', 'required', required);
    field(
      row,
      'What the AI should do',
      'instruction',
      instruction,
      'text',
      true
    );
    const expert = el('details', undefined, 'catalog-advanced');
    expert.append(el('summary', 'Advanced'));
    row.append(expert);
    check(expert, 'Always follow this instruction', 'mandatory', mandatory);
    check(
      expert,
      'Allow an educated guess (you confirm it in review)',
      'inference',
      inference
    );
    destinations(row, targetPath);
    row.append(button('Remove field', () => row.remove(), 'text-button'));
    fields.append(row);
  }
  for (const [name, definition] of Object.entries(
    e.schema?.properties ?? { name: { type: 'string' } }
  )) {
    const rule = e.rules?.find((r) => r.fieldPath === name);
    addField(
      name,
      Object.entries(state.structuredFieldTemplates).find(([,template])=>template.title===definition.title)?.[0] ?? (Array.isArray(definition.type) ? definition.type.find((t)=>t!=='null') : definition.type),
      e.schema?.required?.includes(name) ?? true,
      rule?.instruction ??
        'Copy the value only when the page says it directly.',
      rule?.mandatory ?? true,
      rule?.allowInference ?? false,
      e.catalogMapping?.fields.find((pair) => pair.sourceField === name)
        ?.targetPath ?? ''
    );
  }
  f.append(button('Add another detail', () => addField()));
  const background = el('details', undefined, 'catalog-advanced');
  background.append(el('summary', 'Background notes for the AI (optional)'));
  f.append(background);
  field(
    background,
    'Notes',
    'context',
    e.context?.entries?.map((x) => x.text).join('\n\n') ?? '',
    'textarea'
  );
  field(
    background,
    'Longest notes allowed (characters)',
    'budget',
    e.context?.maxCharacters ?? 4000,
    'number',
    true
  );
  submit(f, 'Save template', async (v) => {
    const properties = {},
      required = [],
      rules = [],
      mappings = [];
    for (const row of fields.children) {
      const value = (n) => row.querySelector('[name="' + n + '"]').value,
        name = value('field');
      if (
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
        Object.hasOwn(properties, name)
      )
        throw new Error(
          'Give each detail a different name using only letters, numbers and underscores.'
        );
      if (value('targetPath'))
        mappings.push({ sourceField: name, targetPath: value('targetPath') });
      properties[name] = state.structuredFieldTemplates[value('type')] ? structuredClone(state.structuredFieldTemplates[value('type')]) : { type: [value('type'), 'null'] };
      if (row.querySelector('[name="required"]').checked) required.push(name);
      rules.push({
        id: 'rule-' + name,
        fieldPath: name,
        instruction: value('instruction'),
        mandatory: row.querySelector('[name="mandatory"]').checked,
        allowInference: row.querySelector('[name="inference"]').checked
      });
    }
    if (v.targetKind && !mappings.length)
      throw new Error(
        'Choose where at least one detail is saved, or pick “Nothing” above.'
      );
    await api('recipes', 'PUT', {
      ...(recipeId ? { id: recipeId } : {}),
      expectedHash: e.configurationHash ?? null,
      recipe: {
        name: v.name,
        ...(mappings.length
          ? {
              catalogMapping: {
                version: 1,
                targetKind: v.targetKind,
                fields: mappings
              }
            }
          : {}),
        schema: {
          type: 'object',
          properties,
          required,
          additionalProperties: false
        },
        rules,
        context: {
          maxCharacters: Number(v.budget),
          entries: v.context.trim()
            ? [
                {
                  id: 'workspace-context',
                  source: 'workspace recipe',
                  text: v.context
                }
              ]
            : []
        }
      }
    });
    editing = null;
    await refresh();
    notify('Template saved.');
  });
}
function jobs(root) {
  if (needProvider(root)) return;
  const p = panel('Create an AI task', root),
    f = el('form', undefined, 'work-form');
  p.append(
    el(
      'p',
      'Ask the AI to find extra details from pages already scanned. Save a task first; only Start sends text to your AI account and uses credits.'
    )
  );
  p.append(f);
  select(f, 'AI connection', 'profileId', [
    ['', 'Choose an enabled connection'],
    ...profiles
      .filter((p) => p.profile.enabled)
      .map((p) => [p.profile.id, p.profile.id + ' · ' + p.profile.model])
  ]);
  const recipeChoice = select(f, 'Template', 'recipeId', [
    ['', 'Choose a template'],
    ...state.recipes.map((r) => [r.id, r.name])
  ]);
  const recordChoice = select(f, 'Catalog record', 'recordKey', [
    ['', 'Choose a catalog record'],
    ...state.records.map((r) => [r.id, r.kind + ' · ' + r.fields.name])
  ]);
  recipeChoice.addEventListener('change', () => {
    const kind = state.recipes.find((r) => r.id === recipeChoice.value)
      ?.catalogMapping?.targetKind;
    const previous = recordChoice.value;
    recordChoice.replaceChildren();
    for (const [value, label] of [
      ['', 'Choose a catalog record'],
      ...state.records
        .filter((r) => !kind || r.kind === kind)
        .map((r) => [r.id, r.kind + ' · ' + r.fields.name])
    ]) {
      const option = el('option', label);
      option.value = value;
      recordChoice.append(option);
    }
    recordChoice.value = previous;
    if (recordChoice.selectedIndex < 0) recordChoice.selectedIndex = 0;
  });
  const pages = el('fieldset');
  pages.append(el('legend', 'Pages to read (up to 20)'));
  for (const source of state.sources)
    check(pages, source.finalUrl, 'source-' + source.id);
  f.append(pages);
  submit(f, 'Save task', async (v, form) => {
    const pageIds = state.sources
      .filter((s) => form.elements['source-' + s.id].checked)
      .map((s) => s.id);
    if (!v.profileId || !v.recipeId || !v.recordKey || !pageIds.length)
      throw new Error(
        'Choose a connection, template, record and at least one page.'
      );
    await api('extractions', 'POST', {
      providerId,
      profileId: v.profileId,
      recipeId: v.recipeId,
      recordKey: v.recordKey,
      pageIds
    });
    await refresh();
    notify('Task saved. Nothing is sent to your AI account until you press Start.');
  });
  const batch = extractionBatches.get(providerId) ?? {
    rows: [],
    preview: null,
    busy: false
  };
  extractionBatches.set(providerId, batch);
  const batchPanel = panel('Work on several records', root);
  batchPanel.classList.add('batch-planner');
  function selectedRow() {
    const connection = profiles.find(
      (p) => p.profile.id === f.elements.profileId.value && p.profile.enabled
    );
    const recipe = state.recipes.find(
      (r) => r.id === f.elements.recipeId.value
    );
    const record = state.records.find(
      (r) => r.id === f.elements.recordKey.value
    );
    const sources = state.sources.filter(
      (s) => f.elements['source-' + s.id]?.checked
    );
    if (
      !connection ||
      !recipe ||
      !record ||
      !sources.length ||
      sources.length > 20
    )
      throw new Error(
        'Choose a connection, template, record and 1–20 pages.'
      );
    if (record.effectiveDiscarded)
      throw new Error(
        'Restore archived records before adding them.'
      );
    if (
      recipe.catalogMapping &&
      recipe.catalogMapping.targetKind !== record.kind
    )
      throw new Error('Choose a record of the kind this template fills in.');
    return {
      recordKey: record.id,
      recipeId: recipe.id,
      profileId: connection.profile.id,
      pageIds: sources.map((s) => s.id),
      recipeHash: recipe.configurationHash,
      profileHash: connection.configurationHash,
      recordVersion: record.version,
      label: {
        recordName: record.fields.name,
        recipeName: recipe.name,
        profileName: connection.profile.id,
        urls: sources.map((s) => s.finalUrl)
      }
    };
  }
  f.append(
    button('Add to list', () => {
      if (batch.busy)
        throw new Error('Please wait for the current step to finish.');
      if (batch.rows.length >= 25)
        throw new Error('A list can hold up to 25 records.');
      const row = selectedRow();
      if (batch.rows.some((r) => r.recordKey === row.recordKey))
        throw new Error(
          'This record is already in the list. Remove its row to change it.'
        );
      batch.rows.push(row);
      batch.preview = null;
      renderBatch();
      notify('Added to the list. Nothing has been sent yet.');
    })
  );
  function renderBatch() {
    batchPanel.replaceChildren(el('h2', 'Work on several records'));
    batchPanel.append(
      el(
        'p',
        'Pick a record above and add it here. Repeat for each record you want the AI to work on, then preview the list. Each row keeps its own template, connection and pages. The list stays in this tab until you save or clear it.'
      )
    );
    batchPanel.append(
      el('p', 'Swipe sideways to see all table columns.', 'batch-scroll-hint')
    );
    if (!batch.rows.length) {
      batchPanel.append(el('p', 'No records added yet.'));
      return;
    }
    table(
      ['Catalog record', 'Recipe', 'AI connection', 'Source pages', 'Actions'],
      batch.rows.map((row, i) => [
        row.label.recordName,
        row.label.recipeName,
        row.label.profileName,
        row.label.urls.join(', '),
        button(
          'Remove ' + row.label.recordName,
          () => {
            if (batch.busy) return;
            batch.rows.splice(i, 1);
            batch.preview = null;
            renderBatch();
          },
          'text-button'
        )
      ]),
      batchPanel
    );
    batchPanel.append(
      button(
        'Clear list',
        () => {
          if (batch.busy) return;
          batch.rows = [];
          batch.preview = null;
          renderBatch();
        },
        'text-button'
      )
    );
    batchPanel.append(
      button('Preview list', async () => {
        if (batch.busy) return;
        batch.busy = true;
        batch.preview = null;
        renderBatch();
        try {
          batch.preview = await api('extractions/batch/preview', 'POST', {
            providerId,
            rows: batch.rows.map(({ label, ...row }) => row)
          });
        } finally {
          batch.busy = false;
          renderBatch();
        }
      })
    );
    if (batch.preview) {
      batchPanel.append(
        el(
          'h3',
          'Ready to save ' +
            batch.preview.count +
            (batch.preview.count === 1 ? ' task' : ' tasks')
        )
      );
      batchPanel.append(
        el(
          'p',
          'This is exactly what will be saved. Saving sends nothing: press Start on each task to use your AI account. Your catalog only changes after you approve results in Review.'
        )
      );
      table(
        [
          'Record',
          'Recipe',
          'Connection / model',
          'Source pages',
          'Catalog destinations'
        ],
        batch.preview.rows.map((row) => [
          row.recordKind + ' · ' + row.recordName,
          row.recipeName,
          row.profileId + ' / ' + row.model,
          row.sourceUrls.join(', '),
          row.mappedFields.length
            ? row.mappedFields
                .map((f) => f.sourceField + ' → ' + f.targetPath)
                .join(', ')
            : 'Flat fields (legacy recipe)'
        ]),
        batchPanel
      );
      batchPanel.append(
        button(
          'Save these tasks',
          async () => {
            if (batch.busy) return;
            batch.busy = true;
            renderBatch();
            try {
              const result = await api('extractions/batch', 'POST', {
                providerId,
                previewHash: batch.preview.previewHash
              });
              batch.rows = [];
              batch.preview = null;
              await refresh();
              notify(result.count + ' jobs queued. No AI calls have run.');
            } finally {
              batch.busy = false;
              renderBatch();
            }
          },
          'primary'
        )
      );
    }
    for (const [i, wrap] of [
      ...batchPanel.querySelectorAll('.table-wrap')
    ].entries()) {
      wrap.tabIndex = 0;
      wrap.setAttribute('role', 'region');
      wrap.setAttribute(
        'aria-label',
        i === 0 ? 'Records in this list' : 'Tasks to save'
      );
    }
    for (const control of batchPanel.querySelectorAll('button'))
      control.disabled = batch.busy;
  }
  renderBatch();
  const list = panel('Tasks', root);
  table(
    ['Record', 'State', 'Attempts', 'Last result', 'Actions'],
    state.extractionJobs.map((j) => [
      state.records.find((r) => r.id === j.recordKey)?.fields.name ??
        j.recordKey,
      j.cancelled ? 'Cancelled' : j.active ? 'Running' : ({queued:'Waiting to start',leased:'Waiting to start',done:'Done',failed:'Failed',dead:'Failed'})[j.state] ?? j.state,
      j.attempts + ' / ' + j.maxAttempts,
      j.lastError ?? '—',
      actions(
        ...(['queued', 'leased'].includes(j.state) && !j.active
          ? [
              button('Start', async () => {
                const profile = profiles.find(
                  (p) => p.adapterId === j.adapterId && p.profile.enabled
                );
                if (!profile)
                  throw new Error(
                    'The connection used for this task changed or was turned off. Create a new task.'
                  );
                if (
                  !confirm(
                    'Send the saved pages for this job to ' +
                      profile.profile.id +
                      '? This uses your AI account quota.'
                  )
                )
                  return;
                await api('extraction/control', 'POST', {
                  providerId,
                  id: j.id,
                  profileId: profile.profile.id,
                  action: 'start',
                  consent: true
                });
                await refresh();
              })
            ]
          : []),
        ...(['queued', 'leased'].includes(j.state)
          ? [
              button('Cancel', async () => {
                await api('extraction/control', 'POST', {
                  providerId,
                  id: j.id,
                  action: 'cancel'
                });
                await refresh();
              })
            ]
          : [])
      )
    ]),
    list
  );
}
function review(root) {
  if (needProvider(root)) return;
  const p = panel('AI results', root);
  if(!state.drafts.length)p.append(el('p','No AI results to review. Website scans add to the catalog directly.'));
  table(
    ['Record', 'Checks', 'Issues', 'Actions'],
    state.drafts.map((d) => [
      state.records.find((r) => r.id === d.recordKey)?.fields.name ??
        d.recordKey,
      d.status,
      d.issueCount,
      button('Review', async () => {
        detail = await api('draft' + query() + '&id=' + d.hash);
        render();
      })
    ]),
    p
  );
  if (detail) {
    const d = detail.document,
      record = state.records.find((r) => r.id === d.recordKey),
      r = panel('Review source evidence', root);
    r.append(
      el('p', 'Draft: ' + detail.hash),
      el(
        'p',
        'Current approved revision: ' +
          (detail.currentApprovedRevision ?? 'none')
      )
    );
    if (d.target) {
      r.append(
        el(
          'p',
          'Queued target: ' +
            d.target.record.kind +
            ' · ' +
            d.target.record.name +
            ' · catalog version ' +
            d.target.record.catalogVersion
        )
      );
      r.append(
        el(
          'p',
          'Provider: ' +
            d.target.provider.name +
            (d.target.offering
              ? ' · Offering: ' + d.target.offering.name
              : '') +
            (d.target.location ? ' · Venue: ' + d.target.location.name : '')
        )
      );
      if (record && record.version !== d.target.record.catalogVersion)
        r.append(
          el(
            'p',
            'This catalog record changed after queueing. Check the queued target and current mapping preview before applying values.',
            'catalog-notice'
          )
        );
    }
    const comparison = detail.comparison;
    if (comparison) {
      r.append(el('h3', 'Compare with current approval'));
      r.append(
        el(
          'p',
          comparison.baselineRevisionId
            ? 'Compared with approved revision ' + comparison.baselineRevisionId
            : 'There is no approved baseline for this record yet.'
        )
      );
      if (comparison.schemaChanged || comparison.mappingChanged)
        r.append(
          el(
            'p',
            'The schema or catalog mapping differs from the current approval. Check destinations and removed fields before deciding.',
            'catalog-notice'
          )
        );
      r.append(
        el(
          'p',
          comparison.counts.added +
            ' added · ' +
            comparison.counts.changed +
            ' changed · ' +
            comparison.counts.removed +
            ' removed · ' +
            comparison.counts.unchanged +
            ' unchanged'
        )
      );
      r.append(
        el(
          'p',
          'This comparison tracks extracted fields. The catalog mapping preview shows the changes proposed for the saved record.'
        )
      );
      const display = (value) =>
        value.present ? JSON.stringify(value.value) : '(absent)';
      const changed = el('details');
      changed.append(
        el(
          'summary',
          'Value comparison (' + comparison.fields.length + ' fields)'
        )
      );
      table(
        ['Source field', 'Change', 'Approved value', 'Draft value'],
        comparison.fields.map((row) => [
          row.path,
          row.status,
          display(row.previous),
          display(row.proposed)
        ]),
        changed
      );
      r.append(changed);
    }
    if (d.catalogMapping) {
      r.append(el('h3', 'Catalog mapping preview'));
      if (detail.catalogPreview?.error)
        r.append(el('p', detail.catalogPreview.error));
      else {
        r.append(
          el(
            'p',
            'Target: ' +
              d.catalogMapping.targetKind +
              ' · catalog version ' +
              detail.catalogPreview?.expectedVersion +
              '. Only changed mapped values are listed.'
          )
        );
        const display = (v) =>
          v.present ? JSON.stringify(v.value) : '(absent)';
        table(
          [
            'Source field',
            'Catalog destination',
            'Current value',
            'Proposed value'
          ],
          (detail.catalogPreview?.changes ?? []).map((c) => [
            c.sourceField,
            c.targetPath,
            display(c.before),
            display(c.after)
          ]),
          r
        );
      }
    }
    table(
      d.catalogMapping
        ? ['Source field', 'Extracted value']
        : ['Field', 'Current catalog value', 'Draft value'],
      Object.entries(d.data).map(([key, value]) =>
        d.catalogMapping
          ? [key, JSON.stringify(value)]
          : [
              key,
              record && Object.hasOwn(record.fields, key)
                ? JSON.stringify(record.fields[key])
                : '(absent)',
              JSON.stringify(value)
            ]
      ),
      r
    );
    r.append(el('h3', 'Field evidence'));
    const issueText = {
      missing_fact: 'No fact returned for this field.',
      missing_value: 'The returned fact had no value.',
      unresolved_value: 'The field is unresolved.',
      invalid_evidence: 'Source evidence did not pass validation.',
      inference_forbidden: 'The rules do not allow this inference.',
      invalid_value: 'The value does not match the field schema.',
      mandatory_unchecked: 'A mandatory field was not checked.'
    };
    for (const fact of d.facts) {
      const issues = d.issues.filter(
        (issue) => issue.fieldPath === fact.fieldPath
      );
      const item = el('details', undefined, 'review-fact');
      const summary = el(
        'summary',
        fact.fieldPath +
          ' · ' +
          fact.status.replaceAll('_', ' ') +
          (issues.length ? ' · ' + issues.length + ' issues' : '')
      );
      item.append(summary);
      item.append(
        el(
          'p',
          'Value: ' +
            (Object.hasOwn(fact, 'value')
              ? JSON.stringify(fact.value)
              : '(unresolved)')
        )
      );
      const mapping = d.catalogMapping?.fields.find(
        (pair) => pair.sourceField === fact.fieldPath
      );
      if (mapping)
        item.append(el('p', 'Catalog destination: ' + mapping.targetPath));
      for (const issue of issues)
        item.append(
          el('p', issueText[issue.code] ?? issue.code, 'catalog-notice')
        );
      for (const rule of d.rules.filter(
        (rule) => rule.fieldPath === fact.fieldPath
      ))
        item.append(el('p', 'Rule: ' + rule.instruction));
      if (!fact.evidence.length)
        item.append(el('p', 'No accepted source quotation for this field.'));
      for (const [index, entry] of fact.evidence.entries()) {
        const quote = el('blockquote', entry.snippet, 'review-quote');
        item.append(quote);
        item.append(el('p', entry.sourceUrl, 'review-source-url'));
        const reader = el('div', undefined, 'review-source-reader');
        let loading = false;
        const revisionId = detail.hash,
          ownerId = providerId;
        item.append(
          button(
            'Read captured source for ' +
              fact.fieldPath +
              ' (' +
              (index + 1) +
              ')',
            async () => {
              if (loading) return;
              loading = true;
              try {
                const source = await api(
                  'draft/source?providerId=' +
                    encodeURIComponent(ownerId) +
                    '&id=' +
                    revisionId +
                    '&pageId=' +
                    encodeURIComponent(entry.pageVersionId) +
                    '&field=' +
                    encodeURIComponent(fact.fieldPath)
                );
                if (!reader.isConnected) return;
                reader.replaceChildren(
                  el('h4', 'Captured source context'),
                  el(
                    'p',
                    'Saved text matches the draft fingerprint. Highlighting shows a literal quote match; it does not verify the meaning of the extracted value.'
                  )
                );
                const match = source.quotes.find(
                    (q) => q.snippet === entry.snippet
                  ),
                  start = Math.max(0, match.start - 250),
                  end = Math.min(source.text.length, match.end + 250);
                const context = el('p', undefined, 'review-source-context');
                if (start) context.append('… ');
                context.append(
                  document.createTextNode(
                    source.text.slice(start, match.start)
                  ),
                  el('mark', source.text.slice(match.start, match.end)),
                  document.createTextNode(source.text.slice(match.end, end))
                );
                if (end < source.text.length) context.append(' …');
                reader.append(context);
                const full = el('details');
                full.append(
                  el('summary', 'Full captured text'),
                  el('pre', source.text, 'json-preview')
                );
                reader.append(full);
              } catch (error) {
                if (reader.isConnected)
                  reader.replaceChildren(
                    el('p', error.message, 'catalog-notice')
                  );
              } finally {
                loading = false;
              }
            }
          )
        );
        item.append(reader);
      }
      r.append(item);
    }
    const evidence = el('details');
    evidence.append(
      el('summary', 'Facts, source quotes, validation and review history'),
      pre({
        facts: d.facts,
        issues: d.issues,
        validation: d.validation,
        reviews: detail.reviews
      })
    );
    r.append(evidence);
    const f = el('form', undefined, 'work-form');
    r.append(f);
    field(f, 'Reviewer name', 'reviewer', '', 'text', true);
    field(f, 'Reason', 'reason', '', 'textarea', true);
    const approvalBlocked =
      !d.validation.valid ||
      d.issues.length > 0 ||
      d.facts.some((fact) => !['observed', 'inferred'].includes(fact.status));
    const decision = select(
      f,
      'Decision',
      'decision',
      [
        ['approve', 'Approve'],
        ['reject', 'Reject']
      ],
      approvalBlocked ? 'reject' : 'approve'
    );
    if (approvalBlocked) {
      decision.querySelector('option[value="approve"]').disabled = true;
      f.append(
        el(
          'p',
          'Approval is blocked by unresolved fields or QA issues. Review the evidence, then rerun extraction with corrected sources or rules. You can still record a rejection.',
          'catalog-notice'
        )
      );
    }

    check(
      f,
      'I acknowledge and accept inferred values in this revision.',
      'inferred'
    );
    submit(f, 'Record decision', async (v, form) => {
      await api('reviews', 'POST', {
        providerId,
        revisionId: detail.hash,
        decision: v.decision,
        reviewer: v.reviewer,
        reason: v.reason,
        expectedApprovedRevision: detail.currentApprovedRevision,
        allowInferred: form.elements.inferred.checked
      });
      detail = await api('draft' + query() + '&id=' + detail.hash);
      await refresh();
      notify('Review decision recorded.');
    });
    if (
      record &&
      !detail.catalogPreview?.error &&
      detail.currentApprovedRevision === detail.hash
    )
      r.append(
        button('Apply approved fields to catalog', async () => {
          if (
            !confirm(
              'Apply these approved fields to the matching catalog record? Hold and archive settings are preserved.'
            )
          )
            return;
          await api('catalog/apply', 'POST', {
            providerId,
            recordId: record.id,
            revisionId: detail.hash,
            expectedVersion:
              detail.catalogPreview?.expectedVersion ?? record.version
          });
          detail = await api('draft' + query() + '&id=' + detail.hash);
          await refresh();
          notify('Approved fields applied.');
        })
      );
  }
  const exports = panel('Local exports', root);
  if(!detail)p.before(exports);
  exports.append(
    el(
      'p',
      'The catalog includes held drafts. Approved records include only the AI results you accepted.'
    )
  );
  exports.append(
    el('p','The review ZIP includes current drafts, prices, schedules, checks and saved page text. Check the contents before sharing.','field-note'),
    reviewButton(providerId,state.providers.find(p=>p.id===providerId)?.name),
    excelButton(providerId,state.providers.find(p=>p.id===providerId)?.name),
    button('Download approved records', async () =>
      download(
        await api('export' + query() + '&kind=approved'),
        'approved-records.json'
      )
    ),
    button('Download catalog hierarchy', async () =>
      download(
        await api('export' + query() + '&kind=catalog'),
        'gaggle-catalog.json'
      )
    )
  );
}
function workbookBrowser(root, book) {
  const section = panel('Gaggle workbook',root);
  const sheet = select(section,'Worksheet','worksheet',book.sheets.map(name=>[name,name]));
  const search = field(section,'Search this worksheet','ruleSearch','','search');
  const results = el('div');
  section.append(results);
  const draw = () => {
    const index = sheet.selectedIndex;
    const rows = index<4 ? book.fields.filter(row=>row.sheet===sheet.value)
      : [book.categories,book.subcategories,book.tags,book.grades][index-4];
    const matches = rows.filter(row=>Object.values(row).join(' ').toLowerCase().includes(search.value.trim().toLowerCase()));
    results.replaceChildren(el('p',matches.length+' of '+rows.length+' rows'));
    if(index===4 || index===5) results.append(el('p',book.classification[index-4]));
    for(const row of matches){
      const item = el('details',undefined,'catalog-advanced');
      const title = row.note ? 'Note' : row.path || row.name || row.grade || 'Before preschool';
      item.append(el('summary',[row.row,title,row.activity,row.category,row.importance].filter(Boolean).join(' · ')));
      for(const [key,value] of Object.entries(row)){
        if(['row','sheet','note'].includes(key) || value==='' || value==null) continue;
        const line=el('p');
        line.append(el('strong',key.replace(/[A-Z]/g,c=>' '+c.toLowerCase())+' — '),String(value));
        item.append(line);
      }
      results.append(item);
    }
  };
  sheet.onchange=()=>{search.value='';draw();};
  search.oninput=draw;
  draw();
}
// Use AI templates (including rules imported from a file) as extra checks.
function templateRuleSettings(root){
  const section=panel('Your template rules',root);
  section.id='template-rules';
  section.append(el('p','Turn on a template to check every scan against its required details. Anything missing shows on Quality and stays on hold.'));
  const list=el('div',undefined,'template-rule-list');
  section.append(list);
  const show=(templates)=>{
    if(!list.isConnected)return;
    list.replaceChildren();
    if(!templates.length){
      const empty=el('p','No templates yet. ');
      const link=el('a','Make rules from a file');link.href='#recipes';
      empty.append(link,document.createTextNode(' on AI templates, then turn them on here.'));
      list.append(empty);return;
    }
    for(const t of templates){
      const row=el('div',undefined,'template-rule');
      const label=el('label',undefined,'check-row');
      const box=el('input');box.type='checkbox';box.checked=t.enabled;
      box.disabled=!t.checks.length;
      label.append(box,el('span','Check scans against “'+t.name+'”'));
      row.append(label);
      const notes=[];
      if(t.checks.length)notes.push('Checks '+t.checks.map(c=>c.label.toLowerCase()).join(', ')+'.');
      if(t.unchecked.length)notes.push((t.checks.length?'Not checked automatically: ':'None of its required details match catalog fields, so it cannot check scans: ')+t.unchecked.map(f=>f.replace(/_/g,' ')).join(', ')+'.');
      if(!t.checks.length&&!t.unchecked.length)notes.push('This template has no required details to check.');
      row.append(el('p',notes.join(' '),'field-note'));
      box.addEventListener('change',()=>run(async()=>{
        box.disabled=true;
        try{show((await api('rule-checks','PUT',{recipeId:t.id,enabled:box.checked})).templates);notify(box.checked?'Scans are now checked against “'+t.name+'”.':'Stopped checking against “'+t.name+'”.');}
        catch(e){box.checked=!box.checked;box.disabled=false;throw e;}
      }));
      list.append(row);
    }
  };
  list.append(el('p','Loading templates…','muted'));
  run(async()=>show((await api('rule-checks')).templates));
}
function model(root) {
  const defaults=panel('Automatic checks',root);defaults.append(el('p','Every scan is checked automatically. Results stay on hold until you review them.'));
  const checks=el('details',undefined,'catalog-advanced');
  checks.append(el('summary','See how each check works'));defaults.append(checks);
  for(const skill of state.defaults?.skills??[]){const row=el('div',undefined,'builtin-skill');row.append(el('h3',skill.name),el('p',skill.description));checks.append(row);}
  templateRuleSettings(root);

  const p = panel('Field guide', root);
  p.append(
    el(
      'p',
      'Providers have locations. Each offering is a program, and each session is a scheduled date or series.'
    )
  );
  p.append(
    el(
      'p',
      'Look up what each field means, how important it is and examples.'
    )
  );
  p.append(
    button('Browse the field guide', async () => {
      detail = await api('domain');
      render();
    })
  );
  if (detail?.workbook) {
    workbookBrowser(root,detail.workbook);
    const raw=el('details');
    raw.append(el('summary','Reference files (technical)'),pre(detail.baseline),pre(detail.example));
    p.append(raw);
  }
}
setInterval(()=>{for(const node of document.querySelectorAll('[data-crawl-elapsed]')){const elapsed=Number(node.dataset.crawlElapsed)+Math.max(0,Date.now()-Number(node.dataset.crawlAsOf));node.textContent=(node.dataset.crawlInterrupted==='true'?'≥ ':'')+crawlDurationText(elapsed);}},1000);
// The skip link moves focus without touching the hash, which drives the screens.
document.querySelector('[data-skip]')?.addEventListener('click',(event)=>{event.preventDefault();const main=document.getElementById('main');main.focus();main.scrollIntoView();});
window.addEventListener('hashchange', () => run(navigate));
await navigate();
// Poll only while work is active, and preserve forms and detailed review state.
setInterval(() => {
  if (
    state &&
    (state.automaticCatalogActive || state.runs.some((r) => r.active) ||
      state.extractionJobs.some((j) => j.active)) &&
    ['jobs', 'sources'].includes(route) &&
    !$(
      '#workbench input:focus, #workbench textarea:focus, #workbench select:focus'
    )
  )
    run(refresh);
}, 2500);

function quality(root) {
  if(needProvider(root))return;
  const owner=providerId,section=panel('Catalog quality',root);
  section.append(el('p','Each scan checks for missing or conflicting information. Open a record below to review it.'));
  let results;
  const show=(report,automatic=false)=>{
    if(providerId!==owner||route!=='quality'||!root.isConnected)return;
    results?.remove();results=panel('Quality results',root);
    if(automatic)results.append(el('p','Automatic check · '+new Date(report.checkedAt).toLocaleString()));
    results.append(el('p',report.records+' records · '+report.errors+' errors · '+report.reviewItems+' items to investigate'));
    if(report.stale)results.append(el('p','The catalog has changed since this check. Recheck to include your latest edits.','catalog-notice'));
    const filters=el('div',undefined,'quality-filters');
    const severity=select(filters,'Show','severity',[['','All findings'],['error','Errors'],['review','Needs review']]);
    const search=field(filters,'Search findings','search','','search');
    const list=el('div');
    results.append(filters,list);
    const records=new Map(state.records.map(r=>[r.id,r]));
    let limit=20;
    const display=()=>{
      const query=search.value.trim().toLowerCase();
      const rows=report.issues.filter(i=>(!severity.value||i.severity===severity.value)&&
        [i.field,i.message,records.get(i.recordId)?.fields.name].join(' ').toLowerCase().includes(query));
      list.replaceChildren();
      if(!rows.length){list.append(el('p',report.issues.length?'No matching findings.':'No issues found.'));return;}
      list.append(el('p',Math.min(limit,rows.length)+' of '+rows.length+' findings','field-note'));
      table(['Record','Field','Status','What to check'],rows.slice(0,limit).map(i=>{
        const record=records.get(i.recordId);
        const link=el('a',record?.fields.name??'Unknown record','quality-record');
        if(record)link.href='#catalog/'+record.kind+'/'+i.recordId+'?tab=details';
        const field=i.field==='source_review'?'Source':i.field.replace(/[._]/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2');
        return [link,field,i.severity==='error'?'Error':'Review',i.message];
      }),list);
      if(rows.length>limit)list.append(button('Show more findings',()=>{limit+=20;display();}));
    };
    severity.onchange=search.oninput=()=>{limit=20;display();};
    display();
    const limits=el('details',undefined,'catalog-advanced');limits.append(el('summary','About these checks'));
    for(const limit of report.limits)limits.append(el('p',limit,'field-note'));
    results.append(limits);
    results.append(button('Download quality report',()=>download(report,'catalog-quality.json')));
  };
  section.append(button('Run quality checks',async()=>show(await api('catalog/quality?providerId='+encodeURIComponent(owner)))));
  // The slot belongs to this render only; a later render replaces it.
  const slot=el('div');root.append(slot);
  run(async()=>{
    const {templates,issues}=await api('rule-checks?providerId='+encodeURIComponent(owner));
    if(providerId!==owner||!slot.isConnected)return;
    const on=templates.filter(t=>t.enabled);
    if(!on.length&&!templates.length)return;
    const box=panel('Your template rules',slot);
    box.id='template-results';
    const settings=el('a',on.length?'Change which templates are checked':'Choose templates to check');settings.href='#model';
    if(!on.length){box.append(el('p','Your templates are not used as checks yet.'),settings);return;}
    box.append(el('p','Checked against '+on.map(t=>'“'+t.name+'”').join(', ')+'. '+(issues.length?issues.length+' missing detail'+(issues.length===1?'':'s')+'.':'Nothing missing.')));
    const records=new Map(state.records.map(r=>[r.id,r]));
    if(issues.length)table(['Record','Detail','What to check'],issues.slice(0,100).map(i=>{
      const record=records.get(i.recordId);
      const link=el('a',record?.fields.name??'Unknown record','quality-record');
      if(record)link.href='#catalog/'+record.kind+'/'+i.recordId+'?tab=details';
      return [link,i.field.replace(/[._]/g,' '),i.message];
    }),box);
    if(issues.length>100)box.append(el('p','Showing the first 100. Download Excel for everything.','field-note'));
    box.append(settings);
  });
  if(state.automaticCatalog?.quality?.state==='completed')run(async()=>show(await api('catalog/quality/latest?providerId='+encodeURIComponent(owner)),true));
  else section.append(el('p','The next completed crawl will create and check its catalog automatically. You can also recheck existing records here.','muted'));
}
