// Last-resort reader for sites no built-in reader or layout recipe can read. The AI connection
// reads the program pages and returns, for every location, program and session, the exact text
// that states each detail and the page it is on. It never supplies values: this file checks each
// quote is really on that page (unquoted details are dropped) and parses dates, prices, ages and
// hours from the quotes itself, so the usual evidence and quality checks still hold.
import {z} from 'zod';
import type {ExtractionAdapter} from '../../../packages/extraction/src/index.js';
import {timeslotsSchema} from '../../../packages/contracts/src/structured-values.js';
import {ageFromText,taxonomy} from './workbook-rules.js';
import type {CatalogCapture,CatalogPlan,CatalogProposal} from './catalog-autoplan.js';
import {ADDRESS,RANGE,bodyText,dateRange,gradesOf,money,norm,onSite,pageText,readTime,sameVenue,unit} from './catalog-recipe.js';

const CHARS_PER_CALL = 45_000; // small enough for one call to finish within a typical 60-second connection timeout
const WEEKDAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const quote = z.object({quote: z.string().max(4000).nullable(), url: z.string().max(2000).nullable()}).nullable();
const answer = z.object({
  locations: z.array(z.object({id: z.string().max(100), name: quote, address: quote})).max(50),
  offerings: z.array(z.object({id: z.string().max(100), locationId: z.string().max(100).nullable(), activity: z.enum(['camps', 'classes', 'sports', 'parties']), category: z.string().max(100).nullable().optional(), name: quote, description: quote, price: quote, audience: quote, hours: quote})).max(200),
  sessions: z.array(z.object({offeringId: z.string().max(100), name: quote, dates: quote, price: quote, hours: quote, days: quote})).max(1000)
});
export type AiAnswer = z.infer<typeof answer>;
type Quote = z.infer<typeof quote>;

const Q = {type: 'object', properties: {quote: {type: ['string', 'null']}, url: {type: ['string', 'null']}}};
const output = {type: 'object', properties: {catalog: {type: 'object', properties: {
  locations: {type: 'array', items: {type: 'object', properties: {id: {type: 'string'}, name: Q, address: Q}}},
  offerings: {type: 'array', items: {type: 'object', properties: {id: {type: 'string'}, locationId: {type: ['string', 'null']}, activity: {type: 'string', enum: ['camps', 'classes', 'sports', 'parties']}, category: {type: ['string', 'null'], enum: [...taxonomy.map((c) => c.id), null]}, name: Q, description: Q, price: Q, audience: Q, hours: Q}}},
  sessions: {type: 'array', items: {type: 'object', properties: {offeringId: {type: 'string'}, name: Q, dates: Q, price: Q, hours: Q, days: Q}}}
}}}};
const INSTRUCTION = `The sources are pages from one provider's website. List every current program the provider runs for children (camps, classes, sports, parties) as catalog records.
locations: each place programs happen (not bus stops, pickup points or offices); use one id per place and reuse it for every program there. offerings: one per program per location (name it after the program, never the place; the same program at two locations is two offerings). sessions: each dated run of an offering (a week, a session, a term), one per date range.
For every detail give quote = text copied exactly, character for character, from one source page, and url = that page's sourceUrl. Quote the smallest text that states the detail: name = the program title; address = the street address; dates = the text with the date range (e.g. "Session 3 – July 19-30"); price = the text with the amount; audience = the ages or grades text; hours = the daily times text; days = the days text if stated. When the site states one camp day or schedule for all programs, quote it as hours for each program. Optional add-ons, extended care, lunch, transport and other extras sold on top of a program are not programs. Use null when no page states a detail. Never paraphrase, combine pages, or invent; programs marked as past or for adults only are left out.
category: the best fitting category id for the program's activity from the allowed list, or null.
This is a description of the pages, so return status "inferred" with the whole catalog object as value, and quote one program name as evidence.`;

