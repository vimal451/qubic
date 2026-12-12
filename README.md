# Qubic

**A unified dashboard for managing multiple [Claude Code](https://claude.com/claude-code) sessions in a single window.**

Developers who run several Claude Code sessions at once — a test suite in one terminal, a feature ticket in another, a bug fix in a third — end up switching between terminal windows to see which session is working, which is waiting for input, and how much context each one has left. Qubic brings every session into one view, with live status, context usage, active time and plan usage limits, and lets you chat with any session without leaving the dashboard.

Qubic runs entirely on your machine. Session data stays local.

Qubic is an independent, unofficial project. It is not made, endorsed or supported by Anthropic.

## See it in action

<img src="docs/animations/01-dashboard.gif" alt="Dashboard with one card per session" width="760">

<img src="docs/animations/02-chat.gif" alt="Chat view with code, tables, slash command output and the side panel" width="760">

<img src="docs/animations/06-review-before-approve.gif" alt="Reviewing a proposed edit before approving it" width="760">

<img src="docs/animations/13-code-index.gif" alt="Indexing a project and viewing its file map" width="760">

<img src="docs/animations/14-send-to-chat.gif" alt="Sending a message from one chat to another" width="760">

<img src="docs/animations/15-flow.gif" alt="A flow that runs tests and branches on the result" width="760">

<img src="docs/animations/16-lab.gif" alt="Lab: describing a change to Qubic itself and getting a copy and a chat to build it" width="760">

<img src="docs/animations/11-light-theme.gif" alt="Light theme" width="760">

The animations use made-up sample data. See the [User Guide](USER_GUIDE.md) for more.

## Features

### Session overview
- **Live session cards** showing state (idle, working, needs you), context usage, git branch, model, cost and active time.
- **Usage limits**: your Claude plan's usage, shown as **Session** (the 5-hour window) and **Weekly**, with a countdown to the next reset (click to show the reset time instead).
- **Adopt** Claude Code sessions already running in other terminals, and **resume** closed sessions from the Recent list.
- **Rename** sessions and open a **project info** drawer (language, scripts, git status, recent commits).

### Working with a session
- **Chat interface** with formatted replies, tables, syntax-highlighted code blocks with copy buttons, and compact tool-call rows. A full **Terminal** tab is available when you need the raw session.
- **Compact conversation** button (side panel and cards) to free up context with `/compact`, with an optional focus and a setting to show it on cards only above 70% context.
- **Model and effort picker** in the chat box. The change applies to that session only.
- **Code index**: map a project's files, symbols and imports, browse it on the **Index** tab, and let Claude look things up in it.
- **Send to another chat**: ask another session something and get its reply back as a card, or hand work off to it.
- **Groups**: drag a card onto another to group them, like browser tab groups. A group is one card until you open it, and has shared notes and rules its sessions follow.
- **Teams** (experimental, turn on in Settings): a group whose sessions each have a role (product manager, developer, QA, security, code quality, DevOps, planner, or your own), with its own brief, permissions and mode, and shared team notes that work as its ticket. A team can hand off on its own (product manager → developer → QA → review, bugs back to the developer) until it is done or a brake stops it, and you can watch and rewire it as a flow. Start a new team, or make one from a group.
- **Slash command output** (such as `/status`) is shown in the chat as the terminal prints it.
- **Default view**: open sessions in Chat or Terminal the first time; afterwards each reopens on the tab you last used.
- **Permission mode switcher** for Manual, Auto-accept edits, Plan and Auto mode, from the chat box or directly on a session's card.
- **Background work**: when Claude is at the prompt but shells or agents are still running, the card says *background* instead of idle, the chat shows live shell output and agent activity, and the finish alert waits until it is really done.
- **Token saver** (chat box): ask Claude for shorter replies — Lite, Full or Ultra — and switch it off again. It shortens replies only; context and tool output are unchanged.
- **Flow tab** (one per session): wire a flow chart for that session and run it. Every message you send in Chat becomes a block. Add steps such as running your test suite, sending Claude a follow-up, branching on the result, raising an alert or waiting for you, and edit the flow while it runs.
- **Slash command and `@file` autocomplete**, including your own commands and skills.
- **Attachments**: paste a screenshot, drop a file or use the paperclip.
- **Changes tab**: review every file Claude has modified, with a coloured diff.
- **Side panel** with context tokens used and remaining, time per conversation, day and project, conversation statistics and the most-edited files.
- **Message actions**: copy, edit and resend, retry, and fork a conversation into a new session. **Up** and **Down** in the chat box recall earlier messages, and a message sent while Claude is busy is marked *queued*.
- **Voice input** (click the mic or hold the Space bar to talk) and optional read-aloud for replies, and **Ctrl+C** to interrupt Claude.

### Staying informed
- **Review before you approve**: when Claude asks to edit or create a file, see the exact diff (or the full command) and accept or decline, from the session or straight from its card.
- **Notifications and sound** when a session finishes or needs your attention, with separate, selectable sounds, plus a `(n)` badge in the window title.
- **Know which session**: the session that finished or needs you gets a marked card and dock tab, and a pop-up with an Open button.
- **Same-file heads-up**: when two open sessions are on the same file and one of them is changing it, both cards warn you before their edits collide.

### Change Qubic itself
- **Lab** (flask button): say what you want different in one sentence. You get your own copy of Qubic and a Claude chat that starts by planning with you. Try the copy with sample data or real Claude and run the checks, then keep it in your own version of Qubic, with one click back to stock. The Qubic you are using does not change until you choose.
- **Mods**: small additions that survive updates, approved file by file.
- **Updates and sharing**: take new versions of Qubic on top of your own, and share what you built as a recipe or a pull request.

### Customisation
- Dark, light or system theme, and an animations-off mode.
- Alert sounds, desktop notifications, voice input and read-aloud, and an occasional Lab question (can be turned off).

See the [User Guide](USER_GUIDE.md) for a walkthrough of every screen and symbol.

## Requirements

| Requirement | Notes |
|---|---|
| macOS, Linux, or Windows through WSL 2 (beta) | Tested on macOS and Debian 12. On Windows, Qubic runs inside WSL 2 (Linux under Windows) and opens in your Windows browser: see [Windows (WSL 2, beta)](#windows-wsl-2-beta). |
| [Node.js](https://nodejs.org) | Version 20 or newer. Tested on v22, v25 and v26. |
| tmux | **Required for every session** (new, resumed and adopted), not only adopting: each session runs inside it. It is not installed by default on macOS or many Linux systems. Install with `sudo apt install tmux` (Debian/Ubuntu), `sudo dnf install tmux` (Fedora) or `brew install tmux` (macOS), and check with `tmux -V`. |
| Claude Code | Installed and signed in, with `claude` on your `PATH`. |
| C/C++ build tools and Python | Needed by `npm install` to build `node-pty` (`build-essential` on Debian/Ubuntu, Xcode command line tools on macOS). |
| Chrome or Chromium | Optional. Used to open Qubic as a standalone app window; otherwise your default browser is used. |

## Getting started

```bash
git clone https://github.com/vimal451/qubic.git
cd qubic
npm install
bin/qubic.sh
```

Clone it with git rather than downloading a ZIP: Lab, your own version and updates need a git clone.

`bin/qubic.sh` starts the server if it is not already running and opens Qubic in its own window (on macOS: Google Chrome, Chromium, Brave or Edge, otherwise your default browser). Alternatively, run `npm start` and open <http://127.0.0.1:7777>.

Select **New** to start a session: choose a name and a folder (you can browse for it), and Claude Code starts there.

### The `qubic` command

Link the helper into a folder on your `PATH` to control Qubic from anywhere:

```bash
ln -sf "$PWD/bin/qubic" /opt/homebrew/bin/qubic   # macOS with Homebrew; on Linux use e.g. ~/.local/bin/qubic

qubic start      # start the server and open the window
qubic start --safe   # start without mods
qubic stop       # stop the server (sessions keep running)
qubic restart
qubic status
qubic rescue     # back to stock Qubic without mods, when Qubic will not open
```

If you move the project folder, create the link again.

### Updating Qubic

Use **Lab → Your Qubic → Look for updates**, then **Update…**. It takes the new version, combines it with any changes you kept, checks it, installs any packages it needs, and restarts, going back by itself if the new version does not start.

From a terminal:

```bash
git pull
qubic restart    # installs any packages the new version needs, then restarts
```

### macOS notes

- If the project arrived through a chat app or a download, macOS may refuse to run the scripts (`operation not permitted`). Check the files, then run `xattr -d com.apple.quarantine bin/*`.
- Do not copy `node_modules` between machines. If `node-pty` fails to load after `npm install`, build it with `cd node_modules/node-pty && npx node-gyp rebuild`.
- Some `node-pty` releases install their prebuilt `spawn-helper` without permission to run, and then every terminal fails. Qubic fixes this itself after `npm install` and each time it starts. If it cannot, `~/.qubic/server.log` says so and gives the `chmod +x` command to run.
- Do not run Qubic from the Trash or move its folder while it is running.

### Windows (WSL 2, beta)

Qubic runs inside WSL 2, the Linux that comes with Windows 10 (version 2004 or later) and Windows 11, and opens in your normal Windows browser. Everything happens inside Linux: Claude Code, Node.js, tmux and your projects.

> **Beta.** Windows support is new. If something does not work, please [open an issue](https://github.com/vimal451/qubic/issues).

1. **Install WSL and Ubuntu.** In PowerShell, opened as administrator, run `wsl --install`, restart Windows, then open **Ubuntu** from the Start menu and choose a user name and password.
2. **Install the tools inside Ubuntu:**
   ```bash
   sudo apt update && sudo apt install -y git tmux build-essential python3 curl
   ```
3. **Install Node.js 20 or newer inside Ubuntu.** The simplest way is [nvm](https://github.com/nvm-sh/nvm#installing-and-updating): run its install command, open a new Ubuntu window, then `nvm install 22`. Ubuntu's own `nodejs` package is too old on most versions.
4. **Install Claude Code inside Ubuntu** and sign in:
   ```bash
   curl -fsSL https://claude.ai/install.sh | bash
   claude
   ```
   A Claude Code or Node.js installed on Windows is not used: Linux needs its own.
5. **Get Qubic and start it**, in your Linux home folder:
   ```bash
   cd ~ && git clone https://github.com/vimal451/qubic.git && cd qubic
   npm install
   bin/qubic.sh
   ```
   Qubic opens in its own window (Chrome if you have it, otherwise Edge) and adds **Qubic** to the Windows Start menu.

From then on, start Qubic from the **Start menu**. The shortcut runs Qubic without a terminal window and keeps WSL running while Qubic is. If you start it from an Ubuntu terminal instead, Windows may stop WSL soon after you close the last Ubuntu window, and with it Qubic and your sessions.

- **Keep projects in your Linux home folder** (`~/…`), not on the Windows drive (`/mnt/c/…`). Folders on the Windows drive work, but they are slow under WSL and tools that watch files can miss changes; Qubic shows a hint when you choose one. Windows apps still reach your Linux files through `\\wsl.localhost\Ubuntu\home\<you>` in File Explorer.
- `bin/qubic.sh` checks the setup first and tells you if Claude Code or Node.js is only installed on Windows, or if your Ubuntu runs on WSL 1 (`wsl --set-version Ubuntu 2` moves it to WSL 2).
- The `qubic` command works as on Linux: link it into `~/.local/bin`.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `QUBIC_PORT` | `7777` | Port the server listens on. |
| `QUBIC_HOME` | `~/.qubic` | Directory for session metadata, flows, code indexes, usage snapshots, uploads and the server log. |
| `QUBIC_SOCKET` | `qubic` | tmux socket name. Change it only for a second copy; `QUBIC_HOME` must then point somewhere other than `~/.qubic`. |

Example: `QUBIC_PORT=8080 bin/qubic.sh`

### Custom status line

Sessions started by Qubic use `bin/dash-statusline.sh`, which records the status data the dashboard needs and then passes it unchanged to `~/.claude/hooks/usage-statusline.sh` if that file exists, so an existing status line looks the same. If your status line script lives elsewhere, update the `ORIG` path in `bin/dash-statusline.sh`.

### Restarting the server

Front-end changes only need a browser refresh (Ctrl+Shift+R, or Cmd+Shift+R on macOS). Server changes need a restart. Claude Code sessions keep running in tmux while the server restarts.

```bash
qubic restart
```

## How it works

- Each session is a `claude` process inside **tmux**, on a private socket (`tmux -L qubic`), so sessions survive closing the window or restarting the server.
- The server (Node.js and Express) bridges the browser to tmux over a WebSocket (`node-pty` and xterm.js) and reads Claude Code's conversation transcripts to build the chat view.
- Context, model, cost and usage limits come from Claude Code's status line data. Your global Claude Code settings are never modified; Qubic passes its own settings to the sessions it starts.
- The front end is plain HTML, CSS and JavaScript with no framework and no build step.
- The code index is Qubic's own, dependency-free map based on names and imports. It is saved under `~/.qubic/index/`, never inside your project.
- Attachments are stored under `~/.qubic/uploads/` (images, PDF and text files up to 15 MB) and are removed after seven days.

## Security and privacy

- The server listens on **127.0.0.1 only** and rejects requests with an unexpected `Host` or `Origin` header, so other machines and other websites cannot reach it.
- There is **no authentication**. Anyone with access to your machine's local port can control your sessions. Do not expose the port or run Qubic on a shared server.
- **Send to another chat** only sends when you click. A reply comes back as a card and is not fed to the asking Claude by itself.
- **Lab** chats start in plan mode, cannot switch to bypass mode, and are denied `git push`. A preview or check runs the idea's code as you, separated by settings and folders, not by an operating-system sandbox. Installed **mods** run only after you approve their exact files, and a mod's server part runs with your permissions. Lab pushes only when you click **Push**, never with force, after a secret scan.
- Flow **Shell** blocks run the command you type, as you, on this machine. That is the same power as the Terminal tab, but it is why the first run of a flow asks for confirmation.
- Adopting an external session first checks that a new session can start in that folder, then stops that process with a normal `SIGTERM` and restarts it under Qubic using `--resume`. Qubic never force-kills a process.
- Voice dictation, if used, relies on your browser's speech recognition service. In Chrome, audio is processed by Google's servers. It is off until you click the microphone.

## Working on Qubic

Run `npm run check` after a change. How to run a safe second copy and what the check covers: [docs/DEVELOPING.md](docs/DEVELOPING.md). Writing mods: [docs/MODS.md](docs/MODS.md).

## Project structure

```
bin/qubic                 start [--safe] | stop | restart | status | rescue
bin/qubic.sh              Starts the server and opens the app window (on Windows: in the Windows browser, plus a Start-menu shortcut)
bin/qubic-index.js        Code index command line, used by Claude
bin/qubic-deps.mjs        Checks installed packages against package-lock.json and installs what differs
bin/dash-statusline.sh    Status line wrapper that records data for the dashboard
server/index.js           HTTP API, WebSocket terminal bridge, tmux and transcript handling
server/flows.js           Flow engine: stores flows and runs their blocks
server/indexer.js         Builds and queries the code index
server/relay.js           Messages between chats
server/lab.js             Lab: copies of Qubic, their chats, previews and checks
server/version.js         Your version, switching, updates and the guard
server/mods.js            Mods: loading, approval, safe mode
server/share.js           Recipes, secret scan, push and pull requests
public/                   Front end: index.html, style.css, prefs.js, app.js, features.js, flows.js, indexview.js, lab.js, mods.js
tools/                    npm run check: sandbox (mock backend), headless browser helper, checks
```

## Troubleshooting

| Symptom | Resolution |
|---|---|
| The window shows a network error, or a blank page | The server is not running. `bin/qubic.sh` explains why instead of opening an empty window, and prints the end of `~/.qubic/server.log`. Common causes: dependencies not installed (run `npm install`), tmux not installed, or port 7777 already in use (start with `QUBIC_PORT=8080 bin/qubic.sh`). |
| Adopt reports that a new session could not start | Your original session was left running. If the message mentions permissions, stop Qubic, run `tmux -L qubic kill-server` (this ends running Qubic sessions; resume them from Recent) and start Qubic again. |
| An error mentions `tmux` when starting or adopting a session | tmux is not installed. Install it (see Requirements), then start Qubic again. |
| `npm install` fails building `node-pty` | Install a C/C++ toolchain and Python, then retry. |
| The Terminal tab stays empty, and the server log shows `posix_spawnp failed` (macOS) | `node-pty`'s `spawn-helper` cannot run. Qubic makes it runnable after `npm install` and when it starts; restart Qubic (`qubic restart`). If the log says it could not, run the `chmod +x` command it prints. |
| Lab says it is not available | Lab needs a git clone of Qubic (see Getting started) and does not run in a second copy. The dialog gives the reason. |
| Qubic does not open after you switched versions | Run `qubic rescue`: it goes back to stock Qubic without mods. Your data is backed up before every switch. |
| Terminals are running but no sessions appear | They are listed under *Running elsewhere*. Select **Adopt** to manage one in Qubic. |
| Usage limits show `—` | They appear after a Qubic session reports its first status update, and only on plans where Claude Code reports rate limits. |
| A change does not show up | Hard-refresh with Ctrl+Shift+R. Server changes require a restart. |
| Windows: the window says the page cannot be reached, although Qubic started | Windows did not pass `localhost` through to WSL. In PowerShell run `wsl --shutdown`, then start Qubic again from the Start menu. If it keeps happening, turn on mirrored networking: put `networkingMode=mirrored` under `[wsl2]` in `%UserProfile%\.wslconfig`. |
| Windows: `bin/qubic.sh` says the claude or Node.js it found is the Windows one | Install it inside Ubuntu too (see [Windows (WSL 2, beta)](#windows-wsl-2-beta)). Linux cannot use the Windows copy. |
| Something else is wrong | Check the server log at `~/.qubic/server.log`. |

## Contributing

Using Qubic? I'd like to hear how it's going, even in one line: say hello in [Discussions](https://github.com/vimal451/qubic/discussions).

Issues and pull requests are welcome. Please open an issue to discuss larger changes before starting work.

## License

Qubic is open source under the [MIT License](LICENSE): you may use, copy, change and share it, including commercially, as long as the copyright notice is kept.

Current version: 0.2.0
