import { expect, it } from 'vitest';
import { checkStructuredValue, validJsonFact, structuredFieldTemplates } from './structured-values.js';
import { compileSchema, buildExtractionFields } from '../../schema-engine/src/index.js';
const weekly = { kind: 'WEEKLY', slots: [{ dayOfWeek: 'MONDAY', startTime: '09:00:00', endTime: '15:00:00' }], attendance: { kind: 'CHOOSE_M', m: 2 } };
it('validates weekly and continuous schedules without inventing dates or accepting malformed times', () => {
    expect(() => checkStructuredValue('timeslots', weekly)).not.toThrow();
    expect(() => checkStructuredValue('timeslots', { ...weekly, attendance: { kind: 'CHOOSE_M' } })).toThrow();
    expect(() => checkStructuredValue('timeslots', { ...weekly, slots: [{ ...weekly.slots[0], startTime: '25:00:00' }] })).toThrow();
    expect(() => checkStructuredValue('timeslots', { kind: 'CONTINUOUS', dropOffDay: 'MONDAY', dropOffTime: '09:00:00', pickUpDay: 'FRIDAY', pickUpTime: '15:00:00' })).not.toThrow();
});
it('rejects hostile, cyclic and oversized structured facts', () => {
    const cycle: any = {};
    cycle.self = cycle;
    for (const value of [cycle, Array(101).fill('x'), JSON.parse('{"__proto__":{}}'), { value: Infinity }])
        expect(validJsonFact(value)).toBe(false);
    expect(validJsonFact({ slots: [{ name: 'Camp', cost: 0 }] })).toBe(true);
});
it('keeps extraction fields at their root and requires bounded closed structures', () => {
    const schema = { type: 'object', properties: { schedule: structuredFieldTemplates.weekly_schedule, tags: structuredFieldTemplates.string_list }, additionalProperties: false };
    expect(buildExtractionFields(schema).map(f => f.path)).toEqual(['schedule', 'tags']);
    expect(compileSchema(structuredFieldTemplates.weekly_schedule)(weekly).valid).toBe(true);
    expect(() => buildExtractionFields({ type: 'object', properties: { items: { type: 'array', items: { type: 'string' } } } })).toThrow('maxItems');
    expect(() => buildExtractionFields({ type: 'object', properties: { details: { type: 'object', properties: { name: { type: 'string' } } } } })).toThrow('closed');
});
