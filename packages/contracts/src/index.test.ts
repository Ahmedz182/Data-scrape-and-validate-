import { describe, expect, it } from 'vitest';
import type { CandidateFact } from './index.js';

describe('candidate fact contract', () => {
  it('represents an unknown price without fabricating a value', () => {
    const fact: CandidateFact = {
      recordKey: 'offering-1',
      fieldPath: 'price',
      status: 'unknown',
      evidence: [],
      extractionMethod: 'static'
    };
    expect(fact.status).toBe('unknown');
    expect(fact).not.toHaveProperty('value');
  });
});
