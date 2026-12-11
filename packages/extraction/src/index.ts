import { validJsonFact, parseExtractionTarget, type ExtractionTarget, parseCatalogMapping, type CatalogMapping } from '../../contracts/src/index.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { CandidateFact } from '../../contracts/src/index.js';
import { createConfigurationSnapshot } from '../../configuration/src/index.js';
import { buildExtractionFields, compileSchema } from '../../schema-engine/src/index.js';
import { selectRules } from '../../rule-engine/src/index.js';
import type { ExtractionRule } from '../../rule-engine/src/index.js';
import { selectContext } from '../../context-engine/src/index.js';
import type { ContextPolicy, ContextEntry } from '../../context-engine/src/index.js';

const text = z.string().trim().min(1);
const sourceSchema = z.strictObject({
  sourceUrl: z.url().refine(value => {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  }, 'Credential-free HTTPS source required'),
  pageVersionId: text,
  text: z.string().min(1)
});
export type ExtractionSource = z.infer<typeof sourceSchema>;

export interface ExtractionInput {
  target?: ExtractionTarget;
  catalogMapping?: CatalogMapping;
  providerId: string;
  recordKey: string;
  schema: unknown;
  sources: readonly ExtractionSource[];
  rules: readonly ExtractionRule[];
  signal?: AbortSignal;
  timeoutMs?: number;
  context?: ContextPolicy;
}

export interface ExtractionRequest {
  target?: ExtractionTarget;
  recordKey: string;
  schema: unknown;
  sources: readonly ExtractionSource[];
  rules: readonly ExtractionRule[];
  context?: readonly ContextEntry[];
}

// Providers return untrusted data. This boundary grants no tools or network access.
export interface ExtractionAdapter {
  id: string;
  extract(request: ExtractionRequest, options: { signal: AbortSignal }): Promise<unknown>;
}

const factSchema = z.strictObject({
  recordKey: text,
  fieldPath: text,
  value: z.unknown().refine(validJsonFact, 'Bounded JSON fact required').optional(),
  status: z.enum(['observed', 'inferred', 'unknown', 'not_applicable', 'conflicting', 'not_checked']),
  evidence: z.array(z.strictObject({ sourceUrl: text.max(8192), pageVersionId: text.max(1024), snippet: text.max(100_000) })).max(20),
  confidence: z.number().min(0).max(1).optional()
});

export interface ExtractionIssue {
  fieldPath: string;
  code: 'missing_fact' | 'missing_value' | 'unresolved_value' | 'invalid_evidence' | 'inference_forbidden' | 'invalid_value' | 'mandatory_unchecked';
}

