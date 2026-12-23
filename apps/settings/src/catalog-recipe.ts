// Layout recipes for sites without a built-in extractor. The AI connection only
// says where values sit on the page (a label or a CSS selector); this file reads
// and parses them itself, and every value it keeps is quoted from the page so the
// normal evidence check still applies. A working recipe is saved per site and
// reused on later scans without calling the AI again.
import {load} from 'cheerio';
import {z} from 'zod';
import type {ExtractionAdapter} from '../../../packages/extraction/src/index.js';
import {validCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import {timeslotsSchema} from '../../../packages/contracts/src/structured-values.js';
import {ageFromText} from './workbook-rules.js';
import type {CatalogCapture,CatalogPlan,CatalogProposal} from './catalog-autoplan.js';

const FIELDS = ['name', 'venue', 'price', 'time', 'audience', 'dates', 'description'] as const;
const field = z.strictObject({label: z.string().trim().min(2).max(60).nullable(), selector: z.string().trim().min(1).max(120).nullable()});
export const layoutRecipeSchema = z.strictObject({
  activity: z.enum(['sports', 'classes', 'parties', 'camps']),
  requiredLabels: z.array(z.string().trim().min(2).max(60)).min(1).max(6),
  stopAt: z.array(z.string().trim().min(2).max(60)).max(10),
  fields: z.strictObject(Object.fromEntries(FIELDS.map((name) => [name, field])) as Record<typeof FIELDS[number], typeof field>)
});
export type LayoutRecipe = z.infer<typeof layoutRecipeSchema>;
export const recipeType = (host: string) => 'layout-recipe-v1:' + host;

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
// Same text the evidence check reads, so every snippet taken from it verifies.
const bodyText = (html: string) => { const $ = load(html); $('style,noscript,template').remove(); return norm($.root().text()); };
// What the AI sees and what labels are searched in: the visible text, one line per
// block element, so a heading never runs into the paragraph after it ("VIENNACommanders…").
const BLOCKS = 'p,div,li,h1,h2,h3,h4,h5,h6,td,th,tr,section,article,header,footer,nav,ul,ol,table,blockquote,dt,dd,figcaption';
export const pageText = (html: string) => {
  const $ = load(html);
  $('script,style,noscript,template,svg').remove();
  $('br').replaceWith('\n');
  $(BLOCKS).each((_, el) => { $(el).prepend('\n').append('\n'); });
  return ($('body').text() || $.root().text()).split('\n').map(norm).filter(Boolean).join('\n');
};

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const MONTH = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?';
const RANGE = new RegExp(MONTH + '\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|—|to|through)\\s*(?:' + MONTH + '\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(20\\d\\d))?', 'gi');
const ADDRESS = /(\d+[^,()]*?),\s*([^,()]+?),\s*([A-Z]{2})\s+(\d{5})/;
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const money = (s: string) => { const m = s.match(/\$\s?([\d,]+(?:\.\d{2})?)/); return m ? Number(m[1]!.replaceAll(',', '')) : /^free\b/i.test(s) ? 0 : null; };
const unit = (s: string) => /session/i.test(s) ? 'PER_SESSION' : /week/i.test(s) ? 'PER_WEEK' : /\bday\b|daily/i.test(s) ? 'PER_DAY' : /month/i.test(s) ? 'PER_MONTH' : /class/i.test(s) ? 'PER_CLASS' : null;
const iso = (year: number, month: string, day: string) => year + '-' + String(MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1).padStart(2, '0') + '-' + day.padStart(2, '0');

const clean = (s: string) => s.replace(/^[\s:|–—-]+/, '').replace(/[\s|–—-]+$/, '');
const cutAt = (s: string, ends: string[]) => s.slice(0, Math.min(s.length, ...ends.map((end) => s.indexOf(end)).filter((i) => i >= 0)));

// The rest of the label's line (or the next line when the label ends its line), cut at
// another label or stop phrase. Dates also take the following lines that hold date ranges.
function labelValue(text: string, label: string, ends: string[], multiLine: boolean) {
  const at = text.indexOf(label);
  if (at < 0) return null;
  const lines = text.slice(at + label.length).split('\n');
  const first = clean(cutAt(lines[0]!, ends));
  if (!multiLine) return (first || clean(cutAt(lines[1] ?? '', ends))).slice(0, 300) || null;
  const out = first ? [first] : [];
  for (const line of lines.slice(1)) {
    const value = clean(cutAt(line, ends));
    if (!value || !new RegExp(RANGE.source, 'i').test(value) || out.length >= 60) break;
    out.push(value);
  }
  return out.join('\n') || null;
}

function readFields(capture: CatalogCapture, recipe: LayoutRecipe, text: string) {
  const ends = [...FIELDS.flatMap((name) => recipe.fields[name].label ?? []), ...recipe.stopAt];
  const $ = load(capture.html);
  const out: Partial<Record<typeof FIELDS[number], string>> = {};
  for (const name of FIELDS) {
    const spec = recipe.fields[name];
    let value: string | null = null;
    if (spec.label) value = labelValue(text, spec.label, ends.filter((end) => end !== spec.label), name === 'dates');
    else if (spec.selector) { try { value = pageText('<body>' + ($.html($(spec.selector).first()) ?? '') + '</body>').split('\n')[0] || null; } catch { value = null; } }
    if (value) out[name] = name === 'description' ? value.slice(0, 2000) : value.slice(0, 300);
  }
  return out;
}

// First "9 AM - 3 PM" style range anywhere in the text; a missing start am/pm follows the end.
function readTime(text: string) {
  const m = text.match(/(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)/i);
  if (!m || [1, 4].some((i) => Number(m[i]) < 1 || Number(m[i]) > 12)) return undefined;
  const pm = (s: string) => s.toLowerCase().startsWith('p');
  const at = (hour: string, minute: string | undefined, afternoon: boolean) => String(Number(hour) % 12 + (afternoon ? 12 : 0)).padStart(2, '0') + ':' + (minute ?? '00');
  const end = at(m[4]!, m[5], pm(m[6]!));
  let start = at(m[1]!, m[2], m[3] ? pm(m[3]) : pm(m[6]!));
  if (!m[3] && start >= end) start = at(m[1]!, m[2], false);
  return start < end ? {start, end, snippet: m[0]} : undefined;
}

// A year written in the dates wins. Otherwise the range is the next one on or after
// `asOf` (never a year found elsewhere on the page, like a copyright line) and is flagged.
function sessions(dates: string, asOf: string) {
  const matches = [...dates.matchAll(RANGE)];
  return matches.flatMap((m, i) => {
    const thisYear = Number(asOf.slice(0, 4));
    const year = m[5] ? Number(m[5]) : iso(thisYear, m[1]!, m[2]!) < asOf ? thisYear + 1 : thisYear;
    const start = iso(year, m[1]!, m[2]!);
    let end = iso(year, m[3] ?? m[1]!, m[4]!);
    if (end < start && m[3]) end = iso(year + 1, m[3], m[4]!);
    if (!validCalendarDate(start) || !validCalendarDate(end) || end < start || Date.parse(end) - Date.parse(start) > 92 * 86400000) return [];
    const after = dates.slice(m.index! + m[0].length, matches[i + 1]?.index ?? dates.length);
    const note = norm(after.split('\n')[0]!).replace(/^[\s|,;:–—-]+|[\s|,;:–—-]+$/g, '').slice(0, 200);
    return [{start, end, snippet: m[0], note, yearAssumed: !m[5]}];
  });
}

function weekdaySlots(start: string, end: string, hours: {start: string; end: string}) {
  if (Date.parse(end) - Date.parse(start) > 13 * 86400000) return null;
  const days = new Set<string>();
  for (let d = Date.parse(start); d <= Date.parse(end); d += 86400000) { const day = new Date(d).getUTCDay(); if (day >= 1 && day <= 5) days.add(DAYS[day]!); }
  const checked = timeslotsSchema.safeParse({kind: 'WEEKLY', slots: [...days].map((dayOfWeek) => ({dayOfWeek, startTime: hours.start + ':00', endTime: hours.end + ':00'})), attendance: {kind: 'ALL'}});
  return days.size && checked.success ? checked.data : null;
}

// Pages qualify when they show every required label. Nothing is guessed: a field the
// page does not show stays empty and is listed as a gap.
export function applyRecipe(captures: CatalogCapture[], recipe: LayoutRecipe, asOf: string): CatalogPlan {
  const proposals = new Map<string, CatalogProposal>(), warnings: string[] = [];
  for (const capture of captures) {
    if (capture.document) continue;
    const text = pageText(capture.html);
    if (!recipe.requiredLabels.every((label) => text.includes(label))) continue;
    const body = bodyText(capture.html), values = readFields(capture, recipe, text);
    const quoted = (value?: string) => value && body.includes(norm(value)) ? value : undefined;
    const name = quoted(values.name);
    if (!name) { warnings.push('Layout recipe matched ' + new URL(capture.sourceUrl).pathname + ' but no name was found; the page was skipped.'); continue; }
    const evidence = (fieldName: string, snippet?: string) => snippet && quoted(snippet) ? [{field: fieldName, source: capture, snippet}] : [];
    // Every program needs a venue; a page without one (e.g. an overview of several sites) is skipped, never given a guessed parent.
    // When the recipe has no venue, the page's own line with a street address is the venue (still quoted).
    const addressLine = text.split('\n').find((line) => line.length <= 300 && ADDRESS.test(line));
    const venue = quoted(values.venue) ?? quoted(addressLine && clean(addressLine.replace(/^[^:\d]{1,30}:/, '')));
    if (!venue) { warnings.push('Layout recipe matched ' + new URL(capture.sourceUrl).pathname + ' but it names no single venue; the page was skipped.'); continue; }
    const address = venue.match(ADDRESS);
    const venueName = norm(venue.slice(0, address ? venue.indexOf(address[0]) : undefined).replace(/[(\s,–—-]+$/, '')) || venue;
    const parentLocation = 'recipe:' + venueName.toLowerCase();
    const prior = proposals.get(parentLocation);
    if (prior) prior.sources.push(capture);
    else proposals.set(parentLocation, {key: parentLocation, kind: 'location', fields: {name: venueName, type: 'PRIMARY', ...(address ? {kind: {kind: 'PHYSICAL', address: {line1: address[1], city: address[2], state: address[3], zip: address[4], country: 'US'}}} : {})}, sources: [capture], evidence: evidence('name', venue), gaps: [address ? 'Venue accessibility and geocoding are not confirmed.' : 'No street address was found for this venue.']});
    const price = quoted(values.price), audience = quoted(values.audience) ?? '', time = quoted(values.time), description = quoted(values.description);
    const grade = audience.match(/(Pre-?K|K|\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–|to|through)\s*(\d{1,2})(?:st|nd|rd|th)?\s*grade/i);
    const age = ageFromText(audience);
    const key = 'recipe:' + new URL(capture.sourceUrl).pathname.replace(/\/$/, '');
    const gaps = ['Built from an automatic layout recipe; check every value against the page.', 'Category needs taxonomy review.', 'Booking link and live availability were not read.'];
    if (!price) gaps.push('No price was found on this page.');
    proposals.set(key, {key, kind: 'offering', parentLocation, fields: {
      name, activity: recipe.activity, category: null, description: {overview: description ?? name},
      pricing: {baseCost: price ? money(price) : null, unit: price ? unit(price) : null},
      ...(grade ? {grades: {min: grade[1]!.toUpperCase(), max: grade[2]!}} : {}), ...(age ? {age_range: age} : {}),
      program_url: capture.sourceUrl, offering_url: capture.sourceUrl, booking_url: null
    }, sources: [capture], evidence: [...evidence('name', name), ...evidence('pricing.baseCost', price), ...evidence('eligibility', audience), ...evidence('description', description), ...evidence('timeslots', time)], gaps, observations: {...(audience ? {audienceText: audience} : {}), ...(time ? {durationText: time} : {})}});
    // Date lines come from separate elements, so each session's own date text is what gets quoted.
    if (!values.dates) continue;
    const found = sessions(values.dates, asOf).filter((s) => quoted(s.snippet)), hours = time ? readTime(time) : undefined;
    if (!found.length) gaps.push('Dates were found but could not be read as date ranges.');
    for (const s of found) proposals.set(key + ':' + s.start, {key: key + ':' + s.start, kind: 'session', parentLocation, parentOffering: key, fields: {
      name: s.snippet + (s.note ? ' · ' + s.note : ''), start_date: s.start, end_date: s.end, is_perpetual: false, description: s.note || null,
      timeslots: hours ? weekdaySlots(s.start, s.end, hours) : null
    }, sources: [capture], evidence: [...evidence('name/start_date/end_date', s.snippet), ...evidence('timeslots', hours?.snippet)], gaps: ['Availability and remaining spaces have not been confirmed.',
      ...(s.yearAssumed ? ['No year is written next to these dates; the next upcoming ' + s.start.slice(0, 4) + ' dates were assumed.'] : []),
      ...(hours ? ['Weekdays Monday to Friday were assumed from the daily hours; confirm the camp days.'] : ['Daily hours were not read.'])]});
  }
  return {method: 'layout-recipe-v1', proposals: [...proposals.values()], warnings};
}

const RECIPE_INSTRUCTION = `The sources are pages from one website. Write a layout recipe so a program can read every camp, class or program on pages built like these without AI.
fields.<name>.label: text copied exactly from the page that comes right before that value on every such page (e.g. "Cost :"). fields.<name>.selector: a CSS selector for the element holding the value, used only when there is no label. Set both to null when the pages do not show that value.
name: the program or location title. venue: where it happens, ideally with the street address; always set it when the pages show a place (e.g. "Where:", "Location:"). price: the cost text. time: daily hours. audience: ages or grades. dates: the list of dates or weeks. description: a short summary paragraph.
requiredLabels: 1 to 4 labels that appear on every program page and on no other page. stopAt: phrases that come right after the last value (e.g. "Register", "FAQs") so a value is not read past them.
activity: camps, classes, sports or parties.
This field is a description of the page layout, not a fact about one record, so it is always inferred: return status "inferred" with the full recipe object as value, and quote one label exactly as evidence. Return unknown only when none of the pages lists any program details.`;
const nullable = {type: ['string', 'null']};
const recipeOutput = {type: 'object', properties: {recipe: {type: 'object', properties: {
  activity: {type: 'string', enum: ['sports', 'classes', 'parties', 'camps']},
  requiredLabels: {type: 'array', items: {type: 'string'}}, stopAt: {type: 'array', items: {type: 'string'}},
  fields: {type: 'object', properties: Object.fromEntries(FIELDS.map((name) => [name, {type: 'object', properties: {label: nullable, selector: nullable}}]))}
}}}};

// Distinct pages on the site itself that show prices and date ranges are the likeliest program pages.
export function recipeSamples(captures: CatalogCapture[], host: string, limit = 3) {
  const seen = new Set<string>();
  return captures.filter((c) => !c.document && new URL(c.sourceUrl).hostname.replace(/^www\./, '') === host && !seen.has(c.sourceUrl) && seen.add(c.sourceUrl))
    .map((c) => ({c, text: pageText(c.html)}))
    .map((x) => ({...x, score: (x.text.match(/\$\s?\d/g)?.length ?? 0) + [...x.text.matchAll(RANGE)].length}))
    .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function draftRecipe(captures: CatalogCapture[], host: string, adapter: ExtractionAdapter, signal: AbortSignal) {
  const samples = recipeSamples(captures, host);
  if (!samples.length) return null;
  const response = await adapter.extract({
    recordKey: 'layout-recipe', schema: recipeOutput,
    sources: samples.map(({c, text}) => ({sourceUrl: c.sourceUrl, pageVersionId: c.pageVersionId, text: text.slice(0, 15_000)})),
    rules: [{id: 'layout-recipe', fieldPath: 'recipe', instruction: RECIPE_INSTRUCTION, mandatory: true, allowInference: true}]
  }, {signal});
  const facts = z.array(z.object({fieldPath: z.string(), value: z.unknown().optional()}).passthrough()).safeParse(response);
  const parsed = layoutRecipeSchema.safeParse(facts.success ? facts.data.find((f) => f.fieldPath === 'recipe')?.value : undefined);
  return parsed.success ? parsed.data : null;
}

// A recipe only counts when it read something beyond names: a price or a dated session.
export const usefulPlan = (plan: CatalogPlan) => plan.proposals.some((p) => p.kind === 'session' || p.kind === 'offering' && (p.fields.pricing as {baseCost?: unknown}).baseCost != null);

// Saved recipe first; otherwise ask the AI for one, and keep it only if it reads real values.
export async function recipeCatalog(captures: CatalogCapture[], host: string, asOf: string, store: {latestConfiguration(type: string): {json: string} | undefined; saveRecipe(recipe: LayoutRecipe): void}, adapter: ExtractionAdapter | undefined, signal: AbortSignal) {
  const warnings: string[] = [];
  const saved = store.latestConfiguration(recipeType(host));
  const prior = saved ? layoutRecipeSchema.safeParse(JSON.parse(saved.json).recipe) : undefined;
  if (prior?.success) {
    const plan = applyRecipe(captures, prior.data, asOf);
    if (usefulPlan(plan)) return {plan: {...plan, warnings: ['Read with the saved layout recipe for ' + host + '.', ...plan.warnings]}, warnings};
    warnings.push('The saved layout recipe for ' + host + ' no longer matches these pages' + (adapter ? '; building a new one.' : '.'));
  }
  if (!adapter) { warnings.push('No layout matched. Turn on an AI connection in Settings so Scraper can build a layout recipe for ' + host + '.'); return {warnings}; }
  let recipe: LayoutRecipe | null;
  try { recipe = await draftRecipe(captures, host, adapter, signal); }
  catch (error) { signal.throwIfAborted(); warnings.push('The AI connection could not build a layout recipe: ' + (error instanceof Error ? error.message : String(error))); return {warnings}; }
  if (!recipe) { warnings.push('The AI connection returned no usable layout recipe for ' + host + '.'); return {warnings}; }
  const plan = applyRecipe(captures, recipe, asOf);
  if (!usefulPlan(plan)) { warnings.push('The AI layout recipe for ' + host + ' did not read any prices or dates, so it was not saved.'); return {warnings}; }
  store.saveRecipe(recipe);
  return {plan: {...plan, warnings: ['Built and saved a layout recipe for ' + host + ' with the AI connection. Values are quoted from the pages; review before approving.', ...plan.warnings]}, warnings};
}
