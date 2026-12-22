#!/bin/bash
# Statusline wrapper for Qubic-managed sessions.
# Saves Claude's status JSON as a snapshot for the dashboard, then hands the
# same JSON to the user's normal statusline so the in-terminal bar is unchanged.

STDIN_JSON=$(cat)
# A Lab chat has throwaway Qubic settings, so it is told where the real snapshots go.
SNAP_DIR="${QUBIC_SNAP_DIR:-${QUBIC_HOME:-$HOME/.qubic}/snapshots}"

# A conversation that runs in the background has no Qubic session id: save it under its own, so a session
# whose terminal is connected to it can show its context, model and cost.
if [ -z "$CLAUDE_DASH_ID" ]; then
  RE='"session_id" *: *"([0-9a-f-]{36})"'
  [[ "$STDIN_JSON" =~ $RE ]] && CLAUDE_DASH_ID="bg-${BASH_REMATCH[1]}"
fi

# Only accept simple ids; guards against path tricks via env.
if [[ "$CLAUDE_DASH_ID" =~ ^[A-Za-z0-9_-]{1,64}$ ]]; then
  mkdir -p "$SNAP_DIR"
  tmp="$SNAP_DIR/.$CLAUDE_DASH_ID.$$"
  printf '%s' "$STDIN_JSON" > "$tmp" && mv -f "$tmp" "$SNAP_DIR/$CLAUDE_DASH_ID.json"
fi

ORIG="$HOME/.claude/hooks/usage-statusline.sh"
if [ -f "$ORIG" ]; then
  printf '%s' "$STDIN_JSON" | bash "$ORIG"
fi
