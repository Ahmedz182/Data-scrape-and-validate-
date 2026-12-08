export type InferredSchema = { type: string; properties?: Record<string, InferredSchema>; items?: InferredSchema | { anyOf: InferredSchema[] } | Record<string, never> };

export function inferSchema(value: unknown): InferredSchema {
  if (value === null) return { type: 'null' };
  if (Array.isArray(value)) {
    const variants = [...new Map(value.map(item => {
      const schema = inferSchema(item);
      return [JSON.stringify(schema), schema] as const;
    })).values()];
    return { type: 'array', items: variants.length === 0 ? {} : variants.length === 1 ? variants[0]! : { anyOf: variants } };
  }
  if (typeof value === 'object') {
    return { type: 'object', properties: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inferSchema(item)])) };
  }
  if (typeof value === 'number' && Number.isFinite(value)) return { type: 'number' };
  if (typeof value === 'string' || typeof value === 'boolean') return { type: typeof value };
  throw new Error('Sample must contain JSON-compatible values');
}
