import { changeSummary } from './compare.js';
// Home: one box to scan a website, live progress, and every provider with the one
// next step that matters. Scans run the whole pipeline on their own: reading pages
// and booking links, building the catalog, looking up addresses, checking quality.

const ACTIVE = new Set(['reading', 'finding', 'addresses', 'checking']);
const STEPS = [
  ['reading', 'Reading the website'],
  ['finding', 'Finding programs and dates'],
  ['checking', 'Checking the results']
];
const STATUS = {
  new: ['Not scanned yet', 'neutral'],
  queued: ['Waiting to scan', 'neutral'],
  reading: ['Reading the website', 'running'],
  finding: ['Finding programs', 'running'],
  addresses: ['Looking up addresses', 'running'],
  checking: ['Checking results', 'running'],
  ready: ['Ready', 'passed'],
  paused: ['Paused', 'neutral'],
  interrupted: ['Interrupted', 'blocked'],
  stopped: ['Stopped', 'neutral'],
  unreachable: ['Website could not be read', 'failed'],
  nothing_found: ['No programs found', 'blocked'],
  failed: ['Something went wrong', 'failed']
};
const plural = (n, word, many = word + 's') => n + ' ' + (n === 1 ? word : many);

export function createHomeUI({ api, notify, helpers, openProvider, refresh, isCurrent }) {
  const { el, excelButton, summaryButton } = helpers;
  let draft = { url: '', name: '' };
  let timer = null;

  // ---- Finish alerts: in-app message always; tab title count and a desktop
  // notification (if turned on) while this tab is in the background.
  const lastPhase = new Map();
  const baseTitle = document.title;
  let unseen = 0;
  const ALERT_KEY = 'scraper.finishAlerts';
  const canNotify = () => typeof Notification !== 'undefined';
  const alertsOn = () => canNotify() && Notification.permission === 'granted' && localStorage.getItem(ALERT_KEY) === 'on';
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { unseen = 0; document.title = baseTitle; } });
  function finished(provider) {
    const s = provider.scan;
    const body = s.phase === 'ready'
      ? provider.name + ': ' + plural(provider.counts?.offerings ?? 0, 'program') + ' and ' + plural(provider.counts?.sessions ?? 0, 'session') + ' found.' + ((s.toCheck ?? 0) ? ' ' + plural(s.toCheck, 'detail') + ' to check.' : '')
      : provider.name + ': ' + (STATUS[s.phase] ?? STATUS.failed)[0] + '.';
    notify('Scan finished. ' + body);
    if (document.hidden) {
      unseen++;
      document.title = '(' + unseen + ') Scan finished · ' + baseTitle;
      if (alertsOn()) {
        const note = new Notification('Scan finished', { body, tag: 'scan-' + provider.id });
        note.onclick = () => { window.focus(); openProvider(provider.id); note.close(); };
      }
    }
  }
  function watch(providers) {
    for (const p of providers) {
      const before = lastPhase.get(p.id);
      if (before && ACTIVE.has(before) && !ACTIVE.has(p.scan.phase) && p.scan.phase !== 'queued') finished(p);
      lastPhase.set(p.id, p.scan.phase);
    }
  }
  function alertToggle() {
    if (!canNotify() || Notification.permission === 'denied') return null;
    const on = alertsOn();
    return action(on ? 'Turn off finish alerts' : 'Alert me when scans finish', async () => {
      if (on) { localStorage.setItem(ALERT_KEY, 'off'); notify('Finish alerts are off.'); await refresh(); return; }
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Alerts are blocked by your browser. You will still see a message here when a scan finishes.');
      localStorage.setItem(ALERT_KEY, 'on');
      notify('You will get an alert when a scan finishes, even if this tab is in the background.');
      await refresh();
    }, 'text-button alert-toggle');
  }

  const action = (text, run, cls = 'secondary') => {
    const b = el('button', text, cls);
    b.type = 'button';
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await run(); } catch (error) { notify(error.message, true); } finally { b.disabled = false; }
    });
    return b;
  };
  const link = (text, hash, cls) => {
    const a = el('a', text, cls);
    a.href = hash;
    return a;
  };
  const scanSettings = (home) => ({
    consent: true,
    renderJavascript: !!home.browser?.configured,
    includeImageDocuments: false
  });

  async function scan(home, url, name) {
    const result = await api('collect', 'POST', { url, ...(name ? { name } : {}), ...scanSettings(home) });
    openProvider(result.providerId);
    notify('Scan started. It runs on its own, so you can leave this screen.');
    await refresh();
  }
  const control = async (provider, actionName) => {
    await api('run/control', 'POST', { providerId: provider.id, id: provider.scan.runId, action: actionName, ...(actionName === 'start' ? { consent: true } : {}) });
    await refresh();
  };

  function hero(root, home) {
    const box = el('section', undefined, 'home-hero');
    box.setAttribute('aria-labelledby', 'home-scan-title');
    const title = el('h2', home.providers.length ? 'Scan a website' : 'Start with a provider’s website');
    title.id = 'home-scan-title';
    box.append(title, el('p', 'Paste the address. We read the public pages and booking links, find locations, programs, dates and prices, then check everything for you.', 'home-lede'));
    const form = el('form', undefined, 'home-scan');
    const urlLabel = el('label', 'Website address');
    const url = el('input');
    Object.assign(url, { name: 'url', type: 'text', required: true, placeholder: 'sunrisekids.com', autocomplete: 'url', inputMode: 'url', value: draft.url });
    url.setAttribute('autocapitalize', 'off');
    url.spellcheck = false;
    urlLabel.append(url);
    const go = el('button', 'Scan website', 'primary home-go');
    go.type = 'submit';
    const row = el('div', undefined, 'home-scan-row');
    row.append(urlLabel, go);
    const more = el('details', undefined, 'home-name');
    more.append(el('summary', 'Add a name (optional)'));
    const nameLabel = el('label', 'Provider name');
    const name = el('input');
    Object.assign(name, { name: 'name', type: 'text', maxLength: 255, placeholder: 'Uses the website name if left empty', value: draft.name });
    nameLabel.append(name);
    more.append(nameLabel);
    if (draft.name) more.open = true;
    form.append(row, more);
    const bulk = el('details', undefined, 'home-name home-bulk');
    bulk.append(el('summary', 'Scan many websites'));
    const listLabel = el('label', 'List of websites, one per line');
    const list = el('textarea');
    Object.assign(list, { name: 'bulk', rows: 5, placeholder: 'sunrisekids.com\norchardarts.org\nbayswim.co.uk' });
    list.spellcheck = false;
    listLabel.append(list);
    const fileLabel = el('label', 'Or choose a list (CSV, text or Excel)');
    const file = el('input');
    Object.assign(file, { type: 'file', name: 'bulkFile', accept: '.csv,.txt,.xlsx,.xlsm,text/csv,text/plain' });
    fileLabel.append(file);
    const add = action('Add to scan list', async () => {
      const chosen = file.files?.[0];
      if (!list.value.trim() && !chosen) throw new Error('Paste website addresses or choose a list first.');
      if (chosen && chosen.size > 8 * 1024 * 1024) throw new Error('Choose a list smaller than 8 MB.');
      const data = chosen ? await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(new Error('That file could not be read.'));
        reader.readAsDataURL(chosen);
      }) : null;
      const result = await api('collect/bulk', 'POST', { ...(list.value.trim() ? { text: list.value } : {}), ...(data ? { file: { name: chosen.name, data } } : {}), consent: true });
      list.value = '';
      file.value = '';
      notify(plural(result.queued, 'website') + ' added to the scan list.' + (result.alreadyWaiting ? ' ' + result.alreadyWaiting + ' already waiting.' : '') + ' Two scan at a time, on their own.');
      await refresh();
    }, 'secondary');
    bulk.append(listLabel, fileLabel, add);
    form.append(bulk);
    for (const input of [url, name]) input.addEventListener('input', () => { draft = { url: url.value, name: name.value }; });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      go.disabled = true;
      go.textContent = 'Starting…';
      try {
        await scan(home, url.value.trim(), name.value.trim());
        draft = { url: '', name: '' };
      } catch (error) {
        notify(error.message, true);
      } finally {
        go.disabled = false;
        go.textContent = 'Scan website';
      }
    });
    box.append(form, el('p', 'Only public pages are read. Nothing is booked, submitted or published, and results stay on this computer until you download them.', 'home-fine'));
    root.append(box);
  }

  function steps(provider) {
    const current = provider.scan.phase === 'addresses' ? 'checking' : provider.scan.phase;
    const index = STEPS.findIndex(([id]) => id === current);
    const list = el('ol', undefined, 'scan-steps');
    list.setAttribute('aria-label', 'Scan progress');
    STEPS.forEach(([, label], n) => {
      const item = el('li', label, n < index ? 'done' : n === index ? 'current' : 'todo');
      if (n === index) item.setAttribute('aria-current', 'step');
      list.append(item);
    });
    return list;
  }

  function progressText(provider) {
    const s = provider.scan;
    if (s.phase === 'reading') return s.pagesTotal ? s.pagesRead + ' of ' + plural(s.pagesTotal, 'page') + ' read so far' : 'Opening the website…';
    if (s.phase === 'addresses') return 'Looking up map coordinates for addresses…';
    if (s.phase === 'checking') return 'Checking for missing or conflicting details…';
    return plural(s.pagesRead, 'page') + ' read. Turning them into locations, programs and sessions…';
  }

  // Pages a site refused: say whether Firecrawl can help, or what went wrong with it.
  function blockedNote(s, home) {
    if (!s.blockedPages) return '';
    const pages = plural(s.blockedPages, 'page') + (s.blockedPages === 1 ? ' was' : ' were') + ' blocked by the website.';
    if (s.firecrawlProblem === 'account_or_quota') return pages + ' Firecrawl refused the request too. Check your Firecrawl key or plan in Settings, then scan again.';
    if (s.firecrawlProblem === 'unavailable') return pages + ' Firecrawl could not be reached. Try scanning again later.';
    if (!home.firecrawl) return pages + ' Add a Firecrawl key in Settings to read blocked pages, then scan again.';
    return pages + ' Firecrawl could not read them either.';
  }
  function guidance(provider, home) {
    const s = provider.scan;
    const blocked = blockedNote(s, home);
    if (blocked && ['ready', 'nothing_found', 'unreachable'].includes(s.phase)) {
      if (s.phase === 'ready') return blocked;
      return (s.phase === 'unreachable' ? 'We could not open the website’s pages. ' : 'Some pages could not be read. ') + blocked;
    }
    switch (s.phase) {
      case 'new': return 'Scan the website to collect its programs.';
      case 'queued': return 'On the scan list. It starts on its own when a slot is free.';
      case 'paused': return 'Paused after ' + plural(s.pagesRead, 'page') + '. Continue when you are ready.';
      case 'interrupted': return 'The app closed before this scan finished. Finish it to use the pages already read.';
      case 'stopped': return 'This scan was stopped. Scan again to start fresh.';
      case 'unreachable': return 'We could not open the website’s pages. Check the address opens in your browser, then scan again.' +
        (home.firecrawl ? '' : ' If the site blocks automated visits, add a Firecrawl key in Settings and try again.');
      case 'nothing_found': return 'The pages were read, but no programs or dates were recognised. Try scanning the page that lists the programs.';
      case 'failed': return 'The catalog could not be built this time. Scan again to retry.';
      default: return '';
    }
  }

  function facts(provider) {
    const list = el('dl', undefined, 'provider-facts');
    for (const [value, label] of [
      [provider.counts.locations, 'Locations'],
      [provider.counts.offerings, 'Programs'],
      [provider.counts.sessions, 'Sessions']
    ]) {
      const item = el('div');
      item.append(el('dt', label), el('dd', value));
      list.append(item);
    }
    return list;
  }

  function card(provider, home) {
    const s = provider.scan;
    const active = ACTIVE.has(s.phase);
    const node = el('article', undefined, 'provider-card' + (active ? ' is-active' : ''));
    node.dataset.phase = s.phase;
    const head = el('div', undefined, 'provider-card-head');
    const titles = el('div');
    const name = link(provider.name, '#catalog/provider/' + provider.id, 'provider-name');
    titles.append(el('h3'), el('p', provider.website.replace(/^https?:\/\//, ''), 'provider-site'));
    titles.firstChild.append(name);
    const [label, tone] = STATUS[s.phase] ?? STATUS.failed;
    head.append(titles, el('span', label, 'badge ' + tone));
    node.append(head);

    if (active) {
      node.append(steps(provider), el('p', progressText(provider), 'provider-progress'));
      const bar = el('div', undefined, 'progress-bar');
      const fill = el('span');
      const ratio = s.phase === 'reading' ? (s.pagesTotal ? Math.min(.9, s.pagesRead / s.pagesTotal) * .6 : .04) : s.phase === 'finding' ? .7 : .9;
      fill.style.width = Math.round(ratio * 100) + '%';
      bar.append(fill);
      bar.setAttribute('aria-hidden', 'true');
      node.append(bar);
      const buttons = el('div', undefined, 'provider-actions');
      if (s.phase === 'reading' && s.runId) {
        buttons.append(action('Pause', () => control(provider, 'pause')));
        buttons.append(action('Stop', async () => { if (confirm('Stop scanning ' + provider.name + '? Pages already read are kept.')) await control(provider, 'cancel'); }, 'text-button'));
      }
      node.append(buttons);
      return node;
    }

    node.append(facts(provider));
    const message = guidance(provider, home);
    if (message) node.append(el('p', message, 'provider-guidance'));
    if (s.blockedPages && (!home.firecrawl || s.firecrawlProblem === 'account_or_quota')) node.append(link('Open Settings', '#connections', 'text-link'));
    if (s.phase === 'ready') {
      const parts = [];
      if (s.created || s.updated) parts.push(plural(s.created, 'new record') + (s.updated ? ', ' + s.updated + ' updated' : ''));
      if (s.finishedAt) parts.push('scanned ' + new Date(s.finishedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }));
      if (parts.length) node.append(el('p', parts.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.', 'provider-meta'));
    }
    if (provider.changes && s.phase === 'ready') {
      const c = provider.changes;
      const summary = changeSummary(c);
      if (summary) {
        const changed = el('button', 'Since last scan: ' + summary, 'change-flag' + (c.differs ? ' has-differs' : ''));
        changed.type = 'button';
        changed.addEventListener('click', () => openProvider(provider.id, '#sources'));
        node.append(changed);
      }
    }
    const checks = (s.toCheck ?? 0) + (s.schedulesToCheck ?? 0);
    if (checks) {
      const flag = el('button', plural(checks, 'detail') + ' to check', 'check-flag');
      flag.type = 'button';
      flag.addEventListener('click', () => openProvider(provider.id, '#quality'));
      node.append(flag);
    }

    const buttons = el('div', undefined, 'provider-actions');
    const scanAgain = (cls) => action(s.phase === 'new' ? 'Scan website' : 'Scan again', () => scan(home, provider.website, ''), cls);
    if (s.phase === 'ready' && provider.readyToApprove) {
      const n = provider.readyToApprove;
      buttons.append(action('Approve ' + plural(n, 'ready record'), async () => {
        if (!confirm('Approve ' + plural(n, 'record') + ' with no problems found? By approving you confirm they match the website. Records with anything else to check stay on hold.')) return;
        const result = await api('catalog/approve-ready', 'POST', { providerId: provider.id, consent: true });
        notify(plural(result.approved, 'record') + ' approved.' + (result.stillOnHold ? ' ' + result.stillOnHold + ' still need a look.' : ''));
        await refresh();
      }, 'primary'));
    }
    if (s.phase === 'ready') buttons.append(link('See programs', '#catalog/provider/' + provider.id, provider.readyToApprove ? 'secondary' : 'primary'), excelButton(provider.id, provider.name), summaryButton(provider.id), scanAgain('secondary'));
    else if (s.phase === 'paused') buttons.append(action('Continue', () => control(provider, 'start'), 'primary'), scanAgain('secondary'));
    else if (s.phase === 'interrupted') buttons.append(action('Finish scan', async () => { notify('Finishing with the pages already read…'); await api('catalog/extract', 'POST', { providerId: provider.id, consent: true }); await refresh(); }, 'primary'), scanAgain('secondary'));
    else if (s.phase === 'queued') buttons.append(action('Remove from list', async () => {
      const item = home.queue.find((q) => q.url.replace(/^https:\/\/(www\.)?/, '').split('/')[0] === provider.website.replace(/^https:\/\/(www\.)?/, '').split('/')[0]);
      if (item) await api('queue/remove', 'POST', { url: item.url });
      await refresh();
    }, 'secondary'));
    else buttons.append(scanAgain('primary'));
    if (s.runId) {
      const details = el('button', 'Scan details', 'text-button');
      details.type = 'button';
      details.addEventListener('click', () => openProvider(provider.id, '#sources'));
      buttons.append(details);
    }
    node.append(buttons);
    if (s.phase !== 'new' && s.phase !== 'queued') node.append(rescanControl(provider));
    return node;
  }

  function queueSection(root, home) {
    if (!home.queue?.length && !home.queueFailures?.length) return;
    const section = el('section', undefined, 'home-section work-panel home-queue');
    const top = el('div', undefined, 'home-section-head');
    top.append(el('h2', 'Waiting to scan'), el('span', plural(home.queue.length, 'website'), 'count'));
    section.append(top);
    if (home.queue.length) {
      section.append(el('p', 'These start on their own, two at a time.', 'field-note'));
      const ul = el('ul', undefined, 'queue-list');
      for (const item of home.queue.slice(0, 50)) {
        const li = el('li');
        li.append(el('span', item.url.replace(/^https?:\/\//, ''), 'queue-url'), el('span', item.reason === 'schedule' ? 'Automatic re-scan' : 'Added from a list', 'muted'),
          action('Remove', async () => { await api('queue/remove', 'POST', { url: item.url }); await refresh(); }, 'text-button'));
        ul.append(li);
      }
      section.append(ul);
      if (home.queue.length > 50) section.append(el('p', 'And ' + (home.queue.length - 50) + ' more.', 'field-note'));
      section.append(action('Clear the list', async () => { if (confirm('Remove every website from the scan list? Scans already running continue.')) { await api('queue/clear', 'POST', {}); await refresh(); } }, 'text-button'));
    }
    if (home.queueFailures?.length) {
      const d = el('details', undefined, 'compare-group');
      d.append(el('summary', 'Could not start (' + home.queueFailures.length + ')'));
      const ul = el('ul', undefined, 'queue-list');
      for (const f of home.queueFailures) {
        const li = el('li');
        li.append(el('span', f.url.replace(/^https?:\/\//, ''), 'queue-url'), el('span', f.message, 'muted'),
          action('Dismiss', async () => { await api('queue/remove', 'POST', { url: f.url }); await refresh(); }, 'text-button'));
        ul.append(li);
      }
      d.append(ul);
      section.append(d);
    }
    root.append(section);
  }

  function rescanControl(provider) {
    const wrap = el('label', undefined, 'rescan-control');
    wrap.append(el('span', 'Scan again automatically'));
    const select = el('select');
    for (const [value, text] of [['off', 'Off'], ['weekly', 'Every week'], ['monthly', 'Every month']]) {
      const option = el('option', text);
      option.value = value;
      select.append(option);
    }
    select.value = provider.rescan ?? 'off';
    select.addEventListener('change', async () => {
      select.disabled = true;
      try {
        const result = await api('rescan-schedule', 'POST', { providerId: provider.id, every: select.value });
        notify(result.nextScanAt ? 'Next automatic scan: ' + new Date(result.nextScanAt).toLocaleDateString(undefined, { dateStyle: 'medium' }) + '.' : 'Automatic scans are off for ' + provider.name + '.');
        await refresh();
      } catch (error) { notify(error.message, true); select.value = provider.rescan ?? 'off'; } finally { select.disabled = false; }
    });
    wrap.append(select);
    if (provider.nextScanAt) wrap.append(el('span', 'Next: ' + new Date(provider.nextScanAt).toLocaleDateString(undefined, { dateStyle: 'medium' }), 'muted'));
    return wrap;
  }

  function howItWorks(root) {
    const section = el('section', undefined, 'how-it-works');
    section.append(el('h2', 'How it works'));
    const list = el('ol');
    for (const [title, text] of [
      ['Paste a website', 'Any provider of classes, camps or activities.'],
      ['We do the rest', 'Pages and booking links are read, then programs, dates, prices and addresses are organised and checked.'],
      ['Review and download', 'Look over anything flagged, then download the results.']
    ]) {
      const item = el('li');
      item.append(el('strong', title), el('span', text));
      list.append(item);
    }
    section.append(list);
    root.append(section);
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!isCurrent()) return;
      const focused = document.activeElement?.closest?.('.home-scan');
      if (focused) { schedule(); return; }
      try { await refresh(); } catch { schedule(); }
    }, 2000);
  }

  return {
    render(root, home) {
      clearTimeout(timer);
      const heading = el('div', undefined, 'page-heading');
      const intro = el('div');
      intro.append(el('h1', 'Home'));
      heading.append(intro);
      root.append(heading);
      hero(root, home);
      queueSection(root, home);
      if (home.queue?.length) schedule();
      const providers = home.providers.filter((p) => !p.archived);
      watch(providers);
      const running = providers.filter((p) => ACTIVE.has(p.scan.phase));
      if (running.length) {
        const section = el('section', undefined, 'home-section');
        const top = el('div', undefined, 'home-section-head');
        top.append(el('h2', running.length === 1 ? 'Scanning now' : plural(running.length, 'scan') + ' running'));
        const toggle = alertToggle();
        if (toggle) top.append(toggle);
        section.append(top);
        const grid = el('div', undefined, 'provider-grid');
        for (const p of running) grid.append(card(p, home));
        section.append(grid);
        root.append(section);
        schedule();
      }
      const rest = providers.filter((p) => !ACTIVE.has(p.scan.phase));
      if (rest.length) {
        const section = el('section', undefined, 'home-section');
        const top = el('div', undefined, 'home-section-head');
        top.append(el('h2', 'Your providers'), el('span', plural(rest.length, 'provider'), 'count'));
        section.append(top);
        const grid = el('div', undefined, 'provider-grid');
        for (const p of rest) grid.append(card(p, home));
        section.append(grid);
        root.append(section);
      }
      if (!providers.length) howItWorks(root);
    }
  };
}
