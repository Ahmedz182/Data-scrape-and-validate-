import type { GuardedTransport } from './http.js';
import { createPoliteTransport } from './politeness.js';
import type { RobotsDecision } from './politeness.js';

const deny: RobotsDecision = { allows: () => false };
const allow: RobotsDecision = { allows: () => true };

export function parseRobots(text: string, product = 'DataScrapeValidate'): RobotsDecision {
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = [];
  let group: typeof groups[number] | undefined;
  let seenRule = false;
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([^:]+):\s*(.*?)\s*$/.exec(line.split('#')[0] ?? '');
    if (!match) continue;
    const key = match[1]!.trim().toLowerCase(), value = match[2]!;
    if (key === 'user-agent') {
      if (!group || seenRule) { group = { agents: [], rules: [] }; groups.push(group); seenRule = false; }
      group.agents.push(value.toLowerCase());
    } else if (group && (key === 'allow' || key === 'disallow')) {
      seenRule = true;
      if (value) group.rules.push({allow:key==='allow',pattern:value});
    }
  }
  const exact = groups.filter(g => g.agents.includes(product.toLowerCase()));
  const selected = exact.length ? exact : groups.filter(g => g.agents.includes('*'));
  const rules = selected.flatMap(g => g.rules);
  return { allows(input) {
    const url = new URL(input);
    const path = url.pathname + url.search;
    if (/%/.test(path) || rules.some(r => /%|[^\x20-\x7e]/.test(r.pattern))) return false;
    let best = -1, permitted = true;
    for (const rule of rules) {
      const end = rule.pattern.endsWith('$');
      const pattern = end ? rule.pattern.slice(0,-1) : rule.pattern;
      const parts = pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
      if (!new RegExp('^'+parts.join('.*')+(end?'$':'')).test(path)) continue;
      const score = pattern.replace(/\*/g,'').length;
      if (score>best || (score===best && rule.allow)) { best=score; permitted=rule.allow; }
    }
    return permitted;
  }};
}

export function createRobotsResolver(transport: GuardedTransport, ttlMs = 3600000) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs<=0) throw new Error('Invalid robots TTL');
  const cache = new Map<string,{expires:number; decision:Promise<RobotsDecision>}>();
  return (origin: string): Promise<RobotsDecision> => {
    const cached = cache.get(origin);
    if (cached && cached.expires>Date.now()) return cached.decision;
    const decision = (async () => {
      try {
        const signal = AbortSignal.timeout(10000);
        const response = await transport(new URL('/robots.txt',origin).href,{method:'GET',redirect:'manual',signal});
        if (response.redirected || response.status!==200) {
          await response.body?.cancel();
          return !response.redirected && [404,410].includes(response.status) ? allow : deny;
        }
        const reader = response.body?.getReader();
        if (!reader) return allow;
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            signal.throwIfAborted();
            const next = await reader.read();
            if (next.done) break;
            size+=next.value.byteLength;
            if (size>512000) return deny;
            chunks.push(next.value);
          }
        } finally { await reader.cancel(); reader.releaseLock(); }
        return parseRobots(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
      } catch { return deny; }
    })();
    cache.set(origin,{expires:Date.now()+ttlMs,decision});
    return decision;
  };
}

export function createManagedTransport(transport: GuardedTransport, intervalMs = 1000) {
  return createPoliteTransport(transport,createRobotsResolver(transport),intervalMs);
}
