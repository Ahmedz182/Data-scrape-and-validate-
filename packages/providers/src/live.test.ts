import { expect, it } from 'vitest';
import { createProviderAdapter } from './index.js';
import { extractRecord } from '../../extraction/src/index.js';

it.skipIf(process.env.RUN_LIVE_AI_TESTS !== '1')('extracts a public synthetic fixture using an explicitly selected live API or CLI profile', async () => {
  if (!process.env.LIVE_AI_PROFILE_JSON) throw new Error('Set LIVE_AI_PROFILE_JSON and configure API credentials or CLI login before opting in');
  const adapter = createProviderAdapter(JSON.parse(process.env.LIVE_AI_PROFILE_JSON));
  const result = await extractRecord({ providerId: 'live-fixture', recordKey: 'camp', timeoutMs: 120_000,
    schema: { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] }, rules: [],
    sources: [{ sourceUrl: 'https://example.com/camp', pageVersionId: 'synthetic-fixture-v1', text: 'Camp costs 40 dollars.' }] }, adapter);
  expect(result.data.price).toBe(40);
  expect(result.validation.valid).toBe(true);
  expect(result.approval).toBe('draft');
}, 130_000);
