# Phase 2 acceptance

| Criterion | Evidence | Status |
| --- | --- | --- |
| Persistent run configuration | Immutable run references | Partial: worker policy binding pending |
| Snapshot lineage | Raw and rendered hashes and worker test | Implemented; CI pending |
| Verified Chromium | Trusted executable digest verifier | Partial: trusted platform manifests and archive verification pending |
| Real browser rendering | Opt-in Chromium fixture test | Pending execution |
| Network isolation | Intercepted requests, sandbox, origin and method limits | Partial: OS egress isolation pending |
| Acceptance | CI and controlled browser fixture | Not accepted until verified |

Do not enable experimental browser rendering for untrusted sites until OS-level egress isolation and trusted browser provisioning are established. Existing unit tests use controlled transports. No external provider benchmark has been performed.

## Acceptance follow-up

CI #139 passed typecheck and unit tests; browser installation failed on Ubuntu 26.04. Browser CI now targets Ubuntu 24.04. Managed workers reject missing or mismatched immutable HTTP, discovery and browser-limit policies before fetching. Trusted platform digests, complete policy binding (including browser digest and pacing), OS-level egress isolation and successful real Chromium CI remain acceptance blockers. Browser rendering remains experimental.
