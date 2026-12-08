import { expect,it } from 'vitest';
import { parseHtml } from './html.js';
it('extracts text and scoped links without scripts', () => {
  const result = parseHtml('<title>Camp</title><body><script>secret()</script><a href="/camp">Camp</a><a href="https://other.example">Other</a></body>','https://example.com',['https://example.com']);
  expect(result.title).toBe('Camp');
  expect(result.text).not.toContain('secret');
  expect(result.accepted).toEqual(['https://example.com/camp']);
  expect(result.rejected).toEqual(['https://other.example']);
});
