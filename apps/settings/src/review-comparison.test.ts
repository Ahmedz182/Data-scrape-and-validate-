import { expect, it } from 'vitest';
import { compareReviewValues } from './review-comparison.js';
const schema = { type: 'object' };
it('compares additions, removals, changes and unchanged scalar values without losing absent/null/false/zero/empty distinctions', () => {
  const baseline = {
    schema,
    data: {
      removed: null,
      nullToFalse: null,
      sameZero: 0,
      sameFalse: false,
      sameEmpty: '',
      sameNull: null,
      changed: 'old'
    }
  };
  const draft = {
    schema,
    data: {
      added: null,
      nullToFalse: false,
      sameZero: 0,
      sameFalse: false,
      sameEmpty: '',
      sameNull: null,
      changed: 'new'
    }
  };
  const original = structuredClone({ baseline, draft });
  const result = compareReviewValues(draft, baseline, 'approved');
  expect(result.counts).toEqual({
    added: 1,
    removed: 1,
    changed: 2,
    unchanged: 4
  });
  expect(result.fields.find((f) => f.path === 'removed')).toMatchObject({
    previous: { present: true, value: null },
    proposed: { present: false },
    status: 'removed'
  });
  expect(result.fields.find((f) => f.path === 'added')).toMatchObject({
    previous: { present: false },
    proposed: { present: true, value: null },
    status: 'added'
  });
  expect(result.fields.find((f) => f.path === 'nullToFalse')).toMatchObject({
    previous: { value: null },
    proposed: { value: false },
    status: 'changed'
  });
  expect({ baseline, draft }).toEqual(original);
});
it('compares schema and mapping changes independently of field values and ignores object-key order', () => {
  const mapping = {
    version: 1,
    targetKind: 'offering',
    fields: [{ sourceField: 'cost', targetPath: 'pricing.baseCost' }]
  };
  const before = {
    schema: { type: 'object', properties: { cost: { type: 'number' } } },
    data: { cost: 40 },
    catalogMapping: mapping
  };
  const reordered = {
    schema: { properties: { cost: { type: 'number' } }, type: 'object' },
    data: { cost: 40 },
    catalogMapping: {
      fields: mapping.fields,
      targetKind: 'offering',
      version: 1
    }
  };
  expect(compareReviewValues(reordered, before, 'hash')).toMatchObject({
    schemaChanged: false,
    mappingChanged: false,
    counts: { unchanged: 1 }
  });
  expect(
    compareReviewValues(
      {
        ...before,
        schema: { type: 'object' },
        catalogMapping: { ...mapping, targetKind: 'session' }
      },
      before,
      'hash'
    )
  ).toMatchObject({
    schemaChanged: true,
    mappingChanged: true,
    counts: { unchanged: 1 }
  });
});
it('handles a missing baseline and comparing a revision with itself', () => {
  const draft = { schema, data: { name: 'Camp' } };
  expect(compareReviewValues(draft, null, null)).toMatchObject({
    baselineRevisionId: null,
    schemaChanged: false,
    mappingChanged: false,
    counts: { added: 1 }
  });
  expect(compareReviewValues(draft, draft, 'same')).toMatchObject({
    baselineRevisionId: 'same',
    counts: { added: 0, removed: 0, changed: 0, unchanged: 1 }
  });
});
