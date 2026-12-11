export function canonicalizeUrl(input: string, base?: string): string {
  const url = new URL(input, base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Unsupported crawl URL');
  url.hash = '';
  return url.href;
}

export function collectUrls(inputs: readonly string[], base: string, allowedOrigins: readonly string[]) {
  const allowed = new Set(allowedOrigins.map(origin => new URL(canonicalizeUrl(origin)).origin));
  const accepted = new Set<string>();
  const rejected: string[] = [];
  for (const input of inputs) {
    try {
      const url = canonicalizeUrl(input, base);
      if (!allowed.has(new URL(url).origin)) throw new Error('Outside crawl scope');
      accepted.add(url);
    } catch {
      rejected.push(input);
    }
  }
  return { accepted: [...accepted], rejected };
}

export { fetchPage } from './http.js';
export type { HttpPolicy, CacheValidators, GuardedTransport } from './http.js';

export { guardedTransport, isPublicAddress } from './network.js';
export { parseHtml } from './html.js';

export { processNextJob } from './worker.js';

export { createPoliteTransport } from './politeness.js';
export type { RobotsDecision } from './politeness.js';

export { parseRobots, createRobotsResolver, createManagedTransport } from './robots.js';

export { classifyPage } from './classification.js';
export { escalatePage } from './browser.js';
export type { BrowserRenderer } from './browser.js';

export { createPlaywrightRenderer } from './playwright.js';

export { createManagedWorker } from './managed-worker.js';

export { createContainerRenderer, containerRuntimeSchema, runtimeIdentity } from './container-renderer.js';
export type { ContainerRuntime } from './container-renderer.js';
