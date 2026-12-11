import { expect, it } from 'vitest';
import {
  resolveCatalogValues,
  type InheritanceRecord
} from './catalog-effective.js';
function fixture(): InheritanceRecord[] {
  return [
    {
      id: 'p',
      kind: 'provider',
      providerId: 'p',
      locationId: null,
      offeringId: null,
      version: 1,
      fields: {
        name: 'Provider',
        contact: { email: 'provider@example.com', phone: '111' }
      }
    },
    {
      id: 'primary',
      kind: 'location',
      providerId: 'p',
      locationId: null,
      offeringId: null,
      version: 2,
      fields: {
        name: 'Primary',
        contact_override: { phone: 'primary' },
        accessibility: { adaAccessible: true }
      }
    },
    {
      id: 'venue',
      kind: 'location',
      providerId: 'p',
      locationId: null,
      offeringId: null,
      version: 3,
      fields: {
        name: 'Session venue',
        contact_override: { phone: 'venue' },
        accessibility: { adaAccessible: false }
      }
    },
    {
      id: 'offering',
      kind: 'offering',
      providerId: 'p',
      locationId: 'primary',
      offeringId: null,
      version: 4,
      fields: {
        name: 'Offering',
        contact_override: null,
        pricing: { baseCost: 25, fees: [] },
        duration_minutes: 0,
        tag_names: ['camp']
      }
    },
    {
      id: 'session',
      kind: 'session',
      providerId: 'p',
      locationId: 'venue',
      offeringId: 'offering',
      version: 5,
      fields: { name: 'Session', pricing: null, tag_names: [] }
    }
  ];
}
const field = (records: InheritanceRecord[], path: string, id = 'session') =>
  resolveCatalogValues(records, id).fields.find((f) => f.path === path)!;
it('resolves session → offering → session venue → provider and reports exact catalog origins', () => {
  const records = fixture();
  expect(
    resolveCatalogValues(records, 'session').lineage.map((r) => r.recordId)
  ).toEqual(['session', 'offering', 'venue', 'p']);
  expect(field(records, 'contact')).toMatchObject({
    stored: { present: false },
    effective: { present: true, value: { phone: 'venue' } },
    inherited: true,
    source: { recordId: 'venue', version: 3, fieldPath: 'contact_override' }
  });
  expect(field(records, 'pricing')).toMatchObject({
    stored: { present: true, value: null },
    effective: { present: true, value: { baseCost: 25, fees: [] } },
    source: { recordId: 'offering' }
  });
  expect(field(records, 'accessibility').effective.value).toEqual({
    adaAccessible: false
  });
  expect(field(records, 'contact', 'offering').source?.recordId).toBe(
    'primary'
  );
  records[2]!.fields.contact_override = null;
  expect(field(records, 'contact').source).toMatchObject({
    recordId: 'p',
    fieldPath: 'contact'
  });
});
it('preserves explicit false, zero, empty text, empty lists and empty objects as overrides', () => {
  const records = fixture();
  Object.assign(records[4]!.fields, {
    duration_minutes: 0,
    level_as_described: '',
    tag_names: [],
    accessibility: {},
    pricing: { baseCost: 0, includes: false }
  });
  for (const [path, value] of Object.entries({
    duration_minutes: 0,
    level_as_described: '',
    tag_names: [],
    accessibility: {},
    pricing: { baseCost: 0, includes: false }
  })) {
    expect(field(records, path)).toMatchObject({
      effective: { present: true, value },
      inherited: false,
      source: { recordId: 'session' }
    });
  }
  expect(field(records, 'duration_minutes', 'offering').effective.value).toBe(
    0
  );
});
it('inherits whole JSON columns without merging nested nulls or arrays', () => {
  const records = fixture();
  records[4]!.fields.pricing = { baseCost: null };
  records[4]!.fields.contact_override = { email: null };
  expect(field(records, 'pricing').effective.value).toEqual({ baseCost: null });
  expect(field(records, 'contact').effective.value).toEqual({ email: null });
  expect(field(records, 'tag_names').effective.value).toEqual([]);
});
it('distinguishes locally absent and null values from a chain with no published value', () => {
  const records = fixture();
  records[4]!.fields.grades = null;
  expect(field(records, 'grades')).toMatchObject({
    stored: { present: true, value: null },
    effective: { present: false },
    source: null
  });
  expect(field(records, 'age_range')).toMatchObject({
    stored: { present: false },
    effective: { present: false },
    source: null
  });
});
it('is read-only and returns detached copies; only explicitly supported fields inherit', () => {
  const records = fixture(),
    original = structuredClone(records);
  records[3]!.fields.editorial = { ourTake: 'Private' };
  records[3]!.fields.source_identity = 'source';
  const before = structuredClone(records);
  const result = resolveCatalogValues(records, 'session');
  (
    result.fields.find((f) => f.path === 'pricing')!.effective.value as Record<
      string,
      unknown
    >
  ).baseCost = 999;
  expect(records).toEqual(before);
  expect(
    result.fields.some((f) =>
      [
        'name',
        'editorial',
        'source_identity',
        'on_hold',
        'msa',
        'description'
      ].includes(f.path)
    )
  ).toBe(false);
  expect(
    resolveCatalogValues(original, 'p').lineage.map((r) => r.recordId)
  ).toEqual(['p']);
  expect(
    resolveCatalogValues(original, 'primary').lineage.map((r) => r.recordId)
  ).toEqual(['primary', 'p']);
});
it('fails closed for unknown records, duplicate IDs and incomplete or cross-provider ancestry', () => {
  expect(() => resolveCatalogValues(fixture(), 'missing')).toThrow('Unknown');
  const duplicate = fixture();
  duplicate.push(duplicate[0]!);
  expect(() => resolveCatalogValues(duplicate, 'session')).toThrow('Duplicate');
  for (const id of ['p', 'venue', 'offering', 'primary']) {
    const records = fixture().filter((r) => r.id !== id);
    expect(() => resolveCatalogValues(records, 'session')).toThrow('parent');
  }
  for (const id of ['venue', 'offering', 'primary']) {
    const records = fixture();
    records.find((r) => r.id === id)!.providerId = 'other';
    expect(() => resolveCatalogValues(records, 'session')).toThrow(
      'cross-provider'
    );
  }
  const wrongKind = fixture();
  wrongKind[2]!.kind = 'offering';
  expect(() => resolveCatalogValues(wrongKind, 'session')).toThrow('parent');
  const badRoot = fixture();
  badRoot[0]!.providerId = 'other';
  expect(() => resolveCatalogValues(badRoot, 'session')).toThrow();
});
