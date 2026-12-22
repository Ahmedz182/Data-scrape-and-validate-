# Data Scrape and Validate

**A local-first, schema-driven AI web crawling, extraction and data validation platform.**

[![CI](https://github.com/Ahmedz182/Data-scrape-and-validate-/actions/workflows/ci.yml/badge.svg)](https://github.com/Ahmedz182/Data-scrape-and-validate-/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-24-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6)
![Status](https://img.shields.io/badge/status-early%20development-orange)

## Download for Mac

| Mac processor | Installer |
|---|---|
| **Intel** | [Download for Intel Mac](https://github.com/Ahmedz182/Data-scrape-and-validate-/releases/download/v0.1.3/Scraper-x64.dmg) |
| **Apple Silicon (M1 or newer)** | [Download for Apple Silicon](https://github.com/Ahmedz182/Data-scrape-and-validate-/releases/download/v0.1.3/Scraper-arm64.dmg) |

[Release notes and checksums](https://github.com/Ahmedz182/Data-scrape-and-validate-/releases/tag/v0.1.3)

Requires macOS 15 or newer. This preview is ad-hoc signed and is not Apple-notarized. Open the DMG and drag Scraper into Applications; Node 24 and the default rules are included.

## What are we building?

A reusable platform that turns unstructured website content into structured, validated and traceable data. Instead of building a separate scraper for every website, users define their desired output schema, extraction rules and context, and the planned engine discovers relevant pages, collects evidence and maps information into that schema.

The goal is to make recurring data collection auditable and maintainable: every extracted fact should have a source, uncertain values should remain explicit, and updates should preserve approved historical records.

The project is not limited to one industry. A provider with multiple branches, offerings and sessions is the initial reference domain.

## Core capabilities

| Capability | Purpose | Status |
|---|---|---|
| Schema engine | Import JSON Schema, infer draft schemas from samples, validate records and catalog fields | Initial implementation |
| Configuration | Resolve scoped policies and generate immutable snapshots | Initial implementation |
| Extraction rules | Define field instructions, mandatory investigation and inference permissions | Initial implementation |
| Context engine | Select contextual instructions within a budget and preserve provenance | Initial implementation |
| Local storage | SQLite WAL, transactional migrations, immutable snapshots and leased crawl jobs | Initial implementation |
| Provider hierarchy | Store providers, locations, offerings and their associations | Initial implementation |
| Web crawler | URL normalization, origin filtering and bounded HTTP fetch logic; HTTPS/IPv4 guarded transport, raw snapshots and Cheerio parsing; single-job worker, page history and bounded link scheduling; dynamic-page classification and browser escalation contract; experimental Playwright adapter and networkless container renderer implemented; local Docker rendering/isolation acceptance passed; live-provider coverage pending | In progress |
| AI extraction | API/CLI profiles for OpenAI/Codex, Anthropic/Claude Code and Gemini; source checks, context budgets and reviewed scalar and structured catalog mappings and captured-source evidence review; live account verification pending | Initial foundation |
| Entity resolution | Provider-scoped external ID/canonical URL matching with conflict detection; fuzzy matching pending | Initial foundation |
| Extraction jobs | Persistent plans, bounded retries, verified snapshot loading and lease-fenced draft publication | Initial foundation |
| QA and versioning | Authenticated draft review, immutable history, reviewer decisions and approved JSON export | Initial foundation |
| Address geocoding | Google Places API key in AI Connections; bounded address matching and 29-day coordinate cache before automatic quality; existing coordinates preserved; live account verification pending | Initial implementation |
| Local workspace application | Catalog, sources/static crawls, recipes, extraction controls, review/exports and AI connections on loopback | Initial implementation |

## How the platform will work

```mermaid
flowchart TD
    A[User schema, rules and context] --> B[Immutable run configuration]
    B --> C[URL discovery and deduplication]
    C --> D[HTTP fetch and browser fallback]
    D --> E[Page snapshots and evidence]
    E --> F[AI candidate facts]
    F --> G[Entity resolution and schema mapping]
    G --> H[Validation and QA]
    H --> I[Approved versioned records]
    I --> J[JSON export and incremental refresh]
```

This diagram describes the target pipeline, not an already runnable end-to-end application.

### Data model

```mermaid
erDiagram
    PROVIDER ||--o{ LOCATION : owns
    PROVIDER ||--o{ OFFERING : owns
    LOCATION ||--o{ OFFERING : primary_venue
    OFFERING ||--o{ SESSION : contains
    LOCATION ||--o{ SESSION : venue
    LOCATION }o--o{ OFFERING : satellite_venues
    LOCATION }o--o{ SESSION : satellite_venues
```

This is the current target Gaggle hierarchy from the [supplied model baseline](docs/CURRENT_DOMAIN_MODEL.md). The local UUID catalog stores providers, locations, offerings and sessions with scoped relationships, history, hold and archive controls. Recipes map evidence-checked scalar fields, bounded lists, fees, discounts and weekly/continuous schedules into supported fields of an existing record. A read-only Value sources tab shows supported inherited values and their supplying records without modifying stored fields or exports. The batch planner previews and atomically queues up to 25 existing records, with separate source selections and explicit per-job AI starts. Discover records inspects saved JSON-LD or operator-selected HTML listings and supports explicit on-hold creation of candidate locations, offerings and sessions. Quality checks report supplied domain constraints, inherited values and missing information for investigation without changing records. Full taxonomy conformance and Povio mapping remain pending. Database constraints prevent cross-provider associations.

Provider, offering and session screens open on a business overview with visible dates, eligibility, readable schedules, booking links, review items and source links. Detail search and section shortcuts keep long records navigable; the complete Details view includes missing fields and expanded evidence. Inherited prices and requirements are labeled with their program source. Mobile navigation uses a screen chooser. Details, Value sources and History share readable schedule, price, age and evidence displays. Field search, source filters and version comparisons remain available on phone layouts.

Offering screens and lists show the lowest current session amount as a **From** price. Archived and expired sessions are excluded; currencies and billing units are compared separately. Session prices inherit offering pricing only when the whole session pricing object is absent. This display does not change stored amounts.

## Automatic draft catalog

1. Choose **Add provider** on **Overview** or **Catalog**. Enter the provider name and website, then select **Add provider & start scan**. The app checks public pages and linked booking sites. Enabled browser and document readers run automatically. A repeat scan of the same website reuses its provider.
2. Follow progress in **Website scans**. The app builds drafts from saved pages, looks up addresses if enabled and runs quality checks. **Retry or recover older saved sources** lets you reprocess saved pages without visiting the site again.
3. Open **Catalog** to browse programs and sessions. Use **Quality checks** to find missing or uncertain details. All new records stay on hold. **Review & exports** downloads your data. AI tasks are optional and run only when you start them.

**Download review ZIP** is available on a provider, in the scan results and under **Review & exports**. It builds a fresh local archive with an HTML summary, catalog, spreadsheet tables, latest scan report, current quality checks, saved page text and checksums. Extract the ZIP and open `Review.html`. Review the contents before sharing. The archive includes held drafts. Raw HTML, manual upload text copies and temporary Google coordinates are omitted.

Automatic layouts cover Bretton Woods Recreation Center (BWRC), Busy Bees, NPS Summer, Summer at Sandy Spring, TIC Camp and Abracadabra Alex. Other sites can supply linked JSON-LD records or individual camp and class cards with a heading, labeled venue, date and start/end times. The app keeps prices and ages tied to the matching listing. On supported forms and cards, missing years use the next occurrence and are flagged for confirmation. Published past dates stay excluded.

For BWRC, the [Summer Golf Camp schedule](https://www.bwrc.org/adventure-camps-team-building/camps/summer-golf-camp) lists programs by column and weeks by row. The app uses the public weekly price, keeps the member rate in the source evidence and skips closed weeks. Open the provider catalog and look under **Schedules needing review** for programs missing dates or daily hours. To apply this support to an older scan, open **Website scans → Retry or recover older saved sources → Extract saved sources**. If the golf page is missing, scan its direct link.

A repeat scan can update untouched automatic program and session drafts. Manually edited records are preserved. If a site uses an unfamiliar layout, try a direct schedule link or **More → Find missing records**. PDF and image transcripts are available for review. Arbitrary documents may need manual mapping. No AI request or publishing occurs during automatic processing.

In **More → Settings**, each key shows whether it is missing, entered but unsaved, added for this session or available from local settings. The dots are a fixed placeholder. Pasted keys disappear on restart. Removing a session key restores the original local key if configured. Key presence does not confirm account access.

Optional [address geocoding](docs/GEOCODING.md) is configured under **More → Settings → Geocoding API**. When enabled with GOOGLE_PLACES_API_KEY, it matches addresses through Places API (New), retains place IDs and displays coordinates from an expiring cache before automatic quality checks. Existing values are preserved and uncertain matches require review.

Optional Firecrawl fallback: add a Firecrawl API key under **More → Settings → Firecrawl fallback**, or set `FIRECRAWL_API_KEY` in the private workspace `.env`. When a website answers a crawl with a 403, 429, 503 or an access-challenge page, that page is retried once through Firecrawl's default proxy. It does not try to defeat bot checks; a site that blocks Firecrawl too stays blocked and can be added with a manual upload. Each retry uses Firecrawl credits.

Past sessions are excluded from new automatic drafts. Existing sessions with a verified end date before today are marked **Expired** and omitted from default views, current price minima and catalog exports; history remains available through **Expired** or **All records**. Sessions ending today, ongoing sessions and unknown end dates are preserved. See [the current-session rule](docs/CURRENT_DOMAIN_MODEL.md#current-and-upcoming-sessions).

## Technology stack

| Layer | Technology | Availability |
|---|---|---|
| Language and runtime | TypeScript, Node.js 24 | Current |
| Schema validation | Ajv, JSON Schema, Zod | Current |
| Local database | SQLite via node:sqlite | Current |
| Testing and CI | Vitest, GitHub Actions | Current |
| Static and dynamic crawling | Cheerio (initial), Playwright (planned) | In progress |
| Desktop | Tauri 2, Rust, React | Planned |
| AI | Provider-independent model adapters | Planned |
| Distributed deployment | PostgreSQL/PostGIS, Redis/BullMQ, object storage | Future |

## Repository structure

```text
packages/
  contracts/        Shared data contracts
  schema-engine/    Schema validation, inference and field catalog
  configuration/    Scoped configuration and snapshot hashing
  rule-engine/      Extraction rule validation
  context-engine/   Context selection and character budgeting
  storage/          SQLite migrations and persistence
  crawler/          URL normalization and origin filtering
  extraction/       Adapter contract, evidence checks and versioned draft mapping
  orchestration/    Resumable extraction jobs from stored crawl snapshots
  providers/        Configurable API and CLI extraction backends
  entity-resolution/ Strong identity normalization and conflict-aware matching
fixtures/
  schemas/          Example schema
docs/               Architecture, roadmap and development guide
.github/workflows/  Continuous integration
```

## Getting started

Prerequisites: Node.js 24 and npm.

```bash
git clone https://github.com/Ahmedz182/Data-scrape-and-validate-.git
cd Data-scrape-and-validate-
npm ci --ignore-scripts
npm run typecheck
npm test
```

For watch-mode testing:

```bash
npm run test:watch
```

The repository contains library packages, tests and a runnable local workspace UI. Full nested domain extraction, Povio publishing and a production API remain pending. The committed dependency lockfile supports reproducible installation with `npm ci --ignore-scripts`.

To open the local workspace:

```bash
npm start
```

Use Node 24. Open the generated private launch file `data/settings/open-settings.html` in your browser. The app binds to `127.0.0.1:4317`; it is not published to the network. See [Settings and verification](docs/SETTINGS_APP.md).

## Design principles

- **Schema first:** the user-defined schema is the output contract.
- **Evidence first:** planned extraction records retain source provenance and distinguish observed, inferred and unresolved values.
- **No fabricated data:** mandatory fields require investigation, not invented defaults.
- **Local first:** SQLite and local evidence storage form the intended initial deployment.
- **Controlled crawling:** planned domain restrictions, budgets, read-only navigation and safe browser escalation.
- **Versioned history:** immutable snapshots are implemented; approved record history and incremental refresh are planned.

## Development roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 | Architecture validation and real-site benchmarks | Pending |
| 1 | Schema, configuration, rules, context and persistence | In progress |
| 2 | Reliable crawler and persistent jobs | In progress |
| 3 | AI extraction, mapping, QA and export | Planned |
| 4 | Specialist agents and additional model adapters | Planned |
| 5 | Geographic discovery and hierarchy | Planned |
| 6 | Chat operations and controlled reprocessing | Planned |
| 7 | Production hardening and packaging | Planned |

The URL foundation passed [CI run #54](https://github.com/Ahmedz182/Data-scrape-and-validate-/actions/runs/48081722656) at commit `2e07473`. Persistent queue tests await CI verification. No complete MVP acceptance criteria have been verified yet.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Development guide](docs/DEVELOPMENT.md)
- [Extraction foundation](docs/EXTRACTION.md)
- [Resumable extraction jobs](docs/ORCHESTRATION.md)
- [API and CLI provider configuration](docs/PROVIDERS.md)
- [Entity resolution](docs/ENTITY_RESOLUTION.md)
- [Local Settings UI and provider checks](docs/SETTINGS_APP.md)
- [Isolated JavaScript renderer setup and local acceptance](docs/ISOLATED_RENDERER.md)
- [Current Gaggle/Povio rules and data model](docs/CURRENT_DOMAIN_MODEL.md)
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)
- [Changelog](CHANGELOG.md)

## Author

Built by **Ahmed Fayyaz**

- Portfolio: [ahmedfayyaz.vercel.app](https://ahmedfayyaz.vercel.app)
- Email: [iamahmedfayyaz@gmail.com](mailto:iamahmedfayyaz@gmail.com)
- GitHub: [Ahmedz182](https://github.com/Ahmedz182)

© 2026 Ahmed Fayyaz. All rights reserved. See [LICENSE](LICENSE).

## Managed robots transport

Bounded crawl management CI passed at `fa049e0`. Added cached robots.txt retrieval, conservative rule matching and managed transport composition. Missing robots (404/410) permits access; other errors and redirects deny access. Percent-encoded paths and unsupported rule encodings are conservatively denied. Managed transport must be selected by the caller; persistent run policy, mandatory worker wiring, complete RFC 9309 handling and browser fallback remain pending. New tests await CI.

## Acceptance follow-up

CI #139 passed typecheck and unit tests; browser installation failed on Ubuntu 26.04. Browser CI now targets Ubuntu 24.04. Managed workers reject missing or mismatched immutable HTTP, discovery and browser-limit policies before fetching. Trusted platform digests, complete policy binding (including browser digest and pacing), OS-level egress isolation and successful real Chromium CI remain acceptance blockers. Browser rendering remains experimental.

## Installable macOS app

`npm run desktop:build` creates a native Mac app and drag-to-install disk image with Node 24, the Gaggle rules and extraction playbooks included. Installed users open the app without npm or a terminal. URL crawling automatically builds held catalog records and runs quality checks; older-source retries are secondary recovery actions. See [Desktop app](docs/DESKTOP_APP.md) for workspace storage, protected-tool setup and signing limits.

## Gaggle workbook

The app includes the current rules. To update them, save the Excel workbook as **`data/workbooks/Gaggle Data Rules (3).xlsx`** inside the project. Git ignores `data/`. The app reads the generated rules, so copying the Excel file alone won't change them.

### Import an updated workbook

Run these commands from the project root with Python 3 installed. On macOS, the first two commands copy the workbook from Downloads. Skip them if you already saved it in `data/workbooks/`.

```sh
mkdir -p data/workbooks
cp -i "$HOME/Downloads/Gaggle Data Rules (3).xlsx" data/workbooks/
python3 -m venv data/workbook-env
data/workbook-env/bin/python -m pip install openpyxl
data/workbook-env/bin/python scripts/import-gaggle-rules.py "data/workbooks/Gaggle Data Rules (3).xlsx"
shasum -a 256 fixtures/domain/workbook-rules.json
```

1. In [gaggle-rules.json](fixtures/domain/gaggle-rules.json), find the entry for `fixtures/domain/workbook-rules.json` under `sources`. Replace its `sha256` with the hash printed above.
2. Stop the running local server and run `npm start` to rebuild and restart it. For an installed Mac app, run `npm run desktop:build` and install the rebuilt app.
3. Open **Model & rules → Browse all 8 worksheets** and search for a rule you changed.

The [importer](scripts/import-gaggle-rules.py) expects the original worksheet names, order and row counts. If those change, update the importer before regenerating the rules. The generated JSON contains workbook text and is tracked by Git. Review it before publishing.

### Using the rules

Open **Model & rules → Browse all 8 worksheets** to search field definitions, notes, categories, subcategories, tags and grade translations. Edit an offering to select a category, a matching subcategory and activity-specific tags. Existing unrecognized selections are preserved until changed.

Automatic extraction uses the workbook for supported layouts. Sports, classes and camps need a current session with a schedule. Date-only events are skipped with a warning. For Busy Bees registration options with hours but no published year, automatic extraction uses the current or next occurrence, marks the year as inferred and holds the drafts for review. Explicit past seasons remain excluded. An offering can therefore be absent even when its page was saved. Party packages can appear without sessions. Prices use the lowest comparable session amount. Default availability is unverified. Review source evidence before approval.

Quality checks flag missing required values, populated N/A fields, inconsistent eligibility, unsupported classifications and schedule problems. Existing records are preserved. The worksheet viewer includes guidance requiring human judgment, including franchise boundaries, themed programs, package differences and exceptions to fee rules. Automatic extraction does not implement every narrative exception.
