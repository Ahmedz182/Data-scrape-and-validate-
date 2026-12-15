# Scraper for macOS

Build with Node 24 and Xcode command-line tools:

```sh
npm ci --ignore-scripts
npm run desktop:build
node scripts/smoke-desktop.mjs
```

The output is `dist/macos/Scraper.app` and `dist/macos/Scraper-arm64.dmg` on Apple Silicon or `dist/macos/Scraper-x64.dmg` on Intel (the build uses the current Node architecture). The published preview requires macOS 15 or newer. Drag the app into Applications and open it. The installed app includes Node 24, production JavaScript dependencies, the Gaggle rule baseline, reference models and five built-in extraction playbooks. Users do not need Node or npm installed.

Enter a provider URL in Sources & crawls. Collection automatically proceeds to held catalog drafts for supported provider layouts and explicitly linked structured data. There is no separate extraction start or opt-out in this flow. The backend rejects a request to disable this stage. Existing records and edits are preserved, and missing relationships, price conflicts and unsupported layouts produce review/configuration notices. Automatic local catalog building does not call a paid model or publish records. Arbitrary HTML/document mapping still requires an appropriate configured recipe/provider connection.

The built-in playbooks cover provider hierarchy, linked tenant booking portals, explicit schedules/prices, protected document evidence, and automatic quality auditing. The immutable rule/skill version is attached to automatic extraction reports. The current baseline is provisional; complete taxonomy and Povio contract validation remain pending.

A new installation stores data under `~/Library/Application Support/Scraper`. File → Open Workspace selects an existing settings folder, including a project's `data/settings`, without copying it into the app. Do not open one workspace in two app instances. Credentials belong in the selected workspace's local `.env`; they are never included in the installer. The app serves its interface on a random loopback port, uses the authenticated local session, and opens external HTTPS booking links in the system browser.

PDF/OCR and protected JavaScript rendering require Docker Desktop. Start Docker, then use the native Tools menu to set up the document reader or protected browser. The app pins the resulting images and retains the existing network, filesystem and browser protections. Successful setup reloads the local service. Setup logs are private files in the workspace. Closing the app stops its local service.

This is a local, ad-hoc signed build. Public distribution with standard Gatekeeper trust requires an Apple Developer signing identity and notarization. The build does not disable Gatekeeper or browser protections. Windows/Linux installers are not included.

## AI connections

Installed CLI locations are discovered from PATH and standard user/Homebrew/NVM folders without invoking the programs. Model selection uses a dropdown: Codex model cache, Claude Code aliases, saved CLI settings, and a CLI-default option. Choosing CLI default omits the model override while retaining all execution restrictions. Cached choices do not prove sign-in or live compatibility.

For API connections, enter a key and choose **Load account models**. This makes a bounded model-list GET request to that provider's fixed HTTPS endpoint; it does not generate a response. The returned models populate the dropdown. Saved model IDs are retained when editing older profiles. Sign-in and explicit live-provider verification remain separate steps.

## Automatic quality stage

The default URL workflow is crawl → extract → create held catalog drafts → optional configured geocoding → quality check. The quality report is saved as an immutable snapshot with the checked record versions and default-rule version. Sources & crawls displays counts and links to the results; Quality opens the latest saved report automatically. Errors and review findings do not approve or publish anything. Edits after the audit mark that report stale; the recheck button remains available for those later edits. Quality checks cover the current supported constraints, not complete external-schema conformance.

## Location coordinates

In AI Connections, use **Geocoding API** to add a Google Places key and enable lookup. Set GOOGLE_PLACES_API_KEY in the private workspace .env for future launches. Places API (New) and billing must be enabled. Matching published addresses receive a place ID and a separate 29-day Google coordinate cache before quality checks. Google coordinates are displayed with attribution and excluded from permanent catalog history and exports. Existing coordinates and edits are preserved. You can also reprocess saved locations from this section. See [setup, limits and privacy](GEOCODING.md).

## Current sessions and expired history

The default catalog shows current and upcoming sessions. Creation skips past camps, offerings and sessions. A past start without a confirmed end requires verification before creating a new record. Existing records are marked Expired when their published end date is before the computer's current date. Choose **Expired** or **All records** to inspect them. Ongoing, unknown-end and ending-today sessions remain available. Current prices, counts and catalog exports exclude expired data; historical data and edits are retained.

If macOS reports that Apple could not verify this ad-hoc signed preview, verify the DMG checksum, then follow [Apple's app-specific Open Anyway steps](https://support.apple.com/en-us/102445#openanyway) in Privacy & Security. Developer ID signing and notarization have not been configured.
