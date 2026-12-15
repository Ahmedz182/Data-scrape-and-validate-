import { classifyPage } from './classification.js';
import { canonicalizeUrl } from './index.js';

export interface BrowserRenderer {
  render(
    url: string,
    options: {
      signal: AbortSignal;
      maxBytes: number;
      allowedOrigins: readonly string[];
    }
  ): Promise<{ url: string; html: string }>;
}
export async function escalatePage(
  input: { url: string; html: string },
  renderer: BrowserRenderer,
  policy: {
    allowedOrigins: readonly string[];
    timeoutMs: number;
    maxBytes: number;
    signal?: AbortSignal;
  }
) {
  if (
    !Number.isSafeInteger(policy.timeoutMs) ||
    policy.timeoutMs <= 0 ||
    !Number.isSafeInteger(policy.maxBytes) ||
    policy.maxBytes <= 0
  )
    throw new Error('Invalid browser limits');
  const allowed = new Set(
    policy.allowedOrigins.map(
      (origin) => new URL(canonicalizeUrl(origin)).origin
    )
  );
  const url = canonicalizeUrl(input.url);
  if (!allowed.has(new URL(url).origin))
    throw new Error('Outside browser scope');
  const classification = classifyPage(input.html);
  if (classification.kind !== 'dynamic_candidate')
    return { ...input, classification, rendered: false };
  const signal = AbortSignal.any([
    AbortSignal.timeout(policy.timeoutMs),
    ...(policy.signal ? [policy.signal] : [])
  ]);
  signal.throwIfAborted();
  const result = await renderer.render(url, {
    signal,
    maxBytes: policy.maxBytes,
    allowedOrigins: policy.allowedOrigins
  });
  signal.throwIfAborted();
  const finalUrl = canonicalizeUrl(result.url);
  if (
    !allowed.has(new URL(finalUrl).origin) ||
    Buffer.byteLength(result.html) > policy.maxBytes
  )
    throw new Error('Browser result rejected');
  return {
    url: finalUrl,
    html: result.html,
    classification: classifyPage(result.html),
    rendered: true
  };
}
