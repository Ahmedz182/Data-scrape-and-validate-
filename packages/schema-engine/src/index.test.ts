import { describe, expect, it } from 'vitest';
import { compileSchema } from './index.js';

describe('JSON Schema validation', () => {
  it('validates required fields without inventing defaults', () => {
    const validate = compileSchema({
      type: 'object',
      properties: { price: { type: 'number' } },
      required: ['price']
    });
    expect(validate({ price: 20 }).valid).toBe(true);
    expect(validate({}).valid).toBe(false);
  });
  it('rejects malformed schemas', () => {
    expect(() => compileSchema({ type: 'invalid' })).toThrow();
  });
});
