# Developing Qubic

Plain JavaScript, no build step. Edit a file, then refresh the browser (front end) or restart the server.

## Layout

| Path | What it is |
|---|---|
| `server/` | Node + Express. `index.js` starts everything; `flows.js`, `relay.js`, `indexer.js` are features. |
| `public/` | Classic browser scripts sharing one global scope, loaded in this order: `prefs.js`, `app.js`, `features.js`, `flows.js`, `indexview.js`. Styles in `style.css`. |
| `bin/` | Launchers, the status line wrapper and the code index command line. |
| `tools/` | `mock.mjs`, `chrome.mjs`, `check.mjs`. |

Because the browser scripts share a scope, a top-level `const` or `let` name may be declared only once across all of them.

**Your everyday Qubic serves `public/` straight from its folder.** If you edit that folder, a refresh shows the change at once. Work in a separate clone when you do not want that.

## Check your change

```bash
npm run check            # about half a minute
npm run check -- --keep  # also keep the screenshots
```

1. **Syntax:** server, tools, browser scripts (each, and all together), shell scripts, JSON, CSS braces.
2. **Throwaway server:** the state it reports, isolation of a second copy, refused requests, starting and closing a session.
3. **Screens:** home, chat, Changes, Flow, Index, Terminal, Settings and New session at 1920x1080, 1366x768, 1024x768, 820x900 and 420x800. It fails on page or console errors, failed requests, missing, hidden or covered controls, and anything sticking out sideways.

On failure it prints where the screenshots and server log are. It needs `tmux`, `git`, and Chrome, Chromium, Edge or Brave (`CHROME=/path/to/browser` to choose). It does not need Claude Code or a network.

It does not test how Qubic behaves with a real Claude Code, nor how things look beyond the rules above. Look at the screenshots after visual changes.

### Adding a screen

Add an entry to `SCREENS` in `tools/check.mjs`: `go` (script that gets there), `ready` (expression that becomes true), `see` (selectors that must be visible), and optionally `vertical` (they must also fit the window height) and `after`.

## The sandbox

```bash
node tools/mock.mjs            # a made-up second copy; prints its address
node tools/mock.mjs --default  # the same, looking like an everyday copy
```

The real server runs on invented data: its own home folder, data folder, tmux socket directory and port, with a fake `claude` and a fake process list. Ctrl+C removes it all. New fixtures go in `fixtures()`.

## Running a second copy by hand

```bash
QUBIC_PORT=7791 QUBIC_SOCKET=mine QUBIC_HOME="$HOME/.qubic-mine" QUBIC_INSTANCE=mine npm start
```

| Variable | Why |
|---|---|
| `QUBIC_SOCKET` | Its own tmux sessions. The server refuses a custom socket with your real data folder. |
| `QUBIC_HOME` | Its own sessions list, flows, uploads and indexes. |
| `QUBIC_PORT` | Its own address (and so its own browser settings). |
| `QUBIC_INSTANCE` | The name shown in the badge. Optional. |

Set all of them explicitly. A terminal inside a Qubic session already has `QUBIC_HOME` and `QUBIC_SOCKET` set to that Qubic's values.

A second copy shows a badge, does not list or adopt Claude running elsewhere, and does not install the desktop launcher. It still uses your Claude Code login and settings under `~/.claude`, and a real session started in it works on real folders.

## Safety rules for contributors

- Never point a test or preview at your real data folder or tmux socket.
- In tools, address a sandbox tmux with `tmux -S <full socket path>`; a bare name can fall back to your real one.
- Nothing is published or activated without an explicit click.
- Do not use skip-permissions modes.

## Platforms

macOS and Linux. Finding Claude running elsewhere is written separately for each (`ps`/`lsof` or `/proc`), so test changes there on both.
