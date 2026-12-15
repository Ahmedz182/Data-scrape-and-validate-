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

## Reviewer decisions and approved export

SQLite migration 8 adds an append-only review log without modifying draft payloads. `reviewExtractionRevision(input, now?)` takes a unique operation `id`, `providerId`, `revisionId`, `decision` (`approve` or `reject`), `reviewer`, `reason`, and `expectedApprovedRevision` (the currently approved hash, or `null` for the first approval). The expected hash is checked inside a write transaction so a stale reviewer cannot silently replace another approval. Repeating the same operation ID and input is idempotent; reusing an ID with different input fails. Review history is available through `listExtractionReviews(providerId, recordKey)`.

Approval independently recompiles the draft's JSON Schema and checks its projected data, rejects outstanding QA issues and unresolved facts, and checks that projection values match cited facts. Rule-permitted inferred facts additionally require `allowInferred: true` from the reviewer. This initial export policy requires every fact to be resolved; exporting unresolved required or optional values needs a later explicit policy. Schema/citation checks do not establish semantic truth: the reviewer must inspect the evidence. Reviewer names are audit metadata supplied by the caller; authentication and reviewer authorization belong to the future application layer.

A rejection records a decision about a draft and leaves the approved export unchanged. A rejected draft can later receive a new approval operation after further review. Rejection cannot revoke a revision that was already approved. Approving a different draft replaces the active approved selection for that record while preserving prior drafts and review history. Explicit revocation, withdrawal/deletion policy and automated retention controls remain pending.

`exportApprovedRecords(providerId)` returns deterministic `{ hash, json }` containing a format-version-1 envelope. Its `records` array includes one latest explicitly approved revision per record, sorted by record key, with schema, projected data, facts, source references and reviewer metadata. A provider with no approvals exports an empty array; an unknown provider is rejected. Export uses a consistent read transaction and rechecks draft integrity and schema validity. The hash identifies the exact export content; callers can save the returned JSON to their chosen destination. Files are not written automatically.

New, failed, unresolved or rejected drafts do not remove or replace approved records. Retrying an extraction does not implicitly approve it. Approvals remain separate from immutable draft snapshots, whose own `approval` field continues to be `draft`.

## Current limits

The first slice supports 1–100 flat, explicitly typed scalar fields. Nested records, arrays, references and composition need a later mapping/IR implementation. Input is limited to 20 unique page versions and 100,000 total text characters. The default deadline is 30 seconds, configurable from 1 to 120,000 milliseconds. Output has at most one fact per field and 20 evidence entries per fact, with bounded scalar strings and snippets.

Persistent extraction jobs are now available through [the orchestration package](ORCHESTRATION.md), including bounded retries, snapshot verification and atomic publication. Direct draft APIs remain available for trusted callers.

API/CLI profiles and context budgets are implemented in [provider configuration](PROVIDERS.md), with [strong-key entity resolution](ENTITY_RESOLUTION.md) available to scheduling. Context is an optional `{ entries, maxCharacters }` input; selected entries reach the adapter and selection metadata is part of the draft/revision hash. Existing context-free drafts keep their original envelope shape and hash behavior.

Still pending: authenticated live provider verification, tokenizer-specific and persistent spending budgets, fuzzy/nested entity resolution, a continuous worker service, explicit revocation and retention/deletion policies, and destination-specific exports. Phase 2's Linux browser-isolation acceptance blocker remains unresolved; these features do not bypass it.

Provider profiles can now be edited and checked in the [local Settings app](SETTINGS_APP.md). The [current Gaggle/Povio baseline](CURRENT_DOMAIN_MODEL.md) is adopted as the target domain, while this extractor remains flat and generic.


## Captured evidence review

The local review UI now compares a draft's scalar projection with the currently approved revision and displays field-specific facts, quotations, rules and QA blockers. The authenticated `/api/workspace/draft/source` read requires provider ID, revision ID, page ID and field name. It verifies draft ownership and field/page evidence membership, then reads a bounded local snapshot, validates its HTML hash and checks the normalized-text SHA-256 against the immutable draft. Only exact literal quote matches yield offsets. No external fetch or model call occurs. This review aid does not add semantic entailment checking, make unresolved facts approvable or change the approval/export contract. See [the workspace review flow](SETTINGS_APP.md#review-evidence-and-compare-revisions).


## Frozen catalog targets

New jobs created from the workspace, including batch previews, carry an optional version-1 `target`: the record UUID, kind, name and catalog version, the provider reference, and applicable offering and venue references. A session uses its own venue even when its offering has a different primary venue. These are minimal catalog labels; no editorial values, source identities, raw metadata or current pricing are included. Reference labels are bounded to 255 characters and references use domain UUIDs. This target metadata is separate from the recipe's character-budgeted context.

The target is validated against job provider/record identity, included in the immutable plan and draft hash, passed as data to the adapter, bound during publication and retained in approved exports. Adapter mutations cannot change the frozen draft. Review displays queued labels/version and flags a changed current record version. Catalog edits after queueing do not rewrite the target or its source selection. Older targetless jobs/drafts remain compatible and retain their original envelope shape.

The provider instructions treat target labels as untrusted selectors, not observed evidence. They request unknown values when a page cannot distinguish the target. Exact page-version/quote checks still apply to every observed value. The shared-page test uses a deterministic adapter; it demonstrates context delivery, not real-model semantic accuracy. Automatic entity discovery, semantic entailment checking, date/venue conflict resolution and authenticated live-provider acceptance remain pending.
