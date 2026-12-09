export interface ContextEntry {
  id: string;
  text: string;
  source: string;
}
export interface ContextPolicy {
  entries: readonly ContextEntry[];
  maxCharacters: number;
}
export function selectContext(policy: ContextPolicy) {
  if (!Array.isArray(policy.entries) || policy.entries.length > 100 || policy.entries.some(entry =>
    !entry || typeof entry.id !== 'string' || typeof entry.source !== 'string' || typeof entry.text !== 'string' || entry.text.length > 50_000
  ) || policy.entries.reduce((size, entry) => size + entry.text.length, 0) > 500_000 || policy.maxCharacters > 50_000) {
    throw new Error('Context policy exceeds supported limits');
  }
  return { ...buildContext(policy.entries, policy.maxCharacters), maxCharacters: policy.maxCharacters };
}
export function buildContext(entries: readonly ContextEntry[], maxCharacters: number) {
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 0) throw new Error('Invalid context budget');
  const ids = new Set<string>();
  const included: ContextEntry[] = [];
  const omitted: string[] = [];
  let used = 0;
  for (const entry of entries) {
    if (!entry.id.trim() || !entry.source.trim() || !entry.text.trim() || ids.has(entry.id)) throw new Error('Invalid context entry');
    ids.add(entry.id);
    const size = entry.text.length;
    if (used + size > maxCharacters) omitted.push(entry.id);
    else { included.push({ ...entry }); used += size; }
  }
  return { included, omitted, used };
}
