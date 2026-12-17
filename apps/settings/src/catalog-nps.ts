import { load } from 'cheerio';
import { validCalendarDate } from '../../../packages/contracts/src/catalog-lifecycle.js';
import type {
  CatalogCapture,
  CatalogPlan,
  CatalogProposal
} from './catalog-autoplan.js';

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const months: Record<string, string> = { June: '06', July: '07', August: '08' };
const days = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY'
];
type Week = { number: number; start: string; end: string; quote: string };
function weekFrom(label: string, year: string): Week | undefined {
  const m = label.match(
    /^Session (\d+): (June|July|August) (\d{1,2})\s*[-–]\s*(June|July|August) (\d{1,2})(?: \(No camp on July 5\))? 8:30 am - 3:00 pm$/i
  );
  if (!m) return;
  const start = year + '-' + months[m[2]!] + '-' + m[3]!.padStart(2, '0');
  const end = year + '-' + months[m[4]!] + '-' + m[5]!.padStart(2, '0');
  if (
    !validCalendarDate(start) ||
    !validCalendarDate(end) ||
    end < start ||
    Date.parse(end) - Date.parse(start) > 4 * 86400000
  )
    return;
  // Avoid applying a new overview year to a stale, yearless fee table.
  if (
    ![1, 2].includes(new Date(start).getUTCDay()) ||
    new Date(end).getUTCDay() !== 5
  )
    return;
  return { number: Number(m[1]), start, end, quote: label };
}

