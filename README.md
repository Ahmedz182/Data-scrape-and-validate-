# Data Scrape and Validate

AI-powered web crawling and structured data platform. Local-first, schema-driven and evidence-backed.

**Status:** Early development; TypeScript foundation committed, CI verification pending.

## Planned capabilities
- Import user-defined JSON Schema and sample JSON.
- Discover URLs, fetch static pages and escalate to Playwright when necessary.
- Extract candidate facts with source evidence, resolve entities and map to the target schema.
- Validate, review, version and export records; incrementally refresh changed content.
- Later: multiple AI adapters, geographic discovery, chat operations and distributed workers.

## Architecture
Tauri 2 + React/TypeScript desktop UI; separate Node.js/TypeScript engine; Cheerio, Playwright, Ajv, Zod, SQLite and local evidence files. See [architecture](docs/ARCHITECTURE.md).

## Development
Requires Node.js 24 and npm. Run `npm install`, `npm run typecheck` and `npm test` from the repository root. No runnable desktop application yet. See [roadmap](docs/ROADMAP.md), [development guide](docs/DEVELOPMENT.md), [contributing](CONTRIBUTING.md), [security](SECURITY.md) and [changelog](CHANGELOG.md).

## Author
Ahmed — [ahmedmughal3182@gmail.com](mailto:ahmedmughal3182@gmail.com)

## Rules and context foundation

Initial extraction rule validation and context selection are implemented. Rules CI passed at `eda6847`; context tests are pending CI verification. Context selection uses a character budget, preserves provenance, and reports omitted entries. Full scoped persistence, token budgeting, schema IR and provider integration remain pending.

## SQLite storage foundation

Context foundation CI passed at `497c169`. Initial SQLite storage uses Node 24 node:sqlite, WAL for file-backed databases, transactional schema version 1 and immutable content-addressed configuration snapshots. Restart and hash validation tests are added; storage CI remains pending. Single-writer orchestration, provider records, schema/rule/context version tables and job leases are not yet implemented.

## Provider hierarchy and schema persistence

Storage v1 CI passed at `9cb4b7e`. Migration v2 adds immutable schema snapshots, provider/location/offering records and provider-isolated offering-location associations. Regression tests cover duplicate and cross-provider links. New CI verification, explicit migration-upgrade tests, full schema compilation integration, session hierarchy and provider CRUD remain pending.
