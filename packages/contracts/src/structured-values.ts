import { z } from 'zod';
export const weekDays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/), day = z.enum(weekDays);
const attendance = z.strictObject({ kind: z.enum(['ALL', 'ANY', 'CHOOSE_ONE', 'CHOOSE_M']), m: z.number().int().min(1).nullable().optional() }).refine(a => a.kind !== 'CHOOSE_M' || typeof a.m === 'number', 'CHOOSE_M requires m');
export const timeslotsSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('WEEKLY'), slots: z.array(z.strictObject({ dayOfWeek: day, startTime: time, endTime: time, crossesMidnight:z.boolean().optional() })).min(1).max(100), attendance }),
    z.strictObject({ kind: z.literal('CONTINUOUS'), dropOffDay: day, dropOffTime: time, pickUpDay: day, pickUpTime: time })
]);
export const feesSchema = z.array(z.strictObject({ title: z.string().max(1000).nullable(), amount: z.number().finite().min(0).nullable(), minAmount:z.number().nonnegative().nullable(),maxAmount:z.number().nonnegative().nullable(), required: z.boolean().nullable(), is_inquire: z.boolean().nullable(), recurrence: z.enum(['ONE_TIME', 'WEEKLY', 'MONTHLY', 'ANNUAL', 'PER_SESSION', 'PER_CHILD']).nullable(), description: z.string().max(10000).nullable() }).partial()).max(100);
export const discountsSchema = z.array(z.strictObject({ type: z.enum(['SIBLINGS', 'MULTI_WEEK', 'MULTI_CLASS', 'FAMILY', 'EARLY_BIRD', 'MEMBER', 'OTHER']), title: z.string().max(1000).nullable(), amount: z.number().finite().min(0).nullable(), fraction: z.number().min(0).max(1).nullable(), description: z.string().max(10000).nullable(), other: z.string().max(1000).nullable() })).max(100);
const text = { type: ['string', 'null'], maxLength: 10000 }, number = { type: ['number', 'null'], minimum: 0 };
const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const array = (items: unknown) => ({ type: ['array', 'null'], maxItems: 100, items });
const dayJson = { type: 'string', enum: [...weekDays] }, timeJson = { type: 'string', pattern: '^(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d$' };
export const structuredFieldTemplates: Record<string, Record<string, unknown>> = {
    string_list: { title: 'Text list', ...array({ type: 'string', maxLength: 1000 }), uniqueItems: true },
    weekly_schedule: { title: 'Weekly schedule', ...obj({ kind: { type: 'string', enum: ['WEEKLY'] }, slots: { type: 'array', minItems: 1, maxItems: 100, items: obj({ dayOfWeek: dayJson, startTime: timeJson, endTime: timeJson }) }, attendance: obj({ kind: { type: 'string', enum: ['ALL', 'ANY', 'CHOOSE_ONE', 'CHOOSE_M'] }, m: { type: ['integer', 'null'], minimum: 1 } }) }), type: ['object', 'null'] },
    continuous_schedule: { title: 'Continuous schedule', ...obj({ kind: { type: 'string', enum: ['CONTINUOUS'] }, dropOffDay: dayJson, dropOffTime: timeJson, pickUpDay: dayJson, pickUpTime: timeJson }), type: ['object', 'null'] },
    fees: { title: 'Fees', ...array(obj({ title: text, amount: number, required: { type: ['boolean', 'null'] }, is_inquire: { type: ['boolean', 'null'] }, recurrence: { type: ['string', 'null'], enum: ['ONE_TIME', 'WEEKLY', 'MONTHLY', 'ANNUAL', 'PER_SESSION', 'PER_CHILD', null] }, description: text })) },
    discounts: { title: 'Discounts', ...array(obj({ type: { type: 'string', enum: ['SIBLINGS', 'MULTI_WEEK', 'MULTI_CLASS', 'FAMILY', 'EARLY_BIRD', 'MEMBER', 'OTHER'] }, title: text, amount: number, fraction: { type: ['number', 'null'], minimum: 0, maximum: 1 }, description: text, other: text })) }
};
export function validJsonFact(value: unknown) {
    let count = 0;
    const seen = new Set<object>();
    const visit = (v: unknown, depth: number): boolean => {
        if (++count > 2000 || depth > 8)
            return false;
        if (v === null || typeof v === 'boolean')
            return true;
        if (typeof v === 'number')
            return Number.isFinite(v);
        if (typeof v === 'string')
            return v.length <= 100000;
        if (typeof v !== 'object' || seen.has(v))
            return false;
        seen.add(v);
        if (Array.isArray(v))
            return v.length <= 100 && v.every(x => visit(x, depth + 1));
        const keys = Object.keys(v);
        return keys.length <= 30 && keys.every(k => !['__proto__', 'constructor', 'prototype'].includes(k) && visit((v as Record<string, unknown>)[k], depth + 1));
    };
    return visit(value, 0) && JSON.stringify(value).length <= 100000;
}
export function checkStructuredValue(path: string, value: unknown) {
    if (!validJsonFact(value))
        throw new Error('Structured value budget or key violation');
    if (path === 'timeslots')
        timeslotsSchema.parse(value);
    else if (path === 'pricing.fees')
        feesSchema.parse(value);
    else if (path === 'pricing.discounts')
        discountsSchema.parse(value);
    else if (path === 'tag_names' || path === 'subcategories')
        z.array(z.string().max(1000)).max(100).refine(a => new Set(a).size === a.length).parse(value);
    else
        throw new Error('Unsupported structured catalog destination');
}
