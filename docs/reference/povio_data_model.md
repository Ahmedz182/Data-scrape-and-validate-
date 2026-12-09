# Povio data model (the Gaggle v2 Import API)

Povio runs the Gaggle app. We never write to their database; we send JSON to their **v2 Import API** (`/api/scraper`, dev and prod, same shape). This file describes what Povio stores and accepts, and how each of our fields becomes theirs.

Sources: `docs/gaggle_openapi.yaml` (the full record shape, v0.1.4), `apps/catalog/services/povio/mapper.py` (what we really send), `docs/Gaggle v2 Import API — Enum Cheat Sheet.md`, and the live spec at `…/api/scraper/docs-json`. **The live spec wins**; `services/povio/schema.py` validates every payload against it before sending, because our enum copies drift.

Companion: `docs/gaggle_data_model.md` (ours), `docs/gaggle_provider_complete_hierarchy.json` (ours, nested).

---

## 1. Hierarchy

```
Provider 1 ──< N Location
Provider 1 ──< N Offering ──(primary)── 1 Location   (+ satelliteLocations: Location ids)
Offering 1 ──< N Session  ──(venue)──── 1 Location   (+ satelliteLocations)
Offering N ──< M TagDefinition        (through OfferingTag, optional value)
```

Same four levels as ours. Differences in how they are written:

- **Sessions are not their own endpoint.** They are sent nested inside the offering create (`sessions: [...]`).
- Records carry `workflow` (`state` DRAFT/PUBLISHED, `lastStateDate`, `lockedFields`) and `audit` (`createdAt`, `updatedAt`, `deletedAt`), which Povio manages.
- Tags are linked by **name** on import (`tagNames`) and stored as ids.
- Povio also holds things we do not have: ratings, reviews, featured tile, discovery flags, logo media, offering icon, persons of note, staffing, accreditation.

## 2. Endpoints we use

| Action | Method and path | Match key (find before create) |
|---|---|---|
| find provider | `GET /import/providers/find?websiteUrl=` | `websiteUrl` |
| get / list provider | `GET /import/providers/{id}`, `GET /import/providers?page&limit` | |
| create provider | `POST /import/providers` | |
| update provider | `PATCH /import/providers/{id}` | |
| find location | `GET /import/locations/find?providerId=&name=` | provider + `name` |
| list locations | `GET /import/locations?filter[providerId]=` | |
| create / update location | `POST /import/locations`, `PATCH /import/locations/{id}` | |
| find offering | `GET /import/offerings/find?offeringUrl=` | `offeringUrl` |
| list / get offerings | `GET /import/offerings?…providerId`, `GET /import/offerings/{id}` | we match `(locationId, name)` |
| create offering (with sessions) | `POST /import/offerings` | |
| update offering | `PATCH /import/offerings/{id}` | |
| live spec | `GET …/docs-json` | |

Notes:

- `PATCH /offerings/{id}`: if `sessions` is **omitted**, existing sessions are kept. If it is **present**, the array is the **complete desired list**; `sessions: []` deletes all sessions. Our diff code (`diff.py`) therefore always lists every session Povio already holds, by `{id}`, and never blanks a value Povio holds.
- Rate limit 429 is retried; reads are retried on 502/503/504; writes are never retried.
- The identity of an existing session is not matchable by key, so a plain push never PATCHes: find-or-create only. Updates go through the patch endpoints.

## 3. Push order (`services/povio/push.py`)

1. Skip everything if the provider is `on_hold` or discarded.
2. Run the whole tree on **dev** first, nothing saved. If dev fails, prod is never touched.
3. Run on **prod** and save results on our rows:
   1. Provider: use stored `povio_provider_id`, else `find` by website, else `create`.
   2. Each live, un-held Location: `find` by name, else `create`.
   3. Read Povio's existing offerings for the provider. For each un-held Offering whose Location is un-held: skip if `(locationId, name)` exists, else `create` the offering with all its un-held sessions nested. Every session must be at a pushed Location.
4. Provider `povio_push_status` = `PUSHED` or `PUSH_FAILED`.

## 4. Povio records

`*` = required key (must be present even when null).

### 4.1 Provider

