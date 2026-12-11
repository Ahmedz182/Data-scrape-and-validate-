# Chromium container security profile

Adapted from microsoft/playwright v1.58.2, `utils/docker/seccomp_profile.json` (Apache 2.0).
Source: https://github.com/microsoft/playwright/blob/v1.58.2/utils/docker/seccomp_profile.json
Upstream SHA-256: cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849

Two compatibility additions preserve Chromium sandboxing: `clone3` returns ENOSYS so modern glibc uses the existing `clone` path, and the user-namespace setup rule also permits `chroot`. Chromium needs chroot inside its new user namespace; the kernel still checks that namespace’s capability, while the outer container remains UID 1000 with all capabilities dropped. The default syscall policy remains deny. Runtime profile SHA-256: d72b32818fd5d2bcdc69eba920dce0c5a94ff8d4a20364cf40b3453e2e7f55ce.

The container has no network, no host mounts, no extra capabilities, a read-only root filesystem and an unprivileged UID. Chromium sandboxing remains enabled. The Docker engine must support user namespaces; otherwise provisioning fails.
