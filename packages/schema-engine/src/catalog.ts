export interface FieldDescriptor {
  path: string;
  types: string[];
  required: boolean;
  description?: string;
}

// Catalogs explicit properties only; references and composition require a later IR pass.
export function buildFieldCatalog(schema: unknown): FieldDescriptor[] {
  const fields: FieldDescriptor[] = [];
  function visit(node: unknown, path: string, required: boolean): void {
    if (node === null || typeof node !== 'object' || Array.isArray(node)) return;
    const s = node as Record<string, unknown>;
    if (['$ref', '$dynamicRef', 'allOf', 'anyOf', 'oneOf', 'if', 'prefixItems'].some(key => Object.hasOwn(s, key))) {
      throw new Error('Unsupported catalog construct at ' + (path || '$'));
    }
    const types = typeof s.type === 'string' ? [s.type] : Array.isArray(s.type) ? s.type.filter((x): x is string => typeof x === 'string') : [];
    if (path) fields.push({ path, types, required, ...(typeof s.description === 'string' ? { description: s.description } : {}) });
    if (s.properties && typeof s.properties === 'object' && !Array.isArray(s.properties)) {
      for (const [key, child] of Object.entries(s.properties)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error('Unsupported field name: ' + key);
        visit(child, path ? path + '.' + key : key, Array.isArray(s.required) && s.required.includes(key));
      }
    }
    if (s.items && typeof s.items === 'object') visit(s.items, path + '[]', false);
  }
  visit(schema, '', false);
  return fields;
}
