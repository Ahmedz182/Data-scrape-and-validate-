# Chromium container security profile

Adapted from microsoft/playwright v1.58.2, `utils/docker/seccomp_profile.json` (Apache 2.0).
Source: https://github.com/microsoft/playwright/blob/v1.58.2/utils/docker/seccomp_profile.json
Upstream SHA-256: cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849

The only policy addition returns ENOSYS for `clone3`, allowing modern glibc to use the existing permitted `clone` path. The default syscall policy remains deny. Runtime profile SHA-256: aa9c681c7e5eb6c58e89200d10c3c7bc4a608a3f498272ce39dc67937f8a31bd.

The container has no network, no host mounts, no extra capabilities, a read-only root filesystem and an unprivileged UID. Chromium sandboxing remains enabled. The Docker engine must support user namespaces; otherwise provisioning fails.
