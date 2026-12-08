import { expect, it, vi } from 'vitest';
import { fetchPage } from './http.js';
const policy = { allowedOrigins: ['https://example.com'], timeoutMs: 1000, maxBytes: 8, maxRedirects: 2 };
it('rejects out-of-scope redirects before transport', async () => {
  const transport = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://other.example' } }));
  await expect(fetchPage('https://example.com', policy, transport)).rejects.toThrow('Outside crawl scope');
  expect(transport).toHaveBeenCalledTimes(1);
});
it('hashes bounded responses and rejects oversized bodies', async () => {
  const result = await fetchPage('https://example.com', policy, async () => new Response('abc'));
  expect(result.notModified).toBe(false);
  if (!result.notModified) expect(result.hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  await expect(fetchPage('https://example.com', policy, async () => new Response('123456789'))).rejects.toThrow();
});
it('passes conditional validators and handles 304', async () => {
  const result = await fetchPage('https://example.com', policy, async (_, init) => {
    expect(new Headers(init.headers).get('if-none-match')).toBe('"v1"');
    return new Response(null, { status: 304 });
  }, { etag: '"v1"' });
  expect(result.notModified).toBe(true);
});
