import { expect, it } from 'vitest';
import { workspaceFixture } from './workspace-fixture.js';

const site = async (url: string) => {
  if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
  if (url.includes('/camps')) return new Response('Forbidden', { status: 403 });
  return new Response('<h1>Programs</h1><a href="/camps">Camps</a>', { headers: { 'content-type': 'text/html' } });
};
async function scanned(env: Awaited<ReturnType<typeof workspaceFixture>>) {
  const started = (await env.call('collect', 'POST', { url: 'orchard.example', consent: true })).data;
  for (let n = 0; n < 400; n++) {
    const p = (await env.call('home')).data.providers.find((x: { id: string }) => x.id === started.providerId);
    if (p && p.scan.runId === started.id && !['reading', 'finding', 'addresses', 'checking', 'queued'].includes(p.scan.phase)) return { home: (await env.call('home')).data, provider: p };
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('scan did not finish');
}

it('reports pages a website blocked and suggests a Firecrawl key', async () => {
  const env = await workspaceFixture(site);
  try {
    const { home, provider } = await scanned(env);
    expect(home.firecrawl).toBe(false);
    expect(provider.scan).toMatchObject({ blockedPages: 1, firecrawlProblem: null });
  } finally { await env.close(); }
});

it('says when Firecrawl refused the blocked pages too', async () => {
  let firecrawlCalls = 0;
  const env = await workspaceFixture(site, undefined, undefined, undefined, async () => { firecrawlCalls++; return new Response('{}', { status: 402 }); });
  try {
    expect((await env.call('firecrawl', 'PUT', { secret: 'fc-test-key-0000000000' })).data.credentialReady).toBe(true);
    const { home, provider } = await scanned(env);
    expect(home.firecrawl).toBe(true);
    expect(firecrawlCalls).toBeGreaterThan(0);
    expect(provider.scan).toMatchObject({ blockedPages: 1, firecrawlProblem: 'account_or_quota' });
  } finally { await env.close(); }
});
