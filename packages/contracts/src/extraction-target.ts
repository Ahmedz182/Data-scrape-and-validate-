import { z } from 'zod';
import { catalogKinds } from './catalog-mapping.js';
import type { InheritanceRecord } from './catalog-effective.js';
const reference = z.strictObject({
  id: z.uuid(),
  kind: z.enum(catalogKinds),
  name: z.string().trim().min(1).max(255),
  catalogVersion: z.number().int().min(1)
});
export const extractionTargetSchema = z.strictObject({
  version: z.literal(1),
  record: reference,
  provider: reference.extend({ kind: z.literal('provider') }),
  location: reference.extend({ kind: z.literal('location') }).optional(),
  offering: reference.extend({ kind: z.literal('offering') }).optional()
});
export type ExtractionTarget = z.infer<typeof extractionTargetSchema>;
export function parseExtractionTarget(
  input: unknown,
  providerId?: string,
  recordKey?: string
) {
  const target = extractionTargetSchema.parse(input),
    kind = target.record.kind;
  if (
    (providerId !== undefined && target.provider.id !== providerId) ||
    (recordKey !== undefined && target.record.id !== recordKey)
  )
    throw new Error('Extraction target identity mismatch');
  if (
    (kind === 'provider' &&
      (target.record.id !== target.provider.id ||
        target.location ||
        target.offering)) ||
    (kind !== 'provider' && target.record.id === target.provider.id) ||
    (kind === 'location' && (target.location || target.offering)) ||
    (kind === 'offering' && (!target.location || target.offering)) ||
    (kind === 'session' && (!target.location || !target.offering))
  )
    throw new Error('Invalid extraction target hierarchy');
  if (
    kind === 'provider' &&
    (target.record.name !== target.provider.name ||
      target.record.catalogVersion !== target.provider.catalogVersion)
  )
    throw new Error('Inconsistent provider target');
  if (kind !== 'provider') {
    const ids = [
      target.record.id,
      target.provider.id,
      target.location?.id,
      target.offering?.id
    ].filter(Boolean);
    if (new Set(ids).size !== ids.length)
      throw new Error('Duplicate extraction target identity');
  }
  return target;
}
/** Minimal operator-owned catalog labels; these identify a target and are never source evidence. */
export function buildExtractionTarget(
  records: readonly InheritanceRecord[],
  recordId: string
): ExtractionTarget {
  const index = new Map(records.map((r) => [r.id, r]));
  if (index.size !== records.length)
    throw new Error('Duplicate target identity');
  const record = index.get(recordId);
  if (!record) throw new Error('Unknown extraction target');
  const parent = (id: string | null, kind: string) => {
    const entry = id ? index.get(id) : undefined;
    if (!entry || entry.kind !== kind || entry.providerId !== record.providerId)
      throw new Error('Missing or cross-provider extraction target parent');
    return entry;
  };
  const provider = parent(record.providerId, 'provider');
  if (provider.id !== provider.providerId)
    throw new Error('Invalid target provider');
  const ref = (entry: InheritanceRecord) => ({
    id: entry.id,
    kind: entry.kind,
    name: entry.fields.name,
    catalogVersion: entry.version
  });
  const location = ['offering', 'session'].includes(record.kind)
    ? parent(record.locationId, 'location')
    : undefined;
  const offering =
    record.kind === 'session'
      ? parent(record.offeringId, 'offering')
      : undefined;
  if (offering) parent(offering.locationId, 'location');
  return parseExtractionTarget(
    {
      version: 1,
      record: ref(record),
      provider: ref(provider),
      ...(location ? { location: ref(location) } : {}),
      ...(offering ? { offering: ref(offering) } : {})
    },
    record.providerId,
    record.id
  );
}
