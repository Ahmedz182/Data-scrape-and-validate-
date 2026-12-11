import { expect, it } from 'vitest';
import {
  catalogValue,
  parseCatalogMapping,
  projectCatalogFields
} from './catalog-mapping.js';
const mapping = (fields: [string, string][], targetKind = 'offering') => ({
  version: 1,
  targetKind,
  fields: fields.map(([sourceField, targetPath]) => ({
    sourceField,
    targetPath
  }))
});
it('projects nested scalar leaves while preserving siblings, arrays and operator metadata', () => {
  const base = {
    name: 'Camp',
    pricing: { baseCost: 100, fees: [{ amount: 5 }], includes: 'Lunch' },
    editorial: { ourTake: 'Keep' },
    age_range: { maxMonths: 144 }
  };
  const result = projectCatalogFields(
    base,
    { cost: 75, min: 60 },
    mapping([
      ['cost', 'pricing.baseCost'],
      ['min', 'age_range.minMonths']
    ]),
    'offering'
  );
  expect(result.fields).toEqual({
    ...base,
    pricing: { ...base.pricing, baseCost: 75 },
    age_range: { minMonths: 60, maxMonths: 144 }
  });
  expect(base.pricing.baseCost).toBe(100);
  expect(result.changes).toHaveLength(2);
  expect(
    projectCatalogFields(
      result.fields,
      { cost: 75, min: 60 },
      result.mapping,
      'offering'
    ).changes
  ).toEqual([]);
});
it('distinguishes absent, null, false and empty, and handles legacy description', () => {
  const result = projectCatalogFields(
    { description: 'Legacy', accessibility: null },
    { overview: '', ada: false, email: null },
    mapping([
      ['overview', 'description.overview'],
      ['ada', 'accessibility.adaAccessible'],
      ['email', 'contact_override.email']
    ]),
    'offering'
  );
  expect(result.fields).toEqual({
    description: { overview: '' },
    accessibility: { adaAccessible: false },
    contact_override: { email: null }
  });
  expect(result.changes[0]?.before).toEqual({ present: true, value: 'Legacy' });
  expect(catalogValue(result.fields, 'contact_override.phone')).toEqual({
    present: false
  });
  expect(
    projectCatalogFields(
      { description: { overview: 'Old', extra: 'Keep' } },
      { overview: 'New' },
      mapping([['overview', 'description.overview']]),
      'offering'
    ).fields.description
  ).toEqual({ overview: 'New', extra: 'Keep' });
});
it('rejects unknown, protected, prototype, duplicate and mismatched source paths', () => {
  for (const path of [
    'on_hold',
    'msa',
    'editorial.ourTake',
    '_system.version',
    'source_identity',
    'pricing.__proto__.x',
    'location_id'
  ])
    expect(() => parseCatalogMapping(mapping([['value', path]]))).toThrow();
  expect(() =>
    parseCatalogMapping(mapping([['constructor', 'name']]))
  ).toThrow();
  expect(() =>
    parseCatalogMapping(
      mapping([
        ['a', 'name'],
        ['b', 'name']
      ])
    )
  ).toThrow();
  expect(() =>
    parseCatalogMapping(
      mapping([
        ['a', 'name'],
        ['a', 'theme_name']
      ])
    )
  ).toThrow();
  expect(() =>
    parseCatalogMapping(mapping([['a', 'pricing.baseCost']]), [
      { path: 'a', types: ['string'] }
    ])
  ).toThrow();
  expect(() =>
    parseCatalogMapping(mapping([['a', 'name']]), [
      { path: 'other', types: ['string'] }
    ])
  ).toThrow();
});
it('validates kind, numbers, dates, enums, ranges and existing parent structures', () => {
  for (const [path, value] of [
    ['pricing.baseCost', -1],
    ['pricing.unit', 'made_up'],
    ['age_range.minMonths', 1.5],
    ['name', null],
    ['booking_url', 'http://example.com']
  ])
    expect(() =>
      projectCatalogFields(
        {},
        { value },
        mapping([['value', String(path)]]),
        'offering'
      )
    ).toThrow();
  expect(() =>
    projectCatalogFields(
      { pricing: [] },
      { cost: 5 },
      mapping([['cost', 'pricing.baseCost']]),
      'offering'
    )
  ).toThrow();
  expect(() =>
    projectCatalogFields(
      { age_range: { maxMonths: 50 } },
      { min: 60 },
      mapping([['min', 'age_range.minMonths']]),
      'offering'
    )
  ).toThrow();
  expect(() =>
    projectCatalogFields(
      {},
      { name: 'Hi' },
      mapping([['name', 'name']]),
      'provider'
    )
  ).toThrow();
  for (const date of ['2026-02-30', '2026-13-01', 'not a date'])
    expect(() =>
      projectCatalogFields(
        {},
        { date },
        mapping([['date', 'start_date']], 'session'),
        'session'
      )
    ).toThrow();
  expect(() =>
    projectCatalogFields(
      { start_date: '2026-12-01' },
      { end: '2026-11-01' },
      mapping([['end', 'end_date']], 'session'),
      'session'
    )
  ).toThrow();
  expect(() =>
    projectCatalogFields(
      { is_perpetual: true },
      { date: '2026-12-01' },
      mapping([['date', 'start_date']], 'session'),
      'session'
    )
  ).toThrow();
});

it('maps structured schedules and fees while preserving siblings and rejecting malformed values',()=>{
 const schedule={kind:'WEEKLY',slots:[{dayOfWeek:'MONDAY',startTime:'09:00:00',endTime:'15:00:00'}],attendance:{kind:'ALL'}};
 const m=mapping([['schedule','timeslots'],['fees','pricing.fees']],'session');
 const projected=projectCatalogFields({pricing:{baseCost:100}},{schedule,fees:[{amount:10,required:true}]},m,'session');
 expect(projected.fields).toEqual({timeslots:schedule,pricing:{baseCost:100,fees:[{amount:10,required:true}]}});
 expect(()=>projectCatalogFields({}, {schedule:{...schedule,slots:[]},fees:[]},m,'session')).toThrow();
 expect(()=>projectCatalogFields({}, {schedule,fees:[{amount:-1}]},m,'session')).toThrow();
});
