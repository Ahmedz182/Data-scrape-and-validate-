# Local Settings UI and provider verification

Run `npm ci --ignore-scripts`, then `npm start` from the repository root on Node 24. The build creates `dist/settings/server.mjs` and static assets. Open `data/settings/open-settings.html` in a browser to connect; the terminal prints this file path without printing its private session code. The app listens only on `127.0.0.1:4317` (`SETTINGS_PORT` can select another port).

The launch file is private to the local user and redeems a one-time code for an HttpOnly, SameSite=Strict cookie. Reopening it in an already connected browser returns to settings. After a successful sign-in the app replaces the file with a fresh one-time link. To connect another browser, open the original file again in that browser. A copied link, a saved copy of the file or an old browser tab can contain a used code. Profile/history storage is in `data/settings/settings.sqlite`; the data directory is private and ignored by Git. This is a local-user trust boundary, not multi-user authentication or an Internet-facing service.

## Settings flow

Add a provider and choose API key or CLI subscription mode. Select a model available to that account. CLI mode supports using a detected local executable, without copying OAuth tokens into this app. API mode can use the named environment variable or a key pasted into the password field. Pasted keys stay in server memory only, are never returned by the API or saved in profile/history records, and are cleared when the app closes. The start script also reads a local `.env`, with existing process variables taking precedence; it does not rewrite that file.

Save the connection before checking it. Names are immutable identifiers after creation; other settings use the existing optimistic configuration-hash check. Enabling a connection makes it available for extraction and permits an explicit live test. Nothing runs merely because a form was saved or a profile was enabled.

Forgetting/changing a session key invalidates current verification badges and cancels checks using that key. A restarted app treats persisted checks as historical, not proof that credentials are still valid. Each new current check is tied to the exact saved configuration. Changing provider/model/settings requires another check. The UI displays readiness, sign-in and live extraction separately and supports cancellation and desktop/mobile layouts.

## What the checks prove

**Check sign-in** does not generate model output. API mode requests model metadata from the official provider endpoint, proving key acceptance and that metadata endpoint's access only. Codex uses `login status`; Claude Code uses `auth status --json`. An executable's presence is not authentication. Gemini CLI has no supported standalone status command here; installation is reported separately and live verification is needed after normal vendor login.

**Run live test** requires an enabled saved profile and explicit consent in the UI/API. It sends only a made-up camp-price fixture through the actual selected adapter and requires price 40, valid schema and source evidence. No project files or supplied model references are included in that fixture. The test uses API credits or CLI subscription quota and does not approve, publish or push data. The server permits at most two simultaneous checks, one per profile, and ten live tests per app session. These limits are not a global spending ledger.

SQLite migration 12 adds immutable, configuration-bound verification history. Only enumerated outcomes/codes and timestamps are stored, never raw vendor responses, errors, credentials or account email addresses. Sign-in success does not imply successful inference. CLI compatibility, network and sandbox failures remain blocked outcomes; restrictive flags are never silently relaxed to obtain a pass.

## Security and verification

The server validates loopback peer, exact Host, same-origin writes, session cookie and bounded JSON bodies. Cross-site requests, stale profile writes, launch replay in unauthenticated browsers, unsafe content types and unknown paths are rejected. It sets CSP, no-store, no-referrer and frame protection, serves an explicit asset allowlist and does not expose `.env` or arbitrary files. Backend/UI tests cover these boundaries, session key handling, real-result recording and cancellation. Browser QA uses a fixture server and sandboxed Chromium; mock results are not vendor-verification results.

Observed on 2026-12-09:

- Node 24 typecheck and app build passed. Default tests: 138 passed, 5 skipped. Both opt-in Settings browser tests passed with sandboxed Chromium; those tests use fixtures, not real vendor inference.
- Native Codex sign-in passed through the Settings UI.
- The selected configured Codex model `gpt-6.1-sol` did not pass live extraction under the required restrictions. The diagnostic check returned `blocked / cli_incompatible`. No sandbox/tool restrictions were relaxed; a compatible CLI/model configuration is needed.
- Claude Code's native sign-in check could not confirm authentication (`blocked / authentication_failed`). No login was attempted and no credentials were changed.
- Gemini CLI was not installed. API verification was not run against real accounts because API credentials were not configured.
- These are local observations, not claims that all installed CLI versions or provider accounts are supported.

