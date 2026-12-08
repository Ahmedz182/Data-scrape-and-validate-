import { expect, it } from 'vitest';
import { isPublicAddress, guardedTransport } from './network.js';
it('blocks private, special-use and IPv6 destinations', () => {
  for (const address of ['127.0.0.1','10.0.0.1','169.254.169.254','100.64.0.1','192.168.1.1','::1','::ffff:127.0.0.1','224.0.0.1']) expect(isPublicAddress(address)).toBe(false);
  expect(isPublicAddress('8.8.8.8')).toBe(true);
});
it('rejects unsupported protocols and private literal destinations', async () => {
  const init: RequestInit = { method: 'GET', redirect: 'manual' };
  await expect(guardedTransport('http://example.com',init)).rejects.toThrow();
  await expect(guardedTransport('https://127.0.0.1',init)).rejects.toThrow('Non-public destination');
});
