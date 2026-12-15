import { expect, it, vi } from 'vitest';
import {
  parseRobots,
  createManagedTransport,
  createRobotsResolver
} from './robots.js';
it('honors longest match and allow ties', () => {
  const rules = parseRobots(
    'User-agent: *\nDisallow: /private\nAllow: /private/public\nDisallow: /*.pdf$'
  );
  expect(rules.allows('https://example.com/private')).toBe(false);
  expect(rules.allows('https://example.com/private/public')).toBe(true);
  expect(rules.allows('https://example.com/a.pdf')).toBe(false);
});
it('retrieves robots once and blocks denied requests', async () => {
  const transport = vi.fn(
    async () => new Response('User-agent: *\nDisallow: /private')
  );
  const managed = createManagedTransport(transport, 1);
  await expect(managed('https://example.com/private', {})).rejects.toThrow(
    'Robots'
  );
  await expect(managed('https://example.com/private/a', {})).rejects.toThrow(
    'Robots'
  );
  expect(transport).toHaveBeenCalledTimes(1);
});

it('follows canonical robots redirects only within explicitly declared website origins and applies the resulting rules', async () => {
  const requests: string[] = [];
  const managed = createManagedTransport(
    async (url) => {
      requests.push(url);
      if (url === 'https://www.example.com/robots.txt')
        return new Response(null, {
          status: 308,
          headers: { location: 'https://example.com/robots.txt' }
        });
      if (url === 'https://example.com/robots.txt')
        return new Response('User-agent: *\nDisallow: /private\nAllow: /');
      return new Response('Public page');
    },
    1,
    {
      allowedRedirectOrigins: ['https://www.example.com', 'https://example.com']
    }
  );
  await expect(managed('https://www.example.com/private', {})).rejects.toThrow(
    'Robots'
  );
  expect(requests).toEqual([
    'https://www.example.com/robots.txt',
    'https://example.com/robots.txt'
  ]);
  expect((await managed('https://www.example.com/public', {})).status).toBe(
    200
  );
  expect(requests).toHaveLength(3);
});
it('follows relative robots redirects but refuses undeclared origins, credentials and HTTPS downgrades before making a request', async () => {
  for (const destination of [
    'https://elsewhere.example/robots.txt',
    'https://127.0.0.1/robots.txt',
    'https://user:secret@example.com/robots.txt',
    'http://example.com/robots.txt'
  ]) {
    const raw = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: destination } })
    );
    const resolve = createRobotsResolver(raw);
    expect(
      (await resolve('https://example.com')).allows('https://example.com/')
    ).toBe(false);
    expect(raw).toHaveBeenCalledTimes(1);
  }
  const raw = vi.fn(async (url) =>
    url.endsWith('/robots.txt')
      ? new Response(null, {
          status: 301,
          headers: { location: '/policies/robots.txt?v=2' }
        })
      : new Response('User-agent: *\nDisallow: /hidden')
  );
  const rules = await createRobotsResolver(raw)('https://example.com');
  expect(rules.allows('https://example.com/hidden')).toBe(false);
  expect(rules.allows('https://example.com/public')).toBe(true);
  expect(raw).toHaveBeenCalledTimes(2);
});
it('fails closed on robots redirect loops, excess hops and unreadable responses', async () => {
  const loop = vi.fn(
    async () =>
      new Response(null, { status: 308, headers: { location: '/robots.txt' } })
  );
  expect(
    (await createRobotsResolver(loop)('https://example.com')).allows(
      'https://example.com'
    )
  ).toBe(false);
  expect(loop).toHaveBeenCalledTimes(1);
  let hops = 0;
  const chain = vi.fn(
    async () =>
      new Response(null, {
        status: 302,
        headers: { location: '/next-' + ++hops }
      })
  );
  expect(
    (await createRobotsResolver(chain)('https://example.com')).allows(
      'https://example.com'
    )
  ).toBe(false);
  expect(chain).toHaveBeenCalledTimes(4);
  for (const status of [401, 403, 429, 500])
    expect(
      (
        await createRobotsResolver(async () => new Response(null, { status }))(
          'https://example.com'
        )
      ).allows('https://example.com')
    ).toBe(false);
});
