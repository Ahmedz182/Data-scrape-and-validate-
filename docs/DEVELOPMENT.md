# Development guide

## Extraction development

Phase 3 extraction is in `packages/extraction`; draft persistence is in `packages/storage/src/extractions.ts`. Run `npm run typecheck` and `npm test` to validate them, including the local crawler-snapshot-to-persisted-draft integration test and SQLite migration/restart tests. Migration 7 runs automatically on opening an older database. No AI credentials, remote requests or Chromium process are required for these tests. See [the adapter contract and current limits](EXTRACTION.md). This does not close the Linux browser-isolation blocker or complete Phase 3.

Reviewer decisions and approved JSON export are implemented in `packages/storage/src/reviews.ts`. Migration 8 adds an append-only review log. Local tests cover approval, rejection, stale expectations, inference acknowledgement, restart/migration, integrity checks and preservation of approved exports during later failed or unreviewed extraction. See [review/export policy](EXTRACTION.md#reviewer-decisions-and-approved-export).

Resumable extraction scheduling and a single-job worker are implemented in `packages/orchestration`. Migration 9 adds the extraction queue. Tests exercise restart/lease recovery, bounded retries, snapshot integrity and size budgets, plan binding and atomic completion. See [orchestration behavior and limits](ORCHESTRATION.md).

Migrations 10–11 add strong-key entity resolution and provider profiles. `packages/providers` supports API and CLI backends with fixture contract tests; `packages/entity-resolution` supplies conservative identity normalization. Context budgets and `createConfiguredExtractionWorker` connect them to extraction jobs. See [providers](PROVIDERS.md) and [entity resolution](ENTITY_RESOLUTION.md). Default tests skip the live AI smoke test; it requires explicit opt-in and account/model configuration.

The local Settings UI is in `apps/settings`; `npm start` builds and starts it on loopback. Open its private launch file to connect. Migration 12 stores verification history. Default tests include HTTP security and native-check contracts; actual inference and browser tests are opt-in. See [Settings setup and observed provider outcomes](SETTINGS_APP.md). The supplied [Gaggle/Povio model baseline](CURRENT_DOMAIN_MODEL.md) is now the domain reference.

## Planned layout

- apps/desktop, apps/cli, apps/api
- packages/contracts, schema-engine, configuration, rule-engine, context-engine, crawler, extraction, mapping, agents, qa, versioning, storage, geospatial, observability, security
- fixtures/test-sites, fixtures/schemas, fixtures/expected-extractions
- docs, scripts

## First milestone
Confirm representative schema and authorized benchmark websites; establish labeled expected values and evidence. Prototype extraction and measure quality and cost. Validate Node sidecar packaging separately.

## Engineering workflow
Use TypeScript, deterministic logic where possible, Vitest unit/integration tests and Playwright end-to-end tests. Add regression fixtures for every extraction or QA bug. Keep docs and changelog current; use small conventional commits. Do not claim tests pass unless executed.

Use Node.js 24 and npm workspaces. Run `npm ci --ignore-scripts`, `npm run typecheck`, and `npm test`. A dependency lockfile is committed. Initial contracts, JSON Schema validation and configuration snapshot packages are present; current CI results must be checked separately from local verification.

Schema inference is conservative; inferred fields are not required by default. Field catalogs currently reject references and composition and support simple field names only. Configuration resolution supports numeric restrict and array append; broader policy types remain pending. Tests are not yet verified.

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