| Povio field | Type | Notes |
|---|---|---|
| `id` | uuid | Povio-assigned |
| `identity.name` * | string | no location in the name |
| `identity.websiteUrl` * | URL | the root site |
| `identity.parentName`, `parentUrl` * | string/URL or null | franchise parent |
| `identity.externalLogoUrl` * | URL | **not nullable**; we send a placeholder if empty |
| `identity.logoMediaId` * | uuid or null | Povio's media store |
| `identity.accreditation` * | string[] | |
| `identity.foundedYear` * | int 1500-2100 or null | |
| `description` * | string or null | |
| `contact` * | `{email, phone}` | each string or null |
| `featuredTile` | `{backgroundMediaId, subText}` or null | |
| `editorial` * | `{ourTake, parentsLike, keepInMind}` | |
| `discovery` * | `{isTopRated, isFeatured, displayOrder}` | |
| `activities` * | `camps, classes, sports, parties, photographers` (≥1) | |
| `ratings` * | `{average 0-5, count}` | first-party reviews, Povio-owned |
| `workflow`, `audit` * | | Povio-managed |
| import-only: `state`, `isBlocked` | `DRAFT`/`PUBLISHED`, bool | |

### 4.2 Location

| Povio field | Type | Notes |
|---|---|---|
| `id`, `providerId` * | uuid | |
| `type` * | `PRIMARY, SECONDARY, DROP_OFF, PARKING` | |
| `name` * | string | |
| `kind` * | `PHYSICAL` or `MOBILE` (below) | extra keys are rejected |
| `msa` * | string | **not nullable** |
| `contactOverride` * | `{email, phone}` or null | only those two keys |
| `franchise` * | `{name, contactOverride}` or null | one per location; we always send null |
| `accessibility` * | `{adaAccessible: bool, adaAccessibleDescription}` | `adaAccessible` is **not nullable** |
| `notes` * | string | **not nullable** |
| `workflow`, `audit` | | |

```
PHYSICAL: { kind, address: { line1, line2|null, city, stateOrRegion (2-letter), postalCode, country (2-letter), placeId|null }, coordinates: {latitude, longitude}|null }
MOBILE:   { kind, serviceArea: CIRCLE { kind, center {latitude, longitude}, radius, description } | POLYGON { kind, coordinates[], description } }
```

### 4.3 Offering

| Povio field | Type | Notes |
|---|---|---|
| `id`, `providerId`, `locationId` * | uuid | |
| `satelliteLocations` * (import: `satelliteLocationIds`) | uuid[] | |
| `name` * | string | |
| `activity` * | `camps, classes, sports, parties, photographers` | |
| `category` * | must match the activity (table 6) | |
| `subcategory` | string or null | one value only, must belong to the category |
| `themeName`, `themeDescription` * | string or null | |
| `pricing` * | PricingDetails (4.5) | |
| `ageRange` * | `{minMonths, maxMonths}` or null | |
| `grades` * | `{min, max}` or null | |
| `levelAsDescribed`, `levelNormalized` * | string / `BEGINNER…ALL_LEVELS` or null | |
| `durationMinutes` * | int or null | |
| `offeringUrl` * / `bookingUrl` | URL or null | |
| `externalIconImageUrl`, `iconMediaId` * | URL / uuid or null | |
| `reviewCount`, `avgRating` * | int / number or null | Povio-owned |
| `description` * | `{overview}` | object required even when overview is null |
| `policiesUrl` * | URL or null | |
| `editorial` * | `{ourTake, parentsLike, keepInMind}` | |
| `contactOverride` * | `{email, phone}` or null | |
| `campLogistics` * | CampLogistics or null | camps only |
| `partyDetails` * | PartyDetails or null | parties only |
| `requiredEquipment`, `prerequisites` * | string or null | |
| `accessibility` * | `{adaAccessible, adaAccessibleDescription}` or null | null = inherit from location |
| `tags` * (import: `tagNames`) | tag ids (import: names) | |
| `discovery` * | `{isTopRated, displayOrder}` | |
| `sessions` (import only) | Session[] | nested |
| `workflow`, `audit` | | |

### 4.4 Session

| Povio field | Type | Notes |
|---|---|---|
| `id`, `offeringId`, `locationId` * | uuid | |
| `satelliteLocations` * | uuid[] | |
| `name` * | string | |
| `description` * | string or null | on import it must be present; we fall back to the offering's text, else `""` |
| `isPerpetual` * | bool | if true, both dates must be null |
| `startDate`, `endDate` * | `YYYY-MM-DD` or null | end must not precede start |
| `timeslots` * | Timeslots or null | below |
| `availability` * | `{status, count}` or null | `count` null when `SOLD_OUT` |
| `instructor` * | string or null | |
| `pricing` * | PricingDetails | |
| `grades`, `ageRange` * | or null | override of offering |
| `levelAsDescribed`, `levelNormalized` * | or null | |
| `accessibility` * | or null | |
| `workflow`, `audit` | | |

