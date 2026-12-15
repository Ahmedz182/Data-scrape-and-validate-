# Location lookup and geocoding

Open **AI Connections → Geocoding API**. **Google Places** is the default provider. Add your Google Maps Platform API key, choose a request limit, enable automatic lookup and save. Enable **Places API (New)** and billing in the same Google Cloud project. Restrict the key to the required service. Saving does not call Google. Text Search requests use account quota and the fields requested by this app use the Text Search Pro SKU.

For future launches, put `GOOGLE_PLACES_API_KEY` in your private workspace `.env` and restart. The desktop app uses its selected workspace folder; `npm start` uses the project root. UI keys remain in memory until app closure and are separate for Google/OpenCage. They never enter profile snapshots, catalog history or reports. Forgetting a session key does not remove an environment-provided key. Keep `.env` out of Git and do not paste credentials into chat.

The workflow is **crawl → extract → held drafts → configured address lookup → quality**. For existing data, choose a saved provider under **Update saved locations** and click **Fill coordinates & check quality**. It reprocesses saved captures without crawling again. This connection supplies location coordinates and place IDs; contacts, offerings and sessions still depend on the extraction adapters.

## Matching and preservation

Only active physical locations with an explicit numbered street, city, state/country and postal code are eligible for lookup. Mobile service areas and incomplete addresses require review. Published coordinates are reused without a paid lookup. Existing top-level coordinate values, including incomplete pairs, are preserved for investigation.

Google requests up to two matches. Automatic acceptance requires exactly one result, no additional results page, valid coordinates and matching street number, road, city, state, postal code and supplied country. This is an address match, not a claim of rooftop accuracy. Uncertain results require review. Existing holds, source evidence and concurrent operator edits are retained.

## Google data lifetime and display

Google place IDs are exempt from the caching restriction and are retained in `place_id`. Returned Google coordinates go into a **separate mutable cache**, tied to the catalog record version, for **29 days**. Expired or invalidated entries are deleted on reads/startup and during hourly cleanup while the app runs. Closing the app stops cleanup; expired entries are deleted before reuse when it next opens.

Google coordinates and response address text are not copied into permanent catalog fields, immutable history, configuration/quality snapshots or catalog exports. The location screen has a clearly separated **Google Places coordinates** panel, expiry date, Google Maps attribution, any returned third-party attribution and a Google Maps link. Permanent catalog export retains the place ID. Saved snapshots of user/provider-published coordinates keep their existing behavior. OpenCage results already stored under the earlier provider are preserved as their own source.

This separation follows Google's [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) and [service-specific caching terms](https://cloud.google.com/maps-platform/terms/maps-service-terms#15.-places-api). Requests use [Text Search (New)](https://developers.google.com/maps/documentation/places/web-service/text-search). Do not use Google coordinates on a non-Google map or treat the cache as a permanent bulk location database.

## Limits and privacy

Requests use a fixed HTTPS Google endpoint, API-key headers, an explicit minimal field mask and no redirects. Each request times out after 10 seconds and reads at most 256 KB. Published address text is sent to Google; scraped HTML, contact lists and AI prompts are not sent by this feature. See [Google Privacy](https://policies.google.com/privacy) and [Maps Platform terms](https://cloud.google.com/maps-platform/terms).

The default limit is 25 calls per run (configurable from 1 to 100), paced at least 1.1 seconds apart. This is not a total spending budget. Identical addresses within a run share a response; valid cached coordinates avoid repeat calls. Missing credentials, quota failures and uncertain matches do not prevent quality checks. Changing settings or forgetting a key cancels in-flight work. Editing a catalog record invalidates its Google cache; it may need a new lookup.

An optional **OpenCage** connection remains for compatibility. It uses OPENCAGE_API_KEY, validates a single building result and may store accepted coordinates/provenance permanently under OpenCage's storage policy, with OpenCage/OpenStreetMap attribution. Provider credentials are never shared between services.

Tests simulate both providers, including wrong addresses, ambiguity, invalid coordinates, account failures, response limits, cancellation, cache expiry and operator edits. No live Google key is configured in this workspace; authenticated live verification remains pending.
