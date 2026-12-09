# Gaggle data model (our database)

Source of truth: `apps/catalog/models.py`, `apps/catalog/choices.py`, other apps' `models.py`. Checked against real rows in the local database on 2026-12-09 (read-only).

Companion files:

- `docs/gaggle_provider_complete_hierarchy.json` — one full provider, nested, every field.
- `docs/povio_data_model.md` — Povio's model, and how ours is converted to it.
- `docs/crawl_database_json_schema.md` — what a crawl must output (rules per field).

---

## 1. The big picture

```
Provider 1 ──< N Location 1 ──< N Offering 1 ──< N Session
   │                │   ▲             │   ▲           │
   │                │   └─ satellite_locations (M2M) ─┘ (Offering and Session both)
   │                └── Session.location (a session may run at another venue)
   └──< ScrapeJob, CrawlJob, CrawlRun ──< CrawlPage / CrawlExtraction
   └──< QualityRun / Finding / FixProposal / Comment / Review ...   (other apps, section 8)
```

- Four data tables: `Provider`, `Location`, `Offering`, `Session`. Each has a `Historical…` twin (django-simple-history, every change is kept).
- Every row has a UUID primary key.
- A **Session** belongs to an Offering (FK `offering`) and also to a Location (FK `location`).
- An **Offering** belongs to a Provider (FK `provider`) and a primary Location (FK `location`). Extra venues go in `satellite_locations`.
- Delete is soft: `discarded_at` is set. Nothing is hard-deleted by the API, because a Provider delete would cascade through everything under it.
- Most structure lives in **JSON columns** (pricing, kind, timeslots, …). Their shapes are in section 6.

## 2. Columns every data table has (`ScrapedRecordMixin`)

| Column | Type | Meaning |
|---|---|---|
| `id` | UUID PK | |
| `source_url` | URL, null | page the row came from |
| `scraped_at` | datetime, null | when it was read |
| `raw_extraction` | JSON, null | the raw crawl output kept for audit |
| `created_at`, `updated_at` | datetime | automatic |
| `discarded_at` | datetime, null | null = active; a timestamp = discarded (soft delete). Cleared to restore |
| `discarded_by` | FK User, null | who discarded it |

Every table also has the **push-to-Povio columns** (section 5): `on_hold`, `povio_push_status`, `povio_pushed_at`, `povio_push_error`, `povio_<level>_id`.

## 3. Tables

### 3.1 Provider (`catalog_provider`)

| Column | Type | Notes |
|---|---|---|
| `name` | varchar(255) | required |
| `website_url` | URL | required |
| `description` | text, null | |
| `logo_url` | URL, null | Povio requires one; placeholder added at push if empty |
| `contact` | JSON `{email, phone}` | |
| `editorial` | JSON `{ourTake, parentsLike, keepInMind}` | editorial copy, not crawled |
| `activities` | array of varchar(32) | each one of `sports, classes, parties, camps` |
| `platform` | varchar(16) | `ICLASSPRO, SAWYER, JACKRABBIT, STANDARD_CMS, CUSTOM, UNKNOWN` (default `UNKNOWN`) |
| `platform_slug` | varchar(128), null | iClassPro business slug, cached |
| `convex_id` | varchar(64), null, unique | link to the old Convex `providers` doc |
| `is_blocked` | bool, default false | site blocks scraping |
| `data_revision` | int, null | |
| `live_listing_count` | int, null | |
| `logs` | array of text | |
| `parent_company_name`, `parent_company_url` | varchar(255), URL, null | franchise parent (text only, not a relation) |
| `on_hold` | bool, default **true** | see section 5 |
| `povio_push_status`, `povio_pushed_at`, `povio_push_error`, `povio_provider_id` | | see section 5 |

Computed (not stored): `povio_status`.

### 3.2 Location (`catalog_location`)

| Column | Type | Notes |
|---|---|---|
| `provider` | FK Provider, cascade | related name `locations` |
| `type` | varchar(16) | `PRIMARY, SECONDARY, DROP_OFF, PARKING`. DB check constraint enforces this |
| `name` | varchar(255) | required |
| `kind` | JSON | physical or mobile, see 6.1 |
| `msa` | varchar(255), null | Metropolitan Statistical Area title |
| `contact_override` | JSON `{email, phone}`, null | null = inherit from Provider |
| `accessibility` | JSON `{adaAccessible, adaAccessibleDescription}`, null | |
| `notes` | text, null | parking, entrance, how to find it |
| `latitude`, `longitude` | float, null | geocoded result (separate from the raw `kind.coordinates`) |
| `place_id` | varchar(255), null | Google place id |
| `geocode_precision` | JSON, null | |
| `source_identity` | varchar(255), null | the source system's id; re-crawl matching |
| push columns | | `povio_location_id` |

