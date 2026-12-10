#!/usr/bin/env bash
# Synapse installer for Linux and macOS. Run it from the Synapse folder: ./install.sh
# It checks Node.js and uv, installs the app's packages, builds it, and adds a "synapse-local" command plus a
# menu entry (Linux) or a double-click file (macOS). It installs nothing outside this folder except those launchers,
# and never touches a provider CLI's sign-in.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$here"
say() { printf '[install] %s\n' "$*"; }

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  say "Node.js was not found. Install Node.js 20.9 or newer from https://nodejs.org (or your package manager), then run ./install.sh again."
  exit 1
fi
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>20||(a===20&&b>=9)?0:1)'; then
  say "Node.js $(node --version) is too old. Install 20.9 or newer from https://nodejs.org, then run ./install.sh again."
  exit 1
fi
if ! command -v uv >/dev/null 2>&1; then
  say "uv was not found, so speech and document reading will be off. To turn them on, install uv with the command from"
  say "https://docs.astral.sh/uv/getting-started/installation/ and run ./install.sh again."
fi

say "installing the app's packages"
npm ci --no-audit --no-fund
say "building the app"
npm run build

# The launcher may be opened from a menu, where PATH lacks nvm's or uv's folder: keep the ones found now.
path_dirs="$(dirname "$(command -v node)")"
if command -v uv >/dev/null 2>&1; then path_dirs="$path_dirs:$(dirname "$(command -v uv)")"; fi

bin_dir="${XDG_BIN_HOME:-$HOME/.local/bin}"
mkdir -p "$bin_dir"
launcher="$bin_dir/synapse-local"
{
  printf '#!/usr/bin/env bash\n# Starts Synapse (written by install.sh).\n'
  printf 'export PATH=%q:"$PATH"\n' "$path_dirs"
  printf 'cd %q && exec npm run app -- "$@"\n' "$here"
} > "$launcher"
chmod 755 "$launcher"
say "added the command $launcher"

if [ "$(uname -s)" = "Darwin" ]; then
  app_file="$HOME/Applications/Synapse.command"
  mkdir -p "$HOME/Applications"
  printf '#!/usr/bin/env bash\nexec %q\n' "$launcher" > "$app_file"
  chmod 755 "$app_file"
  say "added $app_file: double-click it to start Synapse."
else
  apps_dir="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$apps_dir"
  # Desktop entries unescape a string first (\\ is one \), then quote with double quotes, escaping \ " ` $ inside
  # them; % starts a field code. So \ becomes four, " ` $ get two in front, and % doubles.
  exec_path="$(printf '%s' "$launcher" | sed -e 's/\\/\\\\\\\\/g' -e 's/["`$]/\\\\&/g' -e 's/%/%%/g')"
  cat > "$apps_dir/synapse-local.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Synapse
Comment=Learn with a tutor that talks and draws
Exec="$exec_path"
Terminal=true
Categories=Education;
EOF
  say "added Synapse to the applications menu."
  # Measured 2026-12-10: GLib's gio cannot start an Exec path holding %, written as % or %%.
  case "$launcher" in *%*) say "the path $launcher holds a %, which some desktops cannot start from the menu; type synapse-local instead." ;; esac
fi

case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) say "add $bin_dir to your PATH to type synapse-local in a terminal." ;;
esac
say "done. Start it with: synapse-local   (check the setup any time with: npm run doctor)"
