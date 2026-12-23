// Layout recipes for sites without a built-in extractor. The AI connection only
// says where values sit on the page (a label or a CSS selector) and how the site
// names its programs; this file reads and parses everything itself, and every value
// it keeps is quoted from the page so the normal evidence check still applies. A
// working recipe is saved per site and reused on later scans without calling the AI.
//
// Catalog shape (data-quality rules §7): one offering per program per venue, named
// after the program ("Summer Camp"), never after the place. A date line shared by
// several programs ("July 6 - 9 | 2nd - 5th Graders & Old Dawgs (6th - 9th Graders)")
// becomes one session in each program. Program pages that list "date @ venue" lines
// add the sessions (and venues) that the venue pages leave out.
import {load} from 'cheerio';
import {z} from 'zod';
import type {ExtractionAdapter} from '../../../packages/extraction/src/index.js';
import {validCalendarDate} from '../../../packages/contracts/src/catalog-lifecycle.js';
import {timeslotsSchema} from '../../../packages/contracts/src/structured-values.js';
import {ageFromText} from './workbook-rules.js';
import type {CatalogCapture,CatalogPlan,CatalogProposal} from './catalog-autoplan.js';

const FIELDS = ['name', 'venue', 'price', 'time', 'audience', 'dates', 'description'] as const;
const text60 = z.string().trim().min(2).max(60);
const field = z.strictObject({label: text60.nullable(), selector: z.string().trim().min(1).max(120).nullable()});
export const layoutRecipeSchema = z.strictObject({
  activity: z.enum(['sports', 'classes', 'parties', 'camps']),
  offeringName: z.string().trim().min(2).max(80).nullable(),
  groups: z.array(z.strictObject({match: text60, offeringName: z.string().trim().min(2).max(80), pagePath: z.string().trim().max(200).nullable()})).max(10),
  requiredLabels: z.array(text60).min(1).max(6),
  // Over-long stop phrases are dropped rather than failing an otherwise good recipe.
  stopAt: z.array(z.string()).transform((list) => list.map((s) => s.trim()).filter((s) => s.length >= 2 && s.length <= 80).slice(0, 12)),
  fields: z.strictObject(Object.fromEntries(FIELDS.map((name) => [name, field])) as Record<typeof FIELDS[number], typeof field>)
});
export type LayoutRecipe = z.infer<typeof layoutRecipeSchema>;
export const recipeType = (host: string) => 'layout-recipe-v2:' + host;

