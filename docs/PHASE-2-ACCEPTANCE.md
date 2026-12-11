# Phase 2 acceptance

| Criterion | Evidence | Status |
| --- | --- | --- |
| Persistent run configuration | Immutable HTTP/discovery/browser policy and runtime binding | Locally verified |
| Snapshot lineage | Raw and rendered hashes preserved through real container/app fixture | Locally verified |
| Chromium provisioning | Version-matched official image, immutable local image/browser/profile digests and protected self-check | Passed on Docker Desktop arm64; independent attestation pending |
| Real container rendering | Five live container checks plus app/portal/discovery fixture | Passed locally on 2026-12-12 |
| Network isolation | Networkless container, mediated GET transport and direct socket egress denial | Passed locally; provider transport compatibility remains bounded |
| Broader acceptance | Cross-platform/remote CI and representative live-provider benchmark | Pending |

See [the isolated renderer report](ISOLATED_RENDERER.md#local-docker-acceptance-on-2026-12-12). Runtime configuration is private/ignored, not shipped as universally verified. The legacy native Linux namespace test remains incompatible with a macOS host; the supported macOS path uses the tested Linux container. Live model inference, authenticated portals, external CDNs and arbitrary provider completeness have not been accepted by these fixture tests.

## Historical acceptance follow-up

CI #139 passed typecheck and unit tests; browser installation failed on Ubuntu 26.04. Browser CI now targets Ubuntu 24.04. Managed workers reject missing or mismatched immutable HTTP, discovery and browser-limit policies before fetching. Trusted platform digests, complete policy binding (including browser digest and pacing), OS-level egress isolation and successful real Chromium CI remain acceptance blockers. Browser rendering remains experimental.
