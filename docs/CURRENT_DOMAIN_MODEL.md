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

The local catalog implements UUID Provider → Location → Offering → Session records, provider-scoped relationships, versioned history, archive and hold controls. Extraction still uses evidence-checked flat scalar facts. Recipes can map selected scalar values to supported nested catalog leaves, with immutable job/draft mappings, current-versus-proposed previews and explicit application of the latest approved revision to an existing matching record. Approval alone does not edit the catalog or release holds. Approved exports include the original facts and optional `catalogMapping` and partial `catalogPatch` values; they are not Povio payloads.

Array extraction, automatic unreviewed entity creation, complete per-field Gaggle inheritance and taxonomy validation, and a guarded Povio connector remain pending. Source identity/provenance, editorial fields, `msa`, relationships and system metadata cannot be mapping destinations. Current validation remains a provisional subset of the supplied domain model.

The supplied documents reference `crawl_database_json_schema.md`, the full OpenAPI YAML and the actual live Povio specification, none of which was attached. Exact per-field mandatory investigation rules and live enum/schema conformance therefore remain provisional. Use the supplied field constraints and this baseline until those sources are available; do not fabricate missing rules or API addresses.

The active Settings UI/provider-verification work continues alongside this adopted model baseline. It does not migrate or delete existing draft data.


## Recipe mappings

In **Extraction recipes**, choose a catalog record type and a destination for each field you want to apply. For example, use a number `base_price` for `pricing.baseCost` (dollars), integers `minimum_age_months`/`maximum_age_months` for `age_range.minMonths`/`maxMonths`, or text `overview` for `description.overview` on offerings. Unmapped fields within a mapped recipe remain in the evidence and approved export only. Select at least one destination for a mapped recipe. Existing recipes without mappings retain their flat application behavior.

Queue the recipe for an existing record of the matching type. On **Review & exports**, inspect source quotes and the mapping preview, record your decision, then separately apply the approved fields. A changed catalog version requires refreshing the preview. Reapplying unchanged values does not create another catalog version. Mapping does not infer unit conversions: instructions and source facts must supply dollars and months explicitly. Arrays and unknown destinations are rejected; sibling values are preserved. Invalid enums, negative prices, reversed age/date bounds and incompatible existing structures block projection or approval. Null, false, empty strings and absent values stay distinct.


## Effective catalog values

Each catalog record has a read-only **Effective values** tab. The authenticated endpoint `/api/workspace/catalog/effective?providerId=<uuid>&id=<uuid>` reports local presence/value, resolved presence/value, the supplying record and version, and the lookup chain. This is catalog-level lineage; it does not establish a new observed fact or replace source quotations.

The provisional policy `whole-field-null-fallback-v1` resolves whole stored fields. Null or absent fields fall back; explicit `false`, `0`, empty text, empty objects and empty arrays stop fallback. A partial object, including nested null values, is preserved as a whole, without filling its children from a parent. Contact reads `contact_override` on child records and `contact` on the provider. Supported offering/session fields are contact, accessibility, pricing, age range, grades, described/normalized level, duration, tags, offering/program/booking/policies URLs. Locations show contact/accessibility; providers show contact. Identity, editorial, descriptions, relationships and system controls never inherit through this view.

Lookup order is offering → its primary location → provider, or session → offering → the session's own venue → provider. A session with a different venue does not use the offering's primary venue as an extra fallback. Missing, wrong-kind, duplicate or cross-provider ancestry is rejected. Reopening the tab reads current parent versions. Stored fields, histories, holds, archives, extraction facts and exports remain unchanged. Other catalog screens continue displaying stored fields, and exports do not materialize resolved values. Full legacy/per-field Gaggle and Povio conformance remains pending.


## Batch extraction plans

The local workspace can preview and atomically queue up to 25 existing records for one provider. Each row independently selects its source pages, recipe and connection. Previewed schemas/rules/context/mappings and page snapshots are frozen; application remains an explicit per-record review step. This is queue convenience rather than automatic multi-record extraction or creation. The batch does not relax ownership, hold, archive, evidence or AI-start controls. See [the workspace flow](SETTINGS_APP.md#queue-several-extractions).


## Extraction target identity

New workspace plans carry minimal frozen UUID/name/version references for the selected record, provider and applicable offering/session venue. These references help an adapter distinguish the intended record on shared pages; they are not source facts and never populate observed values without accepted source evidence. Job publication binds the target along with schema/rules/context/mappings. Review and approved exports retain the queued selection. See [the extraction target contract](EXTRACTION.md#frozen-catalog-targets). This does not implement automatic multi-record discovery or prove real-model matching accuracy.


## Reviewed structured-data discovery

The workspace can inspect saved HTML for supported named JSON-LD nodes and review candidates before adding catalog records. Locations, offerings and sessions are added individually with explicit parent selection and start on hold. The source snapshot, page version, JSON-LD block/pointer, observed identity and unmapped observations are retained. This deterministic path is separate from AI fact drafts and does not imply complete Gaggle validation or provider completeness. See [the discovery workflow](SETTINGS_APP.md#discover-records-from-saved-pages).

## Current and upcoming sessions

Built-in rule version 3 applies to camps, offerings and sessions. A fixed session is expired only when a valid, published `end_date` is before today's date on the app's computer. Sessions ending today remain current. A past start with no verified end, undated sessions and ongoing sessions require investigation rather than an invented expiry. ISO date/time observations use their explicitly published calendar date.

Automatic extraction, reviewed discovery and manual creation reject expired dates and explicit prior-year camp or season labels. A past start with no verified end blocks new drafts pending confirmation. This does not assign an expiry to an existing record. Automatic extraction and discovery also skip offerings when every linked session is excluded. Mixed schedules keep their current and upcoming sessions. Existing sessions and past-only offerings receive computed `expired`, `expiryDate` and `asOfDate` metadata, without a data migration, archive action or history rewrite. The default catalog filters, counts and offering price minima exclude expired records. Use **Expired** or **All records** to browse retained history. Editing a verified end date updates the derived status on the next read.

Catalog snapshots omit expired sessions and past-only offerings by default. An explicit `includeExpired=true` on the catalog export includes history and its expiry metadata. The separate immutable approved-fact export retains its existing contract. Extraction and quality snapshots record the cutoff date; a saved quality report is stale after a date or rule-baseline change. No remote publishing is enabled by this rule.