Constraint: unique `(provider, source_identity)` where `source_identity` is not null.

### 3.3 Offering (`catalog_offering`)

| Column | Type | Notes |
|---|---|---|
| `provider` | FK Provider, cascade | related name `offerings` |
| `location` | FK Location, cascade | primary venue |
| `satellite_locations` | M2M Location | extra venues |
| `name` | varchar(255) | program name only |
| `activity` | varchar(32) | `sports, classes, parties, camps` |
| `category` | varchar(64) | one of `CATEGORY_CHOICES` (section 7) |
| `subcategories` | array of varchar(64) | first = primary; unlimited, no duplicates. Property `subcategory` returns the first |
| `theme_name`, `theme_description` | varchar(255), text | camp week / party theme |
| `pricing` | JSON | 6.3 |
| `location_pricing` | JSON `[{location, pricing}]` | per-location override |
| `age_range` | JSON `{minMonths, maxMonths}` | |
| `grades` | JSON `{min, max}` | |
| `level_as_described` | varchar(255) | site's wording |
| `level_normalized` | varchar(16) | `BEGINNER, INTERMEDIATE, ADVANCED, ALL_LEVELS` |
| `duration_minutes` | int | |
| `offering_url`, `program_url`, `booking_url` | URL, null | `program_url` and `offering_url` are two separate columns |
| `location_urls` | JSON `[{location, offering_url, booking_url}]` | per-location link override |
| `program_identity` | varchar(255), indexed | groups rows of one program |
| `description` | JSON `{overview}` | |
| `policies_url` | URL | |
| `editorial` | JSON | |
| `contact_override` | JSON `{email, phone}` | |
| `camp_logistics` | JSON | camps only, 6.4 |
| `party_details` | JSON | parties only, 6.5 |
| `required_equipment`, `prerequisites`, `prerequisites_requirements` | text | |
| `class_size_max` | int | default; Session overrides |
| `accessibility` | JSON | null = inherit from Location |
| `registration` | JSON | 6.6 |
| `tag_names` | array of varchar(40) | from `TAG_CHOICES` |
| `source_identity` | varchar(255), null | |
| push columns | | `povio_offering_id` |

Constraint: unique `(provider, source_identity)` where not null.
Helpers: `get_url_for_location(location_id)`, `get_pricing_for_location(location_id)` return the per-location override, else the offering default.

### 3.4 Session (`catalog_session`)

| Column | Type | Notes |
|---|---|---|
| `offering` | FK Offering, cascade | related name `sessions` |
| `location` | FK Location, cascade | |
| `satellite_locations` | M2M Location | |
| `name` | varchar(255) | |
| `description` | text | |
| `is_perpetual` | bool | rolling, no dates |
| `start_date`, `end_date` | date, null | |
| `timeslots` | JSON | 6.7 |
| `availability` | JSON `{status, count}` | |
| `instructor` | varchar(255) | |
| `pricing` | JSON | session-level override of the offering's |
| `grades`, `age_range` | JSON | override only when different |
| `level_as_described`, `level_normalized` | | |
| `accessibility` | JSON | |
| `duration_minutes` | int | override; null falls back to the offering (`effective_duration_minutes`) |
| `tag_names` | array, **null** | null = use the offering's (`effective_tag_names`) |
| `class_size_max` | int | |
| `staff_child_ratio` | varchar(32) | free text, "1:8" |
| `choose_m_number` | int | |
| `enrollment_deadline` | datetime | |
| `registration` | JSON | own window, only if different |
| `program_identity`, `source_identity` | varchar(255) | |
| push columns | | `povio_session_id` |

Constraint: unique `(offering, source_identity)` where not null.

### 3.5 Crawl and queue tables (`apps/catalog/models.py`)

