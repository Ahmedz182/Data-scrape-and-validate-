# Changelog

## Unreleased
- Establish architecture, roadmap, development and contribution documentation.
- Record security requirements and initial project status.
- Add npm workspaces, strict TypeScript, shared contracts, JSON Schema validation and hashed configuration snapshots.
- Add initial unit tests and CI workflow; execution not yet verified.

- Add sample JSON inference, explicit field catalogs and scoped configuration resolution with conflict tests.

## Rules and context foundation

Initial extraction rule validation and context selection are implemented. Rules CI passed at `eda6847`; context tests are pending CI verification. Context selection uses a character budget, preserves provenance, and reports omitted entries. Full scoped persistence, token budgeting, schema IR and provider integration remain pending.
