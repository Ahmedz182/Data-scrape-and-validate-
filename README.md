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

## Install with one command (Linux and macOS)

```bash
curl -fsSL https://raw.githubusercontent.com/Ahmedz182/Data-scrape-and-validate-/main/scripts/install.sh | sudo bash
```

Then start it as your normal user (not with `sudo`):

```bash
scraper
```

and open the launch file it prints. The installer needs `git`, `curl` and `tar`. It puts Scraper in `/opt/scraper`, downloads Node.js 24 from nodejs.org (checked against the official checksum) when your system has no Node 24, and adds the `scraper` command for every user. The app itself never runs as root, and each person's data stays in their own folder: `~/.local/share/scraper` on Linux or `~/Library/Application Support/Scraper` on a Mac. Put API keys in a `.env` file inside that folder.

- **Update**: run the same command again.
- **Remove**: `curl -fsSL https://raw.githubusercontent.com/Ahmedz182/Data-scrape-and-validate-/main/scripts/install.sh | sudo bash -s -- --uninstall` (your data folder is kept).
- **Install another branch**: `... | sudo SCRAPER_BRANCH=<branch> bash`.

Read the [installer](scripts/install.sh) before running it if you like; it is short.

## Using Scraper: screen-by-screen guide

Scraper turns a business's website into a tidy catalog of **locations**, **programs** (offerings) and **sessions** (dates, times and prices), checks it for problems and lets you download it. Everything runs on your own computer. Nothing is published, booked or sent anywhere unless you choose to.

![Home screen](docs/screenshots/home.png)

### Quick start in three steps

1. Open **Home**, paste a website address (for example `sunrisekids.com`) and select **Scan website**.
2. Wait for the card under **Your providers** to say the scan has finished. It shows how many locations, programs and sessions were found and what still needs checking.
3. Select **Approve N ready records** for everything with no problems, then open **Review & exports** and select **Download Excel**.

That's all most people need. The other screens are there when you want to look closer or fix something.

### Screens at a glance

