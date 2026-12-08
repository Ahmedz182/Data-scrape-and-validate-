import { expect, it } from 'vitest';
import { canonicalizeUrl, collectUrls } from './index.js';
it('normalizes fragments and default ports without changing query semantics', () => {
  expect(canonicalizeUrl('HTTPS://Example.com:443/a?b=2&a=1#top')).toBe('https://example.com/a?b=2&a=1');
});
it('deduplicates relative links and rejects external origins and credentials', () => {
  expect(collectUrls(['/a#one','/a#two','https://other.example/a','https://user@example.com/a','javascript:void(0)'], 'https://example.com', ['https://example.com'])).toEqual({
    accepted: ['https://example.com/a'],
    rejected: ['https://other.example/a','https://user@example.com/a','javascript:void(0)']
  });
});
