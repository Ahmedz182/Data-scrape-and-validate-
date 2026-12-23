#!/usr/bin/env bash
# Scraper installer for Linux and macOS.
#
#   curl -fsSL https://raw.githubusercontent.com/Ahmedz182/Data-scrape-and-validate-/main/scripts/install.sh | sudo bash
#
# Installs Scraper into /opt/scraper (its own Node.js 24 included when the system has none)
# and adds a `scraper` command for every user. Each person's data stays in their own home
# folder, and the app itself never runs as root. Run again to update.
#
#   sudo bash install.sh --uninstall   removes the app and the command (data is kept)
#
# Options (environment variables): SCRAPER_BRANCH (default main), SCRAPER_PREFIX (default /opt/scraper).
set -euo pipefail

REPO="https://github.com/Ahmedz182/Data-scrape-and-validate-.git"
BRANCH="${SCRAPER_BRANCH:-main}"
PREFIX="${SCRAPER_PREFIX:-/opt/scraper}"
BIN="/usr/local/bin/scraper"
say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Run with sudo: curl -fsSL <installer-url> | sudo bash"

if [ "${1:-}" = "--uninstall" ]; then
  rm -rf "$PREFIX" "$BIN"
  say "Scraper removed. Each user's data folder was kept (~/.local/share/scraper or ~/Library/Application Support/Scraper)."
  exit 0
fi

case "$(uname -s)" in Linux) os=linux ;; Darwin) os=darwin ;; *) fail "Only Linux and macOS are supported." ;; esac
case "$(uname -m)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) fail "Unsupported processor: $(uname -m)" ;; esac
command -v git >/dev/null || fail "git is required. Install it first (for example: apt install git, or xcode-select --install)."
command -v curl >/dev/null || fail "curl is required."
command -v tar >/dev/null || fail "tar is required."

mkdir -p "$PREFIX"

# Node.js 24: use the system's if it is version 24, otherwise download the official build
# from nodejs.org and check it against the published SHA-256 checksum.
NODE="$(command -v node || true)"
# Reuse the copy from an earlier install before downloading again.
[ -x "$PREFIX/node/bin/node" ] && NODE="$PREFIX/node/bin/node"
if [ -z "$NODE" ] || [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" != "24" ]; then
  say "Downloading Node.js 24 for $os-$arch"
  base="https://nodejs.org/dist/latest-v24.x"
  sums="$(curl -fsSL "$base/SHASUMS256.txt")"
  file="$(printf '%s\n' "$sums" | awk '{print $2}' | grep -E "^node-v24\.[0-9.]+-$os-$arch\.tar\.gz$" | head -1)"
  [ -n "$file" ] || fail "No Node.js 24 build found for $os-$arch."
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  curl -fsSL "$base/$file" -o "$tmp/$file"
  expected="$(printf '%s\n' "$sums" | awk -v f="$file" '$2==f {print $1}')"
  if command -v sha256sum >/dev/null; then actual="$(sha256sum "$tmp/$file" | awk '{print $1}')"; else actual="$(shasum -a 256 "$tmp/$file" | awk '{print $1}')"; fi
  [ "$expected" = "$actual" ] || fail "Node.js download failed its checksum. Nothing was installed."
  rm -rf "$PREFIX/node"; mkdir -p "$PREFIX/node"
  tar -xzf "$tmp/$file" -C "$PREFIX/node" --strip-components=1
  NODE="$PREFIX/node/bin/node"
fi
NODE_DIR="$(dirname "$NODE")"
export PATH="$NODE_DIR:$PATH"

if [ -d "$PREFIX/app/.git" ]; then
  say "Updating Scraper ($BRANCH)"
  git -C "$PREFIX/app" fetch --depth 1 origin "$BRANCH"
  git -C "$PREFIX/app" checkout -q -B "$BRANCH" FETCH_HEAD
else
  say "Downloading Scraper ($BRANCH)"
  rm -rf "$PREFIX/app"
  git clone -q --depth 1 --branch "$BRANCH" "$REPO" "$PREFIX/app"
fi

say "Installing and building (this takes a minute)"
cd "$PREFIX/app"
npm ci --ignore-scripts --no-audit --no-fund --loglevel=error
npm run build --silent
npm prune --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
chmod -R a+rX "$PREFIX"

cat > "$BIN" <<LAUNCHER
#!/usr/bin/env bash
# Starts Scraper for the current user. Installed by scripts/install.sh.
set -euo pipefail
[ "\$(id -u)" -ne 0 ] || { echo "Run scraper as your normal user, not with sudo." >&2; exit 1; }
if [ "\$(uname -s)" = Darwin ]; then data="\$HOME/Library/Application Support/Scraper"; else data="\${XDG_DATA_HOME:-\$HOME/.local/share}/scraper"; fi
mkdir -p "\$data" && chmod 700 "\$data"
export SCRAPER_DATA_DIRECTORY="\${SCRAPER_DATA_DIRECTORY:-\$data}"
cd "$PREFIX/app"
exec "$NODE" dist/settings/server.mjs "\$@"
LAUNCHER
chmod 755 "$BIN"

say "Scraper is installed."
echo "    Start it:   scraper            (then open the launch file it prints)"
echo "    Your data:  ~/.local/share/scraper (Linux) or ~/Library/Application Support/Scraper (Mac)"
echo "    API keys:   put them in a .env file inside that data folder"
echo "    Update:     run the same install command again"
echo "    Remove:     curl -fsSL https://raw.githubusercontent.com/Ahmedz182/Data-scrape-and-validate-/main/scripts/install.sh | sudo bash -s -- --uninstall"
