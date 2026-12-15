import { catalogMappingSchema, parseCatalogMapping } from '../../contracts/src/index.js';
import { z } from 'zod';
import { extractionTargetSchema, parseExtractionTarget } from '../../contracts/src/index.js';

const text = z.string().trim().min(1).max(8192);
const schema = z.strictObject({
  target: extractionTargetSchema.optional(),
  catalogMapping: catalogMappingSchema.optional(),
  formatVersion: z.literal(1),
  generation: z.number().int().min(1).max(1_000_000),
  schema: z.record(z.string(), z.unknown()),
  rules: z.array(z.strictObject({ id: text, fieldPath: text, instruction: text, mandatory: z.boolean(), allowInference: z.boolean() })).max(1000),
  sources: z.array(z.strictObject({
    pageVersionId: text,
    sourceUrl: z.url().max(8192).refine(value => { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; }),
    snapshotHash: z.string().regex(/^[a-f0-9]{64}$/)
  })).min(1).max(20),
  timeoutMs: z.number().int().min(1).max(120_000),
  maxHtmlBytes: z.number().int().min(1).max(5_000_000),
  context: z.strictObject({
    entries: z.array(z.strictObject({ id: text, source: text, text: z.string().min(1).max(50_000) })).max(100),
    maxCharacters: z.number().int().min(0).max(50_000)
  }).optional()
});
export type ExtractionPlan = z.infer<typeof schema>;
export function parseExtractionPlan(json: string): ExtractionPlan {
  const plan = schema.parse(JSON.parse(json));
  if (new Set(plan.sources.map(source => source.pageVersionId)).size !== plan.sources.length) throw new Error('Duplicate extraction plan source');
  if (plan.catalogMapping) parseCatalogMapping(plan.catalogMapping);
  if (plan.target) parseExtractionTarget(plan.target);
  return plan;
}
