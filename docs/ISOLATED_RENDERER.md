# Isolated JavaScript collection milestone

The implementation supports a Docker-backed Linux Chromium process controlled by the Node 24 app on macOS/Linux. **Live container acceptance is deferred.** The app remains in HTML-only mode until the operator provisions a runtime and its sandboxed JavaScript self-check succeeds. The existing saved provider page has not been re-rendered by these implementation tests.

## Provision and validate later

From the Scraper repository root, after Docker Desktop/the Linux Docker engine is running:

```bash
npm run renderer:setup
```

This pulls the official `mcr.microsoft.com/playwright:v1.58.2-noble` image matching the locked SDK, resolves its immutable local image ID and Chromium binary hash, and attempts an isolated synthetic JavaScript page. It writes the private, ignored `data/settings/browser-runtime.json` only after that check passes. It does not read provider credentials, contact a model, or crawl a real website. An unavailable engine, unsupported namespaces, changed syscall profile or unusable Chromium sandbox causes failure; no unisolated fallback is attempted. `DOCKER_EXECUTABLE` can identify an installed Docker CLI if the standard paths do not apply.

Then run the separate acceptance checks:

```bash
RUN_CONTAINER_BROWSER_TESTS=1 npm test -- packages/crawler/src/container-renderer.live.test.ts
```

These require the provisioned image. They check actual JavaScript rendering through the host broker and direct network denial inside the container; a missing runtime or an inconclusive egress check is a failure. Do not count skipped checks or mock responses as isolation acceptance.

After successful provisioning, restart with `npm start` and reopen `data/settings/open-settings.html`. Sources & crawls shows a JavaScript option when a runtime is configured. Starting a new crawl with it selected binds that run to the image/browser identity and limits. The option is disabled while unprovisioned. A stopped Docker engine can still make a previously configured runtime unavailable at execution time; raw HTML and the rendering-needed notice remain available.

## Execution boundary

- The container runs under UID/GID 1000, `--network=none`, a read-only root filesystem, no capabilities, no new privileges, a checksum-pinned deny-by-default seccomp profile, private shared memory and bounded no-exec temporary filesystems. It has no host mounts, published ports or Docker socket. Chromium's own sandbox stays enabled. No `--privileged`, host networking, host IPC, `SYS_ADMIN` capability or sandbox-disabling flag is used.
- The container entrypoint checks Linux, its UID, no-new-privileges, zero effective capabilities, loopback-only network interfaces and the expected browser hash before launching Chromium. A supervisor bounds browser lifetime; host cancellation closes the protocol and removes only that operation's uniquely named container.
- Playwright on the host communicates through forwarded Chromium protocol pipes. The container has no independent Internet route. All document/script/data requests go through the existing HTTPS/IPv4 DNS-pinned GET transport, origin checks, robots rules and pacing. WebSockets, non-GET operations, images, media, fonts, downloads and service workers remain blocked. Responses, output HTML, request counts, protocol traffic, stderr and container resources are bounded.
- Booking data/page requests remain restricted to the discovered tenant path and identifying queries. Only narrowly defined shared JavaScript/CSS asset paths on the same portal origin can be read above that path; other tenant pages, APIs and arbitrary external CDNs stay blocked. Services whose data APIs require other hosts, authentication or POST are not supported automatically.
- The crawl policy includes the runtime identity, Chromium hash, rendering timeout/byte budget, and explicit raw-HTML fallback behavior. Resume rejects a changed or missing runtime. Portal child runs inherit the same browser policy. Rendered content is saved separately from raw HTML, with existing lease fencing and snapshot verification.
- If rendering fails, the collector can retain the already retrieved raw HTML and mark it as still needing rendering. It does not publish unverified rendered content or silently launch a host browser. It does not infer offerings/sessions or approve data automatically.

This is a local operator trust boundary. The Docker CLI/configuration and pinned official image must be trusted. Image and browser hashes identify the selected artifacts; they are not a claim of independent supply-chain attestation. The runtime configuration is local/ignored and cannot be changed through the web API. Actual container readiness and hostile-network behavior still require the deferred acceptance tests.

## Sources

- [Playwright Docker guidance](https://playwright.dev/docs/docker): unprivileged users and a seccomp profile are required for sandboxed crawling; the project keeps its exact SDK/image version matched.
- [Version-matched syscall policy](https://github.com/microsoft/playwright/blob/v1.58.2/utils/docker/seccomp_profile.json). Attribution, upstream/runtime hashes and the one compatibility change are in `packages/crawler/container/NOTICE.md`; Apache 2.0 license text is included beside it.

The automated suite uses synthetic pages and a fake CLI pipe peer for ordinary protocol/policy checks. It covers denied configurations, secret environment filtering, pipe forwarding/cleanup, runtime changes, rendered discovery, cancellation, tenant resource restrictions and raw fallback. Those fixtures are deliberately separate from real Docker acceptance.

## Implementation verification on 2026-12-11

Node 24.21.0 typecheck and both build outputs passed. The full automated suite with Settings UI browser checks enabled passed **169 tests**; **5 live opt-in tests were skipped** (two container checks, two legacy crawler-browser checks and one live AI check). The affected launcher/collection fixtures also passed after the final bounded-memory checksum change. This verifies application and protocol behavior under fixtures; it does not establish Docker sandbox readiness. As requested, image provisioning and live container acceptance remain deferred. No new provider pages, model calls or authenticated portal operations were performed by this milestone's tests.