// Program pages first (prices, date ranges, ages), and pages with a street address.
function chunks(captures: CatalogCapture[], host: string) {
  const seen = new Set<string>();
  const site = captures.filter((c) => !c.document && onSite(c.sourceUrl, host) && !seen.has(c.sourceUrl) && seen.add(c.sourceUrl)).map((c) => ({c, lines: pageText(c.html).split('\n')}));
  // Menus, sidebars and footers repeat on every page and would fill each call; lines found on many
  // pages are sent once, with the page that leads the first group.
  const counts = new Map<string, number>();
  for (const p of site) for (const line of new Set(p.lines)) counts.set(line, (counts.get(line) ?? 0) + 1);
  const repeated = (line: string) => (counts.get(line) ?? 0) >= Math.max(3, site.length * 0.3);
  const pages = site.map(({c, lines}, i) => {
    const text = (i === 0 ? lines : lines.filter((line) => !repeated(line))).join('\n');
    const score = (text.match(/\$\s?\d/g)?.length ?? 0) + [...text.matchAll(RANGE)].length * 2 + (text.match(/\b(ages?|grades?|rising)\b/gi)?.length ?? 0) + (ADDRESS.test(text) ? 3 : 0);
    return {c, text: text.slice(0, CHARS_PER_CALL), score};
  }).filter((p) => p.score > 0).sort((a, b) => b.score - a.score);
  const out: (typeof pages)[] = [[]];
  for (const p of pages) {
    if (out.at(-1)!.length && out.at(-1)!.reduce((n, x) => n + x.text.length, 0) + p.text.length > CHARS_PER_CALL) out.push([]);
    out.at(-1)!.push(p);
  }
  return out.filter((c) => c.length);
}

export async function aiCatalog(captures: CatalogCapture[], host: string, asOf: string, adapter: ExtractionAdapter & {usage?: () => {calls: number; maxCalls: number}}, signal: AbortSignal): Promise<{plan?: CatalogPlan; warnings: string[]}> {
  const warnings: string[] = [];
  const parts = chunks(captures, host);
  if (!parts.length) return {warnings: ['No pages on ' + host + ' mention prices, dates or ages, so the AI reader was not run.']};
  // One call is always left for the final AI check.
  const budget = adapter.usage ? Math.max(0, adapter.usage().maxCalls - adapter.usage().calls - 1) : parts.length;
  if (budget < parts.length) warnings.push('The AI connection allows ' + budget + ' more call(s), so ' + (parts.length - budget) + ' group(s) of lower-priority pages were not read. Raise the call limit in Settings to read them.');
  const read = async (part: (typeof parts)[number], i: number, known: CatalogProposal[]) => {
    const list = known.filter((p) => p.kind !== 'session').map((p) => ({key: p.key, kind: p.kind, name: p.fields.name}));
    let response: unknown;
    try {
      response = await adapter.extract({recordKey: 'catalog', schema: output, sources: part.map((p) => ({sourceUrl: p.c.sourceUrl, pageVersionId: p.c.pageVersionId, text: p.text})),
        rules: [{id: 'catalog', fieldPath: 'catalog', instruction: INSTRUCTION + (list.length ? '\nAlready read from other pages (reuse these keys as locationId / offeringId and do not list them again): ' + JSON.stringify(list).slice(0, 20_000) : ''), mandatory: true, allowInference: true}]}, {signal});
    } catch (error) { signal.throwIfAborted(); warnings.push('The AI reader could not read part of ' + host + ': ' + (error instanceof Error ? error.message : String(error))); return undefined; }
    const facts = z.array(z.object({fieldPath: z.string(), value: z.unknown().optional()}).passthrough()).safeParse(response);
    const parsed = answer.safeParse(facts.success ? facts.data.find((f) => f.fieldPath === 'catalog')?.value : undefined);
    if (!parsed.success) { warnings.push('The AI reader returned an unusable answer for part of ' + host + '.'); return undefined; }
    return {answer: parsed.data, part: i};
  };
  // The most important pages are read first; the other groups then reuse its venues and programs,
  // so one place or program read from two groups does not become two records. They run together.
  const chosen = parts.slice(0, budget);
  const first = chosen[0] ? await read(chosen[0], 0, []) : undefined;
  const head = buildPlan(first ? [first] : [], captures, asOf, warnings);
  const rest = (await Promise.all(chosen.slice(1).map((part, i) => read(part, i + 1, head.proposals)))).filter((x): x is NonNullable<typeof x> => Boolean(x));
  const tail = buildPlan(rest, captures, asOf, warnings, head.proposals);
  const plan: CatalogPlan = {method: 'ai-reader-v1', proposals: [...head.proposals, ...tail.proposals], warnings: []};
  if (!plan.proposals.some((p) => p.kind === 'offering')) return {warnings: [...warnings, 'The AI reader found no programs it could quote on ' + host + '.']};
  return {plan: {...plan, warnings: ['Read by the AI reader: every value is quoted from the pages; review before approving.']}, warnings};
}