The existing crawler Linux network-isolation blocker is separate. The current [Gaggle/Povio baseline](CURRENT_DOMAIN_MODEL.md) also requires nested-domain implementation beyond the present flat extractor. No Povio requests or domain-data migrations were performed by these connection tests.

## Development checks

`npm run typecheck`, `npm test`, and `npm run build` validate the application. HTTP tests need loopback socket permission; environments that block local binding must grant it rather than weakening the app guards. Default tests skip live AI and Chromium tests.

To run Settings UI browser tests with an installed Playwright Chromium build:

```bash
RUN_SETTINGS_BROWSER_TESTS=1 npx vitest run apps/settings/src/ui.browser.test.ts
```

Chromium's own sandbox remains enabled. The separate opt-in provider test is still `RUN_LIVE_AI_TESTS=1 npm run test:ai:live`; configure `LIVE_AI_PROFILE_JSON` and the selected account first. Do not count a skipped or fixture test as authenticated inference.

## Workspace controls

The root screen now opens Overview. Use the navigation to move through the local workflow; AI connections remain available at `/#connections` or `/settings`.

- **Catalog:** create Provider → Location → Offering → Session records, choose parent/venue/satellite locations, edit additional model fields as JSON, toggle hold, archive/restore, and inspect immutable version history. New records default to hold. Ancestor holds and archives affect descendants. Concurrent edits require refresh. Import the supplied nested JSON format as a single transaction; existing UUIDs cannot be overwritten and every imported record is held. The reference sample is illustrative.
- **Sources & crawls:** enter a provider URL and select Start crawl to fetch HTML automatically, including discovered public booking portals. Limits are optional; all origins retain robots, network, pacing and page-budget checks. Pause/cancel and inspect saved pages or portal status. Manual import is optional. See URL-only collection below for tenant scope and JavaScript limitations. Source HTML is never rendered as app content.
- **Extraction recipes:** define flat scalar fields, required fields, evidence instructions, mandatory rules, inference policy and shared context budget. Saving changes creates a new immutable configuration snapshot. Existing jobs retain their original recipe.
- **Extraction jobs:** choose saved pages, a catalog record, a saved recipe and an enabled AI connection. Queueing does not call the provider. Starting requires confirmation that page text will be sent to that account and use quota. Jobs run individually; cancel revokes the publication lease and aborts the request. The original profile configuration must still match. Adapter call caps apply per worker instance; editing connections, changing credentials or restarting can recreate a worker, so these are not a total spending budget.
- **Review & exports:** compare draft fields with catalog values, inspect facts, source quotes, validation and review history. Reviewer name and reason are required. Approval enforces schema/evidence checks and explicit inference acknowledgement. Approval does not change the catalog automatically. Apply an approved revision only to its matching record, preserving holds, relationships and archive state. Download approved extraction records or the internal nested catalog separately.
- **Model & rules:** inspect the preserved baseline and illustrative hierarchy. Catalog validation covers selected fields, identities, relationships and basic values; it is not full Gaggle/Povio conformance. Nullable values are preserved. Nested AI extraction, full domain validation and a Povio connector remain pending. No export is labeled as a Povio payload and no remote publishing occurs.

Migration 13 adds the local catalog, history, saved recipes and workspace controls alongside existing provider and extraction tables. Catalog UUIDs are distinct from internal extraction hashes. Saved source snapshots live in `data/settings/snapshots`. Running crawls recover as paused on app restart; jobs never resume automatically. API/CLI credentials retain the same memory/environment behavior as the connection screen.

Workspace requests use the existing session, Host, Origin and loopback checks. Workspace JSON bodies are capped at 512 KiB; HTML uploads have a smaller byte limit. Connection requests retain their 32 KiB cap. Errors do not expose raw vendor diagnostics.