| Table | Purpose | Columns |
|---|---|---|
| `ScrapeJob` | one scrape run for a provider | `provider` FK, `status` (`PENDING, RUNNING, SUCCEEDED, FAILED`), `current_stage` (`PROVIDER, LOCATION, OFFERING, SESSION, ENRICHMENT`), `error_message`, `started_at`, `finished_at`, `created_at` |
| `CrawlBatch` | named set of new providers queued together | `name`, `note`, `created_at` |
| `CrawlJob` | one provider in a batch, claimed by a worker (`SKIP LOCKED`) | `batch` FK, `provider` FK, `status` (`queued, running, succeeded, failed, canceled, skipped`), `position`, `attempts`, `max_attempts` (2), `available_at`, `locked_by`, `heartbeat_at`, `scrape_job` FK, `skip_reason`, `error_code`, `error_message`, `before` JSON, `result` JSON, timestamps. Unique: one `queued`/`running` job per provider |
| `CrawlRun` | one crawl of one provider | `provider` FK, `status` (`open, extracted, loaded`), `stats` JSON, `created_at` |
| `CrawlPage` | one crawled page, zlib-compressed | `run` FK, `url`, `canonical_url`, `name`, `status_code`, `via`, `is_pdf`, `chars`, `content_hash`, `content_compressed`, `fetched_at`. Unique `(run, canonical_url)` |
| `CrawlExtraction` | what one extraction agent returned | `run` FK, `stage` (`provider, location, offering, session`), `data` JSON, `usage` JSON. Unique `(run, stage)` |

## 4. History tables

`HistoricalProvider`, `HistoricalLocation`, `HistoricalOffering`, `HistoricalSession`: copies of every column plus `history_id`, `history_date`, `history_type` (`+` create, `~` change, `-` delete), `history_user`. Written automatically on each save.

## 5. Hold gate and Povio push status

Two separate things:

**Stored on every table**

| Column | Meaning |
|---|---|
| `on_hold` (default **true**) | operator gate. While true the row is never sent to Povio (dev or prod). A push run never changes it |
| `povio_push_status` | result of the last real (prod) push: `NOT_PUSHED, PUSHING, PUSHED, PUSH_FAILED`. The dev push is a smoke test and is never stored |
| `povio_pushed_at`, `povio_push_error` | |
| `povio_provider_id` / `_location_id` / `_offering_id` / `_session_id` | the id Povio returned |

**Computed (`povio_status`, never stored)** — `services/povio/status.py::derive_status`:

| Value | When |
|---|---|
| `HOLD` | row held, or every child held |
| `READY_TO_PUSH` | not held, not pushed |
| `PARTIAL_PUSHED` | some children pushed |
| `PUSHED` | itself pushed and all live children pushed |
| `PROFILE_PUSHED` | provider only: provider + all live locations on Povio, no offering pushed yet |

Cascade: an offering is effectively held if it or its location is held; a session if it, its offering or that location is held. Povio has no standalone session endpoint, so a session's hold only matters when its offering is first pushed.

## 6. JSON column shapes

### 6.1 `Location.kind`

```json
{ "kind": "PHYSICAL",
  "address": { "line1": "", "line2": null, "city": "", "state": "MD", "zip": "20814" },
  "coordinates": { "latitude": 0.0, "longitude": 0.0 } }

{ "kind": "MOBILE",
  "serviceArea": { "kind": "CIRCLE", "center": {"latitude": 0, "longitude": 0}, "radius": 25, "description": "Washington DC, 25 miles" },
  "coordinates": { "latitude": 0, "longitude": 0 } }
```

Older rows use `street` for `line1`, and `serviceArea.radiusMiles` / `centerName` / `circlePoint`. The Povio mapper reads all of these variants.

### 6.2 `contact`, `editorial`, `accessibility`, `description`

```
contact / contact_override : { email: string|null, phone: string|null }   (some old rows: {value, score, reason, srcUrl} objects)
editorial                  : { ourTake, parentsLike, keepInMind }          (strings|null)
accessibility              : { adaAccessible: bool|null, adaAccessibleDescription: string|null }
description (offering)     : { overview: string|null }                      (a few old rows: plain string)
age_range                  : { minMonths: int|null, maxMonths: int|null }
grades                     : { min: string|null, max: string|null }
availability               : { status: AVAILABLE|SOLD_OUT|WAITLIST_ONLY, count: int|null }   (old rows also OPEN/FULL)
```

### 6.3 `pricing` (offering, session)

```json
{ "baseCost": 575.0,
  "unit": "PER_WEEK",
  "includes": null,
  "registrationDeposit": 185.0,
  "registrationDepositDescription": "text",
  "fees":      [ { "title": "", "amount": 55.0, "required": true, "is_inquire": false, "recurrence": "ONE_TIME", "description": null } ],
  "discounts": [ { "type": "SIBLINGS", "title": "", "amount": 25.0, "fraction": null, "other": null, "description": null } ] }
```