// Turns the AI's quotes into proposals; exported for tests.
export function buildPlan(answers: {answer: AiAnswer; part: number}[], captures: CatalogCapture[], asOf: string, warnings: string[], existing: CatalogProposal[] = []): CatalogPlan {
  const byUrl = new Map(captures.map((c) => [c.sourceUrl, c]));
  const bodies = new Map<string, string>();
  // A quote counts only when it is on the page it names.
  const check = (q: Quote | undefined) => {
    if (!q?.quote?.trim() || !q.url) return undefined;
    const page = byUrl.get(q.url);
    if (!page) return undefined;
    if (!bodies.has(q.url)) bodies.set(q.url, bodyText(page.html));
    return bodies.get(q.url)!.includes(norm(q.quote)) ? {text: norm(q.quote), source: page} : undefined;
  };
  type Hit = NonNullable<ReturnType<typeof check>>;
  // The site's own camp-day line ("8:30am-4pm - Camp Day"), most often repeated across its pages:
  // used for programs whose own hours were not quoted, and noted as such.
  const dayLines = new Map<string, {count: number; hit: Hit}>();
  for (const c of captures) if (!c.document) for (const line of new Set(pageText(c.html).split('\n')))
    if (line.length <= 160 && /\b(camp day|camp hours|full day|daily schedule|day camp)\b/i.test(line) && readTime(line)) {
      const entry = dayLines.get(line) ?? {count: 0, hit: {text: norm(line), source: c}};
      entry.count++; dayLines.set(line, entry);
    }
  const siteHours = [...dayLines.values()].sort((a, b) => b.count - a.count)[0]?.hit;
  const proposals = new Map<string, CatalogProposal>(), venues: {key: string; name: string}[] = [];
  // Records already read: the AI check refers to them by key, and nothing it adds may duplicate them.
  const known = new Map(existing.map((p) => [p.key, p]));
  for (const p of existing) if (p.kind === 'location') venues.push({key: p.key, name: String(p.fields.name)});
  const all = () => [...existing, ...proposals.values()];
  let dropped = 0;
  for (const {answer: a, part} of answers) {
    const locationKeys = new Map<string, string>(existing.filter((p) => p.kind === 'location').map((p) => [p.key, p.key]));
    for (const l of a.locations) {
      const name = check(l.name), address = check(l.address);
      if (!name) { dropped++; continue; }
      const existing = venues.find((v) => v.name.toLowerCase() === name.text.toLowerCase() || sameVenue(v.name, name.text));
      if (existing) { locationKeys.set(l.id, existing.key); continue; }
      const key = 'ai:' + name.text.toLowerCase(), parts = address?.text.match(ADDRESS);
      proposals.set(key, {key, kind: 'location', fields: {name: name.text, type: 'PRIMARY', ...(parts ? {kind: {kind: 'PHYSICAL', address: {line1: parts[1], city: parts[2], state: parts[3], zip: parts[4], country: 'US'}}} : {})},
        sources: [...new Set([name.source, ...(parts && address ? [address.source] : [])])], evidence: [{field: 'name', source: name.source, snippet: name.text}, ...(parts && address ? [{field: 'kind.address', source: address.source, snippet: address.text}] : [])],
        gaps: [parts ? 'Venue accessibility and geocoding are not confirmed.' : 'No street address was quoted for this venue.']});
      venues.push({key, name: name.text});
      locationKeys.set(l.id, key);
    }
    // A single-venue site needs no venue id on each program.
    const only = venues.length === 1 ? venues[0]!.key : undefined;
    const offeringKeys = new Map<string, {key: string; hours: Hit | undefined}>(existing.filter((p) => p.kind === 'offering').map((p) => [p.key, {key: p.key, hours: undefined}]));
    for (const o of a.offerings) {
      const name = check(o.name), location = (o.locationId ? locationKeys.get(o.locationId) : undefined) ?? only;
      if (!name || !location) { dropped++; continue; }
      const same = all().find((p) => p.kind === 'offering' && p.parentLocation === location && String(p.fields.name).toLowerCase() === name.text.toLowerCase());
      if (same) { offeringKeys.set(o.id, {key: same.key, hours: check(o.hours)}); continue; }
      const key = 'ai:' + name.text.toLowerCase() + '@' + location;
      const description = check(o.description), price = check(o.price), audience = check(o.audience), hours = check(o.hours);
      const grades = audience ? gradesOf(audience.text) : undefined, age = audience ? ageFromText(audience.text) : undefined;
      const cited = [name, description, price, audience, hours].filter((x): x is Hit => Boolean(x));
      if (!proposals.has(key)) proposals.set(key, {key, kind: 'offering', parentLocation: location, fields: {
        name: name.text.slice(0, 200), activity: o.activity, category: taxonomy.some((c) => c.id === o.category && c.activity === o.activity) ? o.category : null, description: {overview: description?.text ?? name.text},
        pricing: {baseCost: price ? money(price.text) : null, unit: price ? unit(price.text) : null}, ...(grades ? {grades} : {}), ...(age ? {age_range: age} : {}),
        program_url: name.source.sourceUrl, offering_url: name.source.sourceUrl, booking_url: null
      }, sources: [...new Set(cited.map((x) => x.source))], evidence: [{field: 'name', source: name.source, snippet: name.text},
        ...(description ? [{field: 'description', source: description.source, snippet: description.text}] : []), ...(price ? [{field: 'pricing.baseCost', source: price.source, snippet: price.text}] : []),
        ...(audience ? [{field: 'eligibility', source: audience.source, snippet: audience.text}] : []), ...(hours ? [{field: 'timeslots', source: hours.source, snippet: hours.text}] : [])],
        gaps: ['Read by the AI reader from quoted page text; check every value against the page.', 'Booking link was not read.', ...(price ? [] : ['No price was quoted.'])],
        observations: {...(audience ? {audienceText: audience.text} : {}), ...(hours ? {durationText: hours.text} : {})}});
      offeringKeys.set(o.id, {key, hours});
    }
    for (const s of a.sessions) {
      const parent = offeringKeys.get(s.offeringId), dates = check(s.dates);
      const m = dates ? [...dates.text.matchAll(RANGE)][0] : undefined, range = m ? dateRange(m, asOf) : undefined;
      if (!parent || !dates || !m || !range) { dropped++; continue; }
      if (all().some((p) => p.parentOffering === parent.key && p.fields.start_date === range.start)) continue;
      const offer = proposals.get(parent.key) ?? known.get(parent.key)!;
      const ownHours = check(s.hours) ?? parent.hours, hoursQuote = ownHours ?? siteHours, priceQuote = check(s.price), daysQuote = check(s.days);
      const hours = hoursQuote ? readTime(hoursQuote.text) : undefined;
      const spans = Boolean(daysQuote && /mon\w*\s*(?:-|–|through|to)\s*fri/i.test(daysQuote.text));
      const named = daysQuote && !spans ? WEEKDAYS.filter((d) => new RegExp('\\b' + d.slice(0, 3), 'i').test(daysQuote.text)) : [];
      const days = named.length ? named : WEEKDAYS.slice(1, 6);
      const slots = hours ? timeslotsSchema.safeParse({kind: 'WEEKLY', slots: days.map((dayOfWeek) => ({dayOfWeek, startTime: hours.start + ':00', endTime: hours.end + ':00'})), attendance: {kind: 'ALL'}}) : undefined;
      const name = check(s.name), sessionPrice = priceQuote ? money(priceQuote.text) : null;
      proposals.set(parent.key + ':' + range.start + ':' + part, {key: parent.key + ':' + range.start + ':' + part, kind: 'session', parentLocation: offer.parentLocation!, parentOffering: parent.key, fields: {
        name: (name?.text ?? m[0]).slice(0, 200), start_date: range.start, end_date: range.end, is_perpetual: false,
        ...(priceQuote && sessionPrice !== null ? {pricing: {baseCost: sessionPrice, unit: unit(priceQuote.text) ?? (offer.fields.pricing as {unit?: unknown}).unit ?? null}} : {}),
        timeslots: slots?.success ? slots.data : null
      }, sources: [...new Set([dates.source, ...(hours && hoursQuote ? [hoursQuote.source] : []), ...(priceQuote && sessionPrice !== null ? [priceQuote.source] : [])])],
        evidence: [{field: 'name/start_date/end_date', source: dates.source, snippet: dates.text}, ...(hours && hoursQuote ? [{field: 'timeslots', source: hoursQuote.source, snippet: hoursQuote.text}] : []), ...(priceQuote && sessionPrice !== null ? [{field: 'pricing.baseCost', source: priceQuote.source, snippet: priceQuote.text}] : [])],
        gaps: ['Availability has not been confirmed.', ...(range.yearAssumed ? ['No year is written next to these dates; the next upcoming ' + range.start.slice(0, 4) + ' dates were assumed.'] : []),
          ...(hours && !ownHours ? ['Hours come from the site\'s general camp-day line ("' + hoursQuote!.text + '"); confirm they apply to this program.'] : []),
          ...(hours ? (spans || named.length ? [] : ['Weekdays Monday to Friday were assumed from the daily hours; confirm the days.']) : ['Daily hours were not quoted.'])]});
    }
  }
  if (dropped) warnings.push(dropped + ' detail(s) from the AI reader were dropped because their quote was missing or not found on the page it named.');
  return {method: 'ai-reader-v1', proposals: [...proposals.values()], warnings: []};
}

