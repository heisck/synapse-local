#!/usr/bin/env bash
# Synapse Local one-command installer for Linux and macOS.
# Run standalone:  curl -fsSL https://raw.githubusercontent.com/heisck/synapse-local/main/install.sh | bash
# Or from a clone: ./install.sh
# Installs uv, local TTS/STT/OCR models, asks which official AI CLI to install (Gemini/Codex/Claude),
# builds the GUI, adds the `synapse-local` command, and creates an Applications menu / Finder launcher.
set -euo pipefail

say() { printf '[install] %s\n' "$*"; }

# Support running both via `curl | bash` (clones to ~/.synapse-local) and inside a local git checkout.
SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/package.json" ] && grep -q '"name": "synapse-local"' "$SCRIPT_DIR/package.json" 2>/dev/null; then
  here="$SCRIPT_DIR"
else
  here="${SYNAPSE_INSTALL_DIR:-$HOME/.synapse-local}"
  if ! command -v git >/dev/null 2>&1; then
    say "git is required for one-line install. Install git, or run: npm install -g github:heisck/synapse-local"
    exit 1
  fi
  if [ -d "$here/.git" ]; then
    say "updating existing checkout in $here"
    git -C "$here" pull --ff-only
  else
    say "cloning Synapse Local into $here"
    git clone --depth 1 https://github.com/heisck/synapse-local.git "$here"
  fi
fi

cd "$here"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  say "Node.js 20.9+ was not found. Install Node.js from https://nodejs.org (or brew install node / nvm), then re-run this script."
  exit 1
fi
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>20||(a===20&&b>=9)?0:1)'; then
  say "Node.js $(node --version) is too old. Install 20.9 or newer from https://nodejs.org, then re-run."
  exit 1
fi

say "installing Node packages..."
if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund
fi

say "running full runtime setup (uv, TTS/STT/OCR models, AI CLI, GUI build)..."
# Under `curl … | bash` stdin is the script itself; ask the provider question on the terminal instead. Test that the
# terminal opens: /dev/tty passes -r and -w even with no controlling terminal (Docker, CI, ssh without -t), and the
# redirect would then fail and stop the install.
if (exec </dev/tty) 2>/dev/null; then
  node scripts/setup-synapse.mjs "$@" </dev/tty
else
  node scripts/setup-synapse.mjs "$@"
fi

# Keep node and uv on PATH even when launched from a desktop menu (where nvm/uv shell init may not run).
path_dirs="$(dirname "$(command -v node)")"
for candidate in "$HOME/.local/bin" "$HOME/.cargo/bin" "/opt/homebrew/bin"; do
  if [ -d "$candidate" ]; then path_dirs="$path_dirs:$candidate"; fi
done
if command -v uv >/dev/null 2>&1; then path_dirs="$path_dirs:$(dirname "$(command -v uv)")"; fi

bin_dir="${XDG_BIN_HOME:-$HOME/.local/bin}"
mkdir -p "$bin_dir"
launcher="$bin_dir/synapse-local"
{
  printf '#!/usr/bin/env bash\n# Starts Synapse Local (written by install.sh).\n'
  printf 'export PATH=%q:"$PATH"\n' "$path_dirs"
  printf 'exec node %q "$@"\n' "$here/bin/synapse-local.mjs"
} > "$launcher"
chmod 755 "$launcher"
say "added command: $launcher"

# App menu entry (Linux .desktop, macOS ~/Applications/Synapse Local.app); the same code runs on every launch.
PATH="$path_dirs:$PATH" node "$here/scripts/add-synapse-to-app-menu.mjs" || say "could not add Synapse Local to your app menu; run synapse-local from a terminal."

case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) say "add $bin_dir to your PATH to type \`synapse-local\` from any terminal." ;;
esac
say "done! Launch anytime with: synapse-local   (update with: synapse-local update | check with: synapse-local doctor)"