- `baseCost` is a plain number here. `registration` is **not** inside `pricing` in our database (verified: 0 offerings have it); it has its own column.
- `unit`: `NONE, PER_DAY, PER_WEEK, PER_SESSION, PER_SEMESTER, PER_LESSON, PER_CLASS, PER_MONTH, PER_CHILD, PER_EVENT, PER_RENTAL, PER_PACKAGE, PER_PARTY` (old rows also `PER_SEASON`, `PER_HOUR`, `PER_YEAR`).
- `fees[].recurrence`: `ONE_TIME, WEEKLY, MONTHLY, ANNUAL, PER_SESSION, PER_CHILD`.
- `discounts[].type`: `SIBLINGS, MULTI_WEEK, MULTI_CLASS, FAMILY, EARLY_BIRD, MEMBER, OTHER`. Percent goes in `fraction` (0.1 = 10%); one old source used `percentage` 0-100.
- `location_pricing`: `[{ "location": "<uuid>", "pricing": {…}|null }]`.

### 6.4 `camp_logistics` (camps only)

```json
{ "earlyCareDetails": { "startTime": "7:30 AM", "endTime": "9:00 AM", "cost": 60.0, "notes": "" },
  "afterCareDetails": { "startTime": "4:00 PM",  "endTime": "6:00 PM", "cost": 75.0, "notes": "" },
  "lunch": "", "swimming": "", "transportation": "", "sampleDailySchedule": "",
  "overnight": false, "dropOffTime": "8:50 AM", "pickupTime": "3:00 PM", "notes": "" }
```

Verified on real rows: care is stored **flat** (`startTime`, `endTime`, `cost`, `notes`), times as 12-hour text, `cost` a plain number. The mapper also accepts `{hours:{start,end}, cost:{amount}}`. `dropOffTime`, `pickupTime`, `notes` are kept for us and **not** sent to Povio.

### 6.5 `party_details` (parties only)

Crawl shape: `{ minAttendees, maxCapacity, logistics, rules }`.
Older rows: `{ notes, includes, maxGuests, durationMinutes, duration_hours }`. The mapper converts `maxGuests→maxCapacity`, `notes→logistics`; `includes` is dropped.

### 6.6 `registration` (offering, session)

```json
{ "type": "fixed|rolling", "details": "text",
  "openDateTime": "2027-03-01T00:01:00-05:00", "closeDateTime": "2027-06-04T23:59:00-04:00" }
```

Older rows also carry `status` (e.g. `OPEN_WINDOW`), `observedOpenAt`, or `description` instead of `details`. `type` outside `fixed/rolling/open` (e.g. `INQUIRY`) is dropped when pushed to Povio.

### 6.7 `timeslots` (session)

```json
{ "kind": "WEEKLY",
  "slots": [ { "dayOfWeek": "MONDAY", "startTime": "09:00:00", "endTime": "15:00:00" } ],
  "attendance": { "kind": "ALL" } }

{ "kind": "CONTINUOUS", "dropOffDay": "SUNDAY", "dropOffTime": "16:00:00", "pickUpDay": "FRIDAY", "pickUpTime": "11:00:00" }
```

Crawls write 24-hour `HH:MM:SS`. Older rows have `"4:30PM"` and 3-letter days (`Sat`); the mapper converts. `attendance.kind`: `ALL, ANY, CHOOSE_ONE, CHOOSE_M` (`+ m ≥ 2`). `crossesMidnight` is not stored; it is worked out at push time.

## 7. Allowed values (`apps/catalog/choices.py`)

- **activity**: `sports, classes, parties, camps`
- **category** (stored values; Povio names differ, see `povio_data_model.md`):
  - sports: `aquatics_swimming, baseball_softball, basketball, football, gymnastics_cheer, lacrosse, martial_arts, outdoor_adventure, racket_sports, soccer, other`
  - classes: `culinary_arts, dance, literary_arts, music, performing_arts, visual_arts, other`
  - parties: `party_venue, party_entertainer` (+ `party_rental`)
  - camps: `camp_traditional, camp_arts, camp_leadership_and_service, camp_sports, camp_stem_and_academic, camp_outdoor_adventure`
  - photographers / bare client values: `traditional, arts, leadership_and_service, sports, stem_and_academic, maternity, newborn, baby_and_milestones, children_and_family, life_events_and_celebrations, event_photography`
