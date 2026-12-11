// Catalog routes are independent screens. Browsing never modifies a record.
export function createCatalogUI({ api, notify, helpers, onProvider, onDirty }) {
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
      baseCost: 'Base cost',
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
    if (value === null)
      return el('span', 'Not provided (null)', 'catalog-missing');
    if (value === '') return el('span', 'Empty text', 'catalog-missing');
    if (typeof value === 'boolean') return el('span', value ? 'Yes' : 'No');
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
    // Descriptions may contain source HTML. Display text only; never embed source markup.
    const text =
      typeof value === 'string' &&
      ['description', 'theme_description'].includes(key)
        ? new DOMParser().parseFromString(value, 'text/html').body.textContent
        : String(value);
    return el('span', text);
  }
  function facts(parent, entries) {
    const dl = el('dl', undefined, 'catalog-facts');
    for (const [label, value] of entries) {
      const item = el('div');
      item.append(el('dt', label));
      const dd = el('dd');
      dd.append(value instanceof Node ? value : valueNode(value));
      item.append(dd);
      dl.append(item);
    }
    parent.append(dl);
  }
  function details(record) {
    const fields = Object.entries(record.fields),
      groups = [
        [
          'Identity & description',
          [
            'name',
            'website_url',
            'description',
            'theme_name',
            'theme_description',
            'activity',
            'activities',
            'category',
            'subcategories',
            'platform',
            'platform_slug',
            'parent_company_name',
            'parent_company_url'
          ]
        ],
        [
          'Schedule & attendance',
          [
            'is_perpetual',
            'start_date',
            'end_date',
            'timeslots',
            'duration_minutes',
            'age_range',
            'grades',
            'level_as_described',
            'level_normalized',
            'availability',
            'instructor',
            'class_size_max',
            'staff_child_ratio',
            'choose_m_number',
            'enrollment_deadline',
            'registration'
          ]
        ],
        [
          'Pricing & policies',
          [
            'pricing',
            'location_pricing',
            'booking_url',
            'offering_url',
            'program_url',
            'location_urls',
            'policies_url',
            'prerequisites',
            'prerequisites_requirements',
            'required_equipment',
            'camp_logistics',
            'party_details'
          ]
        ],
        [
          'Location & contact',
          [
            'type',
            'kind',
            'msa',
            'latitude',
            'longitude',
            'place_id',
            'geocode_precision',
            'contact',
            'contact_override',
            'accessibility',
            'notes'
          ]
        ],
        [
          'Editorial & source information',
          [
            'editorial',
            'tag_names',
            'source_url',
            'scraped_at',
            'source_identity',
            'program_identity',
            'raw_extraction'
          ]
        ]
      ];
    const displayed = new Set();
    for (const [title, keys] of groups) {
      const entries = fields.filter(([key]) => keys.includes(key));
      if (!entries.length) continue;
      const section = panel(title, root);
      facts(
        section,
        entries.map(([key, value]) => {
          displayed.add(key);
          return [formatLabel(key), valueNode(value, key)];
        })
      );
    }
    const remaining = fields.filter(([key]) => !displayed.has(key));
    if (remaining.length)
      facts(
        panel('Other fields', root),
        remaining.map(([key, value]) => [
          formatLabel(key),
          valueNode(value, key)
        ])
      );
    const meta = el('details', undefined, 'catalog-advanced');
    meta.append(el('summary', 'Record metadata & raw JSON'));
    facts(meta, [
      ['Record ID', record.id],
      ['Version', record.version],
      ['Updated', new Date(record.updatedAt).toLocaleString()],
      ['Own hold setting', record.onHold],
      ['Archived directly', record.discarded]
    ]);
    meta.append(pre(record));
    root.append(meta);
  }
  function dateRange(record) {
    const f = record.fields;
    return f.is_perpetual === true
      ? 'Ongoing'
      : f.start_date
        ? f.start_date +
          (f.end_date && f.end_date !== f.start_date ? ' → ' + f.end_date : '')
        : 'Dates not provided';
  }
  function price(record) {
    const p = record.fields.pricing;
    if (p == null) return 'Not provided';
    if (p.baseCost != null)
      return (
        String(p.baseCost) +
        (p.currency ? ' ' + p.currency : '') +
        (p.unit ? ' / ' + p.unit : '')
      );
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
        ['active', 'Active records'],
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
          if (state.value === 'held')
            return !r.effectiveDiscarded && r.effectiveHold;
          if (state.value === 'ready')
            return !r.effectiveDiscarded && !r.effectiveHold;
          return !r.effectiveDiscarded;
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
            ? ['Offering', 'Activity', 'Primary location', 'Sessions', 'Status']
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
                  owned(r).filter((x) => x.kind === 'offering').length,
                  owned(r).filter((x) => x.kind === 'session').length,
                  badge(r)
                ]
              : kind === 'offering'
                ? [
                    first,
                    r.fields.activity,
                    recordLink(find(r.locationId)),
                    records.filter(
                      (x) => x.kind === 'session' && x.offeringId === r.id
                    ).length,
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
                          x.kind === 'offering' &&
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
      ['Offerings', records.filter((r) => r.kind === 'offering').length],
      ['Sessions', records.filter((r) => r.kind === 'session').length]
    ]);
    list(root, entries, 'provider');
  }
  async function historyScreen(record) {
    const section = panel('Change history', root);
    section.append(el('p', 'Loading history…', 'muted'));
    const history = await api(
      'catalog/history?id=' + encodeURIComponent(record.id)
    );
    section.replaceChildren(el('h2', 'Change history'));
    for (const revision of history) {
      const item = el('details', undefined, 'catalog-history-item');
      item.append(
        el('summary', 'Version ' + revision.version + ' · ' + revision.reason)
      );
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
        formatLabel(key),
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
          formatLabel(key),
          previous ? display(previous[key]) : 'Not set',
          display(current[key])
        ]);
      }
      table(['Field', 'Before', 'After'], rows, item);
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
    inheritedNote(record);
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
    const defaultTab =
      record.kind === 'offering'
        ? 'sessions'
        : record.kind === 'session'
          ? 'details'
          : 'overview';
    const tab = route.searchParams.get('tab') ?? defaultTab;
    const sections =
      record.kind === 'provider'
        ? [
            ['overview', 'Overview'],
            ['locations', 'Locations · ' + locations.length],
            ['offerings', 'Offerings · ' + offerings.length],
            ['sessions', 'Sessions · ' + sessions.length],
            ['details', 'Details'],
            ['effective', 'Effective values'],
            ['history', 'History']
          ]
        : record.kind === 'location'
          ? [
              ['overview', 'Overview'],
              ['offerings', 'Offerings · ' + offerings.length],
              ['sessions', 'Sessions · ' + sessions.length],
              ['details', 'Details'],
              ['effective', 'Effective values'],
              ['history', 'History']
            ]
          : record.kind === 'offering'
            ? [
                ['sessions', 'Sessions · ' + sessions.length],
                ['details', 'Details'],
                ['effective', 'Effective values'],
                ['history', 'History']
              ]
            : [
                ['details', 'Details'],
                ['effective', 'Effective values'],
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
      const section = panel('Effective values', root);
      section.append(
        el(
          'p',
          'Inspect inherited values and the catalog record that supplies each one. Stored fields stay unchanged.'
        )
      );
      section.append(
        el(
          'p',
          'Null or missing fields fall back to the parent. Explicit empty values, false and zero stop inheritance. Objects and lists are inherited as a whole; their contents are not merged.'
        )
      );
      const chain = el('p', undefined, 'muted');
      chain.append('Lookup order: ');
      effective.lineage.forEach((entry, i) => {
        if (i) chain.append(' → ');
        chain.append(
          link(
            kinds[entry.kind] + ' · ' + entry.name,
            '#catalog/' + entry.kind + '/' + entry.recordId
          )
        );
      });
      section.append(chain);
      table(
        ['Field', 'Stored here', 'Effective value', 'Value comes from'],
        effective.fields.map((entry) => {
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
            formatLabel(entry.path),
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
      const context = el('section', undefined, 'catalog-context');
      const entries = [
        ['Provider', link(name(owner), href(owner))],
        ['Venue', venue ? link(name(venue), href(venue)) : 'Not provided']
      ];
      if (parentOffering)
        entries.push([
          'Offering',
          link(name(parentOffering), href(parentOffering))
        ]);
      if (record.kind === 'offering')
        entries.push(
          ['Age range', record.fields.age_range ?? null],
          ['Price', price(record)]
        );
      facts(context, entries);
      root.append(context);
    }
    if (tab === 'details') {
      details(record);
      return;
    }
    if (tab === 'overview') {
      metrics(
        record.kind === 'provider'
          ? [
              ['Locations', locations.length, href(record, 'locations')],
              ['Offerings', offerings.length, href(record, 'offerings')],
              ['Sessions', sessions.length, href(record, 'sessions')]
            ]
          : [
              ['Offerings', offerings.length, href(record, 'offerings')],
              ['Sessions', sessions.length, href(record, 'sessions')]
            ]
      );
      const section = panel(
        record.kind === 'provider'
          ? 'About this provider'
          : 'About this location',
        root
      );
      const description = record.fields.description ?? record.fields.notes;
      if (description) section.append(valueNode(description, 'description'));
      else section.append(el('p', 'No description has been added.', 'muted'));
      const fields =
        record.kind === 'provider'
          ? ['activities', 'contact', 'platform']
          : ['type', 'kind', 'msa', 'contact_override', 'accessibility'];
      facts(
        section,
        fields
          .filter((key) => Object.hasOwn(record.fields, key))
          .map((key) => [formatLabel(key), valueNode(record.fields[key], key)])
      );
      const browse = panel('Browse this ' + record.kind, root),
        links = el('div', undefined, 'catalog-browse-links');
      for (const [kind, count] of [
        ...(record.kind === 'provider' ? [['location', locations.length]] : []),
        ['offering', offerings.length],
        ['session', sessions.length]
      ]) {
        const a = link('', href(record, titles[kind].toLowerCase()));
        a.append(
          el('strong', titles[kind]),
          el('span', count + ' records'),
          el('span', 'View →')
        );
        links.append(a);
      }
      browse.append(links);
      if (record.kind === 'provider') {
        const tools = el('details', undefined, 'catalog-advanced');
        tools.append(el('summary', 'Collection & exports'));
        tools.append(link('Open sources & crawls', '#sources', 'secondary'));
        tools.append(
          button('Download hierarchy', async () =>
            download(
              await api('export?providerId=' + record.id + '&kind=catalog'),
              'gaggle-catalog.json'
            )
          )
        );
        root.append(tools);
      }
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
  function editor(existing, kind) {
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
      'Changes are saved with a reason and retained in version history.'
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
        ['sports', 'classes', 'parties', 'camps'].map((k) => [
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
    const managed = new Set([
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
        await recordScreen(record);
        return;
      }
      notFound();
    }
  };
}