const REVIEW_INSTRUCTION = `The sources are pages from one provider's website; data.extracted (in the first rule) lists the catalog already read from them. Check it against the pages, like a QA reviewer.
missing: programs, sessions or locations the pages publish but the extracted list does not have, in the same format as a fresh catalog (every detail quoted exactly from one page with its url). To add sessions to an extracted program, use its key as offeringId; to add a program at an extracted location, use the location key as locationId.
Optional add-ons, extended care, lunch, transport and other extras sold on top of a program are not programs.
issues: extracted values that the pages contradict or get wrong (wrong price, dates, ages, name, missing hours): recordKey = the extracted key, field = the field, problem = one short sentence, quote = the exact page text that shows the correct value, with its url.
Quote only text that is on the pages; never invent. Return status "inferred" with {missing, issues} as value, and quote one program name as evidence.`;
const issue = z.object({recordKey: z.string().max(400), field: z.string().max(100), problem: z.string().max(500), quote});
const review = z.object({missing: answer, issues: z.array(issue).max(200)});
const reviewOutput = {type: 'object', properties: {review: {type: 'object', properties: {missing: output.properties.catalog,
  issues: {type: 'array', items: {type: 'object', properties: {recordKey: {type: 'string'}, field: {type: 'string'}, problem: {type: 'string'}, quote: Q}}}}}}};

