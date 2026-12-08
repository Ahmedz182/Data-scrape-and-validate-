import { describe, expect, it } from 'vitest';
import { resolveConfiguration } from './resolver.js';
describe('configuration resolution', () => {
  const policies = { price: { mode: 'replace', overridable: true } } as const;
  it('requires review for parallel conflicts', () => {
    expect(resolveConfiguration([{ scope: 'location', values: { price: 10 } }, { scope: 'offering', values: { price: 20 } }], policies).ready).toBe(false);
  });
  it('resolves parallel conflicts at the association scope', () => {
    const result = resolveConfiguration([{ scope: 'location', values: { price: 10 } }, { scope: 'offering', values: { price: 20 } }, { scope: 'offeringLocation', values: { price: 15 } }], policies);
    expect(result.ready).toBe(true);
    expect(result.values.price).toBe(15);
  });
  it('keeps stricter numeric limits', () => {
    expect(resolveConfiguration([{ scope: 'platform', values: { limit: 10 } }, { scope: 'provider', values: { limit: 20 } }], { limit: { mode: 'restrict', overridable: true } }).values.limit).toBe(10);
  });
});
