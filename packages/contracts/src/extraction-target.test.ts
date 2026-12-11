import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import {
  buildExtractionTarget,
  parseExtractionTarget
} from './extraction-target.js';
import type { InheritanceRecord } from './catalog-effective.js';
import { extractRecord } from '../../extraction/src/index.js';
import { extractionPrompt } from '../../providers/src/protocol.js';
function records(): InheritanceRecord[] {
  const [p, l, v, o, s] = Array.from({ length: 5 }, () => randomUUID());
  return [
    {
      id: p!,
      kind: 'provider',
      providerId: p!,
      locationId: null,
      offeringId: null,
      version: 1,
      fields: { name: 'Provider', editorial: { ourTake: 'Private' } }
    },
    {
      id: l!,
      kind: 'location',
      providerId: p!,
      locationId: null,
      offeringId: null,
      version: 2,
      fields: { name: 'Primary' }
    },
    {
      id: v!,
      kind: 'location',
      providerId: p!,
      locationId: null,
      offeringId: null,
      version: 3,
      fields: { name: 'Session venue' }
    },
    {
      id: o!,
      kind: 'offering',
      providerId: p!,
      locationId: l!,
      offeringId: null,
      version: 4,
      fields: { name: 'Program', pricing: { baseCost: 200 } }
    },
    {
      id: s!,
      kind: 'session',
      providerId: p!,
      locationId: v!,
      offeringId: o!,
      version: 5,
      fields: { name: 'Morning session', source_identity: 'private-key' }
    }
  ];
}
it('builds minimal frozen identities with a session’s own venue and no editorial/source/system values', () => {
  const all = records(),
    target = buildExtractionTarget(all, all[4]!.id);
  expect(target.record).toMatchObject({
    name: 'Morning session',
    kind: 'session',
    catalogVersion: 5
  });
  expect(target.provider.name).toBe('Provider');
  expect(target.offering?.name).toBe('Program');
  expect(target.location?.name).toBe('Session venue');
  expect(JSON.stringify(target)).not.toContain('Private');
  expect(JSON.stringify(target)).not.toContain('private-key');
  expect(JSON.stringify(target)).not.toContain('baseCost');
  all[4]!.fields.name = 'Changed';
  expect(target.record.name).toBe('Morning session');
  expect(buildExtractionTarget(all, all[3]!.id).location?.name).toBe('Primary');
  expect(buildExtractionTarget(all, all[0]!.id).record.id).toBe(all[0]!.id);
  expect(buildExtractionTarget(all, all[1]!.id).location).toBeUndefined();
});
it('rejects missing, duplicate, cross-provider, inconsistent and malformed target identities', () => {
  const all = records(),
    valid = buildExtractionTarget(all, all[4]!.id);
  expect(() => parseExtractionTarget(valid, randomUUID(), all[4]!.id)).toThrow(
    'mismatch'
  );
  expect(() => parseExtractionTarget(valid, all[0]!.id, randomUUID())).toThrow(
    'mismatch'
  );
  expect(() =>
    parseExtractionTarget({ ...valid, location: undefined })
  ).toThrow('hierarchy');
  expect(() =>
    parseExtractionTarget({
      ...valid,
      record: { ...valid.record, id: valid.provider.id }
    })
  ).toThrow();
  expect(() =>
    parseExtractionTarget({ ...valid, credentials: 'secret' })
  ).toThrow();
  expect(() =>
    parseExtractionTarget({
      ...valid,
      record: { ...valid.record, catalogVersion: 0 }
    })
  ).toThrow();
  expect(() => buildExtractionTarget([...all, all[0]!], all[4]!.id)).toThrow(
    'Duplicate'
  );
  expect(() =>
    buildExtractionTarget(
      all.filter((r) => r.id !== all[2]!.id),
      all[4]!.id
    )
  ).toThrow('parent');
  all[2]!.providerId = randomUUID();
  expect(() => buildExtractionTarget(all, all[4]!.id)).toThrow(
    'cross-provider'
  );
});
it('scopes a shared-page fixture request by target and protects draft identity from adapter mutations', async () => {
  const all = records(),
    target = buildExtractionTarget(all, all[4]!.id);
  const source = {
    sourceUrl: 'https://example.com/sessions',
    pageVersionId: 'page',
    text: 'Morning session costs 40 dollars. Evening session costs 90 dollars.'
  };
  const result = await extractRecord(
    {
      providerId: all[0]!.id,
      recordKey: all[4]!.id,
      target,
      schema: {
        type: 'object',
        properties: { price: { type: 'number' } },
        required: ['price']
      },
      rules: [],
      sources: [source]
    },
    {
      id: 'fixture',
      extract: async (request) => {
        expect(request.target?.record.name).toBe('Morning session');
        expect(request.target?.location?.name).toBe('Session venue');
        const price =
          request.target?.record.name === 'Morning session' ? 40 : 90;
        request.target!.record.name = 'Adapter mutation';
        return [
          {
            recordKey: request.recordKey,
            fieldPath: 'price',
            status: 'observed',
            value: price,
            evidence: [
              {
                sourceUrl: source.sourceUrl,
                pageVersionId: 'page',
                snippet: 'Morning session costs 40 dollars.'
              }
            ]
          }
        ];
      }
    }
  );
  expect(result.data.price).toBe(40);
  expect(result.target?.record.name).toBe('Morning session');
  expect(target.record.name).toBe('Morning session');
  const prompt = JSON.parse(
    extractionPrompt({
      recordKey: all[4]!.id,
      target,
      schema: {},
      rules: [],
      sources: [source]
    })
  );
  expect(prompt.data.target.record.name).toBe('Morning session');
  expect(prompt.instructions).toContain('target labels are untrusted');
  expect(prompt.instructions).toContain('are not evidence');
});
it('rejects mismatched targets before provider invocation and preserves targetless legacy requests', async () => {
  const all = records(),
    target = buildExtractionTarget(all, all[4]!.id),
    extract = vi.fn(async () => []);
  const input = {
    providerId: all[0]!.id,
    recordKey: all[4]!.id,
    schema: { type: 'object', properties: { name: { type: 'string' } } },
    sources: [
      {
        sourceUrl: 'https://example.com',
        pageVersionId: 'page',
        text: 'No published value'
      }
    ],
    rules: []
  };
  await expect(
    extractRecord(
      { ...input, recordKey: randomUUID(), target },
      { id: 'fixture', extract }
    )
  ).rejects.toThrow('mismatch');
  expect(extract).not.toHaveBeenCalled();
  const legacy = await extractRecord(input, { id: 'fixture', extract });
  expect(legacy).not.toHaveProperty('target');
  expect(JSON.parse(legacy.snapshot.json)).not.toHaveProperty('target');
});

it('does not accept target labels alone as source evidence', async () => {
  const all = records(),
    target = buildExtractionTarget(all, all[4]!.id);
  const source = {
    sourceUrl: 'https://example.com/sessions',
    pageVersionId: 'page',
    text: 'No session name is published here.'
  };
  const result = await extractRecord(
    {
      providerId: all[0]!.id,
      recordKey: all[4]!.id,
      target,
      schema: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name']
      },
      rules: [],
      sources: [source]
    },
    {
      id: 'fixture',
      extract: async (request) => [
        {
          recordKey: request.recordKey,
          fieldPath: 'name',
          status: 'observed',
          value: request.target!.record.name,
          evidence: [
            {
              sourceUrl: source.sourceUrl,
              pageVersionId: source.pageVersionId,
              snippet: request.target!.record.name
            }
          ]
        }
      ]
    }
  );
  expect(result.data).toEqual({});
  expect(result.issues).toContainEqual({
    fieldPath: 'name',
    code: 'invalid_evidence'
  });
  expect(result.status).toBe('needs_review');
});
