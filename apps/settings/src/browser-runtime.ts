import type { GuardedTransport } from '../../../packages/crawler/src/http.js';
import type { BrowserRenderer } from '../../../packages/crawler/src/browser.js';
export interface CollectionBrowserPolicy {
  timeoutMs: number;
  maxBytes: number;
  expectedSha256: string;
  runtimeIdentity: string;
  keepRawOnFailure: true;
}
export interface CollectionBrowserRuntime {
  policy: CollectionBrowserPolicy;
  createRenderer(transport: GuardedTransport): BrowserRenderer;
}
export function matchesBrowserPolicy(
  stored: unknown,
  runtime?: CollectionBrowserRuntime
) {
  if (!stored || !runtime) return false;
  const a = stored as Record<string, unknown>,
    b = runtime.policy;
  return (
    Object.keys(a).length === 5 &&
    a.timeoutMs === b.timeoutMs &&
    a.maxBytes === b.maxBytes &&
    a.expectedSha256 === b.expectedSha256 &&
    a.runtimeIdentity === b.runtimeIdentity &&
    a.keepRawOnFailure === true
  );
}
