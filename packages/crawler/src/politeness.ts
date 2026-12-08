import type { GuardedTransport } from './http.js';

export interface RobotsDecision {
  allows(url: string): boolean;
}
export function createPoliteTransport(transport: GuardedTransport, robots: (origin: string) => Promise<RobotsDecision>, intervalMs: number): GuardedTransport {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1) throw new Error('Invalid request interval');
  const tails = new Map<string, Promise<void>>();
  const last = new Map<string, number>();
  return async (url,init) => {
    const origin = new URL(url).origin;
    const previous = tails.get(origin) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>(resolve => { release = resolve; });
    tails.set(origin,current);
    try {
      await previous;
      init.signal?.throwIfAborted();
      const decision = await robots(origin);
      if (!decision.allows(url)) throw new Error('Robots policy denied URL');
      const wait = Math.max(0,(last.get(origin) ?? 0)+intervalMs-Date.now());
      if (wait) await new Promise<void>(resolve => setTimeout(resolve,wait));
      init.signal?.throwIfAborted();
      last.set(origin,Date.now());
      return await transport(url,init);
    } finally {
      release();
      if (tails.get(origin) === current) tails.delete(origin);
    }
  };
}