export function npsPlan(
  captures: CatalogCapture[],
  asOfDate: string
): CatalogPlan | undefined {
  const find = (path: string) =>
    captures.find((c) => {
      const url = new URL(c.sourceUrl);
      return (
        /^(www\.)?nps-dc\.org$/.test(url.hostname) &&
        url.pathname.replace(/\/$/, '') === '/summer/' + path
      );
    });
  const overview = find('npssummer'),
    fees = find('camp-information/fees'),
    policy = find('policies');
  if (!overview) return;
  const $home = load(overview.html),
    body = clean($home('main').text());
  const registration = body.match(
    /Registration for Summer (20\d\d) will open [^.]+\./
  );
  const address = clean($home('footer').text()).match(
    /National Presbyterian School (\d+ Nebraska Avenue NW) (Washington), (DC) (\d{5})/
  );
  if (!registration || !address) return;
  const year = registration[1]!,
    location = 'nps:campus',
    warnings: string[] = [],
    proposals: CatalogProposal[] = [];
  const plan = {
    method: 'nps-summer-v1',
    providerName: 'National Presbyterian School',
    warnings,
    proposals
  };
  const email = body.match(/\bnpssummer@nps-dc\.org\b/i)?.[0],
    phone = body.match(/\(202\) 537-7579/)?.[0];
  const contact = { ...(email ? { email } : {}), ...(phone ? { phone } : {}) };
  proposals.push({
    kind: 'location',
    key: location,
    fields: {
      name: 'National Presbyterian School',
      type: 'PRIMARY',
      kind: {
        kind: 'PHYSICAL',
        address: {
          line1: address[1],
          city: address[2],
          state: address[3],
          zip: address[4],
          country: 'US'
        }
      },
      contact_override: contact
    },
    sources: [overview],
    evidence: [
      { field: 'name/kind.address', source: overview, snippet: address[0] },
      ...Object.entries(contact).map(([key, snippet]) => ({
        field: 'contact_override.' + key,
        source: overview,
        snippet
      }))
    ],
    gaps: ['Confirm the program drop-off location.']
  });
  const season = policy
    ? clean(load(policy.html)('main').text()).match(
        /camp sessions for (20\d\d)/i
      )
    : null;
  const booking = fees
    ? load(fees.html)(
        'a[href="https://nps-dc.campbrainregistration.com/"]'
      ).attr('href')
    : undefined;
  const offerings = new Map<string, CatalogProposal>();
  function offer(
    name: string,
    source: CatalogCapture,
    quote: string,
    extra: Record<string, unknown> = {}
  ) {
    const key = 'nps:' + year + ':' + name;
    if (!offerings.has(key)) {
      const p: CatalogProposal = {
        kind: 'offering',
        key,
        parentLocation: location,
        fields: {
          name,
          activity: 'camps',
          category: null,
          description: quote === name ? null : { overview: quote },
          registration: { details: registration![0] },
          program_url: overview!.sourceUrl,
          offering_url: source.sourceUrl,
          ...(booking ? { booking_url: booking } : {}),
          ...(policy && season?.[1] === year
            ? { policies_url: policy.sourceUrl }
            : {}),
          ...extra
        },
        sources: [
          ...new Set([
            source,
            overview!,
            ...(policy && season?.[1] === year ? [policy] : [])
          ])
        ],
        evidence: [
          { field: 'name/description', source, snippet: quote },
          {
            field: 'registration.details',
            source: overview!,
            snippet: registration![0]
          }
        ],
        gaps: ['Confirm category and live availability.']
      };
      offerings.set(key, p);
      proposals.push(p);
    }
    return key;
  }
  if (!fees || (season && season[1] !== year)) {
    warnings.push(
      !fees
        ? 'Camp fees were not captured. Collect the linked summer fees page to verify sessions.'
        : 'The policy and registration years disagree. Review the season before adding sessions.'
    );
    if (!fees && body.includes('NPS Summer'))
      offer(
        'NPS Summer ' + year,
        overview,
        body.split('To join our mailing list')[0]!.trim()
      );
    return plan;
  }
  const $ = load(fees.html),
    weeks = new Map<number, Week>(),
    seen = new Set<string>();
  const add = (
    parent: string,
    week: Week,
    label: string,
    amount: number,
    quote: string,
    startTime = '08:30:00',
    endTime = '15:00:00',
    exclude: string[] = []
  ) => {
    const key = parent + ':' + week.start;
    if (seen.has(key)) return;
    seen.add(key);
    const slots = [];
    for (
      let time = Date.parse(week.start);
      time <= Date.parse(week.end);
      time += 86400000
    ) {
      const d = new Date(time);
      if (!exclude.includes(d.toISOString().slice(5, 10)))
        slots.push({ dayOfWeek: days[d.getUTCDay()], startTime, endTime });
    }
    if (!slots.length) return;
    proposals.push({
      kind: 'session',
      key,
      parentLocation: location,
      parentOffering: parent,
      fields: {
        name: 'Session ' + week.number + ' · ' + label,
        start_date: week.start,
        end_date: week.end,
        is_perpetual: false,
        description: quote,
        pricing: { baseCost: amount, unit: 'PER_SESSION' },
        timeslots: { kind: 'WEEKLY', slots, attendance: { kind: 'ALL' } }
      },
      sources: [fees, overview, ...(policy && season ? [policy] : [])],
      evidence: [
        {
          field: 'start_date/end_date/timeslots',
          source: fees,
          snippet: week.quote
        },
        { field: 'name/pricing/timeslots', source: fees, snippet: quote },
        { field: 'season', source: overview, snippet: registration[0] },
        ...(policy && season
          ? [{ field: 'season', source: policy, snippet: season[0] }]
          : [])
      ],
      gaps: ['Confirm remaining availability.']
    });
  };
  const rows = $('main tr').toArray();
  for (const row of rows) {
    const cells = $(row).children('td'),
      label = clean(cells.eq(0).text());
    if (!/^Session \d+:/.test(label)) continue;
    const week = weekFrom(label, year);
    if (!week || weeks.has(week.number)) {
      warnings.push('Unverified or duplicate session dates: ' + label);
      continue;
    }
    weeks.set(week.number, week);
    const lines = (index: number) =>
      cells
        .eq(index)
        .clone()
        .find('br')
        .replaceWith('\n')
        .end()
        .text()
        .split(/\n/)
        .map(clean)
        .filter(Boolean);
    const programs = lines(1),
      prices = lines(2);
    if (
      !programs.length ||
      programs.length !== prices.length ||
      prices.some((v) => !/^\$\d+$/.test(v))
    ) {
      warnings.push('Review program and price alignment for ' + label);
      continue;
    }
    programs.forEach((program, i) => {
      const day = program.startsWith('NPS Day Camp: '),
        name = day
          ? 'NPS Day Camp'
          : program.replace(/ \((Grades|Ages) .+\)$/, '');
      const grades = program.match(/\(Grades (K|\d+)-(\d+)\)/),
        age = program.match(/\(Ages (\d+)-(\d+)\)/);
      const parent = offer(
        name,
        fees,
        day ? name : program,
        grades
          ? { grades: { min: grades[1], max: grades[2] } }
          : age
            ? {
                age_range: {
                  minMonths: Number(age[1]) * 12,
                  maxMonths: Number(age[2]) * 12
                }
              }
            : {}
      );
      add(
        parent,
        week,
        day ? program.slice(14) : name,
        Number(prices[i]!.slice(1)),
        clean($(row).text())
      );
    });
  }
  for (const row of rows) {
    const cells = $(row).children('td'),
      title = clean(cells.eq(0).text()),
      quote = clean($(row).text());
    const match = title.match(
      /^(Counselor In Training \(CIT\)|Before Care \(Early Birds\)|After Care \(After 3 Club\)) Sessions 1-(\d+)(.*)$/
    );
    if (!match) continue;
    const name = match[1]!,
      before = name.startsWith('Before'),
      after = name.startsWith('After');
    const details = clean(cells.eq(1).text()),
      rate = clean(cells.eq(2).text()).match(/^\$(\d+)\b/);
    const discount = details.match(
      /Prorated for Session (2|2, 6, & 7) \$([0-9]+)\)/
    );
    const hours = before
      ? '7:30-8:30 am'
      : after
        ? '3:00-6:00 pm'
        : '8:30 am-3:00 pm';
    const suffix = before
      ? ' Tuesday-Friday *Not offered Session 7'
      : after
        ? ' (No A3C on August 6 or 13)'
        : '';
    if (!rate || !discount || !details.endsWith(hours) || match[3] !== suffix) {
      warnings.push('Review additional fees for ' + name);
      continue;
    }
    for (const week of weeks.values()) {
      if (week.number > Number(match[2])) continue;
      const price = Number(
        discount[1]!.split(/\D+/).includes(String(week.number))
          ? discount[2]
          : rate[1]
      );
      const excluded =
        before && new Date(week.start).getUTCDay() === 1
          ? [week.start.slice(5)]
          : after
            ? ['08-06', '08-13']
            : [];
      add(
        offer(name, fees, quote),
        week,
        name,
        price,
        quote,
        before ? '07:30:00' : after ? '15:00:00' : '08:30:00',
        before ? '08:30:00' : after ? '18:00:00' : '15:00:00',
        excluded
      );
    }
  }
  const swimming = find('our-programs/instructional-swimming');
  if (swimming) {
    const $swim = load(swimming.html);
    const text = clean($swim('main').text());
    const heading = clean($swim('main h1').first().text());
    const intro = text.match(
      /NPS offers optional [^.]+during sessions one through seven[^.]*\./i
    )?.[0];
    const exclusion = text.match(
      /Swimming is not offered during Session 7[^.]*\./i
    )?.[0];
    const prices = text.match(
      /Swim is a 4 day program\. The cost is \$(\d+), except for Session 2, which is prorated at \$(\d+)\./i
    );
    const venue = text.match(/Lessons take place at [^.]+\./i)?.[0];
    if (heading === 'Instructional Swimming' && intro && exclusion && prices) {
      const evidence = [
        intro,
        exclusion,
        prices[0],
        ...(venue ? [venue] : [])
      ].map((snippet) => ({
        field: 'description/pricing/eligibility',
        source: swimming,
        snippet
      }));
      for (const week of weeks.values()) {
        if (week.number < 1 || week.number > 6) continue;
        const parent = offer(heading, swimming, intro, {
          program_url: swimming.sourceUrl,
          camp_logistics: {
            notes: [venue, exclusion, prices[0]].filter(Boolean).join(' ')
          }
        });
        const program = offerings.get(parent)!;
        if (!program.sources.includes(fees)) {
          program.sources.push(fees);
          program.evidence.push(...evidence);
          program.gaps.push(
            'Optional add-on. Verify the off-site pool address and daily lesson times.'
          );
        }
        proposals.push({
          kind: 'session',
          key: parent + ':' + week.start,
          parentLocation: location,
          parentOffering: parent,
          fields: {
            name: 'Session ' + week.number + ' · ' + heading,
            start_date: week.start,
            end_date: week.end,
            is_perpetual: false,
            timeslots: null,
            description: prices[0],
            pricing: {
              baseCost: Number(prices[week.number === 2 ? 2 : 1]),
              unit: 'PER_SESSION'
            }
          },
          sources: [swimming, fees, overview],
          evidence: [
            ...evidence,
            { field: 'start_date/end_date', source: fees, snippet: week.quote },
            { field: 'season', source: overview, snippet: registration[0] }
          ],
          gaps: [
            'Four swim days within this session window. Exact days and times are not confirmed.'
          ]
        });
      }
    } else
      warnings.push(
        'Review swimming dates and prices. The saved page did not verify the expected schedule.'
      );
  } else if (
    $home('a[href="/summer/our-programs/instructional-swimming"]').length
  ) {
    warnings.push(
      'Instructional Swimming is linked but its program page was not captured.'
    );
  }
  const junior = $home('a[href="/summer/our-programs/jrcounselor"]').first();
  if (
    clean(junior.text()) === 'Jr. Counselors' &&
    [...weeks.values()].some((w) => w.end >= asOfDate)
  ) {
    const name = clean(junior.text());
    const key = offer(name, overview, name, {
      program_url: new URL(junior.attr('href')!, overview.sourceUrl).href
    });
    const program = offerings.get(key)!;
    delete program.fields.registration;
    delete program.fields.booking_url;
    delete program.fields.description;
    program.gaps = [
      'Listed in the summer program menu only. Confirm participation requirements, registration, prices and dates before publishing.'
    ];
    warnings.push(
      'Jr. Counselors is listed separately from CIT. No verified junior counselor session dates were found.'
    );
  }
  if (!seen.size)
    warnings.push(
      'No summer fee rows matched the verified season and schedule format.'
    );
  return plan;
}