// Final AI check on every scan: what was read is compared with the pages. Quoted additions are
// built like any AI-read record; quoted problems become review notes on the record they concern.
export async function aiReview(captures: CatalogCapture[], host: string, asOf: string, adapter: ExtractionAdapter & {usage?: () => {calls: number; maxCalls: number}}, plan: CatalogPlan, signal: AbortSignal) {
  const warnings: string[] = [];
  const part = chunks(captures, host)[0];
  if (!part) return {additions: [] as CatalogProposal[], warnings};
  if (adapter.usage && adapter.usage().calls >= adapter.usage().maxCalls) return {additions: [] as CatalogProposal[], warnings: ['The final AI check was skipped: the AI connection call limit was reached. Raise it in Settings.']};
  const names = new Map(plan.proposals.map((p) => [p.key, p]));
  const extracted = plan.proposals.filter((p) => p.kind !== 'session').map((p) => ({key: p.key, kind: p.kind, name: p.fields.name, ...(p.parentLocation ? {location: names.get(p.parentLocation)?.fields.name} : {}),
    ...(p.kind === 'offering' ? {price: (p.fields.pricing as {baseCost?: unknown} | undefined)?.baseCost ?? null, grades: p.fields.grades ?? null, ages: p.fields.age_range ?? null,
      sessions: plan.proposals.filter((x) => x.parentOffering === p.key).map((x) => [x.fields.start_date, x.fields.end_date, (x.fields.pricing as {baseCost?: unknown} | undefined)?.baseCost ?? null, (x.fields.timeslots as {slots?: {startTime?: string; endTime?: string}[]} | null)?.slots?.[0] ?? null])} : {})}));
  let response: unknown;
  try {
    response = await adapter.extract({recordKey: 'review', schema: reviewOutput, sources: part.map((p) => ({sourceUrl: p.c.sourceUrl, pageVersionId: p.c.pageVersionId, text: p.text})),
      rules: [{id: 'review', fieldPath: 'review', instruction: REVIEW_INSTRUCTION + '\nExtracted: ' + JSON.stringify(extracted).slice(0, 60_000), mandatory: true, allowInference: true}]}, {signal});
  } catch (error) { signal.throwIfAborted(); return {additions: [] as CatalogProposal[], warnings: ['The final AI check could not run: ' + (error instanceof Error ? error.message : String(error))]}; }
  const facts = z.array(z.object({fieldPath: z.string(), value: z.unknown().optional()}).passthrough()).safeParse(response);
  const parsed = review.safeParse(facts.success ? facts.data.find((f) => f.fieldPath === 'review')?.value : undefined);
  if (!parsed.success) return {additions: [] as CatalogProposal[], warnings: ['The final AI check returned an unusable answer.']};
  const additions = buildPlan([{answer: parsed.data.missing, part: 99}], captures, asOf, warnings, plan.proposals).proposals;
  const byUrl = new Map(captures.map((c) => [c.sourceUrl, c]));
  let noted = 0;
  for (const i of parsed.data.issues) {
    const target = names.get(i.recordKey), page = i.quote?.url ? byUrl.get(i.quote.url) : undefined;
    if (!target || !page || !i.quote?.quote?.trim() || !bodyText(page.html).includes(norm(i.quote.quote))) continue;
    target.gaps.push('AI check (' + i.field + '): ' + i.problem.trim() + ' The page says: "' + norm(i.quote.quote).slice(0, 300) + '" (' + new URL(page.sourceUrl).pathname + ').');
    noted++;
  }
  const added = additions.filter((p) => p.kind !== 'location').length;
  warnings.unshift('Final AI check: ' + (added ? added + ' missed record(s) added from quoted page text' : 'nothing missing found') + (noted ? ', ' + noted + ' value(s) flagged for review' : '') + '.');
  return {additions, warnings};
}
