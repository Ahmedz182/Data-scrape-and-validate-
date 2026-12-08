import type { Json } from './index.js';

export type MergeMode = 'replace' | 'append' | 'restrict' | 'locked' | 'manual_review';
export type Scope = 'platform' | 'workspace' | 'category' | 'provider' | 'location' | 'offering' | 'offeringLocation' | 'session';
export type Layer = { scope: Scope; values: Record<string, Json> };
export type PropertyPolicy = { mode: MergeMode; overridable: boolean };
const rank: Record<Scope, number> = { platform: 0, workspace: 1, category: 2, provider: 3, location: 4, offering: 4, offeringLocation: 5, session: 6 };
import { canonicalJson } from './index.js';
const equal = (a: Json, b: Json) => canonicalJson(a) === canonicalJson(b);

export function resolveConfiguration(layers: readonly Layer[], policies: Record<string, PropertyPolicy>) {
  const values: Record<string, Json> = Object.create(null);
  const conflicts = new Map<string, string>();
  const lastScope = new Map<string, Scope>();
  const seen = new Set<Scope>();
  for (const layer of [...layers].sort((a,b) => rank[a.scope] - rank[b.scope])) {
    if (seen.has(layer.scope)) throw new Error('Duplicate scope: ' + layer.scope);
    seen.add(layer.scope);
    for (const [key, next] of Object.entries(layer.values)) {
      if (!Object.hasOwn(policies, key)) throw new Error('Missing property policy: ' + key);
      const policy = policies[key]!;
      if (!Object.hasOwn(values, key)) { values[key] = next; lastScope.set(key, layer.scope); continue; }
      const prior = values[key]!;
      const previous = lastScope.get(key)!;
      if (equal(prior, next) && !conflicts.has(key)) continue;
      if (!policy.overridable || policy.mode === 'locked') { conflicts.set(key, 'Locked property'); continue; }
      if (policy.mode === 'manual_review') { conflicts.set(key, 'Manual review required'); continue; }
      if (policy.mode === 'replace') {
        if (rank[previous] === 4 && rank[layer.scope] === 4 && previous !== layer.scope) {
          conflicts.set(key, 'Conflicting location and offering overrides'); continue;
        }
        if (conflicts.has(key) && layer.scope !== 'offeringLocation') continue;
        conflicts.delete(key); values[key] = next;
      } else if (policy.mode === 'restrict') {
        if (typeof prior !== 'number' || typeof next !== 'number' || !Number.isFinite(prior) || !Number.isFinite(next)) throw new Error('Restrict requires finite numeric limits');
        values[key] = Math.min(prior, next);
      } else {
        if (!Array.isArray(prior) || !Array.isArray(next)) throw new Error('Append requires arrays');
        values[key] = [...new Map([...prior, ...next].map(item => [canonicalJson(item), item])).values()];
      }
      lastScope.set(key, layer.scope);
    }
  }
  return { values: structuredClone(values), conflicts: [...conflicts].map(([key, reason]) => ({ key, reason })), ready: conflicts.size === 0 };
}
