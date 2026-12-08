import { expect, it } from 'vitest';
import { buildContext } from './index.js';
it('preserves provenance and reports omitted entries', () => {
  const first = { id: 'a', text: 'abc', source: 'workspace' };
  expect(buildContext([first, { id: 'b', text: 'def', source: 'provider' }], 3)).toEqual({ included: [first], omitted: ['b'], used: 3 });
});
it('rejects invalid budgets', () => {
  expect(() => buildContext([], -1)).toThrow();
});
