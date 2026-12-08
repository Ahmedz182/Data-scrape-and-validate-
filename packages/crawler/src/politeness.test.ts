import { expect,it,vi } from 'vitest';
import { createPoliteTransport } from './politeness.js';
it('denies requests before network access', async () => {
  const transport = vi.fn(async () => new Response('ok'));
  const polite = createPoliteTransport(transport,async()=>({allows:()=>false}),1);
  await expect(polite('https://example.com/private',{})).rejects.toThrow('Robots');
  expect(transport).not.toHaveBeenCalled();
});
