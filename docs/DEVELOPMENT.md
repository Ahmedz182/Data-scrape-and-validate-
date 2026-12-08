# Development guide

## Planned layout
- apps/desktop, apps/cli, apps/api
- packages/contracts, schema-engine, configuration, rule-engine, context-engine, crawler, extraction, mapping, agents, qa, versioning, storage, geospatial, observability, security
- fixtures/test-sites, fixtures/schemas, fixtures/expected-extractions
- docs, scripts

## First milestone
Confirm representative schema and authorized benchmark websites; establish labeled expected values and evidence. Prototype extraction and measure quality and cost. Validate Node sidecar packaging separately.

## Engineering workflow
Use TypeScript, deterministic logic where possible, Vitest unit/integration tests and Playwright end-to-end tests. Add regression fixtures for every extraction or QA bug. Keep docs and changelog current; use small conventional commits. Do not claim tests pass unless executed.

Runtime versions, package manager and setup commands will be documented once the scaffold is implemented.
