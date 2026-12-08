import { expect, it } from 'vitest';
import { selectRules } from './index.js';
const rule = { id: 'r1', fieldPath: 'price', instruction: 'Find published price', mandatory: true, allowInference: false };
it('preserves mandatory investigation without allowing inference', () => {
  expect(selectRules([rule], ['price'])).toEqual([rule]);
});
it('rejects unknown fields and duplicate IDs', () => {
  expect(() => selectRules([rule], [])).toThrow();
  expect(() => selectRules([rule, rule], ['price'])).toThrow();
});
