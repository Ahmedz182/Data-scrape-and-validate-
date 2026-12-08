export interface ExtractionRule {
  id: string;
  fieldPath: string;
  instruction: string;
  mandatory: boolean;
  allowInference: boolean;
}
export function selectRules(rules: readonly ExtractionRule[], fieldPaths: readonly string[]): ExtractionRule[] {
  const known = new Set(fieldPaths);
  const ids = new Set<string>();
  for (const rule of rules) {
    if (!rule.id.trim() || !rule.instruction.trim()) throw new Error('Rule ID and instruction required');
    if (ids.has(rule.id)) throw new Error('Duplicate rule ID: ' + rule.id);
    ids.add(rule.id);
    if (!known.has(rule.fieldPath)) throw new Error('Unknown field: ' + rule.fieldPath);
  }
  return structuredClone([...rules]);
}