Run the complete UI fixture suite with:

```bash
RUN_SETTINGS_BROWSER_TESTS=1 npx vitest run apps/settings/src/ui.browser.test.ts apps/settings/src/workspace.browser.test.ts
```

These tests use simulated website and model responses. They cannot prove live account authentication or fix the observed CLI compatibility blocker.

Workspace verification on 2026-12-09 (Node 24.21.0): typecheck and build passed; default suite: **144 passed, 6 skipped** (opt-in tests); the authenticated simulated workflow covers page import, explicit AI consent, evidence-checked approval, optimistic updates, cancellation fencing and downloads. All three Settings/workspace Chromium fixture tests passed with Chromium's sandbox enabled, including mobile navigation and overflow checks. The separately requested `RUN_BROWSER_TESTS=1` crawler checks produced **one pass and one failure**: intercepted rendering passed; verified-executable namespace rendering failed with `Linux network isolation required` on macOS. Browser crawling remains unavailable; no restriction was bypassed. No new live AI or Povio requests were made.

## Browsing the catalog

Catalog now opens a provider directory with name search, status filters and 12 records per page. Open a provider for a dedicated profile with Overview, Locations, Offerings, Sessions, Details and History sections. Open an offering to see its sessions; open a session to read its dates, actual venue and parent offering. Locations have separate profiles for primary and satellite relationships. Breadcrumbs, shareable hash URLs, browser back/forward, and direct reloads preserve the browsing context. Search/filter/page choices live in the URL.

Create and edit are separate screens, with parent choices filled from the current provider/location/offering. Common fields use labeled inputs; additional model fields stay in a collapsed JSON editor. Hold, archive and a required change reason remain explicit. Unsaved edits require a decision before leaving. Details present nested fields as labeled values, preserve null/false/empty distinctions, and keep internal metadata/raw JSON collapsed. History shows field, relationship and status changes with full saved records available on demand.

This interface reads this repository's local catalog. The existing Next.js dashboard at `Desktop/projects/gagle` was used as a reference; this change does not connect to or modify its Django production data. Import a hierarchy or create local records to populate these screens. Browser QA uses illustrative records in a temporary database.

To collect and extract a provider's pages:

1. Open Sources & crawls and enter the provider website URL. A local provider record is created if needed.
2. Select **Start crawl**. The app fetches HTML and follows linked public booking portals within the page/depth limits. Saved pages and progress appear below.
3. Configure an enabled AI connection and save an extraction recipe.
4. In Extraction jobs, choose the provider, connection, recipe, target catalog record, and saved pages. Queue the extraction, then start it after confirming account usage.
5. Review the result in Review & exports. Approve only after checking evidence; apply approved fields to the matching catalog record or download approved data.

Collection and extraction are separate actions. A crawl saves source pages; it does not automatically create offerings or sessions. Static HTTPS collection is available; browser-rendered crawling still requires the unresolved Linux isolation support.

Catalog-screen verification on 2026-12-09: typecheck/build passed; default tests **144 passed, 8 skipped**; all **five opt-in UI browser tests passed** with Chromium sandboxing enabled. Tests cover hierarchy links, a session venue differing from its offering's location, direct reloads, null/false/empty preservation, edit history, unsaved-edit protection, pagination/search/status filters, browser back, and mobile overflow. These checks use temporary local fixture data and make no live provider or production-backend calls.

## URL-only website and booking-portal collection

The primary Sources & crawls flow now requires only a **provider website URL → Start crawl**. It creates a provider on hold when needed, or reuses the provider for that hostname. HTML is fetched automatically. Default limits are 20 total pages and two link levels, adjustable under Crawl limits. Manual HTML import is an optional collapsed tool. A crawl starts immediately from this action; no second Start action is required.

