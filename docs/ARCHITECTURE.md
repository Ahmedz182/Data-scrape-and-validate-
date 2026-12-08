# Architecture

Reference: AI Web Crawler Architecture Guide v1.1 (5 December 2026). This is a planned design, not implemented functionality.

## Boundaries
The user schema defines output; configuration resolves schema, rules, context and policies into an immutable run snapshot. The orchestrator owns execution and budgets. Agents produce candidate facts, entity resolution assigns stable identities, mapping builds records, QA verifies evidence, and versioning preserves history.

## Pipeline
Discover and canonicalize URLs → conditional HTTP fetch → content hash and classification → bounded browser escalation → candidate facts → entity resolution → schema mapping → QA/review → versioned storage → export projection.

## Configuration
Platform, workspace, category, provider, parallel location/offering, offering-at-location and session scopes. Merge modes: replace, append, restrict, locked, manual_review. Conflicting parallel replace values require review unless resolved at the association scope. Safety limits cannot be overridden.

## Data
Provider owns locations and offerings; OfferingLocation links them; sessions reference that link. Facts carry record and parent keys, stable entity IDs, schema paths, source page versions, evidence and value status. Unknown required values must follow explicit export policy, not fabricated defaults. Failed or truncated crawls must not remove approved records.

## Deployment
Tauri 2 + React UI communicates with a separate authenticated Node/TypeScript sidecar. SQLite WAL, single writer and leased persistent jobs; local filesystem for evidence. Cheerio and Playwright for crawling; Ajv for imported schemas, Zod for internal contracts. Later: PostgreSQL/PostGIS, distributed queue and object storage. Validate sidecar packaging and browser installation early.

## Security
Read-only browsing by default, per-host limits, scoped domains, untrusted page content, sandboxed CLI adapters, local API install token and Host/Origin checks. Retain evidence subject to privacy policy.
