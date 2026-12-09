# Configurable API and CLI providers

`packages/providers` implements one extraction contract for OpenAI, Anthropic and Gemini APIs and their Codex, Claude Code and Gemini CLI counterparts. The application can store multiple profiles and select API-key or locally authenticated CLI mode independently. A CLI subscription is not an API key; the app does not copy OAuth tokens, convert subscriptions into API credentials, or implement vendor login itself.

## Application configuration interface

`storage.saveProviderProfile(profile, expectedConfigurationHash)` saves a validated profile and returns its configuration hash and adapter ID. Pass `null` when creating one. Later changes require the previous hash, preventing stale settings writes. `listProviderProfiles()` returns current profiles and their adapter IDs. SQLite migration 11 stores the active profile pointer; earlier immutable configuration versions remain available. Profiles default to `enabled: false`.

Common fields are `id`, `kind` (`api` or `cli`), `provider` (`openai`, `anthropic` or `gemini`), `enabled`, and an explicit `model`. API profiles require the name of an environment variable, `credentialEnv`; CLI profiles require an absolute `executable` path. Unknown fields, including literal `apiKey` or arbitrary command arguments, are rejected. Credentials remain in the app's process environment/key storage or the vendor CLI's normal login storage. `.env.example` lists optional API variable names without credentials. These profiles are editable through the [local Settings UI](SETTINGS_APP.md), whose loopback API uses a private local session. Multi-user authentication and the review UI remain future work.

Example profile shapes (fill in a model available to your account and the installed CLI path):

```json
{
  "id": "openai-api",
  "kind": "api",
  "provider": "openai",
  "enabled": false,
  "model": "configure-openai-model",
  "credentialEnv": "OPENAI_API_KEY"
}
```

```json
{
  "id": "claude-subscription",
  "kind": "cli",
  "provider": "anthropic",
  "enabled": false,
  "model": "configure-claude-model",
  "executable": "/absolute/path/to/claude"
}
```

Use `provider: "openai"` with a Codex executable for a Codex CLI profile. Use `provider: "gemini"` with a Gemini executable for Gemini CLI mode, or with `kind: "api"` and `credentialEnv: "GEMINI_API_KEY"` for the Gemini API. Anthropic API mode uses its own API key variable, for example `ANTHROPIC_API_KEY`.

`createProviderAdapter(profile, dependencies?)` returns an adapter for direct extraction or queue use. Its ID fingerprints the complete profile, including model, transport and limits, so settings changes cannot silently reuse jobs for another model configuration. `providerReadiness(profile, environment?)` only checks enabled state and credential presence or executable availability; it does not verify a subscription, model access or authentication with the vendor.

`createConfiguredExtractionWorker(storage, snapshots, profileId, dependencies?)` connects a saved profile to the persistent queue. The controller provides `schedule`, `process`, `readiness` and `usage`. It refuses new work if the active profile changes, including when disabled; recreate it after settings changes. Already running calls require cancellation through their signal. Older queued jobs remain bound to their original adapter fingerprint and are not silently retargeted. Scheduling defaults the task deadline to the profile's deadline and the attempt count to the smaller of three and the instance call budget.

## Limits and context

Profiles default to a 250,000-byte request cap, 1,000,000-byte response cap, 4,096 output tokens, 60-second deadline and one invocation per adapter instance. Configurable maximums are 1,000,000 request bytes, 5,000,000 response bytes, 16,384 output tokens, 120 seconds and 1,000 invocations. Invocation reservations count even failed/preflight-rejected calls. Recreating the adapter resets this process-local counter: it is not a persistent spending ledger or dollar budget. Queue attempt limits remain persistent. CLI token generation cannot be reliably capped by this common wrapper; CLI enforcement is wall time and stdout/stderr bytes. API requests send the provider's output-token cap.

Extraction and queued plans accept `context: { entries, maxCharacters }`. At most 100 entries and 500,000 total supplied characters are allowed, with at most 50,000 characters per entry and a selection budget from 0 to 50,000. Existing ordered context selection sends only included entries to the adapter. The draft records included entries, omitted IDs, used characters and the budget; queue publication checks the exact selection against its plan. Omitted text is not sent or placed in the draft, though the immutable queued configuration retains supplied context entries. Context may therefore need a retention/privacy policy.

