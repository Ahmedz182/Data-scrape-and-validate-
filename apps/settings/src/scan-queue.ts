// Waiting list for website scans (bulk adds and automatic re-scans). Scans start
// whenever a slot is free; the list survives restarts.
import type { openStorage } from '../../../packages/storage/src/index.js';
import { workspaceSettings } from './workspace-settings.js';
type Storage = ReturnType<typeof openStorage>;

export type QueueItem = { url: string; name?: string; reason: 'bulk' | 'schedule'; addedAt: number };
export type StartResult = 'started' | 'busy' | 'later' | { failed: string };
export type Frequency = 'weekly' | 'monthly';
export const INTERVALS: Record<Frequency, number> = { weekly: 7 * 86_400_000, monthly: 30 * 86_400_000 };
const MAX_QUEUE = 500;

// Pull website addresses out of pasted text, CSV or spreadsheet cells. Email
// addresses are ignored; each site appears once.
export function websiteAddresses(text: string) {
  const found: string[] = [], invalid: string[] = [], seen = new Set<string>();
  const pattern = /(?<![@\w.-])((?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d+)?(?:\/[^\s|,;"'<>]*)?)/gi;
  for (const [match] of text.matchAll(pattern)) {
    if (/^[\d.]+$/.test(match) || /\.(?:png|jpe?g|gif|pdf|xlsx?|docx?|csv|txt|md)$/i.test(match)) continue;
    let url: URL;
    try { url = new URL(/^https?:\/\//i.test(match) ? match : 'https://' + match); } catch { invalid.push(match); continue; }
    if (url.protocol === 'http:') url.protocol = 'https:';
    url.hash = '';
    const key = url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(url.href.replace(/\/$/, ''));
  }
  return { found, invalid };
}

export function createScanQueue(db: Storage, start: (item: QueueItem) => Promise<StartResult>) {
  const queue = workspaceSettings(db, 'workspace-scan-queue-v1', { items: [] as QueueItem[], failures: [] as { url: string; message: string; at: number }[] });
  const schedules = workspaceSettings(db, 'workspace-rescan-schedules-v1', { providers: {} as Record<string, Frequency> });
  let pumping: Promise<void> | null = null;
  const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

  const api = {
    items: () => queue.read().items,
    failures: () => queue.read().failures,
    has: (website: string) => queue.read().items.some((item) => host(item.url) === host(website)),
    add(items: Omit<QueueItem, 'addedAt'>[]) {
      const value = queue.read();
      let added = 0;
      for (const item of items) {
        if (value.items.length >= MAX_QUEUE) break;
        if (value.items.some((i) => host(i.url) === host(item.url))) continue;
        value.items.push({ ...item, addedAt: Date.now() });
        added++;
      }
      value.failures = value.failures.filter((f) => !items.some((i) => host(i.url) === host(f.url)));
      queue.write(value);
      return added;
    },
    remove(url: string) {
      const value = queue.read();
      value.items = value.items.filter((i) => i.url !== url);
      value.failures = value.failures.filter((f) => f.url !== url);
      queue.write(value);
    },
    clear() { queue.write({ items: [], failures: [] }); },
    schedule: (providerId: string): Frequency | null => schedules.read().providers[providerId] ?? null,
    setSchedule(providerId: string, every: Frequency | 'off') {
      const value = schedules.read();
      const providers = { ...value.providers };
      if (every === 'off') delete providers[providerId]; else providers[providerId] = every;
      schedules.write({ providers });
    },
    // Queue providers whose last scan is older than their schedule.
    dueRescans(providers: { id: string; website: string; lastScanAt: number | null; active: boolean }[], now = Date.now()) {
      const plan = schedules.read().providers;
      const due = providers.filter((p) => plan[p.id] && !p.active && !api.has(p.website) && (p.lastScanAt === null || now - p.lastScanAt >= INTERVALS[plan[p.id]!]));
      return api.add(due.map((p) => ({ url: p.website, reason: 'schedule' as const })));
    },
    nextScanAt(providerId: string, lastScanAt: number | null) {
      const every = api.schedule(providerId);
      return every ? (lastScanAt ?? Date.now()) + INTERVALS[every] : null;
    },
    // Start queued scans until the scanner reports it is busy.
    pump() {
      if (pumping) return pumping;
      const run = (async () => {
        await Promise.resolve(); // let `pumping` be set before the loop can finish
        {
          const deferred: QueueItem[] = [];
          for (;;) {
            const item = queue.read().items.find((i) => !deferred.some((d) => d.url === i.url));
            if (!item) break;
            let result: StartResult;
            try { result = await start(item); } catch (error) { result = { failed: error instanceof Error ? error.message : 'The scan could not start.' }; }
            if (result === 'busy') break;
            if (result === 'later') { deferred.push(item); continue; }
            const value = queue.read();
            value.items = value.items.filter((i) => i.url !== item.url);
            if (typeof result === 'object') value.failures = [{ url: item.url, message: result.failed, at: Date.now() }, ...value.failures].slice(0, 50);
            queue.write(value);
          }
        }
      })();
      pumping = run.finally(() => { pumping = null; });
      return pumping;
    }
  };
  return api;
}