The collector discovers links/embedded frames to public booking services, including iClassPro, Jackrabbit, Amilia, Sawyer, ActivityHero, Pike13, Mindbody and ACTIVE. Other external links qualify only when their label and URL indicate booking/registration. Unrelated external links are excluded. At most three distinct portals are followed, within the same total page budget as the provider website. Shared services remain restricted to the discovered tenant path and query identifiers; one provider's portal does not grant access to other tenants. Generic root portal links can be limited to their linked page when a safe tenant scope cannot be inferred.

Each portal gets an immutable crawl policy plus a persisted relation to the provider crawl and the source page where it was discovered. Migration 14 adds these collection/portal relations. The UI shows portal service, URL, saved HTML count and collection status. Website/portal pages are labeled separately and remain source observations. Pause/cancel on the parent controls its portal work; cancellation revokes outstanding leases. Robots decisions/pacing, HTTPS/public-network checks, DNS pinning, redirect bounds and response limits remain enabled for every origin. The provider's `www` hostname variant is permitted for ordinary canonical redirects.

This collects **public HTML**. It does not sign in, submit forms, book, pay, bypass challenges, or automatically call an AI provider. JavaScript-only portal shells are marked **JavaScript rendering needed**; authentication-only data is unavailable. Linux browser isolation remains a blocker for rendering, and no restriction is relaxed. Links generated only by JavaScript or undocumented service APIs are not automatically extracted. Completing HTML collection does not mean structured offerings/sessions were extracted or approved.

Verification uses simulated provider and portal pages, including tenant isolation, a shared page cap, robots requests, cancellation fencing, URL-only setup, and mobile UI. No real portal/account extraction is claimed by these fixture checks.

Final URL-collection checks on 2026-12-09: typecheck/build passed; **155 tests passed, 3 opt-in tests skipped**, with the six Settings/workspace/catalog Chromium UI tests enabled. Real model inference and the separate crawler isolation checks were not rerun. A stale server/UI version mismatch produced the generic request error during development; static assets are now loaded together with the server code at startup so rebuilding on disk cannot mix versions in a running process. New sessions still require the private launch file after restart. The automatic approval service temporarily delayed restart, then recovered; the updated server was started and a fresh browser connection reached the expected local session gate.


## Canonical robots redirects and rendering status

Robots retrieval now follows up to three manual HTTPS redirects within a single ten-second budget. Same-origin redirects are allowed by default; redirects between the provider's declared www/canonical origins are allowed only when those origins are already in its immutable website crawl policy. A booking portal's robots redirect remains restricted to that portal origin. Undeclared hosts, credentials, HTTPS downgrades, redirect loops, excess hops and unreadable policies fail closed. The guarded transport still validates public DNS destinations and pins each connection.

Migration 15 stores derived source-page classifications separately from immutable page snapshots. URL collections classify both website and portal HTML. Sources & crawls shows a per-page content status, a count of pages needing JavaScript, and an accurate run label when HTML collection finishes with unrendered pages. Reviewing a historical page also records its derived classification. A completed HTML collection does not imply that JavaScript-loaded links or listings were captured.

On 2026-12-10, a live local provider check exposed a www-to-canonical robots redirect. After this fix, its homepage was saved successfully. The saved response was a sparse JavaScript shell with zero crawlable links; no booking portals, structured offerings or sessions were discovered from that response. The original failed run was preserved. The site-specific report stays under ignored `data/settings/verification-2026-12-10.json`; no local provider records or credentials are published with these source changes. Browser rendering still requires the existing isolated Linux execution support.

Validation: Node 24.21.0 typecheck passed; the full suite with Settings browser tests enabled passed **159 tests**, with **3 separate opt-in tests skipped**. Checks cover robots redirect scope, rule enforcement after redirects, loops/hop limits/downgrades, migration preservation, provider scoping, and the JavaScript notice. The six UI browser tests retain Chromium sandboxing. No model inference or authenticated portal scraping was performed.


## JavaScript renderer implementation (2026-12-11)

