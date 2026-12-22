import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openStorage } from '../../../packages/storage/src/index.js';
import { createScanQueue, INTERVALS, websiteAddresses, type QueueItem, type StartResult } from './scan-queue.js';
import { workspaceFixture } from './workspace-fixture.js';

async function storage() {
  const directory = await mkdtemp(join(tmpdir(), 'scan-queue-'));
  const db = openStorage(join(directory, 'db.sqlite'));
  return { db, close: async () => { db.close(); await rm(directory, { recursive: true, force: true }); } };
}

describe('finding website addresses', () => {
  it('reads addresses from pasted text, CSV and messy cells without emails or duplicates', () => {
    const { found } = websiteAddresses('Sunrise Kids, sunrisekids.com\nhttps://www.orchard.example/camps/ | info@orchard.example\nhttp://sunrisekids.com/\nlogo.png 1.2.3.4 ; bay-swim.co.uk/summer?x=1');
    expect(found).toEqual(['https://sunrisekids.com', 'https://www.orchard.example/camps', 'https://bay-swim.co.uk/summer?x=1']);
  });
});

describe('scan queue', () => {
  it('starts waiting scans until busy, retries later items and records failures', async () => {
    const s = await storage();
    try {
      const results: Record<string, StartResult[]> = { 'https://a.example': ['started'], 'https://b.example': ['later', 'started'], 'https://c.example': [{ failed: 'This is not a valid https website address.' }], 'https://d.example': ['busy'] };
      const started: string[] = [];
      const queue = createScanQueue(s.db, async (item: QueueItem) => { const r = results[item.url]!.shift()!; if (r === 'started') started.push(item.url); return r; });
      expect(queue.add(['a', 'b', 'c', 'd', 'a'].map((x) => ({ url: 'https://' + x + '.example', reason: 'bulk' as const })))).toBe(4);
      await queue.pump();
      expect(started).toEqual(['https://a.example']);
      expect(queue.items().map((i) => i.url)).toEqual(['https://b.example', 'https://d.example']);
      expect(queue.failures()).toEqual([expect.objectContaining({ url: 'https://c.example', message: 'This is not a valid https website address.' })]);
      results['https://d.example'] = ['started'];
      await queue.pump();
      expect(started).toEqual(['https://a.example', 'https://b.example', 'https://d.example']);
      expect(queue.items()).toEqual([]);
      // The list survives a restart.
      queue.add([{ url: 'https://e.example', reason: 'bulk' }]);
      expect(createScanQueue(s.db, async () => 'busy').items().map((i) => i.url)).toEqual(['https://e.example']);
    } finally { await s.close(); }
  });

  it('queues weekly and monthly re-scans only when they are due', async () => {
    const s = await storage();
    try {
      const queue = createScanQueue(s.db, async () => 'busy');
      const now = Date.now();
      queue.setSchedule('p1', 'weekly');
      queue.setSchedule('p2', 'monthly');
      queue.setSchedule('p3', 'weekly');
      queue.setSchedule('p3', 'off');
      const providers = [
        { id: 'p1', website: 'https://one.example', lastScanAt: now - INTERVALS.weekly - 1, active: false },
        { id: 'p2', website: 'https://two.example', lastScanAt: now - INTERVALS.weekly - 1, active: false },
        { id: 'p3', website: 'https://three.example', lastScanAt: null, active: false }
      ];
      expect(queue.dueRescans(providers, now)).toBe(1);
      expect(queue.items()).toEqual([expect.objectContaining({ url: 'https://one.example', reason: 'schedule' })]);
      expect(queue.dueRescans(providers, now)).toBe(0);
      expect(queue.nextScanAt('p2', now)).toBe(now + INTERVALS.monthly);
      expect(queue.nextScanAt('p3', now)).toBeNull();
    } finally { await s.close(); }
  });
});

it('scans a pasted list of websites two at a time and shows waiting providers', async () => {
  let open = 0, most = 0;
  const env = await workspaceFixture(async (url) => {
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    open++; most = Math.max(most, open);
    await new Promise((r) => setTimeout(r, 30));
    open--;
    return new Response('<h1>Programs</h1>', { headers: { 'content-type': 'text/html' } });
  });
  try {
    expect((await env.call('collect/bulk', 'POST', { text: 'nothing here', consent: true })).data.message).toMatch(/^No website addresses were found/);
    const added = (await env.call('collect/bulk', 'POST', { text: 'one.example\ntwo.example\nthree.example\none.example', consent: true })).data;
    expect(added).toMatchObject({ found: 3, queued: 3 });
    let home;
    for (let n = 0; n < 400; n++) {
      home = (await env.call('home')).data;
      if (home.providers.length === 3 && !home.queue.length && home.providers.every((p: { scan: { phase: string } }) => !['reading', 'finding', 'addresses', 'checking', 'queued'].includes(p.scan.phase))) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(home.providers.map((p: { website: string }) => p.website).sort()).toEqual(['https://one.example', 'https://three.example', 'https://two.example']);
    expect(home.queue).toEqual([]);
    expect(most).toBeLessThanOrEqual(2);
    const providerId = home.providers[0].id;
    const schedule = (await env.call('rescan-schedule', 'POST', { providerId, every: 'weekly' })).data;
    expect(schedule.every).toBe('weekly');
    expect(schedule.nextScanAt).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    expect((await env.call('home')).data.providers.find((p: { id: string }) => p.id === providerId).rescan).toBe('weekly');
    expect(env.calls()).toBe(0);
  } finally {
    await env.close();
  }
});
