import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStorage, openSnapshots } from '../../storage/src/index.js';
import { processNextJob } from '../../crawler/src/worker.js';
import { parseHtml } from '../../crawler/src/html.js';
import { extractRecord } from './index.js';

it('extracts a draft from a published crawler snapshot and preserves its page provenance', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'extraction-pipeline-'));
  const queue = openStorage(':memory:');
  try {
    const snapshots = openSnapshots(directory);
    const url = 'https://example.com/camp';
    queue.addProvider({ id: 'provider', name: 'Fixture provider', website: url });
    queue.enqueueJob({ id: 'page-1', runId: 'run-1', providerId: 'provider', url, maxAttempts: 1, now: 100 });
    const crawled = await processNextJob(
      queue, snapshots, { allowedOrigins: ['https://example.com'], timeoutMs: 1000, maxBytes: 1000, maxRedirects: 0 },
      async () => new Response('<main>Summer camp costs 40 dollars.</main><script>ignore me</script>'),
      { leaseMs: 2000, retryDelayMs: 0, now: () => 100 }
    );
    expect(crawled.state).toBe('done');
    const page = queue.latestPage('provider', url)!;
    const body = await snapshots.read(String(page.hash));
    const parsed = parseHtml(body.toString('utf8'), String(page.final_url), ['https://example.com']);
    expect(parsed.text).not.toContain('ignore me');
    const result = await extractRecord({
      providerId: 'provider', recordKey: 'camp',
      schema: { type: 'object', properties: { price: { type: 'number' } }, required: ['price'], additionalProperties: false },
      sources: [{ sourceUrl: String(page.final_url), pageVersionId: String(page.job_id), text: parsed.text }], rules: []
    }, {
      id: 'local-fixture',
      extract: async request => [{
        recordKey: request.recordKey, fieldPath: 'price', value: 40, status: 'observed',
        evidence: [{ sourceUrl: request.sources[0]!.sourceUrl, pageVersionId: request.sources[0]!.pageVersionId, snippet: '40 dollars' }]
      }]
    });
    expect(result).toMatchObject({ data: { price: 40 }, approval: 'draft', status: 'validated' });
    expect(result.facts[0]?.evidence[0]?.pageVersionId).toBe('page-1');
    expect(queue.saveExtractionRevision(result.snapshot).inserted).toBe(true);
    expect(queue.saveExtractionRevision(result.snapshot).inserted).toBe(false);
    const stored = queue.getExtractionRevision('provider', result.revisionId)!;
    expect(JSON.parse(stored.json).data).toEqual({ price: 40 });
    expect(queue.latestExtractionRevision('provider', 'camp')?.hash).toBe(result.revisionId);
    queue.reviewExtractionRevision({ id: 'fixture-review', providerId: 'provider', revisionId: result.revisionId,
      reviewer: 'fixture-reviewer', reason: 'Compared against stored source.', decision: 'approve', expectedApprovedRevision: null });
    const exported = queue.exportApprovedRecords('provider');
    expect(JSON.parse(exported.json).records[0]).toMatchObject({ revisionId: result.revisionId, data: { price: 40 } });
  } finally {
    queue.close();
    await rm(directory, { recursive: true, force: true });
  }
});
