# Changelog

## Unreleased
- Settings → Database: keep data on this computer (default) or in a cloud Postgres database (Supabase, Neon or any Postgres 14+). Every change is written straight to the cloud. Test the connection, copy your local data across in one step, and restart to switch; if the cloud is unreachable Scraper starts on the local database and says why. `SCRAPER_DATABASE_URL` can choose it instead. Download database now works from either database.
- One-command install for Linux and macOS: `curl -fsSL …/scripts/install.sh | sudo bash` installs into /opt/scraper with Node.js 24 (checksum-verified), adds a `scraper` command, keeps each user's data in their home folder and never runs the app as root. Run again to update; `--uninstall` removes it and keeps data.
- Fixed: the version 19 storage upgrade failed on databases rebuilt from older copies; a catalog browser test read a page before it had changed.
- Settings → Storage. "Free up space" shows what can go, then deletes only saved page files nothing needs: older copies of a page once a newer copy is saved, files nothing refers to, and unfinished temporary saves. The newest copy of every page, anything a record, history entry, AI task or manual upload refers to, and every database row are kept, and it refuses to run during a scan or AI task. Older copies are marked so they drop out of the saved-pages list.
- Settings → Storage → "Download database" gives one .sqlite file to share or back up (cached Google coordinates are removed from the copy).
- Scans no longer stop partway: a scan reads until the website has no new links (ceiling 100,000 pages, link depth 10 by default and up to 20, up to 10 booking sites). The catalog build reads every saved page instead of the newest 1,000 and no longer fails above 1,000 records; only a 1 GB memory guard remains, with a clear message. The on-screen saved-pages list still shows the newest 1,000.
- AI connection redesign: provider, then how to connect, then key, then model. Choosing Claude or Gemini picks a recommended model straight away; pasting a key (or having one in local settings) loads the account's models automatically and picks a recommended one. A model you choose yourself is kept.
- Removed unused styles left over from earlier designs.
- README: a screen-by-screen guide with screenshots of every screen (`docs/screenshots/`), what each shows and step-by-step instructions, plus a three-step quick start. Old screen names (Overview, More → Settings, Model & rules) were updated.
- Field value badges now read **High**, **Medium** and **Low** (from the workbook's H/M/L ratings) instead of “P1 Essential”, “P2 Important” and “P3 Supporting”.
- Modern glass finish: the Geist font (SIL Open Font License, bundled in `apps/settings/public/fonts`, nothing loaded from the internet), frosted-glass sidebar, panels, cards and tables over a soft colour wash, rounder corners and lighter headings. Works in light and dark mode; browsers without blur support fall back to solid white panels.
- New look and logo: a simple blue logo tile (list lines with a yellow check) in the sidebar and as the browser tab icon. Main screens use a clean white sidebar with a soft blue highlight on the current screen, a blue action colour, and white rounded panels for the Home and Website scans forms. The provider picker is a single quiet "Provider" line. Review & exports offers three described choices (Spreadsheet, Review pack, Data for another system). Dark mode and phone layouts were updated to match, and the contrast test passes in both themes.
- Author credit: “© 2026 Ahmed Fayyaz” with a link to https://ahmedfayyaz.vercel.app and iamahmedfayyaz@gmail.com in the sidebar (page footer on phones), the Excel Summary sheet and the provider summary. Added a LICENSE (all rights reserved) and author details in package.json and the README.
- Blocked pages: Home says how many pages a website blocked and what to do: add a Firecrawl key (with an "Open Settings" link), check the Firecrawl key or plan when Firecrawl refused, or try later when it was unreachable. Pages behind an access challenge are now recorded as `access_challenge`.
- Finish alerts: a message on Home when a scan finishes; while the tab is in the background the tab title shows a count, and "Alert me when scans finish" adds a desktop notification.
- Accessibility and dark mode: a "Skip to main content" link as the first Tab stop, and a dark theme that follows the computer's setting. A browser test checks WCAG AA text contrast on the main screens in both themes.
- Template rules as checks: on Data rules, turn on any AI template (including rules made from a file) to check every scan against its required details. Fields are matched through the template's catalog mapping or by name (booking_url, "Ages"); anything that cannot be matched is listed as not checked automatically. Missing details show on Quality, count in Home's "to check", appear in the Excel Checks sheet, and keep the record out of bulk approval.
- Download Excel: one workbook per provider with Summary, Locations, Programs, Sessions and Checks sheets, bold frozen filterable headers and readable values (ages, prices, addresses, times). Text stays text, so spreadsheet formulas never run.
- Provider summary: a plain overview (locations, programs with ages, prices and dates, review status) in a dialog with Copy and Print; printing shows only the summary.
- Scan many websites: paste addresses or upload a CSV, text or Excel list on Home. They wait on a scan list (kept across restarts) and start on their own, two at a time; sites that could not start are listed with the reason.
- Automatic re-scans: each provider card has "Scan again automatically" (off, every week, every month) with the next date. Due providers join the scan list, checked every minute while the app is open.
- Compare a re-scan with the earlier data: each scan now records what was added, refreshed, not found, and where the website disagrees with a record you kept, with old and new values side by side. "Use new value" applies the found values (record goes back on hold); "Keep mine" hides the difference. Home shows a "Since last scan" summary.
- Approve in bulk: one click approves held records with no problems found (the click is the reviewer's source confirmation); anything with another issue or an open scan difference stays on hold.
- Make rules from a file: upload an Excel workbook (every sheet), Word, Markdown, text, CSV or PDF on AI templates. The file is read locally (bounded ZIP/XML reader, no new dependencies; PDFs via the document reader), its text goes to the chosen AI connection only after consent, and the result opens as a draft template to check before saving. Long files are sent in parts within the connection's call limit.
- Plain language on the optional tools: AI templates, AI tasks, Find missing records and Data rules explain what they are for, hide expert settings under Advanced, and show friendly statuses (Waiting to start, Done, Read, Not read) instead of internal states.
- Add a one-click Home screen: paste a website and press Scan. Reading pages and booking links, finding programs, looking up addresses and checking quality all run on their own, with live progress steps. Each provider card shows one plain status and the next step (See programs, Continue, Finish scan or Scan again). Backed by a new `/api/workspace/home` summary endpoint with tests.
- Replace technical scan wording (extraction, drafts, crawl, robots) with plain language across the scans screen.
- Redesign the workspace UI: a persistent sidebar shows every screen (optional tools in a disclosure, Settings pinned), a slim provider context bar, one consistent stylesheet with design tokens replacing layered overrides, sentence-case labels, and highlighter yellow reserved for items that need review. Mobile keeps a top bar with a screen picker.
- Harden the local server: model listing only reads a provider's own credential variable; readable messages from rejected actions reach the UI while validation and storage internals stay hidden; non-JSON replies no longer show parser errors; Firecrawl replies are size-capped; workspace state no longer re-reads runs and portals per row.
- Add a local Settings UI with guarded loopback API, private session launch, API/CLI profile editing, memory-only pasted keys, sign-in checks, explicit consent/cancellation for live tests and immutable verification history (migration 12). Add HTTP security, verification, migration and responsive browser tests. Record actual installed-provider results without relaxing sandbox protections.
- Adopt the supplied Gaggle internal model, illustrative hierarchy and Povio mapping as the provisional current reference baseline. Preserve exact reference files and source hashes; document nested-model gaps and missing per-field/live OpenAPI inputs.
- Add API and CLI profiles for OpenAI/Codex, Anthropic/Claude Code and Gemini, secret-free persistent settings (migration 11), bounded invocation/request handling, and an explicit opt-in live smoke test. Default tests use mocks/local fixture processes; authenticated live compatibility remains unverified.
- Add context selection budgets bound to extraction drafts/job plans and provider-scoped strong-key entity resolution with immutable aliases/conflict detection (migration 10). Add application-configured worker routing without automatically retargeting queued jobs.
- Add SQLite migration 9 and an orchestration workspace for persistent extraction plans/jobs, adapter-scoped claims, bounded retries, restart recovery and lease-fenced atomic draft publication. Load source text from integrity-checked, size-bounded crawler snapshots; preserve explicit reviewer approval.
- Add SQLite migration 8 for immutable reviewer decisions with idempotent operation IDs and stale-approval protection. Add schema-revalidated, provider-scoped approved JSON exports that preserve prior approvals through failed or unreviewed extraction, with explicit inference acknowledgement and audit history.
- Add SQLite migration 7 for immutable extraction draft revisions, provider-owned source references, atomic deduplicated saves and provider-scoped history/retrieval. Include the full draft QA and all source text hashes in revision IDs; test migrations, restarts, rollback and integrity checks.
- Commit the dependency lockfile and use `npm ci --ignore-scripts` for reproducible local and CI installation.
- Add the Phase 3 extraction foundation: provider-independent adapter boundary, runtime validation, exact source-citation checks, rule-gated inference, flat scalar draft mapping, unresolved-value QA and deterministic provider-scoped identity/revision IDs. Add local boundary and crawler-snapshot integration tests; no live AI provider is configured.
- Establish architecture, roadmap, development and contribution documentation.
- Record security requirements and initial project status.
- Add npm workspaces, strict TypeScript, shared contracts, JSON Schema validation and hashed configuration snapshots.
- Add initial unit tests and CI workflow; execution not yet verified.

- Add sample JSON inference, explicit field catalogs and scoped configuration resolution with conflict tests.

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