A networkless Linux-container renderer, provisioning command and app control are now implemented. Live Docker validation was explicitly deferred; no container image was pulled or runtime enabled during this milestone. Until `npm run renderer:setup` succeeds, HTML collection remains available and the JavaScript option is disabled. See [Isolated renderer setup and acceptance](ISOLATED_RENDERER.md) for the deferred checks, execution boundary, policy binding and limitations. Mock-runtime tests can demonstrate rendered-page/portal discovery and evidence handling, but cannot establish real isolation readiness or claim that the saved provider's listings were collected.

Renderer implementation validation: **169 automated tests passed, 5 live checks skipped**, including deferred Docker acceptance. Typecheck and application/provisioner builds passed. No runtime configuration was installed; the JavaScript control remains disabled until successful provisioning.


## Inspect inherited values

Open a catalog record and choose **Effective values**. Compare **Stored here** with **Effective value**, then follow the supplying record link to inspect its stored details or history. The lookup order and supplying version are shown. A null or missing field inherits; explicit zero, false or empty values remain overrides. JSON objects and lists are selected as whole values, without merging nested fields. Sessions look through their offering and their own venue, even when that venue differs from the offering's primary location.

This screen is read-only. It uses the supported provisional policy documented in [the domain baseline](CURRENT_DOMAIN_MODEL.md#effective-catalog-values). Existing record details and exported hierarchy retain raw stored values. No live website, model, Docker renderer or remote publishing operation is needed to inspect inheritance.

Verification on 2026-12-11: Node 24.21.0 typecheck and build passed; the full suite with Settings Chromium browser tests enabled passed **182 tests**, with **5 opt-in tests skipped**. Coverage includes provider-scoped inheritance, a session venue differing from the offering venue, explicit empty/null/false/zero values, unchanged records/history/exports, current parent versions, desktop navigation and mobile overflow. Docker acceptance and live AI/provider verification remain deferred.


## Queue several extractions

In **Extraction jobs**, choose a connection, recipe, existing catalog record and 1–20 source pages. Use **Add selection to batch** for each record, then **Preview batch** to inspect the records, recipes, models, source URLs and catalog destinations. Each row has its own pages; select sources specific to that record. Remove and re-add a row to change its selection. Draft rows remain only in the current browser tab, separately for each provider, and are lost when the tab reloads or closes.

A batch supports up to 25 distinct records for one provider. Archived records and children of archived parents are rejected. Preview checks saved recipe/connection hashes and record versions, then stores immutable plan snapshots locally. Recipe edits after preview do not rewrite those plans. **Queue previewed batch** creates all jobs in a single transaction or none; repeating the same preview returns the same job IDs, including after completion/cancellation. If catalog records, enabled connections or queue generations changed, refresh and rebuild the affected rows or preview. If a request loses its response, retry the same preview to avoid duplicates.

Adding rows, previewing and queueing do not call a model, crawl a site, approve data, alter holds or edit catalog fields. Jobs still need individual **Start** confirmation and individual evidence review/application. Existing single-job queueing remains available. Batch queueing does not discover/create entities, assign sources automatically, guarantee semantic matching, or introduce a continuous/bulk AI worker. Normal per-adapter account limits and application concurrency controls still apply; batch size is not a spending budget.

Batch verification on 2026-12-11: Node 24.21.0 typecheck/build passed and the full suite with Settings Chromium tests enabled passed **187 tests**, with **5 opt-in tests skipped**. Fixture checks cover independent row sources, frozen recipes, atomic rollback, retry-safe job IDs, provider isolation, stale catalog/connection/queue checks and explicit AI consent. Browser checks cover add/remove, preview, queue and mobile table scrolling. Docker and live-provider acceptance remain deferred.


## Review evidence and compare revisions

In **Review & exports**, open a draft. **Compare with current approval** shows added, changed, removed and unchanged extraction fields, preserving the difference between absent, null, false, zero and empty values. Schema or catalog-mapping changes are flagged separately, even when the values match. The baseline is the currently approved revision for that provider/record, which can be the open draft itself. This compares extraction projections; the separate **Catalog mapping preview** describes changes to the stored record.

Expand a field under **Field evidence** to inspect its status, value, destination, rules, QA issues and accepted quotations. **Read captured source** reads only the saved page belonging to that draft and field. The server verifies the HTML snapshot hash and the normalized-text fingerprint stored in the draft before returning literal quotation offsets. Context highlights the first occurrence of the selected quote; **Full captured text** reveals the normalized text. The reader never embeds captured HTML or executes its scripts. It performs no fresh website fetch or AI call, and viewing evidence does not edit catalog/history/approval data.

A literal quote match establishes text provenance, not semantic correctness, completeness or freshness. Parser changes, unavailable/corrupt snapshots or mismatched fingerprints can prevent reading old evidence; the screen reports the failure rather than substituting the current website. Drafts with unresolved fact statuses, QA issues or failed schema validation show approval blockers and default to rejection. Server-side approval checks still enforce evidence, inference and stale-review rules. You can record a rejection without opening a saved page. Inferred values still require explicit acknowledgement. Recollect/re-extract when needed; this screen does not edit immutable draft values or approve automatically.

Evidence-review verification on 2026-12-11: Node 24.21.0 typecheck/build passed; the full suite with Settings Chromium browser tests enabled passed **194 tests**, with **5 opt-in tests skipped**. Coverage includes absent/null/false/zero/empty comparisons, schema/mapping changes, latest-approved baselines, provider and field/source membership, mismatched source fingerprints, local-only reads, literal markup rendering, highlighted quotation context, mobile overflow, and QA-blocked approval with rejection still available. Docker and live-provider acceptance remain deferred.


## Record context in new extraction jobs

Workspace jobs now freeze the selected catalog record's name and version, provider, and applicable offering/venue labels. The AI request can use these labels to distinguish records on shared pages. Batch jobs keep a separate target for each row. On review, **Queued target**, **Provider**, **Offering** and **Venue** show the saved selection; a changed current record version gets a notice. The mapping preview still compares with current catalog values. Labels identify the requested record and do not replace quoted source evidence.

On 2026-12-12, the opt-in native Chromium integration suite was run with browser sandboxing enabled: basic JavaScript rendering passed; verified-executable namespace isolation failed with `Linux network isolation required` on macOS. Docker availability was also checked: its daemon socket was absent, and no provisioned browser runtime configuration was present. Container acceptance could not run. Browser security was not relaxed and Docker was not automatically started. Live AI inference was not invoked during these checks.

Target-context verification on 2026-12-12: Node 24.21.0 typecheck/build passed; the full fixture/Settings-browser suite passed **201 tests**, with **5 opt-in tests skipped**. New checks cover shared-page target delivery through a deterministic adapter, a session venue differing from its offering venue, cross-provider/identity rejection, immutable labels after catalog edits, adapter mutation resistance, source-evidence requirements, publication binding and approved exports. Separately, `RUN_BROWSER_TESTS=1` produced **1 passed / 1 failed**: JavaScript rendering passed and Linux namespace isolation failed on macOS. Docker container acceptance remains blocked by the unavailable daemon and missing provisioned runtime; live AI was not run.


## Discover records from saved pages

After collecting a provider's HTML (including approved public booking-portal captures), open **Discover records**. Choose 1–5 saved pages and **Find candidates**. The scanner reads embedded `application/ld+json` without executing scripts, fetching contexts or following links. Supported types are Place, SportsActivityLocation, LocalBusiness, Course, Event, SportsEvent, EducationEvent and CourseInstance, including nested nodes and `@graph` arrays. Unsupported types, ambiguous kind combinations and unnamed nodes are not mapped. No candidates is not proof that the provider has no records; listings may require ordinary HTML extraction, rendering, authentication or a different adapter.

Open a candidate to inspect its captured fields, JSON-LD block/pointer and source observations. Add a location first, then choose an existing primary location and activity for an offering, or an existing offering and session venue for a session. The session venue can differ from the offering's primary venue. Enter a reason and use **Add … on hold**. This is an explicit local catalog write, not an extraction approval or remote publication. Nothing is added by scanning alone.

Creation maps only the published name, compatible description, and supported string postal address fields. Offering activity is an operator choice. Event dates/times, location hints and URLs remain raw observations for later investigation; they do not create a schedule, prices, availability or relationships. New records start on hold with a source URL and `raw_extraction` provenance containing scan hash, page/snapshot IDs, source kind (HTTP or manual upload), observation time, block/pointer, observed identity and remaining observations. They still need full data extraction and review.

Canonical credential-free HTTPS `@id` values provide exact identity matching, provider-scoped for locations/offerings and offering-scoped for sessions. A plain `url` is not treated as a unique identity. Repeated creation returns an existing record without changing its fields, history, archive or hold status. Without an eligible `@id`, a deterministic UUID derived from provider/scope and captured-node identity prevents repeated creation of that node, but does not provide fuzzy or cross-page deduplication. Duplicate-looking records from different nodes/captures can require operator reconciliation. Existing records are not automatically refreshed from candidates, and imported/manual source identities in other formats may not match.

The scan is bounded to 5 MB of HTML across selected pages, 20 JSON-LD blocks and 250 KB of JSON per page, depth 16, 2,000 traversed values per page and 50 candidates per report. Bounds and malformed JSON produce explicit warnings rather than completeness claims. Source snapshots are hash-checked on scan and creation. Parent/provider ownership, archive status and on-hold defaults are enforced during the catalog transaction. Captured strings are displayed as text. Scanning or creation invokes no model, crawler, Docker renderer or external API. Browser screenshots/tests use illustrative fixture data, not a successful production-provider scrape.

Discovery verification on 2026-12-12: Node 24.21.0 typecheck/build passed; the full fixture/Settings Chromium suite passed **213 tests**, with **5 opt-in tests skipped**. Checks cover graph/nested/array nodes, parser limits and warnings, unsafe keys and markup, provider-scoped source/parent ownership, reviewed on-hold creation, session venues differing from offering venues, stable-ID and no-ID replay handling, preserved operator edits/history/status, desktop controls and mobile scrolling. No production provider was scanned by these tests; Docker/Linux isolation and live-AI checks were not rerun.


## Isolated renderer available locally

On 2026-12-12 Docker provisioning and the protected self-check passed. The local app can now offer **Render JavaScript** after restart; reopen the private launch file and choose it for a new crawl. Existing immutable HTML-only runs do not silently acquire rendering. The five live container tests and an app-level website → scoped booking portal → rendered snapshot → reviewed discovery fixture passed. These use actual sandboxed Chromium in Linux containers with controlled source responses, not a real provider crawl or AI account. See [the acceptance report](ISOLATED_RENDERER.md#local-docker-acceptance-on-2026-12-12) for the two compatibility fixes, security evidence and remaining limits.

Combined verification on 2026-12-12: **221 tests passed, 3 opt-in tests skipped**, with Settings browser and actual Docker acceptance enabled. Typecheck/build passed. Docker provisioning and all six real-container/app checks passed locally; no real provider or model was contacted. The newly configured remote CI job remains unverified until pushed and run.

### HTML listings, structured fields and quality checks

Discover records can inspect ordinary HTML saved by a crawl. Choose **HTML listing selectors**, choose the record kind, and enter a repeated container plus a name selector relative to that container. Optional description and link selectors are also relative to it. The scan reads saved captures, limits results to 50 candidates and does not contact an AI service. Review each candidate and its parents before creating it; new records remain on hold. A selected link is an observation, not a verified booking destination or stable identity.

For example, the captured TIC location pages can be inspected with container `main .sqs-html-content` and name `h2`. Its technology page uses container `main .accordion-item`, name `.accordion-item__title`, and description `.accordion-item__description`. These are provider-specific selectors, not general extraction rules. Technology options must be checked for location applicability before creating offerings. A bounded crawl does not prove that every page, session or external portal was found.

Recipe field types now include text lists, fees, discounts, weekly schedules and continuous schedules. Structured values require bounded arrays and explicitly closed objects. Each root value still needs captured-source evidence, local schema validation and review before catalog application. Weekly times use `HH:MM:SS`; missing times and holiday exceptions must not be inferred. API output schemas include declared structured types; authenticated live-provider compatibility still requires a successful account check.

**Quality checks** runs a read-only report for the selected provider and downloads it as JSON. It checks hierarchy, supplied category/activity relationships, inherited age/pricing values, schedule shapes, dates and registration windows. Missing information is marked for investigation. This is provisional validation: the complete authoritative taxonomy and subcategory relationships are not available. No record changes or remote publishing happen during a quality check. Povio development publishing is deferred.

Published wording that does not fit a single structured value can be retained in a record's captured observations and displayed under **Published program details**. This includes duration ranges, package inclusions, audience wording, mobile service areas and instructions for requesting a booking. Explicit captured-source gaps appear under **Still needs confirmation** and also enter the Quality checks review report. These review items are separate from domain-shape errors.

For entertainers booked by request, an empty session list can explain that no dated sessions have been captured and show the published contact page. Do not create calendar sessions from general service descriptions. Included items (for example, goody bags) are not guest-capacity limits; testimonial ages are not eligibility rules. The crawler excludes known media links from its document budget and rejects explicit binary content types as HTML evidence.

### PDF and image sources

Run `npm run documents:setup` with Docker running to provision the local document reader. New crawls then extract PDF text automatically and use OCR for scanned PDF pages. Select **Read linked and embedded images with OCR** when relevant flyers or schedules are images. Images remain optional so photo galleries do not silently consume the crawl budget. Documents use the same public-origin, robots, pacing and total-source limits as web pages.

Original files and escaped page-aware text transcripts are saved separately with hashes. The source preview shows extraction methods, page numbers, OCR confidence and review warnings. Low-confidence OCR remains reviewable; it does not approve catalog records. English OCR is currently available. Encrypted, unreadable, animated/multi-frame or oversized documents receive a specific failure reason; there is no claim of complete transcription or layout interpretation.

The reader runs in a pinned Linux container with no network, no host mounts, a read-only root, non-root user, dropped capabilities, no-new-privileges, a pinned seccomp policy and cancellation cleanup. Limits are 8 MB input, 40 PDF pages, 16 megapixels per image, 250,000 text characters, 60 seconds, 512 MB RAM and bounded temporary storage. PDF scripts, links and attachments are not executed or followed. OCR wording must be checked against the preserved original, particularly for dates, prices and tables.

Crawl history retains its original outcome. The progress screen reports aggregate saved coverage for requested URLs, per-run failures and later recoveries. A website's 404 file links remain unread; successful parsing cannot repair files missing from the source website.

## Crawl timing and stopped requests

Sources & crawls shows each run's start and end date/time in the browser's local timezone, plus active crawling duration. The clock updates while collection runs. Pauses and automatic catalog/quality work are excluded. Details shows the created/start/end times and run ID. Interrupted app sessions display only known duration as a lower bound. Database schema 18 adds these nullable timing fields; older runs keep their original results and show Not recorded rather than invented timestamps.

A robots check is displayed explicitly in the progress table and per-page details. A website can disallow the requested path even when its homepage is public. The crawler and optional fallback retain these restrictions. Repeated attempts preserve separate run history.

## Crawl capacity

New URL collections default to 500 pages, configurable up to 1,000 across the website and linked booking portals. Smaller explicit budgets remain available. Saved-source and job views expose up to 1,000 recent entries. Automatic extraction can examine 1,000 saved sources within a 60 MB total read budget and create up to 1,000 held records. Read/record limits produce explicit review warnings; saved captures are retained. A page budget does not guarantee complete website coverage: robots restrictions, unreadable pages, link depth and published data still affect collection.

### Restricted starting URLs

If a website crawl starts on a restricted path, the collector skips that URL and tries the same HTTPS origin’s homepage once when the page budget and discovery depth allow. The homepage and any discovered links go through the normal robots and network checks. This fallback never expands a linked booking portal’s scope. A run with saved sources and only robots exclusions shows **Completed · restricted URLs skipped**. Details retain the unread URLs. A site that permits no pages still reports a stopped crawl.
