import {readableCatalogValue} from './catalog-values.js';
import {renderRecordOverview} from './catalog-overview.js';
import {lowestSessionPrices} from './catalog-pricing.js';
// Catalog routes are independent screens. Browsing never modifies a record.
export function createCatalogUI({ defaults, startProvider, api, notify, helpers, onProvider, onDirty }) {
  const {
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
    download
  } = helpers;
  let renderVersion = 0;
  let records = [],
    route,
    root;
  const kinds = {
    provider: 'Provider',
    location: 'Location',
    offering: 'Offering',
    session: 'Session'
  };
  const titles = {
    provider: 'Providers',
    location: 'Locations',
    offering: 'Offerings',
    session: 'Sessions'
  };
  const find = (id) => records.find((r) => r.id === id);
  const owned = (record) =>
    records.filter((r) => r.providerId === record.providerId);
  const name = (record) => record?.fields.name ?? 'Unavailable record';
  const href = (record, tab) =>
    '#catalog/' + record.kind + '/' + record.id + (tab ? '?tab=' + tab : '');
  const link = (label, to, cls = '') => {
    const a = el('a', label, cls);
    a.href = to;
    return a;
  };
  const status = (record) =>
    record.effectiveDiscarded
      ? 'Archived'
      : record.expired
        ? 'Expired'
      : record.effectiveHold
        ? 'On hold'
        : 'Ready';
  const recordLink = (record) =>
    record ? link(name(record), href(record)) : 'Unavailable record';
  const badge = (record) =>
    el(
      'span',
      status(record),
      'catalog-status ' +
        (record.effectiveDiscarded
          ? 'archived'
          : record.expired
            ? 'expired'
          : record.effectiveHold
            ? 'held'
            : 'ready')
    );
  const providerFor = (record) => find(record.providerId);
  function trail(items) {
    const nav = el('nav', undefined, 'catalog-breadcrumbs');
    nav.setAttribute('aria-label', 'Breadcrumb');
    nav.append(link('Providers', '#catalog'));
    for (const [label, to] of items) {
      nav.append(el('span', '/', 'crumb-divider'));
      const n = to ? link(label, to) : el('span', label);
      if (!to) n.setAttribute('aria-current', 'page');
      nav.append(n);
    }
    root.append(nav);
  }
  function heading(kicker, title, description, controls = []) {
    const header = el('header', undefined, 'catalog-heading'),
      text = el('div');
    text.append(el('p', kicker, 'eyebrow'), el('h1', title));
    if (description) text.append(el('p', description, 'catalog-intro'));
    header.append(text);
    if (controls.length) header.append(actions(...controls));
    root.append(header);
  }
  function empty(parent, title, text, action) {
    const area = el('div', undefined, 'catalog-empty');
    area.append(el('h3', title), el('p', text));
    if (action) area.append(action);
    parent.append(area);
  }
  function tabs(items, active) {
    const nav = el('nav', undefined, 'catalog-tabs');
    nav.setAttribute('aria-label', 'Record sections');
    for (const [id, label, to] of items) {
      const a = link(label, to);
      if (id === active) a.setAttribute('aria-current', 'page');
      nav.append(a);
    }
    root.append(nav);
  }
  function metrics(items) {
    const bar = el('div', undefined, 'catalog-metrics');
    for (const [label, count, to] of items) {
      const item = to ? link('', to) : el('div');
      item.append(el('strong', count), el('span', label));
      bar.append(item);
    }
    root.append(bar);
  }
  function createLink(kind, parent) {
    const provider = parent.kind === 'provider' ? parent : providerFor(parent);
    const params = new URLSearchParams({ provider: provider.id });
    if (parent.kind === 'location') params.set('location', parent.id);
    if (parent.kind === 'offering') {
      params.set('offering', parent.id);
      params.set('location', parent.locationId);
    }
    return '#catalog/new/' + kind + '?' + params;
  }
  const formatLabel = (key) =>
    ({
      website_url: 'Website',
      age_range: 'Age range',
      baseCost: 'Base price (USD)',
      timeslots: 'Daily schedule',
      start_date: 'Start date',
      end_date: 'End date',
      grades: 'School grades',
      staff_child_ratio: 'Staff-to-child ratio',
      booking_url: 'Booking page',
      camp_logistics: 'Camp arrangements',
      raw_extraction: 'Captured evidence',
      duration_minutes: 'Duration (minutes)',
      choose_m_number: 'Attendance choices required',
      onHold: 'On hold',
      class_size_max: 'Maximum class size',
      source_identity: 'Source identity',
      level_normalized: 'Level',
      is_perpetual: 'Ongoing session',
      msa: 'Metro area'
    })[key] ??
    key
      .replaceAll('_', ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/^./, (c) => c.toUpperCase());
  function valueNode(value, key = '') {
    if (value === undefined) return el('span', 'Not captured', 'catalog-missing');
    if (value === null)
      return el('span', 'Not provided (null)', 'catalog-missing');
    if (value === '') return el('span', 'Empty text', 'catalog-missing');
    if (typeof value === 'boolean') return el('span', value ? 'Yes' : 'No');
    const readable=readableCatalogValue(value,key,{el,valueNode,formatLabel});if(readable)return readable;
    if (Array.isArray(value)) {
      if (!value.length) return el('span', 'Empty list', 'catalog-missing');
      const list = el('ul', undefined, 'catalog-value-list');
      for (const item of value) {
        const li = el('li');
        li.append(valueNode(item));
        list.append(li);
      }
      return list;
    }
    if (typeof value === 'object') {
      const pairs = Object.entries(value);
      if (!pairs.length) return el('span', 'No entries', 'catalog-missing');
      const dl = el('dl', undefined, 'catalog-nested-values');
      for (const [k, v] of pairs) {
        dl.append(el('dt', formatLabel(k)));
        const dd = el('dd');
        dd.append(valueNode(v, k));
        dl.append(dd);
      }
      return dl;
    }
    if (typeof value === 'string' && /url$/i.test(key)) {
      try {
        const u = new URL(value);
        if (
          ['https:', 'http:'].includes(u.protocol) &&
          !u.username &&
          !u.password
        ) {
          const a = link(value, u.href);
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          return a;
        }
      } catch {
        /* Display invalid URLs as text. */
      }
    }
    if (typeof value === 'string' && ['unit','dayOfWeek','recurrence'].includes(key) && /^[A-Z_]+$/.test(value)) return el('span', value.toLowerCase().replaceAll('_',' '));
    // Descriptions may contain source HTML. Display text only; never embed source markup.
    const text =
      typeof value === 'string' &&
      ['description', 'theme_description'].includes(key)
        ? new DOMParser().parseFromString(value, 'text/html').body.textContent
        : String(value);
    return el('span', text);
  }
  // Review order only. These labels never change validation or inheritance.
  const essentialFields = new Set('name website_url contact contact_override kind type activity activities category pricing location_pricing grades age_range availability booking_url registration start_date end_date timeslots is_perpetual enrollment_deadline locationId offeringId'.split(' '));
  const supportingFields = new Set('raw_extraction scraped_at source_identity program_identity place_id geocode_precision platform platform_slug parent_company_name parent_company_url accreditation founded_year editorial tag_names logo_url msa'.split(' '));
  let recordKind;
  const importance = key => defaults?.()?.priorities?.[recordKind]?.[key.split('.')[0]];
  function priorityOf(key) {
    const rating = importance(key);
    if (rating) return rating.endsWith('H') ? 1 : rating.endsWith('M') ? 2 : 3;
    const field = key.split('.')[0];
    return essentialFields.has(field) ? 1 : supportingFields.has(field) ? 3 : 2;
  }
  function labeledField(key, label = formatLabel(key)) {
    const priority = priorityOf(key);
    const wrapper = el('span', undefined, 'catalog-field-label');
    const badge = el('span', ['','P1 Essential','P2 Important','P3 Supporting'][priority], 'field-priority priority-' + priority);
    const rating = importance(key);
    if (rating) badge.title = 'Workbook importance '+rating;
    if (rating==='N/A') badge.textContent='N/A';
    wrapper.append(el('span', label), badge);
    return wrapper;
  }
  function facts(parent, entries) {
    const dl = el('dl', undefined, 'catalog-facts');
    for (const [label, value, fieldKey] of entries) {
      const item = el('div');
      const term = el('dt');
      term.append(fieldKey ? labeledField(fieldKey, label) : label);
      item.append(term);
      const dd = el('dd');
      dd.append(value instanceof Node ? value : valueNode(value));
      item.append(dd);
      dl.append(item);
    }
    parent.append(dl);
  }
  function details(record, effective) {
    const supported = {
      provider: 'name website_url description logo_url contact editorial activities platform platform_slug parent_company_name parent_company_url accreditation founded_year',
      location: 'name type kind msa contact_override accessibility notes latitude longitude place_id geocode_precision source_identity',
      offering: 'name activity category subcategories theme_name theme_description staffing pricing location_pricing age_range grades level_as_described level_normalized duration_minutes offering_url program_url booking_url location_urls program_identity description policies_url editorial contact_override camp_logistics party_details required_equipment prerequisites prerequisites_requirements class_size_max accessibility registration tag_names source_identity',
      session: 'name description is_perpetual start_date end_date timeslots availability instructor pricing grades age_range level_as_described level_normalized accessibility duration_minutes tag_names class_size_max staff_child_ratio choose_m_number enrollment_deadline registration program_identity source_identity'
    };
    const expected = new Set((supported[record.kind] + ' source_url scraped_at raw_extraction').split(' '));
    const resolved = new Map(effective.fields.map(entry => [entry.path, entry]));
    const effectiveNode = (key) => {
      const entry = resolved.get(key), stored = record.fields[key];
      const value = entry?.effective.present ? entry.effective.value : stored;
      const wrapper = el('div', undefined, 'catalog-priority-value');
      wrapper.append(valueNode(value == null ? undefined : value, key));
      if (entry?.inherited && entry.source) {
        const from = el('small', undefined, 'catalog-value-origin');
        from.append('From ', link(entry.source.name, '#catalog/' + entry.source.kind + '/' + entry.source.recordId));
        wrapper.append(from);
      }
      return wrapper;
    };
    const readerTools=el('div',undefined,'details-reader-tools'),readerSearchLabel=el('label','Find a field'),readerSearch=el('input'),jumpLabel=el('label','Jump to section'),jump=el('select');jump.setAttribute('aria-label','Jump to section');readerSearch.type='search';readerSearch.placeholder='Search field names and captured values';readerSearchLabel.append(readerSearch);jumpLabel.append(jump);readerTools.append(readerSearchLabel,jumpLabel);root.append(readerTools);
    const essentials = panel('At a glance', root);
    essentials.classList.add('catalog-priority');
    const priceEntry = resolved.get('pricing');
    const pricing = priceEntry?.effective.present ? priceEntry.effective.value : record.fields.pricing;
    const priceValue=el('div',undefined,'catalog-priority-value');
    const sessionPrices=record.kind==='offering'?lowestSessionPrices(record,records):null;
    priceValue.append(sessionPrices?.prices.length ? el('span',price(record)) : pricing?.baseCost != null ? el('span',price({fields:{pricing}})) : valueNode(undefined));
    if(sessionPrices?.prices.length){
      const origin=el('small',undefined,'catalog-value-origin');
      origin.append('Lowest known session price · ');
      sessionPrices.prices.forEach((entry,i)=>{if(i)origin.append(' · ');origin.append(link(entry.sessionName,'#catalog/session/'+entry.sessionId));});
      if(sessionPrices.unpriced)origin.append(' · '+sessionPrices.unpriced+' sessions have no confirmed price');
      priceValue.append(origin);
    }
    if(priceEntry?.inherited && priceEntry.source){
      const from=el('small',undefined,'catalog-value-origin');
      from.append('From ',link(priceEntry.source.name,'#catalog/'+priceEntry.source.kind+'/'+priceEntry.source.recordId));
      priceValue.append(from);
    }

    if (record.kind === 'session') facts(essentials, [
      ['Start date', valueNode(record.fields.start_date), 'start_date'],
      ['End date', valueNode(record.fields.end_date), 'end_date'],
      ['Price', priceValue, 'pricing'],
      ['Daily schedule', effectiveNode('timeslots'), 'timeslots'],
      ['Availability', effectiveNode('availability'), 'availability'],
      ['Age range', effectiveNode('age_range'), 'age_range'],
      ['Grades', effectiveNode('grades'), 'grades'],
      ['Booking', effectiveNode('booking_url'), 'booking_url']
    ]);
    else if (record.kind === 'offering') facts(essentials, [
      ['Activity', effectiveNode('activity'), 'activity'], ['Category', effectiveNode('category'), 'category'],
      ['Price', priceValue, 'pricing'],
      ['Age range', effectiveNode('age_range'), 'age_range'], ['Grades', effectiveNode('grades'), 'grades'],
      ['Booking', effectiveNode('booking_url'), 'booking_url']
    ]);
    else facts(essentials, (record.kind === 'provider'
      ? ['website_url','activities','contact'] : ['kind','type','contact_override','accessibility'])
      .map(key => [formatLabel(key), effectiveNode(key === 'contact_override' ? 'contact' : key), key]));
    essentials.append(el('p', 'Review P1 fields first. Search for P1, P2 or P3 to narrow the list. Inherited values show their source.', 'muted'));
    const observations=record.fields.raw_extraction?.observations;
    if(observations && typeof observations==='object' && !Array.isArray(observations)){
      const published=[['durationText','Published duration'],['audienceText','Published audience'],['inclusionsText','Package inclusions'],['bookingMethod','How to book'],['serviceAreaText','Service area'],['logisticsText','Setup & arrangements'],['careAndTransportText','Care & transport options'],['paymentAndRefundText','Payment & refunds'],['discountText','Published discounts']]
        .filter(([key])=>typeof observations[key]==='string' && observations[key].trim())
        .map(([key,label])=>[label,valueNode(observations[key])]);
      if(published.length){const section=panel('Published program details',root);facts(section,published);section.append(el('p','Captured wording is retained when it cannot be represented by a single age, price or duration.','muted'));}
    }
    const gaps=record.fields.raw_extraction?.gaps;
    if(Array.isArray(gaps) && gaps.some(item=>typeof item==='string')){
      const section=panel('Still needs confirmation',root),list=el('ul',undefined,'catalog-value-list');
      for(const item of gaps.filter(item=>typeof item==='string').slice(0,30))list.append(el('li',item));
      section.append(list);
    }


    const groups = [
      ['Dates & schedule', ['start_date','end_date','timeslots','is_perpetual','duration_minutes','availability','instructor','choose_m_number']],
      ['Price & registration', ['pricing','location_pricing','registration','enrollment_deadline','booking_url','offering_url','program_url','location_urls','policies_url']],
      ['Eligibility & requirements', ['age_range','grades','level_as_described','level_normalized','class_size_max','staff_child_ratio','prerequisites','prerequisites_requirements','required_equipment','accessibility']],
      ['Program details', ['name','description','activity','activities','category','subcategories','theme_name','theme_description','tag_names','camp_logistics','party_details','editorial']],
      ['Venue & contact', ['kind','type','msa','contact','contact_override','notes','latitude','longitude','place_id','geocode_precision']],
      ['Organization & website', ['website_url','parent_company_name','parent_company_url','logo_url','platform','platform_slug']],
      ['Sources & evidence', ['source_url','scraped_at','source_identity','program_identity','raw_extraction']]
    ];
    const displayed = new Set();
    for (const [title, keys] of groups) {
      const selected = keys.filter(key => expected.has(key) || Object.hasOwn(record.fields,key)).sort((a,b)=>priorityOf(a)-priorityOf(b));
      if (!selected.length) continue;
      let section;
      section = panel(title,root);
      if(title==='Sources & evidence')section.classList.add('catalog-source-details');
      facts(section, selected.map(key => {
        displayed.add(key);
        return [formatLabel(key), effectiveNode(key==='contact_override'?'contact':key),key];
      }));
    }
    const remaining = Object.keys(record.fields).filter(key => !displayed.has(key));
    if (remaining.length) facts(panel('Additional fields',root),remaining.map(key => [formatLabel(key),valueNode(record.fields[key],key),key]));
    const meta = el('details', undefined, 'catalog-advanced');
    meta.append(el('summary', 'Record metadata & raw JSON'));
    facts(meta, [
      ['Record ID', record.id], ['Version', record.version],
      ['Updated', new Date(record.updatedAt).toLocaleString()],
      ['Own hold setting', record.onHold], ['Archived directly', record.discarded]
    ]);
    meta.append(pre(record));root.append(meta);
    const detailSections=[...root.children].filter(node=>node.classList.contains('work-panel')||node===meta);
    const placeholder=el('option','Choose a section');placeholder.value='';jump.append(placeholder);
    detailSections.forEach((node,i)=>{const title=node.querySelector('h2,summary')?.textContent??'Record fields';const option=el('option',title);option.value=String(i);jump.append(option);});
    const noResults=el('p','No matching field or value. Clear the search to see every field.','record-no-results');noResults.hidden=true;root.append(noResults);
    const filterDetails=()=>{const term=readerSearch.value.trim().toLowerCase();let count=0;for(const node of detailSections){const fields=[...(node.querySelector(':scope > .catalog-facts')?.children??[])];if(fields.length){for(const field of fields)field.hidden=!!term&&!field.textContent.toLowerCase().includes(term);node.hidden=fields.every(field=>field.hidden);}else node.hidden=!!term&&!node.textContent.toLowerCase().includes(term);if(!node.hidden)count++;if(term&&!node.hidden&&node.tagName==='DETAILS')node.open=true;}noResults.hidden=count>0;};readerSearch.addEventListener('input',filterDetails);jump.addEventListener('change',()=>{if(jump.value==='')return;readerSearch.value='';filterDetails();const node=detailSections[Number(jump.value)];node.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});node.tabIndex=-1;node.focus({preventScroll:true});});
  }
  function dateRange(record) {
    const f = record.fields;
    return f.is_perpetual === true
      ? 'Ongoing'
      : f.start_date
        ? f.start_date +
          (f.end_date && f.end_date !== f.start_date ? ' → ' + f.end_date : '') +
          (f.raw_extraction?.observations?.yearBasis==='inferred' ? ' · Year inferred' : '')
        : 'Dates not provided';
  }
  function price(record) {
    if(record.kind==='offering'){const summary=lowestSessionPrices(record,records);if(summary.prices.length)return summary.prices.map(entry=>'From '+price({fields:{pricing:entry.pricing}})+(entry.pricing.unit?'':' (unit not provided)')).join(' · ');}
    const p = record.fields.pricing ?? (record.kind==='session'?find(record.offeringId)?.fields.pricing:undefined);
    if (p == null) return 'Not provided';
    if (p.baseCost != null) {
      let amount=String(p.baseCost);
      if(typeof p.baseCost === 'number') {
        try { amount=new Intl.NumberFormat('en-US',{style:'currency',currency:p.currency ?? 'USD',maximumFractionDigits:2}).format(p.baseCost); } catch { /* Keep the stored amount visible. */ }
      }
      const unit=typeof p.unit==='string' && p.unit!=='NONE' ? ' '+p.unit.toLowerCase().replaceAll('_',' ') : '';
      return amount+unit;
    }
    return 'See details';
  }
  function list(
    parent,
    items,
    kind,
    {
      base,
      extra = [],
      emptyText = 'Add a record or import a hierarchy to populate this view.'
    } = {}
  ) {
    const filters = el('div', undefined, 'catalog-filters');
    const searchLabel = el('label', 'Search ' + titles[kind].toLowerCase()),
      search = el('input');
    search.type = 'search';
    search.placeholder = 'Search by name';
    search.value = route.searchParams.get('q') ?? '';
    searchLabel.append(search);
    filters.append(searchLabel);
    const state = select(
      filters,
      'Status',
      'status',
      [
        ['active', ['session','offering'].includes(kind)?'Current & upcoming':'Active records'],
        ...(['session','offering'].includes(kind)?[['expired','Expired']]:[]),
        ['all', 'All records'],
        ['held', 'On hold'],
        ['ready', 'Ready'],
        ['archived', 'Archived']
      ],
      route.searchParams.get('status') ?? 'active'
    );
    const count = el('p', '', 'catalog-result-count'),
      content = el('div'),
      footer = el('div', undefined, 'catalog-pagination');
    parent.append(filters, count, content, footer);
    let page = Math.max(
      1,
      Math.floor(Number(route.searchParams.get('page'))) || 1
    );
    function update(reset = false) {
      if (reset) page = 1;
      let rows = items
        .filter((r) =>
          String(name(r))
            .toLowerCase()
            .includes(search.value.trim().toLowerCase())
        )
        .filter((r) => {
          if (state.value === 'all') return true;
          if (state.value === 'archived') return r.effectiveDiscarded;
          if (state.value === 'expired') return !r.effectiveDiscarded&&r.expired;
          if (state.value === 'held')
            return !r.effectiveDiscarded && !r.expired && r.effectiveHold;
          if (state.value === 'ready')
            return !r.effectiveDiscarded && !r.expired && !r.effectiveHold;
          return !r.effectiveDiscarded&&!r.expired;
        });
      rows.sort(
        (a, b) =>
          String(name(a)).localeCompare(String(name(b))) ||
          a.id.localeCompare(b.id)
      );
      const pages = Math.max(1, Math.ceil(rows.length / 12));
      page = Math.min(page, pages);
      const params = new URLSearchParams(route.searchParams);
      if (search.value) params.set('q', search.value);
      else params.delete('q');
      if (state.value !== 'active') params.set('status', state.value);
      else params.delete('status');
      if (page > 1) params.set('page', page);
      else params.delete('page');
      const to = base ?? '#catalog';
      history.replaceState(null, '', to + (params.size ? '?' + params : ''));
      count.textContent =
        rows.length +
        ' ' +
        (rows.length === 1
          ? kinds[kind].toLowerCase()
          : titles[kind].toLowerCase()) +
        (rows.length !== items.length ? ' of ' + items.length : '');
      content.replaceChildren();
      footer.replaceChildren();
      if (!rows.length) {
        empty(
          content,
          items.length
            ? 'No matching records'
            : 'No ' + titles[kind].toLowerCase() + ' yet',
          items.length
            ? 'Try another name or change the status filter.'
            : emptyText
        );
        return;
      }
      const columns =
        kind === 'provider'
          ? [
              'Provider',
              'Website',
              'Locations',
              'Offerings',
              'Sessions',
              'Status'
            ]
          : kind === 'offering'
            ? ['Offering', 'Activity', 'Primary location', 'Sessions', 'Price', 'Status']
            : kind === 'session'
              ? ['Session', 'Dates', 'Venue', 'Price', 'Status']
              : ['Location', 'Type', 'Offerings', 'Status'];
      table(
        [...columns, ...extra.map(([label]) => label)],
        rows.slice((page - 1) * 12, page * 12).map((r) => {
          const first = link(name(r), href(r), 'catalog-record-link');
          const cells =
            kind === 'provider'
              ? [
                  first,
                  valueNode(r.fields.website_url, 'website_url'),
                  owned(r).filter((x) => x.kind === 'location').length,
                  owned(r).filter((x) => x.kind === 'offering'&&!x.expired&&!x.effectiveDiscarded).length,
                  owned(r).filter((x) => x.kind === 'session'&&!x.expired&&!x.effectiveDiscarded).length,
                  badge(r)
                ]
              : kind === 'offering'
                ? [
                    first,
                    r.fields.activity,
                    recordLink(find(r.locationId)),
                    records.filter(
                      (x) => x.kind === 'session' && x.offeringId === r.id&&!x.expired&&!x.effectiveDiscarded
                    ).length,
                    price(r),
                    badge(r)
                  ]
                : kind === 'session'
                  ? [
                      first,
                      dateRange(r),
                      recordLink(find(r.locationId)),
                      price(r),
                      badge(r)
                    ]
                  : [
                      first,
                      r.fields.type ?? 'Not provided',
                      records.filter(
                        (x) =>
                          x.kind === 'offering' && !x.expired&&!x.effectiveDiscarded&&
                          (x.locationId === r.id ||
                            x.satelliteIds.includes(r.id))
                      ).length,
                      badge(r)
                    ];
          return [...cells, ...extra.map(([, fn]) => fn(r))];
        }),
        content
      );
      if (pages > 1) {
        const prev = button('Previous', () => {
            page--;
            update();
          }),
          next = button('Next', () => {
            page++;
            update();
          });
        prev.disabled = page <= 1;
        next.disabled = page >= pages;
        footer.append(el('span', 'Page ' + page + ' of ' + pages), prev, next);
      }
    }
    search.addEventListener('input', () => update(true));
    state.addEventListener('change', () => update(true));
    update();
  }
  function providers() {
    const entries = records.filter((r) => r.kind === 'provider');
    heading(
      'BUSINESS CATALOG',
      'Providers',
      'Open a provider to browse its locations, offerings, and sessions.',
      [
        link('Import hierarchy', '#catalog/import', 'secondary'),
        link('Add provider', '#catalog/new/provider', 'primary')
      ]
    );
    metrics([
      ['Providers', entries.length],
      ['Offerings', records.filter((r) => r.kind === 'offering'&&!r.expired&&!r.effectiveDiscarded).length],
      ['Sessions', records.filter((r) => r.kind === 'session'&&!r.expired&&!r.effectiveDiscarded).length]
    ]);
    list(root, entries, 'provider');
  }
  async function historyScreen(record) {
    const currentRender=renderVersion;
    const section = panel('Change history', root);
    section.classList.add('catalog-history');
    section.append(el('p', 'Loading history…', 'muted'));
    const history = await api(
      'catalog/history?id=' + encodeURIComponent(record.id)
    );
    if(currentRender!==renderVersion||!section.isConnected)return;
    section.replaceChildren(el('h2', 'Change history'));
    section.append(el('p','Open a version to compare changes.','muted'));
    const tools=el('div',undefined,'history-tools');tools.append(button('Expand all versions',()=>section.querySelectorAll('.catalog-history-item').forEach(item=>item.open=true)),button('Collapse all versions',()=>section.querySelectorAll('.catalog-history-item').forEach(item=>item.open=false)));section.append(tools);
    if(!history.length)section.append(el('p','No saved changes yet.'));
    for (const revision of history) {
      const item = el('details', undefined, 'catalog-history-item');
      item.open=revision===history[0];
      const title=el('summary');title.append(el('span','Version '+revision.version+' · '+revision.reason),el('small',revision===history[0]?'Latest version':'Earlier version','history-version-label'));item.append(title);
      item.append(
        el('p', new Date(revision.changedAt).toLocaleString(), 'muted')
      );
      const current = revision.record;
      facts(item, [
        ['On hold', current.onHold],
        ['Archived', current.discarded]
      ]);
      const previous = history.find(
        (r) => r.version === revision.version - 1
      )?.record;
      const keys = new Set([
        ...Object.keys(previous?.fields ?? {}),
        ...Object.keys(current.fields)
      ]);
      const changes = [...keys].filter(
        (key) =>
          JSON.stringify(previous?.fields[key]) !==
          JSON.stringify(current.fields[key])
      );
      const rows = changes.map((key) => [
        labeledField(key),
        previous && Object.hasOwn(previous.fields, key)
          ? valueNode(previous.fields[key], key)
          : 'Not set',
        Object.hasOwn(current.fields, key)
          ? valueNode(current.fields[key], key)
          : 'Not set'
      ]);
      for (const key of [
        'onHold',
        'discarded',
        'locationId',
        'offeringId',
        'satelliteIds'
      ]) {
        if (JSON.stringify(previous?.[key]) === JSON.stringify(current[key]))
          continue;
        const display = (value) =>
          key.endsWith('Id')
            ? value
              ? name(find(value))
              : 'None'
            : key === 'satelliteIds'
              ? valueNode((value ?? []).map((id) => name(find(id))))
              : valueNode(value);
        rows.push([
          labeledField(key),
          previous ? display(previous[key]) : 'Not set',
          display(current[key])
        ]);
      }
      const comparison=el('div',undefined,'history-comparison');if(previous)table(['Field','Before','After'],rows,comparison);else{comparison.classList.add('history-created');comparison.append(el('p','Record created with '+Object.keys(current.fields).length+' saved fields.'),el('p','Saved name: '+current.fields.name));}item.append(comparison);
      comparison.querySelectorAll('tr').forEach((row,i)=>{if(i)row.querySelectorAll('td').forEach((cell,n)=>cell.dataset.label=['Field','Before','After'][n]);});
      const raw = el('details');
      raw.append(el('summary', 'Full saved record'), pre(current));
      item.append(raw);
      section.append(item);
    }
  }
  function inheritedNote(record) {
    if (record.effectiveDiscarded && !record.discarded)
      root.append(
        el(
          'p',
          'Archived through a parent record. Restore the parent to make this record active.',
          'catalog-notice'
        )
      );
    else if (record.effectiveHold && !record.onHold)
      root.append(
        el(
          'p',
          'On hold through a parent record. Its own hold setting is off.',
          'catalog-notice'
        )
      );
  }
  async function recordScreen(record) {
    onProvider(record.providerId);
    const owner = providerFor(record),
      related = owned(record),
      parentOffering = find(record.offeringId),
      venue = find(record.locationId);
    const crumbs = [];
    if (record.kind !== 'provider') crumbs.push([name(owner), href(owner)]);
    if (parentOffering)
      crumbs.push([name(parentOffering), href(parentOffering)]);
    crumbs.push([name(record), null]);
    trail(crumbs);
    heading(
      kinds[record.kind].toUpperCase(),
      name(record),
      record.kind === 'provider'
        ? record.fields.website_url
        : record.kind === 'session'
          ? dateRange(record)
          : (record.fields.activity ?? record.fields.type ?? ''),
      [
        badge(record),
        link('Edit ' + record.kind, '#catalog/edit/' + record.id, 'secondary')
      ]
    );
    if(record.expired)root.append(el('p','Expired · published end date '+record.expiryDate+'. Retained for history; excluded from current offers and default catalog exports.','catalog-expired-notice'));
    inheritedNote(record);
    if(record.googlePlaces&&record.googlePlaces.expiresAt>Date.now()){
      const g=record.googlePlaces,section=panel('Google Places coordinates',root);section.classList.add('google-place-coordinates');
      facts(section,[['Latitude',String(g.latitude)],['Longitude',String(g.longitude)],['Available until',new Date(g.expiresAt).toLocaleDateString()]]);
      section.append(el('p','Temporary Google coordinate cache. Permanent catalog data and exports retain the place ID.','field-note'));
      section.append(link('View on Google Maps','https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(g.latitude+','+g.longitude)+'&query_place_id='+encodeURIComponent(g.placeId),'record-external'));
      const attribution=el('div',undefined,'google-maps-attribution'),logo=el('img');logo.src='/google-maps-logo.svg';logo.alt='Google Maps';attribution.append(logo);
      for(const a of g.attributions??[])attribution.append(a.providerUri?link(a.provider,a.providerUri):el('span',a.provider));section.append(attribution);
    }
    const locations = related.filter((r) => r.kind === 'location'),
      offerings = related.filter(
        (r) =>
          r.kind === 'offering' &&
          (record.kind !== 'location' ||
            r.locationId === record.id ||
            r.satelliteIds.includes(record.id))
      ),
      sessions = related.filter(
        (r) =>
          r.kind === 'session' &&
          (record.kind === 'offering'
            ? r.offeringId === record.id
            : record.kind === 'location'
              ? r.locationId === record.id || r.satelliteIds.includes(record.id)
              : true)
      );
    const defaultTab = 'overview';
    const tab = route.searchParams.get('tab') ?? defaultTab;
    const sections =
      record.kind === 'provider'
        ? [
            ['overview', 'Overview'],
            ['locations', 'Locations · ' + locations.length],
            ['offerings', 'Offerings · ' + offerings.filter(r=>!r.expired&&!r.effectiveDiscarded).length],
            ['sessions', 'Sessions · ' + sessions.filter(r=>!r.expired&&!r.effectiveDiscarded).length],
            ['details', 'Details'],
            ['effective', 'Value sources'],
            ['history', 'History']
          ]
        : record.kind === 'location'
          ? [
              ['overview', 'Overview'],
              ['offerings', 'Offerings · ' + offerings.filter(r=>!r.expired&&!r.effectiveDiscarded).length],
              ['sessions', 'Sessions · ' + sessions.filter(r=>!r.expired&&!r.effectiveDiscarded).length],
              ['details', 'Details'],
              ['effective', 'Value sources'],
              ['history', 'History']
            ]
          : record.kind === 'offering'
            ? [
                ['overview', 'Overview'],
                ['sessions', 'Sessions · ' + sessions.filter(r=>!r.expired&&!r.effectiveDiscarded).length],
                ['details', 'Details'],
                ['effective', 'Value sources'],
                ['history', 'History']
              ]
            : [
                ['overview', 'Overview'],
                ['details', 'Details'],
                ['effective', 'Value sources'],
                ['history', 'History']
              ];
    tabs(
      sections.map(([id, label]) => [id, label, href(record, id)]),
      tab
    );
    if (!sections.some(([id]) => id === tab)) {
      empty(root, 'Section not found', 'Choose a section above.');
      return;
    }
    if(record.kind==='provider' && ['overview','offerings','sessions'].includes(tab)){
      const currentRender=renderVersion, requestedHash=location.hash;
      const review=await api('catalog/schedule-review?providerId='+encodeURIComponent(record.id));
      if(currentRender!==renderVersion||requestedHash!==location.hash||!root.isConnected)return;
      if(review.programs.length){
        const section=panel('Schedules needing review',root);
        section.append(el('p','Checked '+review.asOf+' · Open a program to review its published dates and hours.','field-note'));
        for(const program of review.programs){
          const item=el('details',undefined,'catalog-advanced');
          item.append(el('summary',program.name+' · '+program.reason));
          if(program.description)item.append(el('p',program.description));
          if(program.dates.length)item.append(el('p',program.dates.join(' · ')));
          if(program.options.length)item.append(el('p',program.options.join(' · ')));
          if(program.pricing)item.append(el('strong','Published rates for this schedule'),el('p',program.pricing));
          if(program.sourceUrl.startsWith('https://')){
            const source=link('View registration page',program.sourceUrl,'record-external');
            source.target='_blank';
            source.rel='noopener noreferrer';
            item.append(source);
          }
          section.append(item);
        }
      }
    }
    if (tab === 'effective') {
      const currentRender = renderVersion,
        requestedHash = location.hash;
      const effective = await api(
        'catalog/effective?providerId=' +
          encodeURIComponent(record.providerId) +
          '&id=' +
          encodeURIComponent(record.id)
      );
      // Navigation can change while the authenticated read is in flight.
      if (
        currentRender !== renderVersion ||
        requestedHash !== location.hash ||
        !root.isConnected
      )
        return;
      const section = panel('Value sources', root);
      section.classList.add('effective-values');
      section.append(
        el(
          'p',
          'See which details came from the provider, location or program.'
        )
      );
      section.append(
        el(
          'p',
          'A saved value takes priority, including zero or an empty list.'
        )
      );
      const chain = el('p', undefined, 'muted');
      chain.append('Source order · ');
      effective.lineage.forEach((entry, i) => {
        if (i) chain.append(' → ');
        chain.append(
          link(
            kinds[entry.kind] + ' · ' + entry.name,
            '#catalog/' + entry.kind + '/' + entry.recordId
          )
        );
      });
      chain.classList.add('effective-lineage');section.append(chain);
      const tools=el('div',undefined,'effective-tools'),searchLabel=el('label','Find a field'),search=el('input');search.type='search';search.placeholder='Search field or value';searchLabel.append(search);const filterLabel=el('label','Value source'),filter=el('select');filter.setAttribute('aria-label','Value source');for(const [value,label]of [['all','All values'],['inherited','Inherited from parent'],['own','Set on this record'],['missing','Not captured']]){const o=el('option',label);o.value=value;filter.append(o);}filterLabel.append(filter);tools.append(searchLabel,filterLabel);section.append(tools);
      const count=el('p',effective.fields.filter(e=>e.inherited).length+' inherited · '+effective.fields.filter(e=>e.source&&!e.inherited).length+' set here · '+effective.fields.filter(e=>!e.effective.present).length+' not captured','effective-count');section.append(count);
      const displayedFields=effective.fields.slice().sort((a,b)=>priorityOf(a.path)-priorityOf(b.path) || Number(b.effective.present)-Number(a.effective.present));
      table(
        ['Field', 'Stored here', 'Effective value', 'Value comes from'],
        displayedFields.map((entry) => {
          const source = el('span');
          if (entry.source) {
            source.append(
              entry.inherited ? 'Inherited from ' : 'This record · '
            );
            source.append(
              link(
                entry.source.name,
                '#catalog/' + entry.source.kind + '/' + entry.source.recordId
              )
            );
            source.append(
              ' · version ' +
                entry.source.version +
                ' · ' +
                entry.source.fieldPath
            );
          } else source.append('Not provided in this chain');
          return [
            labeledField(entry.path),
            entry.stored.present
              ? valueNode(entry.stored.value, entry.path)
              : 'Missing (inherit)',
            entry.effective.present
              ? valueNode(entry.effective.value, entry.path)
              : 'Not provided',
            source
          ];
        }),
        section
      );
      const valueRows=[...section.querySelectorAll('table tr')].slice(1);
      valueRows.forEach((row,i)=>{row.dataset.valueSource=displayedFields[i].inherited?'inherited':displayedFields[i].source?'own':'missing';row.querySelectorAll('td').forEach((cell,n)=>cell.dataset.label=['Field','Stored here','Effective value','Value comes from'][n]);});
      const applyFilter=()=>{let shown=0;for(const row of valueRows){row.hidden=!(row.textContent.toLowerCase().includes(search.value.trim().toLowerCase())&&(filter.value==='all'||row.dataset.valueSource===filter.value));if(!row.hidden)shown++;}count.textContent=shown+' of '+valueRows.length+' fields shown';};search.addEventListener('input',applyFilter);filter.addEventListener('change',applyFilter);
      section.append(
        el(
          'p',
          'This view shows stored catalog values. Source quotes remain in extraction reviews. It does not release holds or change exports.',
          'muted'
        )
      );
      return;
    }
    if (tab === 'history') {
      await historyScreen(record);
      return;
    }
    if (record.kind === 'offering' || record.kind === 'session') {
      const context = el('section', undefined, 'catalog-context'+(tab==='overview'?' record-context':''));
      const entries = [
        ['Provider', link(name(owner), href(owner))],
        ['Venue', venue ? link(name(venue), href(venue)) : 'Not provided']
      ];
      if (parentOffering)
        entries.push([
          'Offering',
          link(name(parentOffering), href(parentOffering))
        ]);
      if (record.kind === 'offering' && tab!=='overview')
        entries.push(
          ['Age range', record.fields.age_range ?? null],
          ['Price', price(record)]
        );
      facts(context, entries);
      root.append(context);
    }
    if (tab === 'details') {
      const currentRender = renderVersion, requestedHash = location.hash;
      const effective = await api('catalog/effective?providerId=' + encodeURIComponent(record.providerId) + '&id=' + encodeURIComponent(record.id));
      if(currentRender !== renderVersion || requestedHash !== location.hash || !root.isConnected) return;
      details(record, effective);
      return;
    }
    if(tab==='overview'){
      const currentRender=renderVersion,requestedHash=location.hash;
      const effective=await api('catalog/effective?providerId='+encodeURIComponent(record.providerId)+'&id='+encodeURIComponent(record.id));
      if(currentRender!==renderVersion||requestedHash!==location.hash||!root.isConnected)return;
      renderRecordOverview({root,record,effective,records,price,helpers:{el,link,panel,facts,valueNode,formatLabel,href,button,reviewButton:helpers.reviewButton,downloadHierarchy:async()=>download(await api('export?providerId='+record.providerId+'&kind=catalog'),'gaggle-catalog.json')},addSession:()=>link('Add session',createLink('session',record),'secondary'),renderSessions:target=>list(target,sessions,'session',{base:href(record,'overview'),emptyText:'No dated sessions have been captured. Check the provider source for a published schedule.'})});
      return;
    }
    const kind = {
        locations: 'location',
        offerings: 'offering',
        sessions: 'session'
      }[tab],
      items = { locations, offerings, sessions }[tab];
    const section = panel(titles[kind], root),
      controls = el('div', undefined, 'catalog-list-heading');
    if (kind === 'session' && record.kind === 'provider')
      controls.append(
        el(
          'p',
          'Sessions across all offerings. Open an offering to add a session.',
          'muted'
        )
      );
    else
      controls.append(link('Add ' + kind, createLink(kind, record), 'primary'));
    if (record.kind === 'location')
      controls.append(
        el('p', 'Includes primary and satellite venue relationships.', 'muted')
      );
    if(kind==='session' && !items.length && typeof record.fields.raw_extraction?.observations?.bookingMethod==='string') {
      controls.append(el('p','No dated sessions have been captured. Bookings are arranged directly with the provider.','catalog-notice'));
      controls.append(valueNode(record.fields.booking_url,'booking_url'));
    }
    section.append(controls);
    const extra =
      kind === 'session' && record.kind !== 'offering'
        ? [
            [
              'Offering',
              (r) => {
                const o = find(r.offeringId);
                return o ? link(name(o), href(o)) : 'Unavailable';
              }
            ]
          ]
        : record.kind === 'location'
          ? [
              [
                'Relationship',
                (r) =>
                  r.locationId === record.id
                    ? 'Primary venue'
                    : 'Satellite venue'
              ]
            ]
          : [];
    list(section, items, kind, {
      base: href(record),
      extra,
      emptyText:
        kind === 'session'
          ? 'Sessions will appear here when they are added under an offering.'
          : 'Add the first ' + kind + ' for this ' + record.kind + '.'
    });
  }
  function classificationEditor(form, fields, rules) {
    const activity = form.elements.namedItem('activity');
    const section = el('fieldset');
    section.append(el('legend','Classification'));
    form.append(section);
    const categories=el('div'), children=el('div'), tags=el('details');
    section.append(categories,children,tags);
    let changed=false, tagsChanged=false, boxes=[];
    function populate(initial){
      const group = rules.taxonomy.filter(c=>c.activity===activity.value);
      categories.replaceChildren();
      const category=select(categories,'Category','category',[['','Needs review'],...group.map(c=>[c.id,c.name])],initial?fields.category:'');
      function update(initialChild){
        children.replaceChildren();
        const current=group.find(c=>c.id===category.value);
        if(current) children.append(el('p',current.definition,'muted'));
        select(children,'Subcategory','subcategory',[['','Needs review'],...(current?.choices??[]).map(c=>[c,c])],initialChild?fields.subcategories?.[0]:'');
      }
      category.onchange=()=>{changed=true; update(false);};
      children.onchange=()=>{changed=true;};
      update(initial);
      tags.replaceChildren(el('summary','Additional tags'));
      boxes=rules.tags.filter(t=>t.activity===activity.value).map((t,i)=>{
        const box=check(tags,t.name,'tag-'+i,initial && Array.isArray(fields.tag_names) && fields.tag_names.includes(t.name));
        box.parentElement.title=t.definition;
        box.onchange=()=>{tagsChanged=true;};
        return [t.name,box];
      });
      if(initial && ((fields.category && !category.value) || fields.subcategories?.length>1 ||
        (fields.subcategories?.length && !form.elements.namedItem('subcategory').value) ||
        (fields.tag_names?.length && fields.tag_names.length!==boxes.filter(([,b])=>b.checked).length)))
        section.append(el('p','Existing values outside the workbook are preserved until you change their selection. '+JSON.stringify([fields.category,fields.subcategories,fields.tag_names])));
    }
    activity.onchange=()=>{changed=tagsChanged=true;populate(false);};
    populate(true);
    return (target, values)=>{
      if(changed){
        target.category=values.category||null;
        target.subcategories=values.subcategory?[values.subcategory]:null;
      }
      if(tagsChanged) target.tag_names=boxes.filter(([,b])=>b.checked).map(([name])=>name);
      for(const key of ['category','subcategories','tag_names'])
        if(!Object.hasOwn(target,key) && Object.hasOwn(fields,key)) target[key]=fields[key];
    };
  }
  function addProvider() {
    heading('NEW PROVIDER','Add provider','Enter the name and website. We’ll collect public pages, build catalog drafts and check their quality.');
    const form=el('form',undefined,'work-form catalog-editor');
    const name=field(form,'Provider name','name','','text',true);
    name.maxLength=255;
    const url=field(form,'Provider website URL','url','','text',true);
    url.placeholder='https://provider.com/camps';
    url.autocomplete='url';
    form.append(el('p','We’ll check linked booking pages and use any enabled address lookup. Drafts stay private. If this site is already saved, we’ll scan it again.','field-note'));
    form.addEventListener('input',()=>onDirty(true));
    submit(form,'Add provider & start scan',async values=>{
      const button=form.querySelector('button[type=submit]');
      if(button.disabled)return;
      button.disabled=true;
      try {
        const result=await startProvider(values.name.trim(),values.url.trim());
        onDirty(false);
        onProvider(result.providerId);
        locationHash('#sources');
      } finally {button.disabled=false;}
    });
    form.append(link('Enter records manually','#catalog/new/provider?manual=1','secondary'),link('Cancel','#catalog','secondary'));
    root.append(form);
  }
  function editor(existing, kind) {
    if(!existing && kind==='provider' && !route.searchParams.has('manual'))return addProvider();
    const provider = existing
      ? providerFor(existing)
      : find(route.searchParams.get('provider'));
    if (kind !== 'provider' && !provider) {
      notFound('Choose a provider before adding this record.');
      return;
    }
    if (provider) onProvider(provider.id);
    const parentOffering = find(route.searchParams.get('offering')),
      location = find(route.searchParams.get('location'));
    const back = existing
      ? href(existing)
      : parentOffering
        ? href(parentOffering)
        : provider
          ? href(provider, kind === 'location' ? 'locations' : 'offerings')
          : '#catalog';
    trail([
      ...(provider && kind !== 'provider'
        ? [[name(provider), href(provider)]]
        : []),
      [existing ? 'Edit ' + name(existing) : 'Add ' + kind, null]
    ]);
    heading(
      existing ? 'EDIT ' + kind.toUpperCase() : 'NEW ' + kind.toUpperCase(),
      existing ? 'Edit ' + name(existing) : 'Add ' + kind,
      'Tell us what changed so your team can follow the history.'
    );
    const f = el('form', undefined, 'work-form catalog-editor');
    root.append(f);
    const e = existing ?? {
      fields: {},
      onHold: true,
      discarded: false,
      satelliteIds: [],
      locationId: location?.id ?? parentOffering?.locationId,
      offeringId: parentOffering?.id
    };
    const basics = el('fieldset');
    basics.append(el('legend', 'Basic information'));
    f.append(basics);
    field(basics, 'Name', 'name', e.fields.name ?? '', 'text', true);
    if (kind === 'provider')
      field(
        basics,
        'Website (HTTPS)',
        'website',
        e.fields.website_url ?? '',
        'url',
        true
      );
    if (kind === 'offering')
      select(
        basics,
        'Activity',
        'activity',
        ['sports', 'classes', 'parties', 'camps', 'photographers'].map((k) => [
          k,
          formatLabel(k)
        ]),
        e.fields.activity ?? 'camps'
      );
    if (kind === 'location')
      select(
        basics,
        'Location type',
        'locationType',
        [
          ['', 'Not provided'],
          ...['PRIMARY', 'SECONDARY', 'DROP_OFF', 'PARKING'].map((k) => [
            k,
            formatLabel(k.toLowerCase())
          ])
        ],
        e.fields.type ?? ''
      );
    if (['provider', 'offering', 'session'].includes(kind))
      field(
        basics,
        'Description',
        'description',
        kind === 'offering' &&
          e.fields.description &&
          typeof e.fields.description === 'object'
          ? (e.fields.description.overview ?? '')
          : (e.fields.description ?? ''),
        'textarea'
      );
    if (kind === 'session') {
      const schedule = select(
        basics,
        'Session schedule',
        'perpetual',
        [
          ['', 'Not provided (may inherit)'],
          ['false', 'Fixed dates'],
          ['true', 'Ongoing session (no fixed dates)']
        ],
        e.fields.is_perpetual == null ? '' : String(e.fields.is_perpetual)
      );
      field(
        basics,
        'Start date',
        'startDate',
        e.fields.start_date ?? '',
        'date'
      );
      field(basics, 'End date', 'endDate', e.fields.end_date ?? '', 'date');
      const updateDates = () => {
        for (const key of ['startDate', 'endDate'])
          f.elements[key].disabled = schedule.value === 'true';
      };
      schedule.addEventListener('change', updateDates);
      updateDates();
    }
    if (['offering', 'session'].includes(kind)) {
      const relationships = el('fieldset');
      relationships.append(el('legend', 'Relationships'));
      f.append(relationships);
      const venues = records.filter(
          (r) => r.kind === 'location' && r.providerId === provider.id
        ),
        options = [
          ['', 'Choose a location'],
          ...venues.map((r) => [r.id, name(r)])
        ];
      const primary = select(
        relationships,
        kind === 'session' ? 'Venue location' : 'Primary location',
        'locationId',
        options,
        e.locationId ?? ''
      );
      primary.required = true;
      if (kind === 'session') {
        const offering = select(
          relationships,
          'Parent offering',
          'offeringId',
          [
            ['', 'Choose an offering'],
            ...records
              .filter(
                (r) => r.kind === 'offering' && r.providerId === provider.id
              )
              .map((r) => [r.id, name(r)])
          ],
          e.offeringId ?? ''
        );
        offering.required = true;
      }
      const satellites = el('fieldset', undefined, 'catalog-satellites');
      satellites.append(el('legend', 'Satellite locations (optional)'));
      for (const venue of venues)
        check(
          satellites,
          name(venue),
          'satellite-' + venue.id,
          e.satelliteIds.includes(venue.id)
        );
      relationships.append(satellites);
    }
    const rules=defaults?.();
    const saveClassification=kind==='offering' && rules?.taxonomy ? classificationEditor(f,e.fields,rules) : null;
    const managed = new Set([
      ...(saveClassification ? ['category','subcategories','tag_names'] : []),
      'name',
      ...(kind === 'provider' ? ['website_url'] : []),
      ...(kind === 'location' ? ['type'] : []),
      ...(kind === 'offering' ? ['activity'] : []),
      ...(['provider', 'offering', 'session'].includes(kind)
        ? ['description']
        : []),
      ...(kind === 'session' ? ['is_perpetual', 'start_date', 'end_date'] : [])
    ]);
    const advanced = el('details', undefined, 'catalog-advanced');
    advanced.append(el('summary', 'Additional model fields'));
    advanced.append(
      el(
        'p',
        'Edit remaining fields as JSON. Null, false and empty values stay distinct. System fields are managed separately.',
        'muted'
      )
    );
    field(
      advanced,
      'Additional fields (JSON)',
      'fields',
      JSON.stringify(
        Object.fromEntries(
          Object.entries(e.fields).filter(([key]) => !managed.has(key))
        ),
        null,
        2
      ),
      'textarea',
      true
    );
    f.append(advanced);
    const settings = el('fieldset');
    settings.append(el('legend', 'Review status'));
    check(settings, 'Keep on hold', 'hold', e.onHold);
    check(settings, 'Archive this record', 'discarded', e.discarded);
    field(settings, 'Reason for this change', 'reason', '', 'text', true);
    f.append(settings);
    f.addEventListener('input', () => onDirty(true));
    f.addEventListener('change', () => onDirty(true));
    submit(f, 'Save ' + kind, async (v, form) => {
      const fields = json(v.fields);
      if (!fields || typeof fields !== 'object' || Array.isArray(fields))
        throw new Error('Additional fields must be a JSON object.');
      for (const key of managed)
        if (Object.hasOwn(fields, key))
          throw new Error(
            'Use the labeled form field for ' + formatLabel(key) + '.'
          );
      saveClassification?.(fields,v);
      fields.name = v.name;
      if (kind === 'provider') fields.website_url = v.website;
      if (kind === 'offering') fields.activity = v.activity;
      if (kind === 'location' && v.locationType) fields.type = v.locationType;
      if (
        ['provider', 'offering', 'session'].includes(kind) &&
        (v.description || Object.hasOwn(e.fields, 'description'))
      )
        fields.description =
          v.description === '' && e.fields.description === null
            ? null
            : v.description;
      if (kind === 'offering' && Object.hasOwn(fields, 'description')) {
        const old = e.fields.description;
        const previous =
          old && typeof old === 'object' ? (old.overview ?? '') : (old ?? '');
        fields.description =
          v.description === previous
            ? old
            : {
                ...(old && typeof old === 'object' ? old : {}),
                overview: v.description
              };
      }
      if (kind === 'session') {
        fields.is_perpetual =
          v.perpetual === '' ? null : v.perpetual === 'true';
        fields.start_date = v.startDate || null;
        fields.end_date = v.endDate || null;
      }
      const saved = await api('catalog', 'POST', {
        ...(existing ? { id: e.id } : {}),
        kind,
        ...(kind !== 'provider' ? { providerId: provider.id } : {}),
        locationId: v.locationId || null,
        offeringId: v.offeringId || null,
        satelliteIds: records
          .filter(
            (r) =>
              r.kind === 'location' &&
              form.elements['satellite-' + r.id]?.checked
          )
          .map((r) => r.id),
        fields,
        onHold: form.elements.hold.checked,
        discarded: form.elements.discarded.checked,
        expectedVersion: existing?.version ?? null,
        reason: v.reason
      });
      onDirty(false);
      onProvider(saved.providerId);
      notify(kinds[kind] + ' saved.');
      locationHash(href(saved));
    });
    f.append(link('Cancel', back, 'secondary'));
  }
  function locationHash(to) {
    location.hash = to;
  }
  function importScreen() {
    trail([['Import hierarchy', null]]);
    heading(
      'CATALOG IMPORT',
      'Import a provider hierarchy',
      'Upload a nested Gaggle JSON file. Every imported record starts on hold.'
    );
    const section = panel('Choose a JSON file', root),
      f = el('form', undefined, 'work-form');
    section.append(f);
    const file = field(f, 'Hierarchy file', 'hierarchy', '', 'file', true);
    file.accept = '.json,application/json';
    check(
      f,
      'Import these records into the local catalog. Existing IDs will not be overwritten.',
      'consent'
    );
    submit(f, 'Import hierarchy', async (_v, form) => {
      if (!form.elements.consent.checked)
        throw new Error('Confirm the import first.');
      const selected = file.files[0];
      if (!selected || selected.size > 450000)
        throw new Error('Choose a JSON file below 450 KB.');
      const result = await api('catalog/import', 'POST', {
        document: json(await selected.text()),
        consent: true
      });
      onProvider(result.providerId);
      notify(result.imported + ' records imported on hold.');
      locationHash('#catalog/provider/' + result.providerId);
    });
    f.append(link('Back to providers', '#catalog', 'secondary'));
    section.append(
      el(
        'p',
        'This import is local and atomic. It does not fetch provider websites or publish anything to Povio. Reference examples contain illustrative values.',
        'muted'
      )
    );
  }
  function notFound(
    message = 'This record is unavailable or the link is invalid.'
  ) {
    trail([['Record unavailable', null]]);
    heading('CATALOG', 'Record unavailable', message, [
      link('Back to providers', '#catalog', 'secondary')
    ]);
  }
  return {
    async render(target, state) {
      renderVersion++;
      root = target;
      records = state.records;
      route = new URL(
        location.hash.slice(1) || 'catalog',
        'http://local.invalid/'
      );
      const [, section, id] = route.pathname.split('/').filter(Boolean);
      if (!section) {
        providers();
        return;
      }
      if (section === 'import') {
        importScreen();
        return;
      }
      if (section === 'new' && kinds[id]) {
        editor(null, id);
        return;
      }
      const record = find(id);
      if (section === 'edit' && record) {
        editor(record, record.kind);
        return;
      }
      if (record && section === record.kind) {
        recordKind = record.kind;
        await recordScreen(record);
        return;
      }
      notFound();
    }
  };
}
