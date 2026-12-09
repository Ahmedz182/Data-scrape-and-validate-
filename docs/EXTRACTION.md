# Extraction foundation (Phase 3)

`packages/extraction` adds an adapter boundary and draft-record QA for one caller-identified record at a time. It does not select or call a remote AI provider. The tests use local fixture adapters, including one that reads a snapshot published by the crawler worker.

## Input and adapter contract

Call `extractRecord(input, adapter)` with a provider ID, a stable caller-chosen record key, an object JSON Schema, extraction rules, and source pages containing `sourceUrl`, `pageVersionId`, and plain `text`. Use provider-owned page observations and integrity-checked snapshots. HTML should be converted to text with the crawler's parser first. The extraction-only call accepts caller-supplied sources; saving its result additionally checks source ownership against stored observations.

The adapter implements `id` and `extract(request, { signal })`. It receives a separate copy of the schema, rules, record key and sources. It returns an array of objects with `recordKey`, `fieldPath`, `status`, `evidence`, an optional scalar `value`, and optional `confidence` between 0 and 1. Evidence includes `sourceUrl`, `pageVersionId`, and a verbatim `snippet`. The engine sets `extractionMethod` from the adapter ID.

Treat source text as untrusted data when implementing an AI adapter. The engine does not grant the adapter tools, browser access or authority to execute source instructions. An adapter implementation is trusted executable code and needs its own credential, network, prompt-injection, output-size and spending controls. Aborting the engine signals the adapter and stops waiting; adapters must cooperate to stop remote work and billing.

## QA behavior

- Wrong record keys, duplicate or unknown fields, non-scalar values and malformed responses reject the entire extraction.
- Resolved facts need a value and at least one exact quotation from the cited input page version and URL. Invalid citations or field values become explicit unknown facts and produce issues.
- Inference needs at least one applicable rule and permission from every applicable rule. Permitted inference still requires review.
- Unresolved statuses cannot carry values. Missing fields remain unknown; mandatory rules cannot remain `not_checked` without an issue.
- Only accepted observed/inferred values enter `data`. The complete projection is validated against the original schema without coercion or fabricated defaults. Missing required fields therefore leave validation errors.
- Every result has `approval: 'draft'`. `status: 'validated'` means the schema and mechanical citation checks passed with observed facts; it does not establish semantic correctness or human approval. A real quotation can still be used to support an incorrect interpretation.

Provider ID and record key produce a deterministic `entityId`. The complete canonical draft envelope produces a content-based `revisionId`. It includes schema, rules, facts, projection, validation, QA issues, provider/record identity and every source's URL, page version and text SHA-256. This distinguishes failed extractions with different issues even when they yield identical unknown facts. Adapter response ordering does not change the ID. These IDs do not perform entity matching or approve record versions.

## Persistent draft revisions

`extractRecord` now also returns `snapshot: { hash, json }`, a format-version-1 draft envelope. Pass the snapshot from the trusted extraction engine to `storage.saveExtractionRevision(snapshot, now?)` to save it. The storage layer checks its content hash, draft status, identity and source references. Each source must match a published `page_observations` row by provider ID, job ID and final URL. It does not independently repeat field QA, verify the source-text hash against stored HTML, or establish semantic correctness; use the integrity-checked snapshot/parser flow shown in `pipeline.test.ts` rather than arbitrary text supplied by an external caller.

SQLite migration 7 adds immutable entity, revision and source-link tables. Saving all three is one transaction: failed provenance writes leave no partial entity or revision. Identical snapshots return `inserted: false`, preserve the original timestamp and do not move the latest revision backward. A changed snapshot creates another revision without overwriting history. History order is insertion sequence, independent of caller-provided timestamps. The caller controls when a draft is saved; extraction does not write automatically.

Read snapshots with `getExtractionRevision(providerId, hash)`, `listExtractionRevisions(providerId, recordKey)` or `latestExtractionRevision(providerId, recordKey)`. Reads return `{ hash, json, createdAt }` and verify the payload hash. Queries scope records to the supplied provider; this library API is not a user-authentication boundary. Stored records remain drafts and cannot update or delete earlier versions through these APIs.

Revision hashes from the initial, unstored extraction prototype change because the versioned envelope now covers QA and sources. Existing database versions 0–6 migrate on open; no previously persisted extraction revision format existed. Tests cover a populated version-6 upgrade, restart recovery, deduplication, historical ordering, failed-write rollback and mutation rejection.

## Current limits

The first slice supports 1–100 flat, explicitly typed scalar fields. Nested records, arrays, references and composition need a later mapping/IR implementation. Input is limited to 20 unique page versions and 100,000 total text characters. The default deadline is 30 seconds, configurable from 1 to 120,000 milliseconds. Output has at most one fact per field and 20 evidence entries per fact, with bounded scalar strings and snippets.

Still pending: an authorized live AI provider and model, context integration and model budgets, persistent extraction job orchestration, entity resolution, reviewer decisions, approved version history, retention/deletion policies and export. Phase 2's Linux browser-isolation acceptance blocker remains unresolved; draft persistence does not bypass it.
