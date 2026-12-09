# Extraction foundation (Phase 3)

`packages/extraction` adds an adapter boundary and draft-record QA for one caller-identified record at a time. It does not select or call a remote AI provider. The tests use local fixture adapters, including one that reads a snapshot published by the crawler worker.

## Input and adapter contract

Call `extractRecord(input, adapter)` with a provider ID, a stable caller-chosen record key, an object JSON Schema, extraction rules, and source pages containing `sourceUrl`, `pageVersionId`, and plain `text`. Use provider-owned page observations and integrity-checked snapshots; source ownership and page-version authenticity remain the caller's responsibility. HTML should be converted to text with the crawler's parser first.

The adapter implements `id` and `extract(request, { signal })`. It receives a separate copy of the schema, rules, record key and sources. It returns an array of objects with `recordKey`, `fieldPath`, `status`, `evidence`, an optional scalar `value`, and optional `confidence` between 0 and 1. Evidence includes `sourceUrl`, `pageVersionId`, and a verbatim `snippet`. The engine sets `extractionMethod` from the adapter ID.

Treat source text as untrusted data when implementing an AI adapter. The engine does not grant the adapter tools, browser access or authority to execute source instructions. An adapter implementation is trusted executable code and needs its own credential, network, prompt-injection, output-size and spending controls. Aborting the engine signals the adapter and stops waiting; adapters must cooperate to stop remote work and billing.

## QA behavior

- Wrong record keys, duplicate or unknown fields, non-scalar values and malformed responses reject the entire extraction.
- Resolved facts need a value and at least one exact quotation from the cited input page version and URL. Invalid citations or field values become explicit unknown facts and produce issues.
- Inference needs at least one applicable rule and permission from every applicable rule. Permitted inference still requires review.
- Unresolved statuses cannot carry values. Missing fields remain unknown; mandatory rules cannot remain `not_checked` without an issue.
- Only accepted observed/inferred values enter `data`. The complete projection is validated against the original schema without coercion or fabricated defaults. Missing required fields therefore leave validation errors.
- Every result has `approval: 'draft'`. `status: 'validated'` means the schema and mechanical citation checks passed with observed facts; it does not establish semantic correctness or human approval. A real quotation can still be used to support an incorrect interpretation.

Provider ID and record key produce a deterministic `entityId`. Canonical schema, accepted facts, applicable rules and identity produce a content-based `revisionId`. Adapter response ordering does not change it. These IDs do not perform entity matching and do not persist or approve record versions.

## Current limits

The first slice supports 1–100 flat, explicitly typed scalar fields. Nested records, arrays, references and composition need a later mapping/IR implementation. Input is limited to 20 unique page versions and 100,000 total text characters. The default deadline is 30 seconds, configurable from 1 to 120,000 milliseconds. Output has at most one fact per field and 20 evidence entries per fact, with bounded scalar strings and snippets.

Still pending: an authorized live AI provider and model, context integration and model budgets, persistent extraction jobs/results, entity resolution, reviewer decisions, approved version history and export. Phase 2's Linux browser-isolation acceptance blocker remains unresolved; this extraction foundation does not bypass it.
