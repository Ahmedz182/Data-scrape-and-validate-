import {
  catalogKinds,
  type CatalogKind,
  type CatalogValue
} from './catalog-mapping.js';

/** Stored records only. Effective values never replace raw fields or extraction facts. */
export interface InheritanceRecord {
  id: string;
  kind: string;
  providerId: string;
  locationId: string | null;
  offeringId: string | null;
  version: number;
  fields: Record<string, unknown>;
}
const commonFields = [
  'contact',
  'accessibility',
  'pricing',
  'age_range',
  'grades',
  'level_as_described',
  'level_normalized',
  'duration_minutes',
  'tag_names',
  'offering_url',
  'program_url',
  'booking_url',
  'policies_url'
] as const;
const supported: Record<CatalogKind, readonly string[]> = {
  provider: ['contact'],
  location: ['contact', 'accessibility'],
  offering: commonFields,
  session: commonFields
};
const reference = (record: InheritanceRecord) => ({
  recordId: record.id,
  kind: record.kind,
  name: typeof record.fields.name === 'string' ? record.fields.name : record.id,
  version: record.version
});
const storedValue = (
  record: InheritanceRecord,
  fieldPath: string
): CatalogValue =>
  Object.hasOwn(record.fields, fieldPath)
    ? { present: true, value: structuredClone(record.fields[fieldPath]) }
    : { present: false };

/** Null/missing inherits a whole field; explicit objects, arrays, false, zero and empty text stop fallback. */
export function resolveCatalogValues(
  records: readonly InheritanceRecord[],
  recordId: string
) {
  const index = new Map(records.map((record) => [record.id, record]));
  if (index.size !== records.length)
    throw new Error('Duplicate catalog identity');
  const record = index.get(recordId);
  if (!record || !catalogKinds.includes(record.kind as CatalogKind))
    throw new Error('Unknown catalog record');
  const requireParent = (id: string | null, kind: CatalogKind) => {
    const parent = id ? index.get(id) : undefined;
    if (
      !parent ||
      parent.kind !== kind ||
      parent.providerId !== record.providerId
    )
      throw new Error('Missing or cross-provider catalog parent');
    return parent;
  };
  const provider = requireParent(record.providerId, 'provider');
  if (
    provider.id !== provider.providerId ||
    (record.kind === 'provider' && record.id !== provider.id)
  )
    throw new Error('Invalid catalog provider identity');
  const lineage: InheritanceRecord[] = [record];
  if (record.kind === 'session') {
    const offering = requireParent(record.offeringId, 'offering');
    // Validate the offering's ownership even when the session uses a different venue.
    requireParent(offering.locationId, 'location');
    lineage.push(offering, requireParent(record.locationId, 'location'));
  } else if (record.kind === 'offering')
    lineage.push(requireParent(record.locationId, 'location'));
  if (record.kind !== 'provider') lineage.push(provider);
  return {
    recordId,
    version: record.version,
    policy: 'whole-field-null-fallback-v1' as const,
    lineage: lineage.map(reference),
    fields: supported[record.kind as CatalogKind].map((path) => {
      const fieldPath = (entry: InheritanceRecord) =>
        path === 'contact' && entry.kind !== 'provider'
          ? 'contact_override'
          : path;
      const stored = storedValue(record, fieldPath(record));
      for (const ancestor of lineage) {
        const effective = storedValue(ancestor, fieldPath(ancestor));
        if (
          effective.present &&
          effective.value !== null &&
          effective.value !== undefined
        ) {
          return {
            path,
            stored,
            effective,
            inherited: ancestor.id !== record.id,
            source: { ...reference(ancestor), fieldPath: fieldPath(ancestor) }
          };
        }
      }
      return {
        path,
        stored,
        effective: { present: false } as CatalogValue,
        inherited: false,
        source: null
      };
    })
  };
}
