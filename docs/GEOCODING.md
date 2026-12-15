# Location geocoding

Open **AI Connections → Geocoding API**. Select OpenCage, add your API key, choose a request limit, enable **Automatically fill missing coordinates**, and save. Saving does not call the provider. The default is off, with a maximum of 25 requests per run (configurable from 1 to 100).

When configured, the automatic workflow is **crawl → extract → held catalog drafts → geocoding → quality**. For existing data, select a saved provider under **Update saved locations** and choose **Fill coordinates & check quality**. This reprocesses saved captures without another website crawl. Supported catalog adapters still determine offerings and sessions; geocoding does not extract contacts or other business data.

Keys entered in the UI remain in memory until the app closes. They are never saved in configuration snapshots, catalog history or reports. To retain access across launches, add `OPENCAGE_API_KEY` to your private workspace `.env` and restart. Native installs use the selected workspace folder; `npm start` uses the project-root `.env`. **Forget session key** clears only the entered session key; an environment-provided key remains available. Keep `.env` out of Git.

## Matching and preservation

Only active physical locations with an explicit numbered street, city, state/country and postal code are eligible for an API lookup. Mobile service areas and incomplete addresses require review. Valid published coordinates can be reused without an API request. Existing top-level coordinate values, including incomplete pairs, are preserved for investigation rather than replaced.

The service requests up to two results to detect ambiguity. Automatic acceptance requires exactly one building result, valid latitude/longitude, precision score 9–10, and matching street number, road, city, state, postal code and supplied country. Confidence measures geographic precision, not correctness; address components are checked separately. Conservative matching can leave valid addresses unresolved. Review the source and location before using a coordinate.

Successful records include latitude, longitude, `geocode_precision`, query, matched address, lookup time, precision score and attribution in `raw_extraction.geocoding`. OpenCage does not supply a permanent place ID; none is invented. Uncertain matches receive review metadata without accepted coordinates. Existing holds, archive status, source evidence and operator changes are retained. A record edited while a request is in flight is skipped. Quality checks validate coordinate pairs/ranges and flag missing or uncertain values.

## Limits and privacy

Requests use a fixed HTTPS endpoint, reject redirects, time out after 10 seconds and read at most 256 KB. Requests are paced at least 1.1 seconds apart within an app instance. Only one lookup run is active per workspace service; additional runs are marked busy. Identical addresses within a run share a response. Saved accepted coordinates avoid repeat requests. The request limit applies per run, not to total account spending. Rerunning unresolved addresses may consume more quota. Authentication, quota or connection errors stop that lookup run; quality still runs on saved data. Changing settings or forgetting a key cancels in-flight lookup work.

Published address queries are sent to OpenCage with `no_record=1`; no scraped HTML, AI prompts or contact lists are sent. Credentials and raw provider errors are excluded from reports. Attribution is retained on records and displayed in AI Connections: **Geocoding by OpenCage · © OpenStreetMap contributors**. Retain credits with exported coordinates.

OpenCage permits permanent storage of results. Its free trial is for testing; ongoing use requires an appropriate plan. See the [official API documentation](https://opencagedata.com/api), [storage policy](https://opencagedata.com/api#caching), [precision definition](https://opencagedata.com/api#confidence) and [data credits](https://opencagedata.com/credits).

Validation uses deterministic simulated responses, including wrong addresses, ambiguity, invalid ranges, oversized responses, account failures, credential changes and concurrent operator edits. Live geocoding remains unverified until a real account key is configured.
