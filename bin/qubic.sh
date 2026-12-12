#!/bin/bash
# Start the Qubic server (if needed) and open it as a standalone app window.
cd "$(dirname "$0")/.." || exit 1
PORT="${QUBIC_PORT:-7777}"
URL="http://127.0.0.1:$PORT"
DATA="${QUBIC_HOME:-$HOME/.qubic}"
LOG="$DATA/server.log"

fail() { printf 'Qubic: %s\n' "$*" >&2; exit 1; }

# --hold: stay running while Qubic does (the Windows Start-menu shortcut uses it to keep WSL awake).
HOLD=; [ "${1:-}" = --hold ] && HOLD=1

# Windows: Qubic runs inside WSL 2 (Linux under Windows) and opens in the Windows browser.
# QUBIC_WSL=1 or 0 overrides the guess; QUBIC_WSL_MNT and QUBIC_WSL_KERNEL stand in for /mnt/ and
# uname -r (the checks use them).
WSL=
if [ -n "${QUBIC_WSL:-}" ]; then [ "$QUBIC_WSL" = 1 ] && WSL=1
elif grep -qi microsoft /proc/version 2>/dev/null; then WSL=1; fi
WINMNT="${QUBIC_WSL_MNT:-/mnt/}"
# A program that lives on the Windows side: WSL puts Windows' PATH after Linux's.
windows_side() { case "$1" in "$WINMNT"*|*.exe) return 0 ;; esac; return 1; }

# Node installed with nvm is set up only in interactive shells; load it when node is missing here.
if { ! command -v node >/dev/null || { [ -n "$WSL" ] && windows_side "$(command -v node)"; }; } && [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
  . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null 2>&1
fi

is_up() { curl -fs "$URL/api/state" >/dev/null 2>&1; }

if ! is_up; then
  # Preflight: report what is missing instead of opening a window that can only show a network error.
  command -v node >/dev/null || fail "Node.js is required but was not found. Install it from https://nodejs.org and try again."
  if [ -n "$WSL" ]; then
    case "${QUBIC_WSL_KERNEL:-$(uname -r)}" in
      *[Ww][Ss][Ll]2*) ;;
      *) printf 'Qubic: this looks like WSL 1. Qubic needs WSL 2. In Windows PowerShell run:  wsl --set-version %s 2\n' "${WSL_DISTRO_NAME:-Ubuntu}" >&2 ;;
    esac
    windows_side "$(command -v node)" && fail "the Node.js found is the Windows one ($(command -v node)). Qubic needs Node.js 20 or newer installed inside Linux: see \"Windows (WSL 2)\" in the README."
    c="$(command -v claude || true)"
    [ -n "$c" ] || fail "Claude Code is not installed inside Linux. Install it in this Linux terminal:  curl -fsSL https://claude.ai/install.sh | bash"
    windows_side "$c" && fail "the claude found is the Windows one ($c). Install Claude Code inside Linux too, in this Linux terminal:  curl -fsSL https://claude.ai/install.sh | bash"
  fi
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
# ---------- Windows (WSL 2) ----------
# Run a PowerShell command on the Windows side, from a Windows folder (not from inside Linux).
winps() {
  local p; p="$(command -v powershell.exe)" || p=/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe
  [ -x "$p" ] || return 1
  (cd "${WINMNT}c" 2>/dev/null || cd /; "$p" -NoProfile -NonInteractive -Command "$1")
}
psq() { printf '%s' "$1" | sed "s/'/''/g"; } # quote for a PowerShell '...' string

# Open Qubic in its own window: Chrome, else Edge (always there), else the default browser.
win_open() {
  winps "\$u = '$(psq "$1")'; foreach (\$b in 'chrome', 'msedge') { try { Start-Process \$b -ArgumentList \"--app=\$u\" -ErrorAction Stop; exit 0 } catch {} }; Start-Process \$u" \
    || printf 'Qubic is running. Open %s in your Windows browser.\n' "$1"
}

# A "Qubic" shortcut in the Windows Start menu, with Qubic's icon. It starts Qubic in this Linux
# without a window and keeps WSL running while Qubic is (--hold). Made again only when this folder
# or the Linux name changes. Only the everyday copy owns it.
win_shortcut() {
  [ "${QUBIC_SOCKET:-qubic}" = qubic ] && [ "$DATA" = "$HOME/.qubic" ] || return 0
  local dir mark="$DATA/windows-shortcut" want ico distro run args ps
  dir="$(pwd)"; distro="${WSL_DISTRO_NAME:-}"; want="$distro|$dir"
  [ "$(cat "$mark" 2>/dev/null)" = "$want" ] && return 0
  ico="$(wslpath -w "$dir/public/icon.ico" 2>/dev/null)" || return 0
  run="& wsl.exe${distro:+ -d '$(psq "$distro")'} -e bash -l '$(psq "$dir/bin/qubic.sh")' --hold"
  args="-NoProfile -WindowStyle Hidden -Command \"$run\""
  # One line of PowerShell: line breaks do not always survive the trip to Windows.
  ps=
  ps+="\$d = Join-Path \$env:LOCALAPPDATA 'Qubic'; "
  ps+="New-Item -ItemType Directory -Force -Path \$d | Out-Null; "
  ps+="Copy-Item -LiteralPath '$(psq "$ico")' -Destination (Join-Path \$d 'qubic.ico') -Force; "
  ps+="\$l = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'Qubic.lnk')); "
  ps+="\$l.TargetPath = Join-Path \$env:WINDIR 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'; "
  ps+="\$l.Arguments = '$(psq "$args")'; "
  ps+="\$l.IconLocation = (Join-Path \$d 'qubic.ico') + ',0'; "
  ps+="\$l.WindowStyle = 7; "
  ps+="\$l.Description = 'Dashboard for Claude Code sessions'; "
  ps+="\$l.Save(); "
  winps "$ps" >/dev/null 2>&1 || return 0
  mkdir -p "$DATA" 2>/dev/null && printf '%s' "$want" >"$mark"
  echo "Qubic: added Qubic to the Windows Start menu."
}

if [ -n "$WSL" ]; then
  win_shortcut
  win_open "$URL"
  if [ -n "$HOLD" ]; then
    # Keep WSL awake while Qubic runs. Allow a minute for a restart (an update) before giving up.
    down=0
    while [ "$down" -lt "${QUBIC_HOLD_TRIES:-4}" ]; do
      sleep "${QUBIC_HOLD_EVERY:-15}"
      if is_up; then down=0; else down=$((down + 1)); fi
    done
  fi
  exit 0
fi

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