```
WEEKLY:     { kind, slots: [ { dayOfWeek, startTime HH:MM:SS, endTime HH:MM:SS, crossesMidnight: bool } ] (≥1),
              attendance: {kind: ALL|ANY|CHOOSE_ONE} | {kind: CHOOSE_M, m ≥ 2} }
CONTINUOUS: { kind, dropOffDay, dropOffTime, pickUpDay, pickUpTime }
availability.status: AVAILABLE | SOLD_OUT | WAITLIST_ONLY
```

Povio has **no** session field for: tags, duration, class size, staff ratio, choose-M number, enrollment deadline, program id.

### 4.5 PricingDetails (offering and session)

```
{ baseCost:            { title|null, price: Money, unit: PriceUnit, includes|null } | null,
  registration:        { registrationType: FIXED|ROLLING, details|null, opensAt|null, closesAt|null, depositAmount: Money|null } | null,
  registrationDeposit: { amount: Money, description|null } | null,
  fees:      [ { title, description|null, required: bool, recurrence,
                 amount: {kind: FIXED, value: Money} | {kind: RANGE, min: Money, max: Money} | {kind: INQUIRE} } ],
  discounts: [ { type, title, description|null, amount: Money|null, fraction 0-1|null, other|null } ] }

Money = { amount ≥ 0, currency: "USD" }
```

- `ROLLING` requires `opensAt` and `closesAt` null. `FIXED` requires `opensAt`.
- `PriceUnit`: `NONE, PER_DAY, PER_WEEK, PER_SESSION, PER_SEMESTER, PER_LESSON, PER_CLASS, PER_MONTH, PER_CHILD, PER_EVENT, PER_RENTAL, PER_PACKAGE, PER_PARTY` (+ `PER_YEAR` since the live spec of 2026-11-20).
- `FeeRecurrence`: `ONE_TIME, WEEKLY, MONTHLY, ANNUAL, PER_SESSION, PER_CHILD`.
- `DiscountType`: `SIBLINGS, MULTI_WEEK, MULTI_CLASS, FAMILY, EARLY_BIRD, MEMBER, OTHER`.
- The **registration window lives inside pricing** at Povio, but in **its own column** at ours.

### 4.6 CampLogistics and PartyDetails

```
CampLogistics: { earlyCareDetails: CareDetails|null, afterCareDetails: CareDetails|null,
                 lunch, swimming, transportation, sampleDailySchedule (string|null), overnight (bool|null) }
CareDetails:   { hours: {start HH:MM:SS, end HH:MM:SS}|null, cost: Money|null, notes|null }
PartyDetails:  { minAttendees int|null, maxCapacity int|null, logistics|null, rules|null }
```

Extra keys in either are rejected (`whitelistValidation`).

### 4.7 Tags

- `TagDefinition`: the tag tree (level, filter control, value kind). Owned by Povio.
- `OfferingTag { offeringId, tagId, value|null }`: applied tag, value only for non-presence tags.
- On import we send `tagNames` (strings). Povio resolves names to ids; **an unknown name silently resolves to nothing**.

## 5. Our field → Povio field

### Provider

| Ours | Povio | Change |
|---|---|---|
| (constant) | `state` | always `PUBLISHED` |
| `is_blocked` | `isBlocked` | |
| `name`, `website_url` | `identity.name`, `identity.websiteUrl` | |
| `parent_company_name/url` | `identity.parentName/parentUrl` | |
| `logo_url` | `identity.externalLogoUrl` | placeholder `https://placehold.co/200x200?text=Logo` if empty |
| — | `identity.logoMediaId`, `accreditation`, `foundedYear` | `null`, `[]`, `null` |
| `description` | `description` | |
| `contact.email/phone` | `contact.email/phone` | unwraps `{value}` objects |
| `editorial` | `editorial` | **not sent**: always `{null,null,null}` |
| — | `featuredTile`, `discovery` | `null`; `{false,false,null}` |
| `activities` | `activities` | |
| not sent | | `platform`, `platform_slug`, `convex_id`, `data_revision`, `live_listing_count`, `logs`, all crawl/hold/push columns |

### Location

