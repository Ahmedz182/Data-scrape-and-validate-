export type ValueStatus = 'observed' | 'inferred' | 'unknown' | 'not_applicable' | 'conflicting' | 'not_checked';

export interface SourceEvidence {
  sourceUrl: string;
  pageVersionId: string;
  snippet: string;
}

export interface CandidateFact {
  recordKey: string;
  parentRecordKey?: string;
  fieldPath: string;
  value?: unknown;
  status: ValueStatus;
  evidence: readonly SourceEvidence[];
  extractionMethod: string;
  confidence?: number;
}

export interface RunSnapshot {
  schemaVersionId: string;
  rulesetVersionId: string;
  contextVersionId: string;
  crawlPolicyVersionId: string;
  qaPolicyVersionId: string;
  modelRoutingVersionId: string;
  resolvedConfigurationJson: string;
  hash: string;
}

export * from './catalog-mapping.js';
export * from './catalog-effective.js';
export * from './extraction-target.js';
export * from './structured-values.js';

export * from './catalog-lifecycle.js';

export * from './collection-limits.js';