These are explicit character and byte budgets, not tokenizer estimates. Sources are never silently truncated to make a request fit. If schema, rules, context and sources exceed the actual serialized provider request cap, extraction fails before a remote call. The engine still checks citations, inference permissions and schema validity for every backend.

## API behavior

The HTTP adapters use fixed official HTTPS endpoints, reject redirects, propagate cancellation, bound response reads and avoid persisting raw error bodies. OpenAI uses Responses with strict JSON Schema output and `store: false`. Anthropic Messages and Gemini `generateContent` are prompted to return the same JSON envelope and are locally validated. No API tools are offered. Incomplete, refused, tool-calling and invalid responses are rejected; no tool execution loop is implemented.

No built-in automatic HTTP retries occur. Queue retries are explicit and may repeat a billed request after a crash or ambiguous network failure. Response size/deadline limits do not guarantee a particular bill, provider retention policy or remote cancellation outcome. Consult account/model settings before enabling a live profile.

## CLI behavior and security boundary

CLI processes use an argument array with `shell: false`, JSON on stdin, a fresh temporary working directory, bounded stdout/stderr and cancellation that terminates their process group on POSIX. Application secrets such as `git_token` and API-key environment variables are not inherited. A small environment allowlist preserves normal vendor auth through home/config paths. The wrapper never modifies CLI login storage and removes its own temporary directory afterward.

Codex uses read-only sandbox mode, ephemeral execution, ignored user startup configuration, disabled shell/host/agent/app/plugin features and disabled web search; exec-policy rules are not bypassed. Claude Code uses restricted print mode with built-in and MCP tools disabled, hooks disabled where vendor policy permits, and no session persistence. Gemini requests its sandbox and a deny-all tool policy. No approval/sandbox bypass flags are used. Reported tool activity is rejected, but rejecting output after activity is not a preventive isolation boundary.

Vendor CLIs and their installed extensions/managed policies remain trusted executable software. In particular, Codex has no verified universal zero-tool mode across releases, feature flags and model capabilities differ, and Gemini/managed startup configuration can add behavior outside the response protocol. The selected installed CLI must support the protective flags; incompatibilities fail rather than falling back to an unrestricted launch. These profiles are experimental until live-tested with the selected installed versions and an appropriate host isolation policy. They do not resolve the crawler's separate Linux browser-isolation blocker.

Installed availability observed during implementation: Codex and Claude Code help commands were available; Gemini CLI was not found. Those help commands do not prove authentication or inference. Subsequent native checks and the Codex live attempt are recorded in [Settings verification results](SETTINGS_APP.md#security-and-verification). HTTP contract tests and a local fixture executable test do not prove vendor service compatibility.

## Opt-in live smoke test

After logging in through the selected vendor CLI, or making the chosen API credential available to the test process, set `LIVE_AI_PROFILE_JSON` to an enabled profile with an explicit model and run:

```bash
RUN_LIVE_AI_TESTS=1 npm run test:ai:live
```

The test sends only a synthetic camp-price fixture, checks the evidence/schema pipeline and leaves the result as a draft. It uses the configured API credits or CLI subscription quota. `.env` is not automatically loaded by Vitest; arrange environment loading through the launching app/shell without exposing credentials. Default tests skip live AI calls. The Settings implementation subsequently attempted native Codex verification; sign-in passed but live extraction was blocked by CLI/model compatibility. See [the actual outcomes](SETTINGS_APP.md#security-and-verification).

## Documentation references checked

- [OpenAI quickstart](https://developers.openai.com/api/docs/quickstart) and [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs).
- [Anthropic Messages](https://platform.claude.com/docs/en/api/messages) and [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference).
- [Gemini generateContent](https://ai.google.dev/api/generate-content), [headless CLI](https://geminicli.com/docs/cli/headless/) and [policy engine](https://geminicli.com/docs/core/policy-engine/).
- [Codex non-interactive execution](https://learn.chatgpt.com/docs/non-interactive-mode), local `codex exec --help`, and the [upstream zero-tool-mode discussion](https://github.com/openai/codex/issues/60069). The latter reports a limitation, not a guarantee that any proposed workaround shipped.