| Ours | Povio | Change |
|---|---|---|
| `type`, `name` | `type`, `name` | |
| `kind` PHYSICAL | `kind` | `address.line1 ← line1 or street`; `stateOrRegion ← state` (full name converted to 2 letters); `postalCode ← zip`; `country` default `US`; `placeId ← address.placeId`; coordinates dropped if either value is null |
| `kind` MOBILE | `kind` | always converted to a `CIRCLE` (`radiusMiles`/`circleRadius` → `radius`; centre from any of the stored shapes) |
| `msa` | `msa` | `""` if empty |
| `contact_override` | `contactOverride` | only `email` and `phone` kept |
| `accessibility` | `accessibility` | `adaAccessible` coerced to a bool (null → false) |
| `notes` | `notes` | `""` if empty |
| — | `franchise` | `null` |
| not sent | | `latitude`, `longitude`, `place_id` (columns), `geocode_precision`, `source_identity` |

### Offering

| Ours | Povio | Change |
|---|---|---|
| `category`, `activity` | `category` | table 6; unmapped value **fails the offering** |
| `subcategories` | `subcategory` | **first only**, renamed via `SUBCATEGORY_MAP`; not in Povio's list → `null` |
| `theme_name/description` | `themeName/themeDescription` | |
| `pricing` + `registration` | `pricing` | rebuilt (table below) |
| `location_pricing`, `location_urls` | `pricing`, `offeringUrl/bookingUrl` | the entry for the offering's own location is chosen |
| `age_range`, `grades` | `ageRange`, `grades` | as is |
| `level_as_described`, `level_normalized` | same | (`levelAsDescribed` is skipped on PATCH) |
| `duration_minutes` | `durationMinutes` | for parties, falls back to `party_details.durationMinutes` / `duration_hours × 60` |
| `offering_url`, `booking_url` | `offeringUrl`, `bookingUrl` | |
| `policies_url` | `policiesUrl` | |
| `description` | `description` | always `{overview}`; plain string wrapped |
| `editorial` | `editorial` | not sent, always nulls |
| `contact_override` | `contactOverride` | email/phone only |
| `camp_logistics` | `campLogistics` | rebuilt (below) |
| `party_details` | `partyDetails` | `maxGuests→maxCapacity`, `notes→logistics`; strings → numbers |
| `accessibility` | `accessibility` | null if `adaAccessible` is null |
| `required_equipment`, `prerequisites` | same | |
| `tag_names` | `tagNames` | `Early Care`→`Early Care Available`, `After Care`→`After Care Available` |
| — | `externalIconImageUrl`, `iconMediaId` | `null` |
| — | `satelliteLocationIds` | **always `[]`** |
| not sent | | `program_url`, `class_size_max`, `prerequisites_requirements`, `program_identity`, `source_identity`, extra subcategories, `location_pricing` list itself, all crawl/hold/push columns |

### Session

| Ours | Povio | Change |
|---|---|---|
| `location` | `locationId` | the session's own pushed location (never substituted) |
| `name`, `is_perpetual` | same | |
| `description` | `description` | falls back to the offering's overview, then `""` |
| `start_date`, `end_date` | `startDate`, `endDate` | ISO date |
| `timeslots` | `timeslots` | 12-hour → `HH:MM:SS`; `Sat` → `SATURDAY`; `crossesMidnight = end ≤ start`; `attendance` default `{ALL}`; slots without both times dropped; unknown `kind` fails the offering |
| `availability` | `availability` | `OPEN→AVAILABLE`, `FULL→SOLD_OUT`; other value fails the offering |
| `instructor` | `instructor` | |
| `pricing` + `registration` | `pricing` | same rebuild as the offering |
| `age_range`, `grades`, `level_*`, `accessibility` | same | |
| — | `satelliteLocationIds` | always `[]` |
| not sent | | `duration_minutes`, `tag_names`, `class_size_max`, `staff_child_ratio`, `choose_m_number`, `enrollment_deadline`, `program_identity`, `source_identity` |

### Pricing rebuild (`map_pricing`)

| Ours | Povio |
|---|---|
| `pricing.baseCost` (number) + `unit` + `includes` | `baseCost: {title: null, price: {amount, currency: "USD"}, unit, includes}`. `PER_SEASON→PER_SEMESTER`, `PER_HOUR→PER_EVENT` (the original wording is appended to `includes`). No `baseCost` number → `baseCost: null` |
| `registration` column | `pricing.registration`: `type` fixed/rolling/open → `FIXED/ROLLING/ROLLING`; `details` (or `description`) → `details`; `openDateTime/closeDateTime` → `opensAt/closesAt`; `depositAmount: null`. Any other type (e.g. `INQUIRY`) or a plain string → whole object `null` |
| `registrationDeposit` + `registrationDepositDescription` | `registrationDeposit: {amount: {amount, "USD"}, description}`. No amount → `null` (a description alone is dropped) |
| `fees[]` | `{title (or type, or "Fee"), description, required (default false), recurrence (unknown→ONE_TIME), amount: FIXED {value} or INQUIRE when `is_inquire` or no amount}`. We never send `RANGE` |
| `discounts[]` | `{type (unknown/RESIDENT→OTHER), title, description, amount: Money or null, fraction (percentage/100 if only percentage), other}` |

