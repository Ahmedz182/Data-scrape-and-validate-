import { z } from 'zod';
import { checkStructuredValue } from './structured-values.js';
export const catalogKinds = [
  'provider',
  'location',
  'offering',
  'session'
] as const;
export type CatalogKind = (typeof catalogKinds)[number];
export interface CatalogTarget {
  path: string;
  label: string;
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  nullable: boolean;
  minimum?: number;
  maximum?: number;
  values?: readonly string[];
  format?: 'https' | 'date';
}
const safeName = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
  !['__proto__', 'prototype', 'constructor'].includes(name);
const field = z
  .string()
  .min(1)
  .max(100)
  .refine(safeName, 'Safe scalar source field required');
export const catalogMappingSchema = z.strictObject({
  version: z.literal(1),
  targetKind: z.enum(catalogKinds),
  fields: z
    .array(
      z.strictObject({
        sourceField: field,
        targetPath: z.string().min(1).max(150)
      })
    )
    .min(1)
    .max(100)
});
export type CatalogMapping = z.infer<typeof catalogMappingSchema>;
const target = (
  path: string,
  label: string,
  type: CatalogTarget['type'] = 'string',
  extra: Partial<CatalogTarget> = {}
): CatalogTarget => ({ path, label, type, nullable: true, ...extra });
const structured = [target('tag_names','Tags','array'),target('subcategories','Subcategories','array'),target('pricing.fees','Fees','array'),target('pricing.discounts','Discounts','array')];
const name = target('name', 'Name', 'string', { nullable: false });
const contact = (root: string) => [
  target(root + '.email', 'Contact · Email'),
  target(root + '.phone', 'Contact · Phone')
];
const access = [
  target(
    'accessibility.adaAccessible',
    'Accessibility · ADA accessible',
    'boolean'
  ),
  target(
    'accessibility.adaAccessibleDescription',
    'Accessibility · Description'
  )
];
const levels = [
  target('level_as_described', 'Level · Published description'),
  target('level_normalized', 'Level · Normalized', 'string', {
    values: ['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'ALL_LEVELS']
  })
];
const age = [
  target('age_range.minMonths', 'Age · Minimum months', 'integer', {
    minimum: 0
  }),
  target('age_range.maxMonths', 'Age · Maximum months', 'integer', {
    minimum: 0
  })
];
const price = [
  target('pricing.baseCost', 'Price · Base cost (dollars)', 'number', {
    minimum: 0
  }),
  target('pricing.unit', 'Price · Unit', 'string', {
    values: [
      'NONE',
      'PER_DAY',
      'PER_WEEK',
      'PER_SESSION',
      'PER_SEMESTER',
      'PER_LESSON',
      'PER_CLASS',
      'PER_MONTH',
      'PER_CHILD',
      'PER_EVENT',
      'PER_RENTAL',
      'PER_PACKAGE',
      'PER_PARTY',
      'PER_SEASON',
      'PER_HOUR',
      'PER_YEAR'
    ]
  }),
  target('pricing.includes', 'Price · Includes'),
  target(
    'pricing.registrationDeposit',
    'Price · Registration deposit (dollars)',
    'number',
    { minimum: 0 }
  ),
  target(
    'pricing.registrationDepositDescription',
    'Price · Deposit description'
  )
];
const attendance = [
  target('duration_minutes', 'Duration · Minutes', 'integer', { minimum: 0 }),
  target('class_size_max', 'Class size · Maximum', 'integer', { minimum: 0 }),
  target('grades.min', 'Grades · Minimum'),
  target('grades.max', 'Grades · Maximum')
];
const links = [
  'offering_url',
  'program_url',
  'booking_url',
  'policies_url'
].map((path) =>
  target(path, path.replaceAll('_', ' '), 'string', { format: 'https' })
);
export const catalogMappingTargets: Record<
  CatalogKind,
  readonly CatalogTarget[]
> = {
  provider: [
    name,
    target('website_url', 'Website', 'string', {
      nullable: false,
      format: 'https'
    }),
    target('description', 'Description'),
    target('logo_url', 'Logo URL', 'string', { format: 'https' }),
    ...contact('contact'),
    target('platform', 'Booking platform', 'string', {
      values: [
        'ICLASSPRO',
        'SAWYER',
        'JACKRABBIT',
        'STANDARD_CMS',
        'CUSTOM',
        'UNKNOWN'
      ]
    }),
    target('platform_slug', 'Booking platform · Public business slug'),
    target('parent_company_name', 'Parent company · Name'),
    target('parent_company_url', 'Parent company · Website', 'string', {
      format: 'https'
    })
  ],
  location: [
    name,
    target('type', 'Location type', 'string', {
      values: ['PRIMARY', 'SECONDARY', 'DROP_OFF', 'PARKING']
    }),
    target('kind.kind', 'Venue kind', 'string', {
      values: ['PHYSICAL', 'MOBILE']
    }),
    ...['line1', 'line2', 'city', 'state', 'zip'].map((part) =>
      target('kind.address.' + part, 'Address · ' + part)
    ),
    ...contact('contact_override'),
    ...access,
    target('notes', 'Location notes')
  ],
  offering: [
    ...structured,
    name,
    target('activity', 'Activity', 'string', {
      nullable: false,
      values: ['sports', 'classes', 'parties', 'camps', 'photographers']
    }),
    target('theme_name', 'Theme · Name'),
    target('theme_description', 'Theme · Description'),
    target('description.overview', 'Description · Overview'),
    ...price,
    ...age,
    ...attendance,
    ...levels,
    ...contact('contact_override'),
    ...access,
    ...links,
    target('required_equipment', 'Required equipment'),
    target('prerequisites', 'Prerequisites'),
    target('prerequisites_requirements', 'Prerequisite requirements'),
    target('registration.type', 'Registration · Type', 'string', {
      values: ['fixed', 'rolling', 'open']
    }),
    target('registration.details', 'Registration · Details')
  ],
  session: [
    ...structured.filter(t=>t.path!=='subcategories'),target('timeslots','Session schedule','object'),
    name,
    target('description', 'Description'),
    target('is_perpetual', 'Ongoing session', 'boolean'),
    target('start_date', 'Start date', 'string', { format: 'date' }),
    target('end_date', 'End date', 'string', { format: 'date' }),
    target('instructor', 'Instructor'),
    ...price,
    ...age,
    ...attendance,
    ...levels,
    ...access,
    target('availability.status', 'Availability · Status', 'string', {
      values: ['AVAILABLE', 'SOLD_OUT', 'WAITLIST_ONLY', 'OPEN', 'FULL']
    }),
    target('availability.count', 'Availability · Count', 'integer', {
      minimum: 0
    })
  ]
};
export function parseCatalogMapping(
  input: unknown,
  fields?: readonly { path: string; types?: readonly string[] }[]
) {
  const mapping = catalogMappingSchema.parse(input),
    sources = new Set<string>(),
    targets = new Set<string>();
  for (const pair of mapping.fields) {
    const spec = catalogMappingTargets[mapping.targetKind].find(
      (t) => t.path === pair.targetPath
    );
    if (
      !spec ||
      pair.targetPath.split('.').some((part) => !safeName(part)) ||
      sources.has(pair.sourceField) ||
      targets.has(pair.targetPath)
    )
      throw new Error('Unknown, protected or duplicate catalog mapping');
    sources.add(pair.sourceField);
    targets.add(pair.targetPath);
    if (fields) {
      const source = fields.find((f) => f.path === pair.sourceField);
      if (!source)
        throw new Error('Mapping source is not a declared extraction field');
      if (
        source.types?.some(
          (type) =>
            type !== 'null' &&
            type !== spec.type &&
            !(type === 'integer' && spec.type === 'number')
        )
      )
        throw new Error('Mapping source and catalog value types differ');
    }
  }
  return mapping;
}
export interface CatalogValue {
  present: boolean;
  value?: unknown;
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
export function catalogValue(
  fields: Record<string, unknown>,
  path: string
): CatalogValue {
  const parts = path.split('.');
  if (parts.some((p) => !safeName(p))) throw new Error('Unsafe catalog path');
  let value: unknown = fields;
  for (let i = 0; i < parts.length; i++) {
    // The supplied model documents this legacy offering description representation.
    if (
      i === 1 &&
      parts[0] === 'description' &&
      parts[1] === 'overview' &&
      typeof value === 'string'
    )
      return { present: true, value };
    if (!object(value) || !Object.hasOwn(value, parts[i]!))
      return { present: false };
    value = value[parts[i]!];
  }
  return { present: true, value };
}
function checkValue(value: unknown, spec: CatalogTarget) {
  if (value === null) {
    if (!spec.nullable)
      throw new Error('Required catalog value cannot be null');
    return;
  }
  if (spec.type === 'array' || spec.type === 'object') { checkStructuredValue(spec.path,value); return; }
  if (spec.type === 'string') {
    if (typeof value !== 'string' || value.length > 100000)
      throw new Error('Invalid catalog text');
    if (spec.path === 'name' && (!value.trim() || value.length > 255))
      throw new Error('Invalid catalog name');
    if (spec.values && !spec.values.includes(value))
      throw new Error('Invalid catalog enum');
    if (spec.format === 'https') {
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        throw new Error('Invalid catalog URL');
      }
      if (url.protocol !== 'https:' || url.username || url.password)
        throw new Error('Credential-free HTTPS catalog URL required');
    }
    if (
      spec.format === 'date' &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value)
    )
      throw new Error('Invalid catalog date');
  } else if (spec.type === 'boolean') {
    if (typeof value !== 'boolean') throw new Error('Invalid catalog boolean');
  } else if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (spec.type === 'integer' && !Number.isSafeInteger(value)) ||
    (spec.minimum !== undefined && value < spec.minimum) ||
    (spec.maximum !== undefined && value > spec.maximum)
  )
    throw new Error('Invalid catalog number');
}
export interface CatalogChange {
  sourceField: string;
  targetPath: string;
  before: CatalogValue;
  after: CatalogValue;
}
export function projectCatalogFields(
  base: Record<string, unknown>,
  data: Record<string, unknown>,
  input: unknown,
  kind: CatalogKind
) {
  const mapping = parseCatalogMapping(input);
  if (mapping.targetKind !== kind)
    throw new Error('Catalog mapping record type mismatch');
  const fields = structuredClone(base),
    changes: CatalogChange[] = [];
  for (const pair of mapping.fields) {
    if (!Object.hasOwn(data, pair.sourceField)) continue;
    const spec = catalogMappingTargets[kind].find(
      (t) => t.path === pair.targetPath
    )!;
    const value = data[pair.sourceField];
    checkValue(value, spec);
    const before = catalogValue(fields, pair.targetPath),
      parts = pair.targetPath.split('.');
    let parent = fields;
    for (const part of parts.slice(0, -1)) {
      const old = Object.hasOwn(parent, part) ? parent[part] : undefined;
      if (old === undefined || old === null) parent[part] = {};
      else if (
        kind === 'offering' &&
        part === 'description' &&
        typeof old === 'string'
      )
        parent[part] = { overview: old };
      else if (!object(old))
        throw new Error('Existing catalog structure conflicts with mapping');
      parent = parent[part] as Record<string, unknown>;
    }
    parent[parts.at(-1)!] = value;
    if (
      !before.present ||
      JSON.stringify(before.value) !== JSON.stringify(value)
    )
      changes.push({
        sourceField: pair.sourceField,
        targetPath: pair.targetPath,
        before,
        after: { present: true, value }
      });
  }
  const minimum = catalogValue(fields, 'age_range.minMonths').value,
    maximum = catalogValue(fields, 'age_range.maxMonths').value;
  if (
    typeof minimum === 'number' &&
    typeof maximum === 'number' &&
    minimum > maximum
  )
    throw new Error('Minimum age exceeds maximum age');
  if (kind === 'session') {
    if (
      fields.is_perpetual === true &&
      (fields.start_date != null || fields.end_date != null)
    )
      throw new Error('Ongoing sessions cannot have fixed dates');
    if (
      typeof fields.start_date === 'string' &&
      typeof fields.end_date === 'string' &&
      fields.end_date < fields.start_date
    )
      throw new Error('Session end precedes start');
  }
  return { fields, changes, mapping };
}
