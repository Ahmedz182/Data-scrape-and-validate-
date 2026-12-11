# Isolated JavaScript collection milestone

The implementation supports a Docker-backed Linux Chromium process controlled by the Node 24 app on macOS/Linux. **Local container acceptance passed on 2026-12-12 on Docker Desktop/Linux arm64.** The app remains in HTML-only mode until the operator provisions a runtime and its sandboxed JavaScript self-check succeeds. The existing saved provider page has not been re-rendered by these implementation tests.

## Provision and validate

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

This is a local operator trust boundary. The Docker CLI/configuration and pinned official image must be trusted. Image and browser hashes identify the selected artifacts; they are not a claim of independent supply-chain attestation. The runtime configuration is local/ignored and cannot be changed through the web API. The acceptance tests establish the tested local Docker configuration only; other hosts, CI and real-provider compatibility still require their own checks.

## Sources

- [Playwright Docker guidance](https://playwright.dev/docs/docker): unprivileged users and a seccomp profile are required for sandboxed crawling; the project keeps its exact SDK/image version matched.
- [Version-matched syscall policy](https://github.com/microsoft/playwright/blob/v1.58.2/utils/docker/seccomp_profile.json). Attribution, upstream/runtime hashes and the one compatibility change are in `packages/crawler/container/NOTICE.md`; Apache 2.0 license text is included beside it.

The automated suite uses synthetic pages and a fake CLI pipe peer for ordinary protocol/policy checks. It covers denied configurations, secret environment filtering, pipe forwarding/cleanup, runtime changes, rendered discovery, cancellation, tenant resource restrictions and raw fallback. Those fixtures are deliberately separate from real Docker acceptance.

## Implementation verification on 2026-12-11

Node 24.21.0 typecheck and both build outputs passed. The full automated suite with Settings UI browser checks enabled passed **169 tests**; **5 live opt-in tests were skipped** (two container checks, two legacy crawler-browser checks and one live AI check). The affected launcher/collection fixtures also passed after the final bounded-memory checksum change. This verifies application and protocol behavior under fixtures; it does not establish Docker sandbox readiness. As requested, image provisioning and live container acceptance remain deferred. No new provider pages, model calls or authenticated portal operations were performed by this milestone's tests.


## Local Docker acceptance on 2026-12-12

Docker Desktop was available and provisioning succeeded with the official Playwright 1.58.2 Noble image, resolved to `sha256:6446946a1d9fd62d9ae501312a2d76a43ee688542b21622056a372959b65d63d` (arm64). The private runtime configuration was written only after a real protected JavaScript self-check passed. Image/configuration values are local execution artifacts, not new remote permissions or independent supply-chain attestations.

Real execution exposed two implementation defects. The host protocol bridge used filesystem streams for inherited socket descriptors, allowing a failed launch to keep the process alive while input remained open. It now wraps those descriptors with Node socket streams and has bounded shutdown; browser launch also has a 30-second ceiling. The default syscall profile's capability-gated `chroot` rule excluded Chromium's user-namespace sandbox setup under `--cap-drop=ALL`. The existing namespace setup rule now permits that syscall, while the kernel still requires the calling namespace's capability. No outer-container capability, host mount, network route, unconfined policy or sandbox-disable flag was added. The new profile digest and exact compatibility changes are recorded in the container NOTICE.

The five opt-in live container tests passed: mediated JavaScript rendering with denied off-origin/non-GET/WebSocket attempts; direct egress denial; UID 1000, zero capabilities, no-new-privileges, filtered syscalls, read-only root and restricted writable temporary storage; absence of a synthetic host secret and Docker socket; cancellation cleanup; and Chromium's own affirmative PID/network namespace and seccomp sandbox status. The runtime-controls assertions are grouped into one test. The sandbox screenshot is ignored under `data/settings/qa-container-sandbox.png`.

A separate app-level acceptance test passed using the actual container renderer and controlled website/portal responses. A JavaScript-created booking link produced a scoped portal crawl; shared tenant assets loaded, another tenant and POST requests did not reach the transport, raw/rendered hashes were retained, and JSON-LD inserted by JavaScript yielded a reviewed on-hold offering. This validates real browser/container execution through the application pipeline with fixture content. It does not establish that an arbitrary live provider, authentication wall or external CDN is supported, nor that real AI extraction succeeds.

Run both acceptance layers:

```bash
RUN_CONTAINER_BROWSER_TESTS=1 npm test -- packages/crawler/src/container-renderer.live.test.ts apps/settings/src/renderer.live.test.ts
```

Official references used for the compatibility diagnosis: [Node 24 inherited socket descriptors](https://nodejs.org/docs/latest-v24.x/api/net.html#new-netsocketoptions), [Node 24 file stream descriptor constraints](https://nodejs.org/docs/latest-v24.x/api/fs.html#fscreatereadstreampath-options), [Chromium Linux sandbox design](https://chromium.googlesource.com/chromium/src.git/+/master/sandbox/linux/), and [Docker seccomp behavior](https://docs.docker.com/engine/security/seccomp/). Repository regression tests and the live runtime checks, rather than absence of an error log, determine acceptance.

Combined verification: typecheck/build and the full suite with Settings browser and real container flags enabled passed **221 tests**, with **3 tests skipped** (the two legacy host-browser opt-ins and live AI). A dedicated `isolated-browser` CI job now provisions and runs the six container/app acceptance checks on Ubuntu 24.04 without adding host sysctl changes. That remote job has not run or been accepted by these local results.
