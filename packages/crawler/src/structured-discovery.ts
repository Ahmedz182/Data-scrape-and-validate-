import { load } from 'cheerio';
import { createHash } from 'node:crypto';
export interface DiscoveryCandidate {
  method?: 'jsonld'|'html';
  key: string;
  kind: 'location' | 'offering' | 'session';
  name: string;
  types: string[];
  block: number;
  pointer: string;
  identityUri: string | null;
  fields: Record<string, unknown>;
  observations: Record<string, unknown>;
  warnings: string[];
}
const digest = (text: string) =>
  createHash('sha256').update(text).digest('hex');
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const uri = (value: unknown, base: string) => {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 2048 ||
    value.startsWith('_:')
  )
    return null;
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
};
const typeKinds: Record<string, DiscoveryCandidate['kind']> = {
  Place: 'location',
  SportsActivityLocation: 'location',
  LocalBusiness: 'location',
  Course: 'offering',
  Event: 'session',
  SportsEvent: 'session',
  EducationEvent: 'session',
  CourseInstance: 'session'
};
/** Inspect inline JSON-LD only. No script execution, context retrieval, reference expansion or network access. */
export function discoverStructuredData(html: string, sourceUrl: string) {
  if (Buffer.byteLength(html) > 5000000)
    throw new Error('Discovery HTML budget exceeded');
  const $ = load(html),
    candidates: DiscoveryCandidate[] = [],
    warnings: string[] = [];
  const blocks = $('script')
    .toArray()
    .filter(
      (element) =>
        ($(element).attr('type') ?? '').split(';')[0]!.trim().toLowerCase() ===
        'application/ld+json'
    );
  let jsonBytes = 0,
    nodes = 0,
    limited = false;
  if (blocks.length > 20)
    warnings.push('Only the first 20 JSON-LD blocks were inspected.');
  for (const [block, element] of blocks.slice(0, 20).entries()) {
    const text = $(element).text();
    jsonBytes += Buffer.byteLength(text);
    if (jsonBytes > 250000) {
      warnings.push(
        'JSON-LD byte limit reached; remaining blocks were not inspected.'
      );
      break;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      warnings.push('JSON-LD block ' + (block + 1) + ' is invalid JSON.');
      continue;
    }
    const walk = (node: unknown, pointer: string, depth: number) => {
      if (depth > 16 || ++nodes > 2000 || candidates.length >= 50) {
        limited = true;
        return;
      }
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          if (nodes > 2000 || candidates.length >= 50) {
            limited = true;
            break;
          }
          walk(node[i], pointer + '/' + i, depth + 1);
        }
        return;
      }
      if (!object(node)) return;
      if (
        Object.keys(node).some((key) =>
          ['__proto__', 'constructor', 'prototype'].includes(key)
        )
      ) {
        warnings.push(
          'Unsafe object keys were skipped in block ' + (block + 1) + '.'
        );
        return;
      }
      const types = (
        Array.isArray(node['@type']) ? node['@type'] : [node['@type']]
      )
        .filter((value): value is string => typeof value === 'string')
        .map((type) => type.replace(/^https?:\/\/schema\.org\//, ''));
      const kinds = [
        ...new Set(
          types
            .map((type) =>
              Object.hasOwn(typeKinds, type) ? typeKinds[type] : undefined
            )
            .filter(Boolean)
        )
      ];
      if (kinds.length > 1)
        warnings.push(
          'Ambiguous record types were skipped at block ' +
            (block + 1) +
            pointer +
            '.'
        );
      if (
        kinds.length === 1 &&
        typeof node.name === 'string' &&
        node.name.trim() &&
        node.name.length <= 255
      ) {
        const kind = kinds[0]!,
          fields: Record<string, unknown> = { name: node.name },
          observations: Record<string, unknown> = {},
          notes: string[] = [];
        if (
          typeof node.description === 'string' &&
          node.description.length <= 10000
        ) {
          if (kind === 'offering')
            fields.description = { overview: node.description };
          else if (kind === 'location') fields.notes = node.description;
          else fields.description = node.description;
        }
        if(kind==='offering'||kind==='session'){
          const offers=Array.isArray(node.offers)?node.offers:[node.offers];
          const offer=offers.length===1?offers[0]:undefined;
          if(object(offer)){
            const amount=String(offer.price??'');
            if(/^\d{1,7}(?:\.\d{1,2})?$/.test(amount)&&typeof offer.priceCurrency==='string'&&/^[A-Z]{3}$/.test(offer.priceCurrency)){
              fields.pricing={baseCost:Number(amount),currency:offer.priceCurrency,unit:'NONE'};
              observations.priceText=amount;
            }
            if(kind==='offering'){
              const booking=uri(offer.url,sourceUrl);
              if(booking)fields.booking_url=booking;
            }
            if(kind==='session' && typeof offer.availability==='string'){
              const status=offer.availability.replace(/^https?:\/\/schema\.org\//,'');
              if(['SoldOut','OutOfStock','InStock'].includes(status))
                fields.availability={status:status==='InStock'?'AVAILABLE':'SOLD_OUT',count:null};
            }
          }
          if(typeof node.typicalAgeRange==='string' && /^\d{1,2}-\d{1,2}$/.test(node.typicalAgeRange)){
            const [lo,hi]=node.typicalAgeRange.split('-').map(Number);
            if(lo!<=hi!){
              fields.age_range={minMonths:lo!*12,maxMonths:hi!*12};
              observations.ageText=node.typicalAgeRange;
            }
          }
        }
        if (kind === 'location' && object(node.address)) {
          const address: Record<string, string> = {};
          for (const [from, to] of Object.entries({
            streetAddress: 'line1',
            addressLocality: 'city',
            addressRegion: 'state',
            postalCode: 'zip'
          })) {
            const value = node.address[from];
            if (typeof value === 'string' && value.length <= 255)
              address[to] = value;
          }
          if (Object.keys(address).length)
            fields.kind = { kind: 'PHYSICAL', address };
        }
        for (const key of ['startDate', 'endDate', 'location', 'courseMode']) {
          const value = node[key];
          if (typeof value === 'string' && value.length <= 2048)
            observations[key] = value;
          else if (
            key === 'location' &&
            object(value) &&
            typeof value.name === 'string' &&
            value.name.length <= 255
          )
            observations.locationName = value.name;
        }
        const relation=(value:unknown)=>uri(object(value)?value['@id']:value,sourceUrl);
        const locationId=relation(node.location),offeringId=relation(node.isPartOf??node.superEvent??node.course);
        if(locationId)observations.locationId=locationId;
        if(offeringId)observations.offeringId=offeringId;
        if(['camps','classes','sports','parties'].includes(String(node.activity)))observations.activity=node.activity;
        const publicUrl = uri(node.url, sourceUrl);
        if (publicUrl) observations.url = publicUrl;
        const identityUri = uri(node['@id'], sourceUrl);
        if (!identityUri)
          notes.push(
            'No stable HTTPS @id; duplicate detection is limited to this captured node.'
          );
        if (kind === 'offering')
          notes.push(
            'Choose an activity and existing location; no category is inferred.'
          );
        if (kind === 'session')
          notes.push(
            'Choose an existing offering and venue. Published dates/times remain observations for later review; no schedule is inferred.'
          );
        candidates.push({
          key: digest(JSON.stringify([sourceUrl, block, pointer, node])),
          kind,
          name: node.name,
          types,
          block,
          pointer,
          identityUri,
          fields,
          observations,
          warnings: notes
        });
      }
      for (const [key, value] of Object.entries(node)) {
        if (key === '@context' || !value || typeof value !== 'object') continue;
        if (nodes > 2000 || candidates.length >= 50) {
          limited = true;
          break;
        }
        walk(
          value,
          pointer + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'),
          depth + 1
        );
      }
    };
    walk(parsed, '', 0);
  }
  if (limited)
    warnings.push(
      'JSON-LD depth, node or candidate limit reached; results are incomplete.'
    );
  return { candidates, warnings, blocksFound: blocks.length };
}