export const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
// The provider's own pages: its host or a subdomain of it (e.g. register.example.com).
export const onSite = (url: string, host: string) => { const h = new URL(url).hostname.replace(/^www\./, ''); return h === host || h.endsWith('.' + host); };
// Same text the evidence check reads, so every snippet taken from it verifies.
export const bodyText = (html: string) => { const $ = load(html); $('style,noscript,template').remove(); return norm($.root().text()); };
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
export const RANGE = new RegExp(MONTH + '\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|—|to|through)\\s*(?:' + MONTH + '\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(20\\d\\d))?', 'gi');
// "July 6 - 9 @ Landon School"; a time ("June 8 - 12 @ 9:00 AM") is not a venue.
const HUB = new RegExp('^(' + RANGE.source + ')\\s*@\\s*([^\\d\\s].*)$', 'i');
export const ADDRESS = /(\d+[^,()]*?),\s*([^,()]+?),\s*([A-Z]{2})\s+(\d{5})/;
const GRADES = /(Pre-?K|K|\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–|to|through)\s*(\d{1,2})(?:st|nd|rd|th)?\s*grade/i;
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
export const money = (s: string) => { const m = s.match(/\$\s?([\d,]+(?:\.\d{2})?)/); return m ? Number(m[1]!.replaceAll(',', '')) : /^free\b/i.test(s) ? 0 : null; };
export const unit = (s: string) => /session/i.test(s) ? 'PER_SESSION' : /week/i.test(s) ? 'PER_WEEK' : /\bday\b|daily/i.test(s) ? 'PER_DAY' : /month/i.test(s) ? 'PER_MONTH' : /class/i.test(s) ? 'PER_CLASS' : null;
const iso = (year: number, month: string, day: string) => year + '-' + String(MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1).padStart(2, '0') + '-' + day.padStart(2, '0');
const clean = (s: string) => s.replace(/^[\s:|–—-]+/, '').replace(/[\s|–—-]+$/, '');
const cutAt = (s: string, ends: string[]) => s.slice(0, Math.min(s.length, ...ends.map((end) => s.indexOf(end)).filter((i) => i >= 0)));
export const gradesOf = (s: string) => { const g = s.match(GRADES); return g ? {min: g[1]!.toUpperCase(), max: g[2]!} : undefined; };
// Venue names written differently on different pages ("Deal Middle School" vs "Alice Deal
// Middle School", "St. Stephens St. Agnes" vs "St. Stephen’s & St. Agnes Upper School").
const words = (s: string) => new Set(s.toLowerCase().replace(/[’'`.]/g, '').split(/[^a-z0-9]+/).filter((w) => w && !['the', 'and', 'of', 'at'].includes(w)));
const LEVELS = new Set(['elementary', 'middle', 'high', 'upper', 'lower', 'primary', 'secondary', 'junior', 'senior']);
const GENERIC = new Set([...LEVELS, 'school', 'academy', 'center', 'centre', 'campus', 'park', 'field', 'fields', 'church', 'community', 'college', 'university', 'club', 'recreation', 'rec', 'gym', 'st', 'saint', 'ymca']);
// Generic words (school, high, fields…) are not evidence. Two shared distinctive words are enough
// ("St. Stephens St. Agnes"); one ("Deal") also needs the same school level, so "McLean School"
// and "McLean High School" stay apart while "Deal Middle School" joins "Alice Deal Middle School".
export function sameVenue(a: string, b: string) {
  const x = words(a), y = words(b);
  if (x.size === y.size && [...x].every((w) => y.has(w))) return x.size > 0;
  const pick = (s: Set<string>, keep: boolean) => [...s].filter((w) => LEVELS.has(w) === keep && (keep || !GENERIC.has(w)));
  const [small, big] = pick(x, false).length <= pick(y, false).length ? [x, y] : [y, x];
  const distinct = pick(small, false);
  if (!distinct.length || !distinct.every((w) => big.has(w))) return false;
  if (distinct.length >= 2) return true;
  const levelA = pick(small, true).sort().join(' '), levelB = pick(big, true).sort().join(' ');
  return levelA !== '' && levelA === levelB;
}

// An AI program name that is really the site's brand ("Commanders Camp" on commanderscamp.com)
// is replaced by the kind of camp the site itself names most often ("Summer Camps" → "Summer Camp").
export function programName(name: string | null, host: string, captures: CatalogCapture[]) {
  const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const brand = compact(host.split('.')[0] ?? '');
  if (!name || !brand || compact(name) !== brand && !brand.startsWith(compact(name))) return name;
  const counts = new Map<string, number>();
  for (const c of captures) for (const m of pageText(c.html).matchAll(/\b(summer|spring|winter|fall|holiday|vacation|day|sports?) camps?\b/gi)) counts.set(m[1]!.toLowerCase(), (counts.get(m[1]!.toLowerCase()) ?? 0) + 1);
  const best = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return best ? best[0]!.toUpperCase() + best.slice(1) + ' Camp' : name;
}

// A label also matches its footnoted form: "Dates:" finds "Dates*:".
function findLabel(text: string, label: string) {
  const m = label.match(/^(.*?)\s*:$/);
  const found = m ? new RegExp(m[1]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(\\*+)?\\s*:').exec(text) : null;
  if (found) return {at: found.index, length: found[0].length, footnote: Boolean(found[1])};
  const at = text.indexOf(label);
  return at < 0 ? null : {at, length: label.length, footnote: false};
}

// The rest of the label's line (or the next line when the label ends its line), cut at
// another label or stop phrase. Dates also take the following lines that hold date ranges.
function labelValue(text: string, label: string, ends: string[], multiLine: boolean) {
  const hit = findLabel(text, label);
  if (!hit) return null;
  const lines = text.slice(hit.at + hit.length).split('\n');
  const first = clean(cutAt(lines[0]!, ends));
  if (!multiLine) return (first || clean(cutAt(lines[1] ?? '', ends))).slice(0, 300) || null;
  const out = first ? [first] : [];
  for (const line of lines.slice(1)) {
    const value = clean(cutAt(line, ends));
    if (!value || !new RegExp(RANGE.source, 'i').test(value) || out.length >= 60) break;
    out.push(value);
  }
  // A footnoted label ("Dates*:") carries its footnote line ("*Pending final permit approval.").
  // Only the line right after the date list counts, so a later "*Required field" is not taken.
  const after = lines[(first ? 0 : 1) + out.length];
  const footnote = hit.footnote && after && /^\*+\s*\S/.test(after) ? after : undefined;
  return out.length ? {value: out.join('\n'), footnote} : null;
}

type Values = Partial<Record<typeof FIELDS[number], string>> & {footnote?: string};
function readFields(capture: CatalogCapture, recipe: LayoutRecipe, text: string): Values {
  const ends = [...FIELDS.flatMap((name) => recipe.fields[name].label ?? []), ...recipe.stopAt];
  const $ = load(capture.html);
  const out: Values = {};
  for (const name of FIELDS) {
    const spec = recipe.fields[name];
    let value: string | null = null;
    if (spec.label && name === 'dates') {
      const dates = labelValue(text, spec.label, ends.filter((end) => end !== spec.label), true);
      if (dates && typeof dates === 'object') { value = dates.value; if (dates.footnote) out.footnote = dates.footnote; }
    } else if (spec.label) value = labelValue(text, spec.label, ends.filter((end) => end !== spec.label), false) as string | null;
    else if (spec.selector) { try { value = pageText('<body>' + ($.html($(spec.selector).first()) ?? '') + '</body>').split('\n')[0] || null; } catch { value = null; } }
    if (value) out[name] = name === 'description' ? value.slice(0, 2000) : value.slice(0, name === 'dates' ? 4000 : 300);
  }
  return out;
}

// First "9 AM - 3 PM" style range anywhere in the text; a missing start am/pm follows the end.
export function readTime(text: string) {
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
export function dateRange(m: RegExpMatchArray, asOf: string) {
  const thisYear = Number(asOf.slice(0, 4));
  const year = m[5] ? Number(m[5]) : iso(thisYear, m[1]!, m[2]!) < asOf ? thisYear + 1 : thisYear;
  const start = iso(year, m[1]!, m[2]!);
  let end = iso(year, m[3] ?? m[1]!, m[4]!);
  if (end < start && m[3]) end = iso(year + 1, m[3], m[4]!);
  if (!validCalendarDate(start) || !validCalendarDate(end) || end < start || Date.parse(end) - Date.parse(start) > 92 * 86400000) return undefined;
  return {start, end, yearAssumed: !m[5]};
}
function sessions(dates: string, asOf: string) {
  const matches = [...dates.matchAll(RANGE)];
  return matches.flatMap((m, i) => {
    const range = dateRange(m, asOf);
    if (!range) return [];
    const after = dates.slice(m.index! + m[0].length, matches[i + 1]?.index ?? dates.length);
    const note = norm(after.split('\n')[0]!).replace(/^[\s|,;:–—-]+|[\s|,;:–—-]+$/g, '').slice(0, 200);
    return [{...range, snippet: m[0], note}];
  });
}

export function weekdaySlots(start: string, end: string, hours: {start: string; end: string}) {
  if (Date.parse(end) - Date.parse(start) > 13 * 86400000) return null;
  const days = new Set<string>();
  for (let d = Date.parse(start); d <= Date.parse(end); d += 86400000) { const day = new Date(d).getUTCDay(); if (day >= 1 && day <= 5) days.add(DAYS[day]!); }
  const checked = timeslotsSchema.safeParse({kind: 'WEEKLY', slots: [...days].map((dayOfWeek) => ({dayOfWeek, startTime: hours.start + ':00', endTime: hours.end + ':00'})), attendance: {kind: 'ALL'}});
  return days.size && checked.success ? checked.data : null;
}

// The page's own registration link (text "Register…"), when it is a safe https URL.
function registerLink(capture: CatalogCapture) {
  const $ = load(capture.html);
  for (const el of $('a[href]').toArray()) {
    if (!/^\s*register\b/i.test($(el).text())) continue;
    try { const url = new URL($(el).attr('href')!, capture.sourceUrl); if (url.protocol === 'https:' && !url.username && !url.password) return url.href; } catch { /* not a usable link */ }
  }
  return null;
}

// Pages qualify when they show every required label. Nothing is guessed: a field the
// page does not show stays empty and is listed as a gap.
export function applyRecipe(captures: CatalogCapture[], recipe: LayoutRecipe, asOf: string): CatalogPlan {
  const proposals = new Map<string, CatalogProposal>(), warnings: string[] = [];
  const venues: {key: string; name: string}[] = [];
  const baseName = recipe.offeringName;
  const groupFor = (part: string) => recipe.groups.find((g) => part.toLowerCase().includes(g.match.toLowerCase()));
  const pages = captures.filter((c) => !c.document).map((c) => ({c, text: pageText(c.html), path: new URL(c.sourceUrl).pathname.replace(/\/$/, '') || '/'}));
  const seen = new Set<string>();
  const addLocation = (venueName: string, capture: CatalogCapture, fields: Record<string, unknown>, snippet: string, gap: string) => {
    const existing = venues.find((v) => v.key === 'recipe:' + venueName.toLowerCase() || sameVenue(v.name, venueName));
    if (existing) { const own = proposals.get(existing.key)!; if (!own.sources.includes(capture)) own.sources.push(capture); return existing.key; }
    const key = 'recipe:' + venueName.toLowerCase();
    venues.push({key, name: venueName});
    proposals.set(key, {key, kind: 'location', fields: {name: venueName, type: 'PRIMARY', ...fields}, sources: [capture], evidence: [{field: 'name', source: capture, snippet}], gaps: [gap]});
    return key;
  };
  const offering = (name: string, location: string, page: CatalogCapture, make: () => Omit<CatalogProposal, 'key' | 'kind' | 'parentLocation'>) => {
    const key = 'recipe:' + name.toLowerCase() + '@' + location;
    if (!proposals.has(key)) proposals.set(key, {key, kind: 'offering', parentLocation: location, ...make()});
    else if (!proposals.get(key)!.sources.includes(page)) proposals.get(key)!.sources.push(page);
    return key;
  };
  const addSession = (offeringKey: string, location: string, capture: CatalogCapture, s: {start: string; end: string; yearAssumed: boolean; snippet: string}, label: string, hours: ReturnType<typeof readTime>, extra: {grades?: {min: string; max: string} | undefined; gaps?: string[]; description?: string | null}) => {
    const key = offeringKey + ':' + s.start;
    if (proposals.has(key)) return;
    proposals.set(key, {key, kind: 'session', parentLocation: location, parentOffering: offeringKey, fields: {
      name: s.snippet + (label ? ' · ' + label : ''), start_date: s.start, end_date: s.end, is_perpetual: false, description: extra.description ?? null,
      timeslots: hours ? weekdaySlots(s.start, s.end, hours) : null, ...(extra.grades ? {grades: extra.grades} : {})
    }, sources: [capture], evidence: [{field: 'name/start_date/end_date', source: capture, snippet: s.snippet}, ...(hours ? [{field: 'timeslots', source: capture, snippet: hours.snippet}] : [])], gaps: ['Availability and remaining spaces have not been confirmed.',
      ...(s.yearAssumed ? ['No year is written next to these dates; the next upcoming ' + s.start.slice(0, 4) + ' dates were assumed.'] : []),
      ...(hours ? ['Weekdays Monday to Friday were assumed from the daily hours; confirm the camp days.'] : ['Daily hours were not read.']), ...(extra.gaps ?? [])]});
  };
  const offeringFields = (name: string, page: CatalogCapture, v: {price?: string | undefined; audience?: string | undefined; description?: string | undefined; time?: string | undefined}) => {
    const grades = gradesOf(v.audience ?? ''), age = ageFromText(v.audience ?? '');
    return {
      fields: {name, activity: recipe.activity, category: null, description: {overview: v.description ?? name},
        pricing: {baseCost: v.price ? money(v.price) : null, unit: v.price ? unit(v.price) : null},
        ...(grades ? {grades} : {}), ...(age ? {age_range: age} : {}),
        program_url: page.sourceUrl, offering_url: page.sourceUrl, booking_url: registerLink(page)},
      sources: [page],
      evidence: [...(v.price ? [{field: 'pricing.baseCost', source: page, snippet: v.price}] : []), ...(v.audience ? [{field: 'eligibility', source: page, snippet: v.audience}] : []), ...(v.description ? [{field: 'description', source: page, snippet: v.description}] : [])],
      gaps: ['Built from an automatic layout recipe; check every value against the page.', 'Category needs taxonomy review.', ...(v.price ? [] : ['No price was found on this page.']), ...(registerLink(page) ? [] : ['No registration link was found on this page.'])],
      observations: {...(v.audience ? {audienceText: v.audience} : {}), ...(v.time ? {durationText: v.time} : {})}
    };
  };
  const hubGroup = (path: string) => recipe.groups.find((g) => g.pagePath && g.pagePath.replace(/\/$/, '') === path);
  const hubPaths = new Set(pages.filter((p) => hubGroup(p.path) && p.text.split('\n').some((line) => HUB.test(line))).map((p) => p.path));
  const venuePrice = new Map<string, {text: string; source: CatalogCapture}>();

  // 1. Venue pages: one venue each, sessions split across the programs named on each date line.
  for (const {c: capture, text, path} of pages) {
    if (seen.has(capture.sourceUrl) || !recipe.requiredLabels.every((label) => findLabel(text, label))) continue;
    seen.add(capture.sourceUrl);
    const body = bodyText(capture.html), values = readFields(capture, recipe, text);
    const quoted = (value?: string) => value && body.includes(norm(value)) ? value : undefined;
    if (hubGroup(path) || text.split('\n').some((line) => HUB.test(line))) continue;
    const pageName = quoted(values.name);
    // Every program needs a venue; a page without one is skipped, never given a guessed parent.
    const addressLine = text.split('\n').find((line) => line.length <= 300 && ADDRESS.test(line));
    const venue = quoted(values.venue) ?? quoted(addressLine && clean(addressLine.replace(/^[^:\d]{1,30}:/, '')));
    if (!venue || !(baseName || pageName)) { warnings.push('Layout recipe matched ' + path + ' but it names no single venue or program; the page was skipped.'); continue; }
    const address = venue.match(ADDRESS);
    const venueName = norm(venue.slice(0, address ? venue.indexOf(address[0]) : undefined).replace(/[(\s,–—-]+$/, '')) || venue;
    const location = addLocation(venueName, capture, address ? {kind: {kind: 'PHYSICAL', address: {line1: address[1], city: address[2], state: address[3], zip: address[4], country: 'US'}}} : {}, venue, address ? 'Venue accessibility and geocoding are not confirmed.' : 'No street address was found for this venue.');
    const v = {price: quoted(values.price), audience: quoted(values.audience), description: quoted(values.description), time: quoted(values.time)};
    const hours = v.time ? readTime(v.time) : undefined;
    const footnote = values.footnote && quoted(values.footnote) ? ['The page marks these dates: ' + values.footnote.replace(/^\*+\s*/, '')] : [];
    const main = offering(baseName ?? pageName!, location, capture, () => offeringFields(baseName ?? pageName!, capture, v));
    if (v.price) venuePrice.set(location, {text: v.price, source: capture});
    if (!values.dates) { proposals.get(main)!.gaps.push('No dates were read from this page.'); continue; }
    for (const s of sessions(values.dates, asOf).filter((x) => quoted(x.snippet))) {
      for (const part of s.note ? s.note.split(/\s+[&|]\s+/) : ['']) {
        const group = part ? groupFor(part) : undefined;
        // "2nd - 5th Graders (6th - 9th Graders Register Here)": the grades before the program mark are this program's own week.
        const own = group ? clean(part.slice(0, part.toLowerCase().indexOf(group.match.toLowerCase())).replace(/[(\s]+$/, '')) : part;
        if (!group || gradesOf(own)) addSession(main, location, capture, s, own, hours, {grades: gradesOf(own), gaps: footnote});
        // A program with its own page of "date @ venue" lines is placed from that page, which names the real venue.
        if (!group || hubPaths.has(group.pagePath?.replace(/\/$/, '') ?? '')) continue;
        const target = offering(group.offeringName, location, capture, () => offeringFields(group.offeringName, capture, {...v, audience: undefined}));
        addSession(target, location, capture, s, '', hours, {grades: gradesOf(part), gaps: footnote});
      }
    }
  }

  // 2. Program pages ("July 6 - 9 @ Landon School (Bethesda, MD)"): add the sessions and
  // venues the venue pages leave out. Program price and hours come from this page.
  for (const {c: capture, text, path} of pages) {
    const lines = text.split('\n').filter((line) => HUB.test(line));
    if (!lines.length) continue;
    const group = hubGroup(path);
    if (!group) { warnings.push('Program page ' + path + ' lists dates at several venues, but the recipe does not say which program it is; its sessions were not added.'); continue; }
    const body = bodyText(capture.html), values = readFields(capture, recipe, text);
    const quoted = (value?: string) => value && body.includes(norm(value)) ? value : undefined;
    const v = {price: quoted(values.price), audience: quoted(values.audience), description: quoted(values.description), time: quoted(values.time)};
    // "$445-485 (Varies by location)" is a range: a venue's own price inside it applies there,
    // otherwise the lowest price in the range is used (data-quality rule §17.1).
    const priceRange = v.price?.match(/\$\s?([\d,]+)\s*[-–]\s*\$?\s?([\d,]+)/);
    const low = priceRange ? Number(priceRange[1]!.replaceAll(',', '')) : null, high = priceRange ? Number(priceRange[2]!.replaceAll(',', '')) : null;
    const programPrice = v.price && !priceRange && !/varies/i.test(v.price) ? v.price : undefined;
    const hours = v.time ? readTime(v.time) : undefined;
    for (const line of lines) {
      const m = line.match(HUB)!, where = m[7]!, range = dateRange(m.slice(1) as unknown as RegExpMatchArray, asOf);
      const venueText = norm(where.replace(/\s+[-–—]\s+.*$/, ''));
      const venueName = norm(venueText.split('(')[0]!), area = venueText.match(/\(([^)]+)\)/)?.[1];
      // "@ (TBD)" names no venue; an empty location name would abort the whole scan.
      if (!range || !venueName || !quoted(m[1]) || !quoted(venueText)) continue;
      const location = addLocation(venueName, capture, {}, venueText, 'Only the venue name' + (area ? ' and area (' + area + ')' : '') + ' are published; the street address needs review.');
      const key = offering(group.offeringName, location, capture, () => offeringFields(group.offeringName, capture, {...v, price: programPrice}));
      const own = proposals.get(key)!;
      // A program page's single price and audience describe this program better than the venue page.
      if (programPrice) { own.fields.pricing = {baseCost: money(programPrice), unit: unit(programPrice)}; own.evidence.push({field: 'pricing.baseCost', source: capture, snippet: programPrice}); }
      else if (low !== null && high !== null) {
        const local = venuePrice.get(location), localCost = local ? money(local.text) : null;
        const inside = localCost !== null && localCost >= low && localCost <= high;
        own.fields.pricing = {baseCost: inside ? localCost : low, unit: unit(inside ? local!.text : v.price!) ?? 'PER_SESSION'};
        own.evidence.push(inside ? {field: 'pricing.baseCost', source: local!.source, snippet: local!.text} : {field: 'pricing.baseCost', source: capture, snippet: v.price!});
        own.gaps = own.gaps.filter((gap) => !gap.startsWith('No price'));
        if (!inside) own.gaps.push('The program page gives a price range (' + v.price + '); the lowest price was used for this venue.');
      }
      const grades = gradesOf(v.audience ?? ''), age = ageFromText(v.audience ?? '');
      if (grades) own.fields.grades = grades;
      if (age) own.fields.age_range = age;
      if (v.audience) own.evidence.push({field: 'eligibility', source: capture, snippet: v.audience});
      const note = norm(where.slice(venueText.length)).replace(/^[\s–—-]+/, '');
      addSession(key, location, capture, {...range, snippet: m[1]!}, '', hours, {description: note && quoted(note) ? note : null});
    }
  }
  return {method: 'layout-recipe-v2', proposals: [...proposals.values()], warnings};
}

const RECIPE_INSTRUCTION = `The sources are pages from one website. Write a layout recipe so a program can read every camp, class or program on pages built like these without AI.
offeringName: the kind of program these pages describe (e.g. "Summer Camp"), never a place, venue, brand or provider name; null if each page is a different program.
groups: other programs named inside the date lines or on their own program pages, e.g. {"match":"Girls Only","offeringName":"Girls Camp","pagePath":"/girls"}. match: text copied exactly from a date line that marks that program. pagePath: the site path (from the path list) of that program's own page, or null.
fields.<name>.label: text copied exactly from the page that comes right before that value on every such page (e.g. "Cost:"). fields.<name>.selector: a CSS selector for the element holding the value, used only when there is no label. Set both to null when the pages do not show that value.
name: the page title. venue: where it happens, ideally with the street address; always set it when the pages show a place (e.g. "Where:", "Location:"). price: the cost text. time: daily hours. audience: ages or grades. dates: the list of dates or weeks. description: a short summary paragraph.
requiredLabels: 1 to 4 labels that appear on every program page and on no other page. stopAt: phrases that come right after the last value (e.g. "Register", "FAQs") so a value is not read past them.
activity: camps, classes, sports or parties.
This field is a description of the page layout, not a fact about one record, so it is always inferred: return status "inferred" with the full recipe object as value, and quote one label exactly as evidence. Return unknown only when none of the pages lists any program details.`;
const nullable = {type: ['string', 'null']};
const recipeOutput = {type: 'object', properties: {recipe: {type: 'object', properties: {
  activity: {type: 'string', enum: ['sports', 'classes', 'parties', 'camps']},
  offeringName: nullable,
  groups: {type: 'array', items: {type: 'object', properties: {match: {type: 'string'}, offeringName: {type: 'string'}, pagePath: nullable}}},
  requiredLabels: {type: 'array', items: {type: 'string'}}, stopAt: {type: 'array', items: {type: 'string'}},
  fields: {type: 'object', properties: Object.fromEntries(FIELDS.map((name) => [name, {type: 'object', properties: {label: nullable, selector: nullable}}]))}
}}}};

// Distinct pages on the site itself that show prices and date ranges are the likeliest program
// pages; a page listing dates at several venues is included so the AI can name that program.
export function recipeSamples(captures: CatalogCapture[], host: string, limit = 3) {
  const seen = new Set<string>();
  const scored = captures.filter((c) => !c.document && new URL(c.sourceUrl).hostname.replace(/^www\./, '') === host && !seen.has(c.sourceUrl) && seen.add(c.sourceUrl))
    .map((c) => ({c, text: pageText(c.html)}))
    .map((x) => ({...x, hub: x.text.split('\n').some((line) => HUB.test(line)), score: (x.text.match(/\$\s?\d/g)?.length ?? 0) + [...x.text.matchAll(RANGE)].length}))
    .filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  const venuePages = scored.filter((x) => !x.hub).slice(0, limit), hubPages = scored.filter((x) => x.hub).slice(0, 2);
  return [...venuePages, ...hubPages];
}

export async function draftRecipe(captures: CatalogCapture[], host: string, adapter: ExtractionAdapter, signal: AbortSignal) {
  const samples = recipeSamples(captures, host);
  if (!samples.length) return null;
  const paths = [...new Set(captures.filter((c) => new URL(c.sourceUrl).hostname.replace(/^www\./, '') === host).map((c) => new URL(c.sourceUrl).pathname))].slice(0, 200);
  const response = await adapter.extract({
    recordKey: 'layout-recipe', schema: recipeOutput,
    sources: samples.map(({c, text}) => ({sourceUrl: c.sourceUrl, pageVersionId: c.pageVersionId, text: text.slice(0, 12_000)})),
    rules: [{id: 'layout-recipe', fieldPath: 'recipe', instruction: RECIPE_INSTRUCTION + '\nSite paths: ' + paths.join(' '), mandatory: true, allowInference: true}]
  }, {signal});
  const facts = z.array(z.object({fieldPath: z.string(), value: z.unknown().optional()}).passthrough()).safeParse(response);
  const parsed = layoutRecipeSchema.safeParse(facts.success ? facts.data.find((f) => f.fieldPath === 'recipe')?.value : undefined);
  return parsed.success ? parsed.data : null;
}

// Pages on the provider's own site that show both a price and a date range but that no record
// was built from: the likeliest places a program was missed, whichever reader ran.
export function unreadProgramPages(captures: CatalogCapture[], host: string, plan: CatalogPlan) {
  const used = new Set(plan.proposals.flatMap((p) => [...p.sources, ...p.evidence.map((e) => e.source)].map((s) => s.sourceUrl)));
  const seen = new Set<string>();
  return captures.filter((c) => {
    if (c.document || used.has(c.sourceUrl) || seen.has(c.sourceUrl) || !onSite(c.sourceUrl, host)) return false;
    seen.add(c.sourceUrl);
    const text = pageText(c.html);
    return /\$\s?\d/.test(text) && new RegExp(RANGE.source, 'i').test(text);
  }).map((c) => c.sourceUrl);
}

// A recipe only counts when it read something beyond names: a price or a dated session.
export const usefulPlan = (plan: CatalogPlan) => plan.proposals.some((p) => p.kind === 'session' || p.kind === 'offering' && (p.fields.pricing as {baseCost?: unknown}).baseCost != null);

// Saved recipe first; otherwise ask the AI for one, and keep it only if it reads real values.
export async function recipeCatalog(captures: CatalogCapture[], host: string, asOf: string, store: {latestConfiguration(type: string): {json: string} | undefined; saveRecipe(recipe: LayoutRecipe): void}, adapter: ExtractionAdapter | undefined, signal: AbortSignal) {
  const warnings: string[] = [];
  // Recipes describe the provider's own pages; outside booking sites are not read as program pages.
  captures = captures.filter((c) => onSite(c.sourceUrl, host));
  const saved = store.latestConfiguration(recipeType(host));
  const prior = saved ? layoutRecipeSchema.safeParse(JSON.parse(saved.json).recipe) : undefined;
  if (prior?.success) {
    const plan = applyRecipe(captures, {...prior.data, offeringName: programName(prior.data.offeringName, host, captures)}, asOf);
    if (usefulPlan(plan)) return {plan: {...plan, warnings: ['Read with the saved layout recipe for ' + host + '.', ...plan.warnings]}, warnings};
    warnings.push('The saved layout recipe for ' + host + ' no longer matches these pages' + (adapter ? '; building a new one.' : '.'));
  }
  if (!adapter) { warnings.push('No layout matched. Turn on an AI connection in Settings so Scraper can build a layout recipe for ' + host + '.'); return {warnings}; }
  let recipe: LayoutRecipe | null;
  try { recipe = await draftRecipe(captures, host, adapter, signal); }
  catch (error) { signal.throwIfAborted(); warnings.push('The AI connection could not build a layout recipe: ' + (error instanceof Error ? error.message : String(error))); return {warnings}; }
  if (!recipe) { warnings.push('The AI connection returned no usable layout recipe for ' + host + '.'); return {warnings}; }
  const plan = applyRecipe(captures, {...recipe, offeringName: programName(recipe.offeringName, host, captures)}, asOf);
  if (!usefulPlan(plan)) { warnings.push('The AI layout recipe for ' + host + ' did not read any prices or dates, so it was not saved.'); return {warnings}; }
  store.saveRecipe(recipe);
  return {plan: {...plan, warnings: ['Built and saved a layout recipe for ' + host + ' with the AI connection. Values are quoted from the pages; review before approving.', ...plan.warnings]}, warnings};
}