/** One caller-identified record with bounded root fields; always returns a draft. */
export async function extractRecord(input: ExtractionInput, adapter: ExtractionAdapter) {
  const providerId = text.parse(input.providerId);
  const recordKey = text.parse(input.recordKey);
  const adapterId = text.parse(adapter.id);
  const target = input.target ? parseExtractionTarget(input.target, providerId, recordKey) : undefined;
  const timeoutMs = input.timeoutMs ?? 30_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) throw new Error('Invalid extraction timeout');
  input.signal?.throwIfAborted();

  const schema = z.record(z.string(), z.unknown()).parse(structuredClone(input.schema));
  if (schema.type !== 'object') throw new Error('Flat object schema required');
  const fields = buildExtractionFields(schema);
  if (!fields.length || fields.length > 100 || fields.some(field =>
    !/^[A-Za-z_][A-Za-z0-9_]*$/.test(field.path) ||
    ['__proto__', 'prototype', 'constructor'].includes(field.path) ||
    !field.types.length || field.types.some(type => !['string', 'number', 'integer', 'boolean', 'null', 'array', 'object'].includes(type))
  )) throw new Error('Only 1–100 declared root fields are supported');
  const catalogMapping = input.catalogMapping ? parseCatalogMapping(input.catalogMapping, fields) : undefined;
  if (target && catalogMapping && target.record.kind !== catalogMapping.targetKind) throw new Error('Extraction target and mapping record types differ');
  const validate = compileSchema(schema);
  const properties = schema.properties as Record<string, unknown>;
  // Compile before calling a provider, so unsupported field schemas fail locally.
  const validators = new Map(fields.map(field => [field.path, compileSchema(properties[field.path])]));
  const rules = selectRules(input.rules, fields.map(field => field.path));
  const context = input.context ? selectContext(input.context) : undefined;
  const sources = z.array(sourceSchema).min(1).max(20).parse(input.sources);
  if (sources.reduce((size, source) => size + source.text.length, 0) > 100_000) throw new Error('Source text budget exceeded');
  const versions = new Set<string>();
  for (const source of sources) {
    if (versions.has(source.pageVersionId)) throw new Error('Duplicate source page version');
    versions.add(source.pageVersionId);
  }

  const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(input.signal ? [input.signal] : [])]);
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  let response: unknown;
  try {
    signal.throwIfAborted();
    // The adapter receives a separate copy; it cannot alter the evidence used by QA.
    response = await Promise.race([
      adapter.extract(structuredClone({ recordKey, schema, sources, rules, ...(target ? { target } : {}), ...(context ? { context: context.included } : {}) }), { signal }), aborted
    ]);
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  const candidates = z.array(factSchema).max(fields.length).parse(response);
  const byField = new Map<string, z.infer<typeof factSchema>>();
  for (const candidate of candidates) {
    if (candidate.recordKey !== recordKey || !validators.has(candidate.fieldPath) || byField.has(candidate.fieldPath)) {
      throw new Error('Wrong record, unknown field or duplicate fact');
    }
    byField.set(candidate.fieldPath, candidate);
  }

  const issues: ExtractionIssue[] = [];
  const data: Record<string, unknown> = {};
  const facts: CandidateFact[] = [];
  for (const field of fields) {
    const candidate = byField.get(field.path);
    const applicableRules = rules.filter(rule => rule.fieldPath === field.path);
    const reject = (code: ExtractionIssue['code']) => issues.push({ fieldPath: field.path, code });
    const unknown: CandidateFact = { recordKey, fieldPath: field.path, status: 'unknown', evidence: [], extractionMethod: adapterId };
    if (!candidate) {
      reject('missing_fact');
      facts.push(unknown);
      continue;
    }
    const resolved = candidate.status === 'observed' || candidate.status === 'inferred';
    const hasValue = Object.hasOwn(candidate, 'value');
    let acceptable = true;
    const fail = (code: ExtractionIssue['code']) => { reject(code); acceptable = false; };
    if (resolved && !hasValue) fail('missing_value');
    if (!resolved && hasValue) fail('unresolved_value');
    if (candidate.evidence.some(evidence => !sources.some(source =>
      source.pageVersionId === evidence.pageVersionId && source.sourceUrl === evidence.sourceUrl && source.text.includes(evidence.snippet)
    )) || (resolved && !candidate.evidence.length)) fail('invalid_evidence');
    if (candidate.status === 'inferred' && (!applicableRules.length || applicableRules.some(rule => !rule.allowInference))) fail('inference_forbidden');
    if (candidate.status === 'not_checked' && applicableRules.some(rule => rule.mandatory)) fail('mandatory_unchecked');
    if (resolved && hasValue && !validators.get(field.path)!(candidate.value).valid) fail('invalid_value');
    if (!acceptable) {
      facts.push(unknown);
      continue;
    }
    const fact: CandidateFact = { recordKey, fieldPath: field.path, status: candidate.status, evidence: candidate.evidence, extractionMethod: adapterId };
    if (candidate.confidence !== undefined) fact.confidence = candidate.confidence;
    if (resolved) {
      fact.value = candidate.value;
      data[field.path] = candidate.value;
    }
    facts.push(fact);
  }
  const validation = validate(data);
  const entityId = createHash('sha256').update(JSON.stringify([providerId, recordKey])).digest('hex');
  const draft = {
    formatVersion: 1 as const, providerId, recordKey, entityId, schema, rules, ...(target ? { target } : {}),
    sources: sources.map(source => ({
      sourceUrl: source.sourceUrl, pageVersionId: source.pageVersionId,
      textSha256: createHash('sha256').update(source.text).digest('hex')
    })).sort((a, b) => a.pageVersionId.localeCompare(b.pageVersionId)),
    ...(catalogMapping ? { catalogMapping } : {}),
    facts, data, validation, issues, ...(context ? { context } : {}),
    status: validation.valid && !issues.length && facts.every(fact => fact.status === 'observed') ? 'validated' as const : 'needs_review' as const,
    approval: 'draft' as const
  };
  // Include QA and all source versions, even when a source produced no accepted fact.
  const snapshot = createConfigurationSnapshot(JSON.parse(JSON.stringify(draft)));
  return { ...draft, revisionId: snapshot.hash, snapshot };
}
