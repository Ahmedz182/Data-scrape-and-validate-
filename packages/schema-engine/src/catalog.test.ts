import { expect, it } from 'vitest';
import { buildFieldCatalog } from './catalog.js';
it('catalogs nested array fields', () => {
  const fields = buildFieldCatalog({ type: 'object', properties: { locations: { type: 'array', items: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } } } } });
  expect(fields).toContainEqual({ path: 'locations[].name', types: ['string'], required: true });
});
it('rejects unresolved references', () => {
  expect(() => buildFieldCatalog({ $ref: '#/$defs/item' })).toThrow();
});
