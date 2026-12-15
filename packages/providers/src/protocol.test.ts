import { expect, it } from 'vitest';
import { outputSchemaFor, parseFactResponse } from './protocol.js';
import { compileSchema } from '../../schema-engine/src/index.js';
it('includes closed structured values in provider output while preserving the fact envelope', () => {
    const schema = outputSchemaFor({ recordKey: 'camp', schema: { type: 'object', properties: { schedule: { type: 'object', properties: { days: { type: 'array', maxItems: 7, items: { type: 'string' } } }, additionalProperties: false } } }, sources: [], rules: [] });
    const validate = compileSchema(schema);
    const response = { facts: [{ recordKey: 'camp', fieldPath: 'schedule', value: { days: ['MONDAY'] }, status: 'observed', evidence: [], confidence: null }] };
    expect(validate(response).valid).toBe(true);
    expect(validate({ ...response, facts: [{ ...response.facts[0], value: { days: ['MONDAY'], extra: true } }] }).valid).toBe(false);
    expect(parseFactResponse(JSON.stringify(response))).toEqual([expect.objectContaining({ value: { days: ['MONDAY'] } })]);
});
