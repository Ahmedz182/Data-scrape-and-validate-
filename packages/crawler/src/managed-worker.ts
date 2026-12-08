import { resolveBrowserDigest } from './browser-manifest.js';
import { processNextJob } from './worker.js';
import { guardedTransport } from './network.js';
import { createManagedTransport } from './robots.js';
import { createPlaywrightRenderer } from './playwright.js';

export function createManagedWorker(intervalMs = 1000, trustedPublicKey?: string) {
  const transport = createManagedTransport(guardedTransport,intervalMs);
  return {
    process(queue: Parameters<typeof processNextJob>[0], snapshots: Parameters<typeof processNextJob>[1], policy: Parameters<typeof processNextJob>[2], options: Omit<Parameters<typeof processNextJob>[4],'browser'> & { browser?: { timeoutMs:number; maxBytes:number; manifest:string; signature:string } }) {
      const { browser, ...rest } = options;
      if (browser && !trustedPublicKey) throw new Error('Trusted browser signing key required');
      const expectedSha256 = browser ? resolveBrowserDigest(browser.manifest,browser.signature,trustedPublicKey!) : undefined;
      return processNextJob(queue,snapshots,policy,transport,browser ? {...rest,requireRun:true,intervalMs,browser:{timeoutMs:browser.timeoutMs,maxBytes:browser.maxBytes,expectedSha256:expectedSha256!,renderer:createPlaywrightRenderer(transport,expectedSha256)}} : {...rest,requireRun:true,intervalMs});
    }
  };
}
