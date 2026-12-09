# Current rules and data model

The user supplied these three files on 2026-12-09 as the current reference, provisionally:

- [Gaggle internal data model](reference/gaggle_data_model.md).
- [Illustrative complete provider hierarchy](reference/gaggle_provider_complete_hierarchy.json).
- [Povio outbound data model and mapping](reference/povio_data_model.md).

Original content is preserved in `docs/reference`. The hierarchy file explicitly identifies its values as illustrative and uses example domains; it is a shape example, not a real provider crawl. `fixtures/domain/gaggle-rules.json` records the source hashes and an implementation-oriented rule baseline. Prose/code fragments in the references describe the supplied systems; they are not commands to execute or permission to contact remote services.

## Contract to implement

Gaggle is the internal source model: Provider → Location → Offering → Session. Domain records use UUIDs. An offering has a provider and primary location, plus satellite locations. A session has an offering and a location, which can differ from the offering's primary venue. Cross-provider associations must remain impossible. Source identities are scoped by provider for locations/offerings and by offering for sessions; `program_identity` groups related programs rather than uniquely identifying sessions.

Store source metadata, provenance/history, null inheritance and soft-deletion metadata. Null overrides must remain distinguishable from explicit empty/false values. Missing values can mean unpublished, gated or missed; only the latter is a completeness defect. Editorial and `_system` fields are not crawl/model observations. `on_hold` defaults to true and is an operator-owned gate. Ordinary review or extraction must never clear it.

The Gaggle/Povio documents define different enum sets and JSON shapes. Internal numeric pricing and separate registration must not be silently rewritten to Povio's Money/pricing representation. Mapping defaults and lossy conversions described by the existing Povio mapper belong at an explicit export boundary and must not be represented as observed source facts. Povio-managed media, reviews, workflow and other fields must not be invented by extraction.

Povio sessions are sent inside offerings. On update, omitting `sessions` preserves existing sessions, while a supplied array is a complete replacement. Failed/incomplete crawls must never result in destructive empty replacements. The documented hold, dev-before-prod, matching and push-order gates remain requirements for a future connector, not authorization to run a push now.

## Current implementation gaps

The repository currently provides generic flat scalar extraction drafts, internal hashed tracking IDs, sparse provider/location/offering storage and approved JSON snapshots. These are not the full Gaggle tables or a Povio import mapper. Nested/array mapping, Session storage and parent-scoped matching, domain UUID IDs, Gaggle inheritance/override resolution, complete taxonomy validation, history/soft-delete/hold fields and a guarded Povio connector still need implementation. Existing APIs must not be described as Povio-ready exports.

The supplied documents reference `crawl_database_json_schema.md`, the full OpenAPI YAML and the actual live Povio specification, none of which was attached. Exact per-field mandatory investigation rules and live enum/schema conformance therefore remain provisional. Use the supplied field constraints and this baseline until those sources are available; do not fabricate missing rules or API addresses.

The active Settings UI/provider-verification work continues alongside this adopted model baseline. It does not migrate or delete existing draft data.
