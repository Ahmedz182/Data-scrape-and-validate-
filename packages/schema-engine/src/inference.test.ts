import { describe, expect, it } from 'vitest';
import { inferSchema } from './inference.js';

describe('sample inference', () => {
  it('does not infer required fields from one sample', () => {
    expect(inferSchema({ name: 'Example', price: 10 })).toEqual({ type: 'object', properties: { name: { type: 'string' }, price: { type: 'number' } } });
  });
  it('supports heterogeneous arrays', () => {
    expect(inferSchema([1, 'a', 2])).toEqual({ type: 'array', items: { anyOf: [{ type: 'number' }, { type: 'string' }] } });
  });
  it('does not guess empty array item types', () => {
    expect(inferSchema([])).toEqual({ type: 'array', items: {} });
  });
});
