import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { z } from 'zod';

const schemaInput = z.union([z.boolean(), z.record(z.string(), z.unknown())]);

export function compileSchema(input: unknown) {
  const schema = schemaInput.parse(input);
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  formats.default(ajv);
  const validate = ajv.compile(schema);
  return (data: unknown) => {
    const valid = validate(data);
    return { valid, errors: structuredClone(validate.errors ?? []) };
  };
}

export { inferSchema } from './inference.js';
export { buildFieldCatalog } from './catalog.js';
export * from './root-fields.js';
