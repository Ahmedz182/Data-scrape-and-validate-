import { canonicalJson } from '../../../packages/configuration/src/index.js';
interface ReviewProjection {
  data: Record<string, unknown>;
  schema: unknown;
  catalogMapping?: unknown;
}
const equal = (a: unknown, b: unknown) =>
  canonicalJson(JSON.parse(JSON.stringify(a ?? null))) ===
  canonicalJson(JSON.parse(JSON.stringify(b ?? null)));
const valueAt = (data: Record<string, unknown>, path: string) =>
  Object.hasOwn(data, path)
    ? { present: true, value: data[path] }
    : { present: false };
/** Compare stored scalar projections, keeping absence distinct from null/false/empty values. */
export function compareReviewValues(
  draft: ReviewProjection,
  baseline: ReviewProjection | null,
  baselineRevisionId: string | null
) {
  const before = baseline?.data ?? {};
  const fields = [
    ...new Set([...Object.keys(before), ...Object.keys(draft.data)])
  ]
    .sort()
    .map((path) => {
      const previous = valueAt(before, path),
        proposed = valueAt(draft.data, path);
      const status = !previous.present
        ? 'added'
        : !proposed.present
          ? 'removed'
          : equal(previous.value, proposed.value)
            ? 'unchanged'
            : 'changed';
      return { path, previous, proposed, status };
    });
  return {
    baselineRevisionId,
    schemaChanged: !!baseline && !equal(baseline.schema, draft.schema),
    mappingChanged:
      !!baseline && !equal(baseline.catalogMapping, draft.catalogMapping),
    fields,
    counts: {
      added: fields.filter((f) => f.status === 'added').length,
      removed: fields.filter((f) => f.status === 'removed').length,
      changed: fields.filter((f) => f.status === 'changed').length,
      unchanged: fields.filter((f) => f.status === 'unchanged').length
    }
  };
}
