import { processNextJob } from './worker.js';
import { guardedTransport } from './network.js';
import { createManagedTransport } from './robots.js';
import { createPlaywrightRenderer } from './playwright.js';

export function createManagedWorker(intervalMs = 1000) {
  const transport = createManagedTransport(guardedTransport,intervalMs);
  return {
    process(queue: Parameters<typeof processNextJob>[0], snapshots: Parameters<typeof processNextJob>[1], policy: Parameters<typeof processNextJob>[2], options: Omit<Parameters<typeof processNextJob>[4],'browser'> & { browser?: { timeoutMs:number; maxBytes:number; expectedSha256:string } }) {
      const { browser, ...rest } = options;
      return processNextJob(queue,snapshots,policy,transport,browser ? {...rest,requireRun:true,intervalMs,browser:{...browser,renderer:createPlaywrightRenderer(transport,browser.expectedSha256)}} : {...rest,requireRun:true,intervalMs});
    }
  };
}
