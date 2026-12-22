import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';

export const page = (events: { name: string; price: number }[]) => '<html><script type="application/ld+json">' + JSON.stringify({ '@graph': [
  { '@type': 'Place', '@id': '#venue', name: 'Orchard studio' },
  { '@type': 'Course', '@id': '#camp', name: 'Drawing camp', location: { '@id': '#venue' }, typicalAgeRange: '6-9', offers: { url: '/register', price: 125, priceCurrency: 'USD' } },
  ...events.map((e) => ({ '@type': 'Event', name: e.name, isPartOf: { '@id': '#camp' }, startDate: '2099-06-22T09:00:00', endDate: '2099-06-22T12:00:00', offers: { price: e.price, priceCurrency: 'USD' } }))
] }) + '</script></html>';

export async function scan(env: Awaited<ReturnType<typeof workspaceFixture>>, providerId?: string) {
  const started = (await env.call('collect', 'POST', { url: 'orchard.example', consent: true })).data;
  for (let n = 0; n < 300; n++) {
    const provider = (await env.call('home')).data.providers.find((p: { id: string }) => p.id === started.providerId);
    if (provider?.scan.phase === 'ready' && provider.scan.runId === started.id) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  expect(providerId ?? started.providerId).toBe(started.providerId);
  return (await env.call('state?providerId=' + started.providerId)).data;
}

