# Roadmap

Documentation baseline and initial TypeScript scaffold started 2026-12-08. Phase 0 benchmark remains pending; Phase 1 foundation is partially implemented (contracts, JSON Schema validation, configuration snapshots). No phase exit criteria have been verified.

| Phase | Scope | Exit criteria |
|---|---|---|
| 0 | Confirm schema, test sites, retention, local scope; benchmark 5–10 sites | One real site mapped with evidence |
| 1 | Schema import, IR, validation, rules, context, versioned configuration | Import schema, define rule, resolve provider configuration |
| 2 | URL inventory, HTTP, caching, Playwright, persistent jobs | Multi-page crawl, restart recovery, no duplicate URL work |
| 3 | First AI adapter, facts, entity resolution, mapping, QA, versioning | Valid output, verified evidence or explicit unresolved status, no duplicate entities on unchanged crawl |
| 4 | Specialist agents, additional adapters, budgets | Two adapters share validated contract |
| 5 | Geography, provider discovery, hierarchy, recurrence | Correct branch associations and radius eligibility |
| 6 | Chat proposals, approvals, targeted reprocessing, rollback | Approved plan schedules controlled reprocess |
| 7 | Hardening, backups, packaging, benchmarks | Signed installers, recoverable jobs, bounded costs |

## Open decisions
Representative schema and sample record; export destination; local versus shared execution; radius policy; authorized AI providers; authentication scope; expected scale; service areas; geocoder licence; discovery source; missing-value policy; personal-data retention.

## Phase 3 extraction foundation

An adapter contract, runtime response validation, page-version/quotation checks, inference permissions, flat scalar mapping, explicit unresolved values and deterministic draft identity/revision IDs are implemented in `packages/extraction`. SQLite migration 7 adds immutable, deduplicated draft revisions and provider-owned page references with atomic saves and restart/history support. Revision hashes cover the full draft, including QA issues and source text hashes. Local tests cover the extraction boundary, a crawler-snapshot-to-persisted-draft flow, migration, rollback and provider isolation. Native provider verification is now implemented; the recorded Codex sign-in passed but its live extraction did not pass under the required restrictions. API/CLI profile integration, character-budgeted context and strong-key entity matching are now implemented; authenticated live provider verification and broader matching remain pending. Phase 3 exit criteria are not met; Phase 2's Linux browser-isolation acceptance blocker also remains open. See [extraction scope and limitations](EXTRACTION.md).

Phase 3 review/export update: migration 8 adds immutable reviewer decisions, stale-review checks and deterministic provider-scoped JSON export from explicitly approved revisions. New unreviewed or rejected drafts leave approved output intact. Approval revalidates schema/projection consistency and requires explicit acknowledgement of rule-permitted inference. Authentication, review UI, revocation, live provider verification and broader entity matching remain pending; Phase 3 exit criteria are not yet met.

Phase 3 orchestration update: migration 9 adds persistent extraction jobs with immutable source/adapter plans, bounded retries, restart recovery and atomic lease-fenced draft publication. The worker verifies stored snapshots and parses source text itself. Local fixture tests cover the full flow; live provider verification, persistent spending budgets, fuzzy/nested entity matching and a continuous worker service remain pending. See [orchestration scope](ORCHESTRATION.md).

Provider/context/entity update: migrations 10–11 add immutable strong-key aliases and editable secret-free provider profiles. API and CLI backends for OpenAI/Codex, Anthropic/Claude Code and Gemini share the extraction contract and application worker controller. Context selection is bounded and revision/plan-bound; conflicts stop identity resolution. Local contract tests pass, but authenticated API/CLI inference, an authenticated review UI, tokenizer-specific/persistent spending budgets and broader entity matching are still unverified or pending. See [provider limits and setup](PROVIDERS.md) and [entity matching scope](ENTITY_RESOLUTION.md).

Settings update: the local Settings UI edits provider profiles, stores pasted keys only for the app session, checks native sign-in/API model metadata and runs explicit-consent synthetic live tests. Migration 12 records immutable check outcomes. Codex sign-in passed; live extraction was blocked by CLI/model compatibility. See [actual verification and setup](SETTINGS_APP.md).

Current domain update: the user supplied Gaggle internal-model, illustrative hierarchy and Povio mapping files as the current baseline. Originals, source hashes and provisional rules are preserved. Full nested data, Session persistence and Povio conformance remain implementation gaps; see [the adopted contract](CURRENT_DOMAIN_MODEL.md).

## MVP

Phases 0–3 establish schema import, one provider, URL discovery, static/browser fetch, rules, evidence, entity resolution, validation, versioned JSON export and incremental refresh. Security controls are implemented alongside their components, not deferred.

Phase 1 update: sample inference, initial field catalog and scoped configuration resolver committed; full schema IR, rules/context persistence and provider integration remain pending.

## Rules and context foundation

Initial extraction rule validation and context selection are implemented. Rules CI passed at `eda6847`; context tests are pending CI verification. Context selection uses a character budget, preserves provenance, and reports omitted entries. Full scoped persistence, token budgeting, schema IR and provider integration remain pending.

## SQLite storage foundation

