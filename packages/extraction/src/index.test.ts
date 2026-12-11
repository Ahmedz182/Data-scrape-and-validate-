import { describe, expect, it, vi } from 'vitest';
import { extractRecord } from './index.js';
import type { ExtractionAdapter, ExtractionInput } from './index.js';

const source = { sourceUrl: 'https://example.com/camp', pageVersionId: 'page-v1', text: 'Summer camp costs 40 dollars.' };
const schema = {
  type: 'object', additionalProperties: false,
  properties: { name: { type: 'string', minLength: 1 }, price: { type: 'number', minimum: 0 } },
  required: ['name', 'price']
};
const input: ExtractionInput = { providerId: 'provider-1', recordKey: 'camp-1', schema, sources: [source], rules: [] };
const evidence = [{ sourceUrl: source.sourceUrl, pageVersionId: source.pageVersionId, snippet: source.text }];
const fact = (fieldPath: string, value: unknown) => ({ recordKey: input.recordKey, fieldPath, value, status: 'observed', evidence });
const adapter = (response: unknown): ExtractionAdapter => ({ id: 'fixture', extract: async () => response });

describe('evidence-backed extraction boundary', () => {
  it('sends only budget-selected context and binds selection and omitted IDs to the draft', async () => {
    const entries = [{ id: 'first', source: 'provider-policy', text: '12345' }, { id: 'second', source: 'provider-policy', text: '67890' }];
    const result = await extractRecord({ ...input, context: { entries, maxCharacters: 5 } }, {
      id: 'context-fixture', extract: async request => {
        expect(request.context).toEqual([entries[0]]);
        return [fact('name', 'Summer camp'), fact('price', 40)];
      }
    });
    expect(result.context).toMatchObject({ used: 5, omitted: ['second'], maxCharacters: 5 });
    const changed = await extractRecord({ ...input, context: { entries, maxCharacters: 10 } }, adapter([fact('name', 'Summer camp'), fact('price', 40)]));
    expect(changed.revisionId).not.toBe(result.revisionId);
    await expect(extractRecord({ ...input, context: { entries, maxCharacters: -1 } }, adapter([]))).rejects.toThrow();
  });
  it('binds QA issues and all source text to the revision hash', async () => {
    const missing = await extractRecord(input, adapter([]));
    const rejected = await extractRecord(input, adapter([{ ...fact('price', -1) }]));
    expect(missing.facts).toEqual(rejected.facts);
    expect(missing.revisionId).not.toBe(rejected.revisionId);
    const changedSource = await extractRecord({ ...input, sources: [{ ...source, text: 'Changed source text.' }] }, adapter([]));
    expect(changedSource.revisionId).not.toBe(missing.revisionId);
    expect(JSON.parse(missing.snapshot.json)).toMatchObject({ formatVersion: 1, providerId: input.providerId, recordKey: input.recordKey, approval: 'draft' });
  });
  it('maps validated facts into a draft with stable provider-scoped identity and revision', async () => {
    const response = [fact('name', 'Summer camp'), fact('price', 40)];
    const first = await extractRecord(input, adapter(response));
    const repeat = await extractRecord(input, adapter([...response].reverse()));
    expect(first).toMatchObject({ data: { name: 'Summer camp', price: 40 }, validation: { valid: true }, status: 'validated', approval: 'draft', issues: [] });
    expect(repeat.entityId).toBe(first.entityId);
    expect(repeat.revisionId).toBe(first.revisionId);
    const changed = await extractRecord(input, adapter([fact('name', 'Summer camp'), fact('price', 41)]));
    expect(changed.entityId).toBe(first.entityId);
    expect(changed.revisionId).not.toBe(first.revisionId);
    expect((await extractRecord({ ...input, providerId: 'other' }, adapter(response))).entityId).not.toBe(first.entityId);
  });

  it('keeps a missing required value unresolved without inventing a default', async () => {
    const result = await extractRecord(input, adapter([fact('name', 'Summer camp')]));
    expect(result.status).toBe('needs_review');
    expect(result.validation.valid).toBe(false);
    expect(result.data).not.toHaveProperty('price');
    expect(result.facts[1]).toEqual({ recordKey: 'camp-1', fieldPath: 'price', status: 'unknown', evidence: [], extractionMethod: 'fixture' });
  });

  it.each([
    { invalidEvidence: [{ ...evidence[0]!, snippet: 'Fabricated quotation' }] },
    { invalidEvidence: [{ ...evidence[0]!, sourceUrl: 'https://outside.example/' }] },
    { invalidEvidence: [{ ...evidence[0]!, pageVersionId: 'wrong-version' }] },
    { invalidEvidence: [] }
  ])('rejects absent or fabricated evidence: %j', async ({ invalidEvidence }) => {
    const result = await extractRecord(input, adapter([{ ...fact('price', 40), evidence: invalidEvidence }]));
    expect(result.data).not.toHaveProperty('price');
    expect(result.issues).toContainEqual({ fieldPath: 'price', code: 'invalid_evidence' });
  });

  it('isolates QA evidence from adapter mutations', async () => {
    const result = await extractRecord(input, {
      id: 'mutating-fixture',
      extract: async request => {
        request.sources[0]!.text = 'invented';
        return [{ ...fact('price', 40), evidence: [{ ...evidence[0], snippet: 'invented' }] }];
      }
    });
    expect(result.issues).toContainEqual({ fieldPath: 'price', code: 'invalid_evidence' });
    expect(source.text).toBe('Summer camp costs 40 dollars.');
  });

  it('requires explicit inference permission and keeps permitted inference under review', async () => {
    const response = [fact('name', 'Summer camp'), { ...fact('price', 40), status: 'inferred' }];
    const denied = await extractRecord(input, adapter(response));
    expect(denied.data).not.toHaveProperty('price');
    expect(denied.issues).toContainEqual({ fieldPath: 'price', code: 'inference_forbidden' });
    const rule = { id: 'price-rule', fieldPath: 'price', instruction: 'Infer only from published prices.', mandatory: true, allowInference: true };
    const permitted = await extractRecord({ ...input, rules: [rule] }, adapter(response));
    expect(permitted.data.price).toBe(40);
    expect(permitted.status).toBe('needs_review');
    const restricted = await extractRecord({ ...input, rules: [rule, { ...rule, id: 'restrictive', allowInference: false }] }, adapter(response));
    expect(restricted.data).not.toHaveProperty('price');
  });

  it.each([-1, 'forty'])('does not map a value that fails the field schema: %j', async value => {
    const result = await extractRecord(input, adapter([fact('price', value)]));
    expect(result.data).not.toHaveProperty('price');
    expect(result.issues).toContainEqual({ fieldPath: 'price', code: 'invalid_value' });
  });

  it('preserves unresolved statuses but rejects attached values and unchecked mandatory rules', async () => {
    const rules = [{ id: 'price-rule', fieldPath: 'price', instruction: 'Investigate the price.', mandatory: true, allowInference: false }];
    const unchecked = { recordKey: 'camp-1', fieldPath: 'price', status: 'not_checked', evidence: [] };
    expect((await extractRecord({ ...input, rules }, adapter([unchecked]))).issues).toContainEqual({ fieldPath: 'price', code: 'mandatory_unchecked' });
    const unknown = await extractRecord(input, adapter([{ ...unchecked, status: 'unknown' }]));
    expect(unknown.facts[1]?.status).toBe('unknown');
    expect(unknown.data).not.toHaveProperty('price');
    const invalid = await extractRecord(input, adapter([{ ...unchecked, status: 'unknown', value: 40 }]));
    expect(invalid.issues).toContainEqual({ fieldPath: 'price', code: 'unresolved_value' });
    const missing = await extractRecord(input, adapter([{ ...unchecked, status: 'observed', evidence }]));
    expect(missing.issues).toContainEqual({ fieldPath: 'price', code: 'missing_value' });
  });

  it.each([
    { response: [fact('extra', 40)] },
    { response: [{ ...fact('price', 40), recordKey: 'other' }] },
    { response: [fact('price', 40), fact('price', 41)] },
    { response: [{ ...fact('price', 40), confidence: 2 }] },
    { response: [{ ...fact('price', 40), extractionMethod: 'untrusted override' }] },
    { response: { facts: [fact('price', 40)] } }
  ])('rejects malformed or ambiguous provider output: %j', async ({ response }) => {
    await expect(extractRecord(input, adapter(response))).rejects.toThrow();
  });

  it('fails unsupported schemas and oversized sources before calling the adapter', async () => {
    const extract = vi.fn(async () => []);
    const fixture = { id: 'fixture', extract };
    await expect(extractRecord({ ...input, schema: { type: 'object', properties: { nested: { type: 'object' } } } }, fixture)).rejects.toThrow('closed properties');
    await expect(extractRecord({ ...input, sources: [{ ...source, text: 'x'.repeat(100_001) }] }, fixture)).rejects.toThrow('budget');
    await expect(extractRecord({ ...input, sources: [source, source] }, fixture)).rejects.toThrow('Duplicate');
    expect(extract).not.toHaveBeenCalled();
  });

  it('propagates cancellation even when the adapter ignores the signal', async () => {
    const controller = new AbortController();
    const pending = extractRecord({ ...input, signal: controller.signal }, { id: 'fixture', extract: async () => new Promise(() => {}) });
    controller.abort(new Error('Cancelled by caller'));
    await expect(pending).rejects.toThrow('Cancelled by caller');
  });

  it('enforces timeout and propagates adapter failures without returning a partial draft', async () => {
    await expect(extractRecord({ ...input, timeoutMs: 5 }, {
      id: 'slow-fixture', extract: async () => new Promise(resolve => setTimeout(() => resolve([]), 50))
    })).rejects.toThrow();
    await expect(extractRecord(input, { id: 'failed-fixture', extract: async () => { throw new Error('Provider unavailable'); } })).rejects.toThrow('Provider unavailable');
  });
});

it('validates evidence-backed structured values as one root fact and rejects invalid nested data',async()=>{
 const structured={type:'object',additionalProperties:false,required:['schedule'],properties:{schedule:{type:'object',additionalProperties:false,required:['days'],properties:{days:{type:'array',maxItems:7,items:{type:'string',enum:['MONDAY','TUESDAY']}}}}}};
 const request={...input,schema:structured};
 const result=await extractRecord(request,adapter([fact('schedule',{days:['MONDAY']})]));
 expect(result.data).toEqual({schedule:{days:['MONDAY']}});
 expect(result.validation.valid).toBe(true);
 const bad=await extractRecord(request,adapter([fact('schedule',{days:['INVALID']})]));
 expect(bad.data).not.toHaveProperty('schedule');
 expect(bad.issues).toContainEqual({fieldPath:'schedule',code:'invalid_value'});
});
