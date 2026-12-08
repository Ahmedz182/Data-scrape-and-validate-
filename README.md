# Data Scrape and Validate

AI-powered web crawling and structured data platform. Local-first, schema-driven and evidence-backed.

**Status:** Architecture and planning; implementation not yet available.

## Planned capabilities
- Import user-defined JSON Schema and sample JSON.
- Discover URLs, fetch static pages and escalate to Playwright when necessary.
- Extract candidate facts with source evidence, resolve entities and map to the target schema.
- Validate, review, version and export records; incrementally refresh changed content.
- Later: multiple AI adapters, geographic discovery, chat operations and distributed workers.

## Architecture
Tauri 2 + React/TypeScript desktop UI; separate Node.js/TypeScript engine; Cheerio, Playwright, Ajv, Zod, SQLite and local evidence files. See [architecture](docs/ARCHITECTURE.md).

## Development
No runnable application or installation commands yet. See [roadmap](docs/ROADMAP.md), [development guide](docs/DEVELOPMENT.md), [contributing](CONTRIBUTING.md), [security](SECURITY.md) and [changelog](CHANGELOG.md).

## Author
Ahmed — [ahmedmughal3182@gmail.com](mailto:ahmedmughal3182@gmail.com)
