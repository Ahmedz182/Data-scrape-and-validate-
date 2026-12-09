# Conservative entity resolution

`packages/entity-resolution` normalizes strong identity keys; `storage.resolveEntity(providerId, identity, proposedRecordKey?)` resolves and persists them in SQLite migration 10. An identity supplies an `entityType` and 1–10 keys of kind `external_id` or `canonical_url`.

External IDs remain case-sensitive and are trimmed only. Namespace IDs in the value, for example `booking-system:offering-123`, to distinguish different source systems. Canonical URLs must be HTTPS without credentials. URL parsing normalizes host/default-port spelling and removes fragments, while preserving path/query distinctions. A canonical URL must identify one entity, not a listing page shared by many offerings. Keys must be selected by trusted application logic or explicit review; the model cannot issue identity mutations.

Resolution is scoped by provider and entity type. Any existing matching key reuses the record identity and can attach additional nonconflicting aliases. With no match, an explicit proposed record key is used, or a deterministic key is derived from the type and first normalized strong key. Existing caller-keyed drafts can be explicitly adopted through their record key. The existing extraction entity ID scheme remains unchanged.

When keys point at different existing entities, a proposed record key disagrees with an existing match, or a record is already assigned another entity type, resolution returns `state: 'conflict'` without merging or attaching keys. A transaction and uniqueness/foreign-key constraints protect the mapping. Identity aliases/types are immutable; manual merge/split/reassignment tools remain future work.

`scheduleExtraction` now accepts either `recordKey`, or `identity`, or both for explicit adoption. It resolves identity before queuing and returns the selected `recordKey`. A conflict stops scheduling. Repeating unchanged extraction with the same strong identity reuses the entity; this does not yet discover identities from arbitrary sites, perform fuzzy name matching or resolve nested parent/child relationships.

Provider scoping is a data-integrity constraint, not user authentication. Access control and adjudication UI belong to the future application layer.