| Screen | Where | Use it to |
|---|---|---|
| [Home](#home) | Sidebar | Scan one or many websites, follow progress, approve, download |
| [Catalog](#catalog) | Sidebar | Browse and edit providers, locations, programs and sessions |
| [Website scans](#website-scans) | Sidebar | Scan with extra options, compare a re-scan with the earlier data, see saved pages |
| [Quality checks](#quality-checks) | Sidebar | See every missing or conflicting detail and fix it |
| [Review & exports](#review--exports) | Sidebar | Download Excel, a review pack or JSON files |
| [Find missing records](#find-missing-records) | Sidebar, **More tools** | Look through saved pages for places or programs the scan missed |
| [AI templates](#ai-templates) | Sidebar, **More tools** | Tell the AI what extra details to look for, or make rules from a file |
| [AI tasks](#ai-tasks) | Sidebar, **More tools** | Run an optional AI pass over pages already scanned |
| [Data rules](#data-rules) | Sidebar, **More tools** | See how checks work, turn on your own rules, read the field guide |
| [Settings](#settings) | Bottom of the sidebar | Add an AI account, Google Places key or Firecrawl key |

On a phone the sidebar becomes a **Go to** menu at the top of the screen. The app follows your computer's light or dark setting.

<p>
  <img src="docs/screenshots/home-dark.png" alt="Home in dark mode" width="68%">
  <img src="docs/screenshots/home-phone.png" alt="Home on a phone" width="22%">
</p>

### Home

The starting point. One box scans a website; the cards below show every provider you have scanned.

**What you see**
- **Scan a website**: paste an address and select **Scan website**. **Add a name (optional)** lets you name the business yourself; otherwise the name is taken from the website.
- **Scan many websites**: paste several addresses (one per line) or upload a CSV, text or Excel list, then select **Add to scan list**. Up to 200 at a time.
- **Waiting to scan**: websites queued to start. Two scan at once; the rest start on their own. Addresses that could not start are listed with the reason.
- **Your providers**: one card per business, with its status (for example *Not scanned yet*, *Reading the website*, *Finding programs*, *Ready*), counts of locations, programs and sessions, and what still needs checking.
- **Since last scan**: after a re-scan the card shows how many records were added, changed or are no longer on the website.
- **Blocked pages**: if a website blocked some pages, the card says how many and what to do (usually add a Firecrawl key in Settings).

**How to**
- *Scan a website*: paste the address, select **Scan website**, and leave the tab open or come back later. The card updates by itself.
- *Scan a list*: open **Scan many websites**, paste or upload the list, select **Add to scan list**.
- *Re-scan automatically*: on a provider card, set **Scan again automatically** to every week or every month. The next date is shown on the card.
- *Approve*: select **Approve N ready records**. Only records with no problems are approved; everything else stays on hold for you to check.
- *Download*: **Download Excel** gives a spreadsheet; **Summary** shows a plain-text overview you can copy or print.
- *Get told when a scan finishes*: select **Alert me when scans finish**. The tab title also shows a count while the tab is in the background.

![Scan many websites](docs/screenshots/home-scan-many.png)

### Catalog

Everything collected, organised by provider.

![Catalog list](docs/screenshots/catalog.png)

**What you see**
- Totals for providers, offerings and sessions.
- **Search providers** and a **Status** filter (*Active records*, *Expired*, *All records*). Expired sessions are hidden by default but never deleted.
- A table of providers with their website, counts and status (*On hold*, *Approved*).
- **Add provider** and **Import hierarchy** (load a catalog JSON file) at the top.

**Provider page.** Select a provider's name to open it.

![Provider page](docs/screenshots/catalog-provider.png)

- Tabs: **Overview**, **Locations**, **Offerings**, **Sessions**, **Details**, **Value sources** (where each value came from, including values inherited from a parent record) and **History** (every saved version).
- **Find a detail** searches prices, schedules, requirements and other fields.
- Each field has a value badge taken from the data rules workbook: **High**, **Medium** or **Low**. Review High value fields first. **N/A** means the field does not apply to this kind of record.
- **View every field, including missing values** shows the complete list so you can spot gaps.
- The side panel has **Open website**, **Download review ZIP**, **Open website scans** and **Download hierarchy**.

**How to**
- *Fix a value*: open the record, select **Edit provider** (or **Edit** on a location, offering or session), change the value and save. Manually edited records are never overwritten by a later scan.
- *Find something quickly*: type in **Find a detail**, or search for *High*, *Medium* or *Low* to narrow the list by value.
- *See old sessions*: set **Status** to *Expired* or *All records*.

### Website scans

The detailed view of scanning for one provider. Most people only need Home; come here for options, the comparison with an earlier scan and the saved pages.

![Website scans](docs/screenshots/website-scans.png)

**What you see**
- **Provider** picker at the top. It chooses which business every section on the page is about.
- **Scan a website** with **Provider name (optional)** and **Provider website URL**.
  - **Reading options**: read pages that load after opening (needs the optional browser support).
  - **Page limits**: normally leave as is. A scan keeps going until it has read every linked page (safety ceiling 100,000 pages, link depth 10, up to 20).
- **Scan results**: the latest scan, with pages read, records found and what needs review. **Download scan report** saves the details.
- **Compared with the previous scan**: after a re-scan, each changed value is shown old and new side by side. Choose **Use new value** to accept the website's version or **Keep mine** to keep yours.
- **Retry with pages already saved**: rebuild the catalog from pages already saved, without visiting the website again.
- **Scan history**: every past scan with its time (UTC) and duration.
- **Import saved HTML (optional)**: add a page you saved yourself, for example one the website blocked.
- **Saved pages**: the pages kept from scans (the newest 1,000 are listed; every saved page is still used to build the catalog).

**How to**
- *Re-scan and compare*: select **Start scan** again. When it finishes, look at **Compared with the previous scan** and choose **Use new value** or **Keep mine** for each change.
- *Recover without re-visiting a site*: open **Retry with pages already saved**.
- *Add a blocked page*: save the page in your browser, then use **Import saved HTML (optional)**.

### Quality checks

Every scan is checked automatically. This screen lists what needs a person to look at.

![Quality checks with results](docs/screenshots/quality-checks-results.png)

**What you see**
- **Run quality checks** re-checks the existing records. New scans are checked automatically.
- **Quality results**: a count of records, errors and items to investigate.
- **Show** (*All findings*, *Errors*, *Needs review*) and **Search findings**.
- A table with the record, the field, the status (*Error* or *Review*) and **What to check** in plain words.
- **Your template rules**: findings from your own rules, if you turned any on in Data rules.
- **About these checks** explains each check. **Download quality report** saves the list.

**How to**
- *Fix a finding*: select the record name, correct the value in the Catalog, then select **Run quality checks** again.
- *Focus on blockers*: set **Show** to *Errors*.

### Review & exports

Download your data, and review optional AI results.

![Review & exports](docs/screenshots/review-exports.png)

**What you see**
- **Spreadsheet**: **Download Excel** gives a workbook with Summary, Locations, Programs, Sessions and Checks sheets. It opens in Excel, Numbers or Google Sheets.
- **Review pack**: **Download review ZIP** gives a readable `Review.html` page, spreadsheet tables, quality checks and the text of every saved page. Check it before sharing.
- **Data for another system**: **Download catalog hierarchy** (all records as JSON) and **Download approved records** (only what you approved).
- **AI results**: results from AI tasks waiting for your decision. This stays empty unless you run AI tasks.

**How to**
- *Share with a colleague*: **Download Excel**, or **Download review ZIP** if they need to see the source pages too.
- *Hand over to a developer*: **Download catalog hierarchy** or **Download approved records**.
- *Approve AI results*: select **Review** on a result, compare it with the source evidence, then **Apply approved fields to catalog**.

Downloads include records still on hold. Raw HTML, manually uploaded text and temporary Google coordinates are left out.

### Find missing records

Under **More tools**. Looks through pages already saved for places or programs the automatic scan may have missed.

![Find missing records](docs/screenshots/find-missing-records.png)

**How to**
1. Choose the **Provider**. If nothing has been scanned yet, select **Scan a website** first.
2. Select **Look for missing records**. Results appear under **Possible missing records** with the page they came from.
3. Add any that are real; ignore the rest. Nothing leaves your computer.

### AI templates

Under **More tools**. A template tells the AI which extra details to look for, such as parking, age groups or what to bring. Website scans already find locations, programs, dates and prices without one.

![AI templates](docs/screenshots/ai-templates.png)

**How to**
- *Make a template by hand*: select **New template**, add each detail you want (**Add another detail**), optionally add **Background notes for the AI**, then **Save template**.
- *Make rules from a file*: under **Make rules from a file**, upload an Excel workbook (every sheet is read), Word, Markdown, text, CSV or PDF file. The AI turns it into a template you can check and change before saving. This needs an AI connection in Settings.
- *Check what will be filled*: **Catalog mapping preview** shows which catalog field each detail goes to.

### AI tasks

Under **More tools**. Optional: ask the AI to find extra details from pages already scanned. Nothing is sent until you select **Start**, and only then are your AI credits used.

![AI tasks](docs/screenshots/ai-tasks.png)

**How to**
1. Choose the **Provider**, an **AI connection**, a **Template** and a **Catalog record**.
2. Tick the **Pages to read** (up to 20).
3. Select **Save task**, then **Start** on the task under **Tasks**.
4. Review the result under **Review & exports → AI results**.

To work on several records at once, pick each record and select **Add to list**, then **Preview list** under **Work on several records**.

### Data rules

Under **More tools**. Shows how records are checked and what each field means.

![Data rules](docs/screenshots/data-rules.png)

**What you see**
- **Automatic checks**: what every scan is checked for. Open **See how each check works** for the details.
- **Your template rules**: turn on any AI template (including one made from a file) to check every scan against its required details. Anything missing shows on Quality checks and keeps the record on hold.
- **Field guide**: **Browse the field guide** opens the data rules workbook. Search field definitions, value ratings, categories, subcategories, tags and grade translations.

### Settings

At the bottom of the sidebar. All keys are optional; scanning works without any of them.

![Settings](docs/screenshots/settings.png)

**What you see**
- Status chips at the top: **AI connection**, **Google Places** and **Firecrawl**, showing *Not added*, *Added for this session* or *Available from local settings*.
- **AI connection**: pick the **Provider** (OpenAI, Claude or Gemini), then **How to connect**: **API key** or **CLI subscription** (an app you are already signed in to on this computer). A recommended **Model** is chosen for you straight away, and when you paste a key the models your account can use load by themselves (**Refresh models** loads them again). A model you pick yourself is kept. Select **Save connection**, then use **Check sign-in** and **Run live test** to confirm it works. Tick **Available for extraction** to use it for AI tasks.
- **Geocoding API**: fills missing latitude and longitude from street addresses using Google Places. Paste a key, optionally turn on **Automatically fill missing coordinates**, and select **Save geocoding connection**. **Update saved locations** fills coordinates for a provider you already have.
- **Firecrawl fallback**: when a website blocks a page, it is retried once through Firecrawl. Paste a key and select **Save Firecrawl key**. Each retry uses Firecrawl credits.

- **Database**: where your data is saved.
  - **On this computer** (the default): fast, private and works offline.
  - **In a cloud database**: any Postgres 14+, such as Supabase or Neon. Every change is written straight to the cloud, so several computers can share the same data. Paste the connection string (Supabase: *Project settings → Database → Connection string (URI)*; Neon: *Dashboard → Connect*), select **Test connection**, keep **Copy my data from this computer to the cloud database** ticked, and select **Copy my data and use the cloud**. Restart Scraper to switch. Use a new, empty database; the connection string is saved only in your private data folder (`database.json`). Switching back to **On this computer** uses your local data again; nothing is deleted on either side.
  - If the cloud database cannot be reached at start, Scraper opens your local database and says why here. Setting `SCRAPER_DATABASE_URL` in your `.env` file chooses the cloud database there instead.
  - Each change waits for the cloud to answer, so large scans are slower than with the local database.
- **Storage**:
  - **Free up space** shows what can go, then deletes only saved page files nothing needs: older copies of a page once a newer copy is saved, files nothing refers to, and unfinished temporary files. The newest copy of every page, your catalog, history, approvals and AI results are always kept, and it will not run during a scan or AI task.
  - **Download database** gives one `.sqlite` file with every provider, record, history entry and setting, from either database, to share or back up. Open it with any SQLite tool. Saved page files and API keys are not included, and cached Google coordinates are removed.

Keys pasted here stay in memory until the app closes. To keep them, put `GOOGLE_PLACES_API_KEY` or `FIRECRAWL_API_KEY` in your private workspace `.env` file.

### Good to know

- **Nothing is approved automatically.** Every new record is *On hold* until you approve it on Home or in the Catalog.
- **Your edits win.** A later scan never overwrites a record you changed yourself; differences appear in the comparison instead.
- **Past sessions are kept.** Sessions that have ended are marked *Expired* and hidden from default views and exports, but stay in history.
- **Scans don't stop partway.** A scan reads until the website has no new links, then builds the catalog from every saved page.
- **Only public pages are read**, plus up to 10 linked booking sites. No forms are submitted, nothing is booked and no AI is used unless you start an AI task.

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

1. Paste a website on **Home** and select **Scan website**, or choose **Add provider** in **Catalog**. Enter the provider name and website, then select **Add provider & start scan** (from Catalog). The app checks public pages and linked booking sites. Enabled browser and document readers run automatically. A repeat scan of the same website reuses its provider.
2. Follow progress in **Website scans**. The app builds drafts from saved pages, looks up addresses if enabled and runs quality checks. **Retry with pages already saved** lets you reprocess saved pages without visiting the site again.
3. Open **Catalog** to browse programs and sessions. Use **Quality checks** to find missing or uncertain details. All new records stay on hold. **Review & exports** downloads your data. AI tasks are optional and run only when you start them.

**Download review ZIP** is available on a provider, in the scan results and under **Review & exports**. It builds a fresh local archive with an HTML summary, catalog, spreadsheet tables, latest scan report, current quality checks, saved page text and checksums. Extract the ZIP and open `Review.html`. Review the contents before sharing. The archive includes held drafts. Raw HTML, manual upload text copies and temporary Google coordinates are omitted.

Automatic layouts cover Bretton Woods Recreation Center (BWRC), Busy Bees, NPS Summer, Summer at Sandy Spring, TIC Camp and Abracadabra Alex. Other sites can supply linked JSON-LD records or individual camp and class cards with a heading, labeled venue, date and start/end times. The app keeps prices and ages tied to the matching listing. On supported forms and cards, missing years use the next occurrence and are flagged for confirmation. Published past dates stay excluded.

For BWRC, the [Summer Golf Camp schedule](https://www.bwrc.org/adventure-camps-team-building/camps/summer-golf-camp) lists programs by column and weeks by row. The app uses the public weekly price, keeps the member rate in the source evidence and skips closed weeks. Open the provider catalog and look under **Schedules needing review** for programs missing dates or daily hours. To apply this support to an older scan, open **Website scans → Retry with pages already saved**. If the golf page is missing, scan its direct link.

A repeat scan can update untouched automatic program and session drafts. Manually edited records are preserved. If a site uses an unfamiliar layout, try a direct schedule link or **More tools → Find missing records**. PDF and image transcripts are available for review. Arbitrary documents may need manual mapping. No AI request or publishing occurs during automatic processing.

In **Settings**, each key shows whether it is missing, entered but unsaved, added for this session or available from local settings. The dots are a fixed placeholder. Pasted keys disappear on restart. Removing a session key restores the original local key if configured. Key presence does not confirm account access.

Optional [address geocoding](docs/GEOCODING.md) is configured under **Settings → Geocoding API**. When enabled with GOOGLE_PLACES_API_KEY, it matches addresses through Places API (New), retains place IDs and displays coordinates from an expiring cache before automatic quality checks. Existing values are preserved and uncertain matches require review.

Optional Firecrawl fallback: add a Firecrawl API key under **Settings → Firecrawl fallback**, or set `FIRECRAWL_API_KEY` in the private workspace `.env`. When a website answers a crawl with a 403, 429, 503 or an access-challenge page, that page is retried once through Firecrawl's default proxy. It does not try to defeat bot checks; a site that blocks Firecrawl too stays blocked and can be added with a manual upload. Each retry uses Firecrawl credits.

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
3. Open **More tools → Data rules → Browse the field guide** and search for a rule you changed.

The [importer](scripts/import-gaggle-rules.py) expects the original worksheet names, order and row counts. If those change, update the importer before regenerating the rules. The generated JSON contains workbook text and is tracked by Git. Review it before publishing.

### Using the rules

Open **More tools → Data rules → Browse the field guide** to search field definitions, notes, categories, subcategories, tags and grade translations. Edit an offering to select a category, a matching subcategory and activity-specific tags. Existing unrecognized selections are preserved until changed.

Automatic extraction uses the workbook for supported layouts. Sports, classes and camps need a current session with a schedule. Date-only events are skipped with a warning. For Busy Bees registration options with hours but no published year, automatic extraction uses the current or next occurrence, marks the year as inferred and holds the drafts for review. Explicit past seasons remain excluded. An offering can therefore be absent even when its page was saved. Party packages can appear without sessions. Prices use the lowest comparable session amount. Default availability is unverified. Review source evidence before approval.

Quality checks flag missing required values, populated N/A fields, inconsistent eligibility, unsupported classifications and schedule problems. Existing records are preserved. The worksheet viewer includes guidance requiring human judgment, including franchise boundaries, themed programs, package differences and exceptions to fee rules. Automatic extraction does not implement every narrative exception.
