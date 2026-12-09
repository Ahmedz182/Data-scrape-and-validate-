# Resumable extraction jobs

`packages/orchestration` connects published crawler snapshots to the extraction engine and immutable draft storage. It can use [application-selected API/CLI profiles](PROVIDERS.md) through `createConfiguredExtractionWorker`. This remains a bounded single-job worker API; no background service starts automatically. Default tests use fixtures and require no credentials, browser or network access.

## Scheduling

Call `scheduleExtraction(storage, input)` with a job `id`, provider ID, a stable record key or strong entity `identity`, adapter ID, JSON Schema, rules and 1–20 unique `pageVersionIds`. Every page must already be published for that provider. The scheduler captures its final URL and content snapshot hash, sorts the source references and saves a content-addressed plan using configuration storage. [Entity conflicts](ENTITY_RESOLUTION.md) stop scheduling. Optional context entries and their character budget are also bound to the plan and checked at publication.

Plans bind schema, rules, source versions/hashes and these limits:

- `timeoutMs`: 30,000 by default, between 1 and 120,000.
- `maxHtmlBytes`: 1,000,000 by default, at most 5,000,000 across all source snapshots.
- `generation`: 1 by default; increment it to deliberately reprocess the same source versions.
- `maxAttempts`: 3 by default, between 1 and 10, stored as immutable job metadata.

The returned `{ configurationHash, inserted }` reports whether the provider/record/adapter/plan combination was newly queued. A duplicate job is not scheduled, even with a different requested ID. An intentional rerun can still reuse the same draft revision when its result is unchanged. The adapter ID must identify its model/prompt/configuration version; changing adapter behavior without changing its ID is outside this queue's reproducibility guarantee.

## Worker and persistence

Call `processNextExtraction(storage, snapshots, adapter, { leaseMs, retryDelayMs, signal?, now? })`. Use `openSnapshots` for production snapshot reads. A worker claims only jobs matching `adapter.id`. The lease must exceed the plan's adapter timeout. The worker loads the immutable plan, rechecks provider ownership and captured source metadata, and reads integrity-checked HTML within the total byte budget. It parses HTML with the existing crawler parser before passing plain text to `extractRecord`.

The source text supplied to the adapter therefore comes from stored snapshot bytes instead of arbitrary caller text. Direct `extractRecord` and direct draft-saving APIs retain their documented trusted-caller requirements. The worker/API code is trusted executable code, not an authentication or adversarial-code sandbox.

SQLite migration 9 stores job state, bounded attempts, delayed retry times, lease tokens and result references. Job identity cannot be updated. Finishing a job and saving its immutable draft/source links occur in one transaction. Publication rechecks the live lease token, plan/schema/rules, record/provider/adapter identity and source metadata. A stale worker cannot publish a draft or mark a reclaimed job complete. A failed completion write rolls the draft save back too.

Worker return states are `idle`, `done`, `attempt_failed` and `lease_lost`. Query `getExtractionJob(providerId, id)` for state, attempt count, result revision and the fixed failure code. Raw provider error messages are not persisted. A recovered worker can reclaim an expired lease until the attempt limit; after exhaustion, a later claim marks the job failed. The caller must run or schedule further worker invocations; no daemon is started automatically.

## Failure and review behavior

Adapter failures, malformed output and unavailable/corrupted sources consume an attempt and use the configured retry delay. A lease lost during processing cannot be finished by the old token. Cancellation before claiming leaves jobs untouched; cancellation after claiming follows the same bounded retry/expiry rules. There is no heartbeat API for this first bounded worker, so source loading/parsing must also fit within the lease. Source-loading filesystem reads are size-bounded but are not preempted by the adapter deadline.

Extraction work is at least once: a crash or lease expiry may cause another adapter invocation. External requests/billing cannot be made exactly once by SQLite publication fencing. Live providers will need their own request idempotency and spending controls.

A structurally valid extraction result with unknown values is saved as a review-needed draft, and its job completes. The queue does not auto-approve it, retry it to invent missing values, or replace any approved export. Approval remains a separate explicit review operation.

Still pending: authenticated live provider verification, tokenizer-specific and persistent spending budgets, fuzzy/nested entity resolution, continuous worker service, authenticated review UI, deployment and the Linux browser-isolation acceptance check. Phase 3 and Phase 4 exit criteria are not yet complete.

The local [Settings UI](SETTINGS_APP.md) now handles provider configuration and connection checks. Gaggle hierarchy-specific scheduling remains subject to the [current model gaps](CURRENT_DOMAIN_MODEL.md).
