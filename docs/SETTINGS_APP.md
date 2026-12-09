# Local Settings UI and provider verification

Run `npm ci --ignore-scripts`, then `npm start` from the repository root on Node 24. The build creates `dist/settings/server.mjs` and static assets. Open `data/settings/open-settings.html` in a browser to connect; the terminal prints this file path without printing its private session code. The app listens only on `127.0.0.1:4317` (`SETTINGS_PORT` can select another port).

The launch file is private to the local user and redeems a one-time code for an HttpOnly, SameSite=Strict cookie. Reopening it in an already connected browser returns to settings. A fresh browser needs an unused launch link, generated when the app starts. Profile/history storage is in `data/settings/settings.sqlite`; the data directory is private and ignored by Git. This is a local-user trust boundary, not multi-user authentication or an Internet-facing service.

## Settings flow

Add a provider and choose API key or CLI subscription mode. Select a model available to that account. CLI mode supports using a detected local executable, without copying OAuth tokens into this app. API mode can use the named environment variable or a key pasted into the password field. Pasted keys stay in server memory only, are never returned by the API or saved in profile/history records, and are cleared when the app closes. The start script also reads a local `.env`, with existing process variables taking precedence; it does not rewrite that file.

Save the connection before checking it. Names are immutable identifiers after creation; other settings use the existing optimistic configuration-hash check. Enabling a connection makes it available for extraction and permits an explicit live test. Nothing runs merely because a form was saved or a profile was enabled.

Forgetting/changing a session key invalidates current verification badges and cancels checks using that key. A restarted app treats persisted checks as historical, not proof that credentials are still valid. Each new current check is tied to the exact saved configuration. Changing provider/model/settings requires another check. The UI displays readiness, sign-in and live extraction separately and supports cancellation and desktop/mobile layouts.

## What the checks prove

**Check sign-in** does not generate model output. API mode requests model metadata from the official provider endpoint, proving key acceptance and that metadata endpoint's access only. Codex uses `login status`; Claude Code uses `auth status --json`. An executable's presence is not authentication. Gemini CLI has no supported standalone status command here; installation is reported separately and live verification is needed after normal vendor login.

**Run live test** requires an enabled saved profile and explicit consent in the UI/API. It sends only a made-up camp-price fixture through the actual selected adapter and requires price 40, valid schema and source evidence. No project files or supplied model references are included in that fixture. The test uses API credits or CLI subscription quota and does not approve, publish or push data. The server permits at most two simultaneous checks, one per profile, and ten live tests per app session. These limits are not a global spending ledger.

SQLite migration 12 adds immutable, configuration-bound verification history. Only enumerated outcomes/codes and timestamps are stored, never raw vendor responses, errors, credentials or account email addresses. Sign-in success does not imply successful inference. CLI compatibility, network and sandbox failures remain blocked outcomes; restrictive flags are never silently relaxed to obtain a pass.

## Security and verification

The server validates loopback peer, exact Host, same-origin writes, session cookie and bounded JSON bodies. Cross-site requests, stale profile writes, launch replay in unauthenticated browsers, unsafe content types and unknown paths are rejected. It sets CSP, no-store, no-referrer and frame protection, serves an explicit asset allowlist and does not expose `.env` or arbitrary files. Backend/UI tests cover these boundaries, session key handling, real-result recording and cancellation. Browser QA uses a fixture server and sandboxed Chromium; mock results are not vendor-verification results.

Observed on 2026-12-09:

- Node 24 typecheck and app build passed. Default tests: 138 passed, 5 skipped. Both opt-in Settings browser tests passed with sandboxed Chromium; those tests use fixtures, not real vendor inference.
- Native Codex sign-in passed through the Settings UI.
- The selected configured Codex model `gpt-6.1-sol` did not pass live extraction under the required restrictions. The diagnostic check returned `blocked / cli_incompatible`. No sandbox/tool restrictions were relaxed; a compatible CLI/model configuration is needed.
- Claude Code's native sign-in check could not confirm authentication (`blocked / authentication_failed`). No login was attempted and no credentials were changed.
- Gemini CLI was not installed. API verification was not run against real accounts because API credentials were not configured.
- These are local observations, not claims that all installed CLI versions or provider accounts are supported.

The existing crawler Linux network-isolation blocker is separate. The current [Gaggle/Povio baseline](CURRENT_DOMAIN_MODEL.md) also requires nested-domain implementation beyond the present flat extractor. No Povio requests or domain-data migrations were performed by these connection tests.

## Development checks

`npm run typecheck`, `npm test`, and `npm run build` validate the application. HTTP tests need loopback socket permission; environments that block local binding must grant it rather than weakening the app guards. Default tests skip live AI and Chromium tests.

To run Settings UI browser tests with an installed Playwright Chromium build:

```bash
RUN_SETTINGS_BROWSER_TESTS=1 npx vitest run apps/settings/src/ui.browser.test.ts
```

Chromium's own sandbox remains enabled. The separate opt-in provider test is still `RUN_LIVE_AI_TESTS=1 npm run test:ai:live`; configure `LIVE_AI_PROFILE_JSON` and the selected account first. Do not count a skipped or fixture test as authenticated inference.
