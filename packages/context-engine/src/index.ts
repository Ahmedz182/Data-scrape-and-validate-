export interface ContextEntry {
  id: string;
  text: string;
  source: string;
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