### Camp logistics rebuild (`map_camp_logistics`)

| Ours | Povio |
|---|---|
| `earlyCareDetails` / `afterCareDetails` `{startTime, endTime, cost, notes}` (or `{hours}`) | `{hours: {start, end}\|null, cost: {amount, "USD"}\|null, notes\|null}`; `null` when empty; hours need both ends |
| `lunch`, `swimming`, `transportation`, `overnight` | same |
| `sampleDailySchedule` (else `note`) | `sampleDailySchedule` |
| `dropOffTime`, `pickupTime`, `notes`, `sessionType` | **dropped** (no Povio key) |

## 6. Category and enum translation

Categories (ours → Povio), `services/povio/mapper.py`:

| Activity | Ours → Povio |
|---|---|
| classes | `culinary_arts→culinary`, `dance→dance`, `literary_arts→literary`, `music→music`, `performing_arts→performing`, `visual_arts→visual`, `other→other` |
| sports | `aquatics_swimming→swimming_and_aquatics`, `baseball_softball→baseball_and_softball`, `basketball`, `football`, `gymnastics_cheer→gymnastics_and_cheer`, `lacrosse`, `martial_arts`, `outdoor_adventure→outdoor_and_adventure`, `racket_sports`, `soccer`, `other` |
| parties | `party_venue→venues`, `party_entertainer→entertainers` (`rentals` has no source value of ours) |
| camps | `camp_traditional→traditional`, `camp_arts` / `arts→arts`, `camp_leadership_and_service→leadership_and_service`, `camp_sports→sports`, `camp_stem_and_academic→stem_and_academic`, `camp_outdoor_adventure→outdoor_adventure` |
| photographers | not mapped; the push fails on any category outside these tables |

Subcategory renames: `activities`, `projects_and_entertainers → activities_projects_and_entertainers`; `three_month → four_month`; `acrobatic_gymnastics → acro`; `artistic_gymnastics`, `rhythmic_gymnastics → general_gymnastics`; `santa → holiday`; `acting → theater_and_acting`; `filmmaking → film_and_tv_acting`; `futsal → futsal_indoor`; `modern_and_contemporary → modern`. Everything else passes if it is in Povio's list, else `null`.

Enums that already match: `activity` (ours has no `photographers`), `levelNormalized`, `PriceUnit`, `FeeRecurrence`, `DiscountType`, `AvailabilityStatus`, `DayOfWeek`, `LocationType`.

## 7. What is lost or invented on the way

Lost (we hold it, Povio does not get it):

- all but the first subcategory; `program_url`; `class_size_max` and `prerequisites_requirements`; satellite locations (sent as `[]`); location lat/long columns and geocode precision; session duration, tags, class size, staff ratio, choose-M, enrollment deadline; care/drop-off/pickup extras; `RANGE` fees; deposits without an amount; an unrecognised registration type; the `editorial` text.

Invented (Povio requires it, we fill it):

- placeholder logo; `msa ""`; `notes ""`; `adaAccessible false` for locations; `country "US"`; `attendance {ALL}`; `crossesMidnight`; session `description` from the offering; `state PUBLISHED`; currency `USD`; fee `recurrence ONE_TIME` when unknown.

Never sent, owned by Povio: ratings, reviews, featured tile, discovery flags, logo and icon media, accreditation, founded year, persons of note, staffing, franchise.

## 8. Errors to expect

- `400` with `whitelistValidation`: an extra key was sent. Mappers return exact key sets for this reason.
- `400` on a required non-null: `externalLogoUrl`, `msa`, `notes`, `accessibility.adaAccessible`, `description` object, session `description`, `startTime/endTime`, coordinates with a null half.
- Wrong enum casing (case-sensitive).
- An unknown tag name is accepted and ignored.
- Our own raises, shown as `PUSH_FAILED` with the message: `UnmappedCategoryError`, `UnknownTimeslotsKindError`, `UnknownAvailabilityStatusError`, `UnknownLocationKindError`.
- Dev failure blocks the prod push with `PovioDevSmokeTestFailed`.
