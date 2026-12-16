export function createDiscoveryUI({ api, notify, helpers, onChanged }) {
  const { el, button, field, select, check, submit, panel, table, pre } =
    helpers;
  const reports = new Map();
  return {
    render(root, state, providerId) {
      if (!providerId) {
        root.append(el('p', 'Choose a provider with saved pages first.'));
        return;
      }
      const owner = providerId;
      const selection = panel('Inspect saved pages', root),
        form = el('form', undefined, 'work-form discovery-scan-form');
      selection.append(
        el(
          'p',
          'Find named locations, courses and events in embedded JSON-LD or ordinary HTML listings. This reads saved captures only. It makes no website or AI requests.'
        )
      );
      if (!state.sources.length) {
        selection.append(
          el(
            'p',
            'No saved pages yet. Collect the provider website or import saved HTML first.'
          )
        );
        const link = el('a', 'Open sources & crawls');
        link.href = '#sources';
        selection.append(link);
        return;
      }
      selection.append(form);
      const mode=select(form,'Discovery method','mode',[['jsonld','Embedded JSON-LD'],['html','HTML listing selectors']]);
      const selectors=el('fieldset');selectors.hidden=true;selectors.append(el('legend','HTML listing selectors'));
      select(selectors,'Record type','kind',[['offering','Offering'],['location','Location'],['session','Session']]);
      field(selectors,'Repeated listing container','container','','text');field(selectors,'Name within each container','nameSelector','','text');field(selectors,'Description selector (optional)','descriptionSelector','','text');field(selectors,'Link selector (optional)','linkSelector','','text');
      mode.addEventListener('change',()=>{selectors.hidden=mode.value!=='html';});form.append(selectors);
      const pages = el('fieldset');
      pages.append(el('legend', 'Source pages (up to 5)'));
      for (const source of state.sources)
        check(pages, source.finalUrl, 'page-' + source.id);
      form.append(pages);
      submit(form, 'Find candidates', async (_values, f) => {
        const pageIds = state.sources
          .filter((s) => f.elements['page-' + s.id]?.checked)
          .map((s) => s.id);
        if (!pageIds.length || pageIds.length > 5)
          throw new Error('Choose 1–5 saved source pages.');
        const report = await api('discovery/scan', 'POST', {
          providerId: owner,
          pageIds,
          ...(f.elements.mode.value==='html'?{html:{kind:f.elements.kind.value,container:f.elements.container.value,name:f.elements.nameSelector.value,...(f.elements.descriptionSelector.value?{description:f.elements.descriptionSelector.value}:{}),...(f.elements.linkSelector.value?{link:f.elements.linkSelector.value}:{})}}:{})
        });
        reports.set(owner, { report, selected: null, results: new Map() });
        await onChanged();
        notify(
          report.candidates.length +
            ' candidates found. Nothing has been added to the catalog.'
        );
      });
      const saved = reports.get(owner);
      if (!saved) return;
      const { report } = saved,
        summary = panel('Discovery candidates', root);
      summary.classList.add('discovery-candidates');
      summary.append(
        el(
          'p',
          report.candidates.length +
            ' candidates from ' +
            report.sources.length +
            ' captured pages. Review each candidate against the saved source.'
        )
      );
      for (const warning of report.warnings)
        summary.append(el('p', warning, 'catalog-notice'));
      if (!report.candidates.length) {
        summary.append(
          el(
            'p',
            'No named records matched the chosen discovery method. The provider may use ordinary page text, scripts or a booking portal; this does not establish that records are absent.'
          )
        );
        return;
      }
      table(
        ['Type', 'Name', 'Captured source', 'Actions'],
        report.candidates.map((c) => [
          c.kind,
          c.name,
          c.source.sourceUrl,
          button('Review ' + c.name, async () => {
            saved.selected = c.key;
            await onChanged();
          })
        ]),
        summary
      );
      summary.append(
        el(
          'p',
          'Swipe sideways to reach the Review controls.',
          'discovery-scroll-hint'
        )
      );
      const scroller = summary.querySelector('.table-wrap');
      scroller.tabIndex = 0;
      scroller.setAttribute('role', 'region');
      scroller.setAttribute('aria-label', 'Candidate list');
      const candidate = report.candidates.find((c) => c.key === saved.selected);
      if (!candidate) return;
      const section = panel('Review candidate', root);
      section.append(
        el('h3', candidate.name),
        el('p', 'Suggested record type: ' + candidate.kind),
        el('p', 'Captured page: ' + candidate.source.sourceUrl),
        el(
          'p',
          candidate.method==='html'?'HTML locator: '+candidate.pointer:'JSON-LD block '+(candidate.block+1)+' · node '+(candidate.pointer||'/')
        )
      );
      section.append(
        el(
          'p',
          'This is a structured-data candidate, not an approved extraction. Check the captured values and select the catalog parents before adding it.'
        )
      );
      for (const warning of candidate.warnings)
        section.append(el('p', warning, 'catalog-notice'));
      const evidence = el('details');
      evidence.open = true;
      evidence.append(
        el('summary', 'Captured values and observations'),
        pre({
          proposedFields: candidate.fields,
          observations: candidate.observations,
          identityUri: candidate.identityUri,
          types: candidate.types,
          sourceKind: candidate.source.sourceKind
        })
      );
      section.append(evidence);
      const result = saved.results.get(candidate.key);
      if (result) {
        section.append(
          el(
            'p',
            result.created
              ? 'Added to the catalog on hold.'
              : 'A matching record already exists; its stored fields and status were retained.'
          )
        );
        const link = el('a', 'Open catalog record');
        link.href = '#catalog/' + result.record.kind + '/' + result.record.id;
        section.append(link);
        return;
      }
      const f = el('form', undefined, 'work-form discovery-create-form');
      section.append(f);
      const records = state.records.filter((r) => !r.effectiveDiscarded);
      if (candidate.kind === 'offering')
        select(f, 'Activity (operator selection)', 'activity', [
          ['', 'Choose an activity'],
          ...['sports', 'classes', 'parties', 'camps', 'photographers'].map((k) => [k, k])
        ]).required = true;
      if (candidate.kind === 'session')
        select(f, 'Parent offering', 'offeringId', [
          ['', 'Choose an offering'],
          ...records
            .filter((r) => r.kind === 'offering')
            .map((r) => [r.id, r.fields.name])
        ]).required = true;
      if (candidate.kind !== 'location')
        select(
          f,
          candidate.kind === 'session' ? 'Session venue' : 'Primary location',
          'locationId',
          [
            ['', 'Choose a location'],
            ...records
              .filter((r) => r.kind === 'location')
              .map((r) => [r.id, r.fields.name])
          ]
        ).required = true;
      field(f, 'Reason for adding this record', 'reason', '', 'text', true);
      submit(f, 'Add ' + candidate.kind + ' on hold', async (values) => {
        const result = await api('discovery/create', 'POST', {
          providerId: owner,
          scanHash: report.scanHash,
          candidateKey: candidate.key,
          locationId: values.locationId || null,
          offeringId: values.offeringId || null,
          ...(candidate.kind === 'offering'
            ? { activity: values.activity }
            : {}),
          reason: values.reason
        });
        saved.results.set(candidate.key, result);
        await onChanged();
        notify(
          result.created
            ? 'Discovered record added on hold.'
            : 'Matching record already exists; no changes were made.'
        );
      });
    }
  };
}