- **subcategory**: about 170 slugs in `SUBCATEGORY_CHOICES` (e.g. `ballet, karate, birthday, traditional`). The client revision of 2026-11-23 added `acting, filmmaking, futsal, modern_and_contemporary` (`taxonomy_revision.py`).
- **tag_names** (`TAG_CHOICES`): `Financial Aid Available, Female, Male, All, Trial Class Available, Tryout Required, Parent Participation Required, Indoor, Outdoor, Both, Single Day Available, Full Day, Half Day AM, Half Day PM, Early Care, After Care, Bus Available, Lunch Available, Swim Lessons, Overnight, Sibling/Multi-Week Discount Available, Sibling Discount Available, Multi-Week Discount Available, Indoor Only, Outdoor Only, Girl Only, Boy Only, Audition Required`
- **platform**: `ICLASSPRO, SAWYER, JACKRABBIT, STANDARD_CMS, CUSTOM, UNKNOWN`
- **location type**: `PRIMARY, SECONDARY, DROP_OFF, PARKING`
- **level_normalized**: `BEGINNER, INTERMEDIATE, ADVANCED, ALL_LEVELS`
- **day of week**: `MONDAY … SUNDAY`

## 8. Other apps (not provider data, they reference it)

Targets of comments, findings and fixes use `TargetedModel`: `target_type` + one of `provider / location / offering / session` FK.

| App | Table | Purpose / main columns |
|---|---|---|
| authentication | `User` | `email` (login), `role`, `user_key` |
| reviews | `Comment` | reviewer comment on a record: `author`, `body`, `field_name`, `status` (4-state lifecycle), `fix_applied_*`, `verified_*`, `reopened_*`, `adjusted_*`, soft delete |
| reviews | `CommentNote` | status notes on a comment |
| reviews | `CommentAutoFix` | the agent's proposed edit for a comment: `old_value`, `new_value`, `sql`, `confidence`, `status` |
| reviews | `Review`, `ReviewerAssignment` | reviewer sign-off snapshot; reviewer ↔ provider assignment |
| reviews.questions | `Question` | reviewer question with answer, citations, hand-off |
| quality | `QualityRun` | one quality run for a provider: `kind`, `status`, `shadow`, `scope`, `versions`, `summary` |
| quality | `SourceSnapshot` | page captured during a quality run (`content_hash`, compressed content) |
| quality | `Finding` | a quality issue: `field`, `rule_code`, `severity`, `route`, `status`, `extracted_value`, `recommended_value`, `evidence`, `fingerprint`, `review_state` |
| quality | `Disposition` | human decision on a finding |
| quality | `FixProposal` | proposed edit: `target_type/target_id`, `old_value`, `new_value`, `method`, `origin`, `status`, applied/reverted by |
| quality | `FieldProvenance` | where a field's value was seen: `source_url`, `quote`, `snapshot` |
| quality | `ApprovedBaseline` | approved snapshot of a provider (`manifest`) |
| quality | `QualityBatch`, `QualityJob` | quality queue and its budgets |
| quality | `BenchmarkRun` | comments vs pipeline benchmark |
| quality | `RuleSource`, `CustomRule`, `RuleSetting` | custom rules extracted from documents |
| quality | `Ruleset`, `DataRule`, `RulesetNote`, `RuleDefinition`, `CheckDefinition`, `TaxonomyEntry`, `TaxonomySubcategory`, `RulesetChange` | the client rule book, one live revision |
| quality | `RulebookSheet`, `RulebookRow`, `RulebookChange`, `RulebookImport` | the client's Data Rules workbook as rows |
| quality.feedback | `FeedbackItem`, `FeedbackEvent` | feedback on a finding or field, with triage history |
| qa_process | `FieldMark` | empty-field review marks: `provider`, `level`, `target_id`, `field_name`, `note` |

## 9. Rules that matter when reading this model

1. Empty field = one of: site does not publish it, it is login-gated, or we missed it. Only the last is a defect.
2. Child fields inherit when null: session ← offering ← location ← provider (contact, accessibility, pricing, age, grades, level, duration, tags, URLs).
3. `source_identity` is the re-crawl match key; `program_identity` groups many sessions of one program.
4. Our stored enums are not Povio's. Do not send our values straight to Povio; go through the mapper.
5. Real rows are older than the crawl builder. When reading, expect both shapes in 6.1, 6.4, 6.5, 6.6 and 6.7.