Context foundation CI passed at `497c169`. Initial SQLite storage uses Node 24 node:sqlite, WAL for file-backed databases, transactional schema version 1 and immutable content-addressed configuration snapshots. Restart and hash validation tests are added; storage CI remains pending. Single-writer orchestration, provider records, schema/rule/context version tables and job leases are not yet implemented.

## Provider hierarchy and schema persistence

Storage v1 CI passed at `9cb4b7e`. Migration v2 adds immutable schema snapshots, provider/location/offering records and provider-isolated offering-location associations. Regression tests cover duplicate and cross-provider links. New CI verification, explicit migration-upgrade tests, full schema compilation integration, session hierarchy and provider CRUD remain pending.

## Crawler foundation

Phase 2 started with URL canonicalization, fragment removal, deduplication and exact-origin filtering. Query order and trailing slashes are preserved to avoid changing resource semantics. No network fetching is implemented; DNS/IP checks, redirect validation, robots policies, persistent jobs and browser escalation remain pending. Unit tests added; new CI verification pending.

## Persistent crawl queue

Migration v3 adds per-run/provider URL deduplication, atomic claims, lease tokens, heartbeat extension, delayed retries and bounded attempts. Expired workers cannot finish reclaimed jobs. Restart regression tests added; new CI pending. Run metadata, worker orchestration, network safety and atomic result publication remain pending.

## HTTP fetch foundation

Queue CI passed at `2f3fd71`. HTTP fetch logic adds manual redirect scope checks, timeout signals, streamed size limits, conditional validators and SHA-256 body hashes. Injected transport tests added. No production network transport is provided yet: DNS/IP pinning, abort enforcement, robots policies, politeness and snapshot persistence remain pending. New CI pending.

## Guarded transport and snapshots

HTTP foundation CI passed at `ff3f427`. Added HTTPS-only IPv4 transport with public-address checks and pinned DNS lookup, content-addressed local snapshots and Cheerio link/text parsing. IPv6, nonstandard ports and compressed responses are deliberately unsupported. DNS lookup cancellation, live integration tests, robots/politeness, page metadata persistence and worker orchestration remain pending. New CI pending.

## Crawl worker and page history

CI #80 failed on an unsupported HTTPS request option; removed it while retaining explicit IPv4 selection. Migration v4 adds page observations and atomic lease-fenced publication. Single-job worker integrates conditional fetch, snapshot storage, HTML parsing and hash-based change detection. Mock-transport integration test added. Automatic link scheduling, robots/politeness, per-run policies, live tests and browser fallback remain pending. New CI verification pending.

## Bounded crawl management

Worker CI passed at `b5dbfea`. Migration v5 adds crawl depth and atomic discovered-link scheduling with per-run/provider page budgets. Optional polite transport gates requests through injected robots decisions and spaces request starts per origin in one process. Robots retrieval/parser, mandatory gate wiring, persistent run policies, seed budget enforcement, cross-process throttling and browser fallback remain pending. New tests await CI.

## Managed robots transport

Bounded crawl management CI passed at `fa049e0`. Added cached robots.txt retrieval, conservative rule matching and managed transport composition. Missing robots (404/410) permits access; other errors and redirects deny access. Percent-encoded paths and unsupported rule encodings are conservatively denied. Managed transport must be selected by the caller; persistent run policy, mandatory worker wiring, complete RFC 9309 handling and browser fallback remain pending. New tests await CI.

## Browser escalation foundation

Managed robots CI passed at `541ea52`. Added heuristic static/dynamic-shell/access-challenge classification and an injected browser renderer contract with scope, timeout signal and output-size checks. Access challenges do not trigger escalation. Concrete Playwright adapter, network isolation, pinned browser provisioning, mandatory managed transport and worker integration remain pending. New tests await CI.

## Experimental Playwright adapter

Browser classification CI passed at `c4e965c`. Pinned Playwright 1.58.2 and added a fresh sandboxed Chromium context with intercepted GET requests, blocked service workers and WebSockets, same-origin allowlist, request and byte budgets, and abort cleanup. Use a managed guarded transport. Install Chromium for development with `npx playwright install chromium`. This is not a production security boundary: OS-level egress isolation, checksum-verified provisioning, live browser tests, redirect handling and worker integration remain pending. Latest CI unverified.

## Managed worker integration

Playwright adapter typecheck and existing tests passed in CI #121. Added managed worker composition, optional browser escalation, access-challenge rejection and rendered snapshot publication. Browser-enabled runs disable conditional HTTP reuse to avoid mixing raw and rendered representations. Mock renderer integration test added. Live browser tests, OS egress isolation, verified browser provisioning, raw-to-rendered provenance links and persistent run policies remain pending. Phase 2 acceptance is not complete; new CI unverified.

## Acceptance follow-up

CI #139 passed typecheck and unit tests; browser installation failed on Ubuntu 26.04. Browser CI now targets Ubuntu 24.04. Managed workers reject missing or mismatched immutable HTTP, discovery and browser-limit policies before fetching. Trusted platform digests, complete policy binding (including browser digest and pacing), OS-level egress isolation and successful real Chromium CI remain acceptance blockers. Browser rendering remains experimental.
