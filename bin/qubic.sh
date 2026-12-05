#!/bin/bash
# Start the Qubic server (if needed) and open it as a standalone app window.
cd "$(dirname "$0")/.." || exit 1
PORT="${QUBIC_PORT:-7777}"
URL="http://127.0.0.1:$PORT"
DATA="${QUBIC_HOME:-$HOME/.qubic}"
LOG="$DATA/server.log"

fail() { printf 'Qubic: %s\n' "$*" >&2; exit 1; }

is_up() { curl -fs "$URL/api/state" >/dev/null 2>&1; }

if ! is_up; then
  # Preflight: report what is missing instead of opening a window that can only show a network error.
  command -v node >/dev/null || fail "Node.js is required but was not found. Install it from https://nodejs.org and try again."
  command -v tmux >/dev/null || fail "tmux is required (every session runs inside it) but was not found.
  Install it with:  sudo apt install tmux   (Debian/Ubuntu)
                    sudo dnf install tmux   (Fedora)
                    brew install tmux       (macOS)"
  # Install what package-lock.json asks for when node_modules differs: a first start, or after git pull.
  node bin/qubic-deps.mjs . --install || fail "its packages could not be installed (see above). Run:  npm install"

  mkdir -p "$DATA" || fail "cannot create the data directory $DATA"
  nohup node server/index.js >"$LOG" 2>&1 &
  pid=$!

  for _ in $(seq 1 50); do
    is_up && break
    kill -0 "$pid" 2>/dev/null || break   # the server already exited: no point waiting
    sleep 0.2
  done

  if ! is_up; then
    {
      printf 'Qubic: the server did not start on port %s.\n' "$PORT"
      if [ -s "$LOG" ]; then printf 'Last lines of %s:\n' "$LOG"; tail -n 15 "$LOG" | sed 's/^/    /'; fi
      printf 'If the port is in use, choose another one:  QUBIC_PORT=8080 bin/qubic.sh\n'
    } >&2
    exit 1
  fi
fi

# Install a launcher so the dock shows the sharp PNG icon instead of a stretched favicon.
install_launcher() {
  local apps="$HOME/.local/share/applications" icons="$HOME/.local/share/icons/hicolor/512x512/apps" dir
  dir="$(pwd)"
  mkdir -p "$apps" "$icons" 2>/dev/null || return 0
  cp -f public/icon-512.png "$icons/qubic.png" 2>/dev/null || return 0
  cat >"$apps/qubic.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=Qubic
Comment=Dashboard for Claude Code sessions
Exec=$dir/bin/qubic.sh
Icon=qubic
Terminal=false
Categories=Development;
StartupWMClass=Qubic
DESK
  command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t "$HOME/.local/share/icons/hicolor" 2>/dev/null
  command -v update-desktop-database >/dev/null && update-desktop-database "$apps" 2>/dev/null
  return 0
}
# Only the everyday copy owns the desktop launcher; a second copy must not repoint it.
[ "$(uname)" = Linux ] && [ "${QUBIC_SOCKET:-qubic}" = qubic ] && [ "$DATA" = "$HOME/.qubic" ] && install_launcher

# macOS: browsers live in /Applications rather than on PATH, so open the app bundle directly.
if [ "$(uname)" = Darwin ]; then
  for app in "Google Chrome" "Chromium" "Brave Browser" "Microsoft Edge"; do
    if open -Ra "$app" 2>/dev/null; then exec open -na "$app" --args --app="$URL"; fi
  done
  exec open "$URL"
fi

for b in google-chrome chromium chromium-browser; do
  if command -v "$b" >/dev/null; then exec "$b" --app="$URL" --class=Qubic; fi
done
if command -v xdg-open >/dev/null; then exec xdg-open "$URL"; fi
printf 'Qubic is running. Open %s in your browser.\n' "$URL"
