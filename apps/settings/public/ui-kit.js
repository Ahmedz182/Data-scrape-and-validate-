// Small DOM building blocks shared by the workspace screens.
import { notify } from './app.js';

export function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
}
export function button(text, action, cls = 'secondary') {
  const b = el('button', text, cls);
  b.type = 'button';
  b.addEventListener('click', () => run(action));
  return b;
}
export async function run(action) {
  try {
    await action();
  } catch (e) {
    notify(e.message, true);
  }
}
export function field(form, label, name, value = '', type = 'text', required = false) {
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
export function select(form, label, name, items, value = '') {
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
export function check(form, label, name, checked = false) {
  const l = el('label', undefined, 'consent-row'),
    n = el('input');
  n.type = 'checkbox';
  n.name = name;
  n.checked = checked;
  l.append(n, document.createTextNode(label));
  form.append(l);
  return n;
}
export function submit(form, text, action) {
  const b = el('button', text, 'primary');
  b.type = 'submit';
  form.append(b);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run(() => action(Object.fromEntries(new FormData(form)), form));
  });
}
export function json(text, label = 'JSON') {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(label + ' must be valid JSON.');
  }
}
export function pre(value) {
  const n = el(
    'pre',
    typeof value === 'string' ? value : JSON.stringify(value, null, 2),
    'json-preview'
  );
  return n;
}
export function panel(title, parent) {
  const n = el('section', undefined, 'work-panel');
  n.append(el('h2', title));
  parent.append(n);
  return n;
}
export function table(headers, rows, parent) {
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
export function crawlTime(value,empty='Not recorded'){
 if(typeof value!=='number'||!Number.isFinite(value))return el('span',empty,'muted');
 const date=new Date(value),node=el('time',date.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'}));node.dateTime=date.toISOString();node.title=date.toLocaleString()+' · '+Intl.DateTimeFormat().resolvedOptions().timeZone;return node;
}
export function crawlDurationText(ms){const seconds=Math.max(0,Math.floor(ms/1000)),hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60);return hours?hours+'h '+minutes+'m '+seconds%60+'s':minutes?minutes+'m '+seconds%60+'s':seconds+'s';}
export function crawlDuration(run){
 if(run.timingStatus==='legacy'||run.elapsedMs==null)return el('span','Not recorded','muted');
 if(run.startedAt==null)return el('span','Not started','muted');
 const n=el('span',(run.timingStatus==='interrupted'?'≥ ':'')+crawlDurationText(run.elapsedMs),'crawl-duration');
 n.title=run.timingStatus==='interrupted'?'Known active time only; a previous app session was interrupted.':'Time spent reading pages; excludes pauses and checks.';
 if(run.state==='running'){n.dataset.crawlElapsed=String(run.elapsedMs);n.dataset.crawlAsOf=String(run.timingAsOf);n.dataset.crawlInterrupted=String(run.timingStatus==='interrupted');}
 return n;
}
export function crawlStarted(run){const n=el('div',undefined,'crawl-timestamp');n.append(crawlTime(run.startedAt,run.createdAt==null?'Not recorded':'Not started'));if(run.finishedAt!=null){const end=el('small');end.append('Ended ',crawlTime(run.finishedAt));n.append(end);}return n;}
export function crawlState(run){
 if(run.operationStatus==='extracting')return 'Finding programs';
 if(run.state==='completed'&&run.failureCodes?.includes('robots_disallowed'))return 'Done · the website blocked some pages';
 if(run.state==='failed'&&run.recovered===run.failed&&run.failed>0)return 'Earlier gaps recovered';
 if(run.state==='failed'&&run.failureCodes?.length===1&&run.failureCodes[0]==='robots_disallowed')return run.done>0?'Partly read · the website blocked some pages':'Blocked by the website';
 if(run.needsBrowser)return run.state==='completed'?'Page saved · Extra browser support needed':run.state+' · Extra browser support needed';
 return run.state==='failed'&&run.done>0?'Saved with gaps':run.state;
}

export function actions(...items) {
  const n = el('div', undefined, 'row-actions');
  n.append(...items);
  return n;
}
export function fileInput(parent, label, accept, action) {
  const n = field(parent, label, 'upload', '', 'file');
  n.accept = accept;
  n.addEventListener('change', () =>
    run(async () => {
      if (n.files[0]) await action(n.files[0]);
      n.value = '';
    })
  );
}
