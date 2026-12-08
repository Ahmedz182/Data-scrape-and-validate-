import { expect,it,vi } from 'vitest';
import { parseRobots,createManagedTransport } from './robots.js';
it('honors longest match and allow ties',()=>{
  const rules=parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/public\nDisallow: /*.pdf$');
  expect(rules.allows('https://example.com/private')).toBe(false);
  expect(rules.allows('https://example.com/private/public')).toBe(true);
  expect(rules.allows('https://example.com/a.pdf')).toBe(false);
});
it('retrieves robots once and blocks denied requests',async()=>{
  const transport=vi.fn(async()=>new Response('User-agent: *\nDisallow: /private'));
  const managed=createManagedTransport(transport,1);
  await expect(managed('https://example.com/private',{})).rejects.toThrow('Robots');
  await expect(managed('https://example.com/private/a',{})).rejects.toThrow('Robots');
  expect(transport).toHaveBeenCalledTimes(1);
});
