import { buildFieldCatalog } from './catalog.js';
export function buildExtractionFields(schema: unknown) {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema))
        throw new Error('Object extraction schema required');
    const root = schema as Record<string, unknown>, properties = root.properties;
    if (root.type !== 'object' || !properties || typeof properties !== 'object' || Array.isArray(properties))
        throw new Error('Declared extraction properties required');
    let nodes = 0;
    const check = (value: unknown, depth: number) => {
        if (++nodes > 1000 || depth > 6 || !value || typeof value !== 'object' || Array.isArray(value))
            throw new Error('Extraction schema depth/size exceeded');
        const s = value as Record<string, unknown>, types = Array.isArray(s.type) ? s.type : [s.type];
        if (types.some(t => !['string', 'number', 'integer', 'boolean', 'null', 'object', 'array'].includes(String(t))))
            throw new Error('Unsupported extraction value type');
        if (types.includes('array')) {
            if (!Number.isInteger(s.maxItems) || Number(s.maxItems) > 100 || Number(s.maxItems) < 1)
                throw new Error('Array fields require maxItems from 1 to 100');
            check(s.items, depth + 1);
        }
        if (types.includes('object')) {
            if (s.additionalProperties !== false || !s.properties || typeof s.properties !== 'object' || Array.isArray(s.properties))
                throw new Error('Structured objects require explicit closed properties');
            for (const [key, child] of Object.entries(s.properties)) {
                if (['__proto__', 'prototype', 'constructor'].includes(key))
                    throw new Error('Unsafe extraction key');
                check(child, depth + 1);
            }
        }
    };
    for (const [key, value] of Object.entries(properties)) {
        if (['__proto__', 'prototype', 'constructor'].includes(key))
            throw new Error('Unsafe extraction field');
        check(value, 0);
    }
    return buildFieldCatalog(schema).filter(field => Object.hasOwn(properties, field.path));
}
