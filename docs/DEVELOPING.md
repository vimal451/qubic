# Developing Qubic

Plain JavaScript, no build step. Edit a file, then refresh the browser (front end) or restart the server.

## Layout

| Path | What it is |
|---|---|
| `server/` | Node + Express. `index.js` starts everything; `flows.js`, `relay.js`, `indexer.js`, `groups.js` (groups and teams) are features. `firstmessage.js` sends a session its first message once Claude is ready (Lab and Teams). `suggest.js` reads Claude Code's faded suggested next message from a styled screen capture; if Claude Code changes how it draws that, adjust it and its cases in `tools/check.mjs`. |
| `public/` | Classic browser scripts sharing one global scope, loaded in this order: `prefs.js`, `app.js`, `features.js`, `workstyle.js` (the Random wording style for "While Claude works"), `flows.js`, `indexview.js`, `groups.js`, `accounts.js`. Styles in `style.css`. |
| `server/background.js` | Which conversation a terminal shows. `/resume` on one that runs in the background connects the terminal to it; `convoOf()` in `index.js` follows Claude's own records to the right log (chat, times, Fork, Resume). Switching inside Claude's agents list is not recorded, so it is not followed. |
| `server/progress.js` | Task progress: reads Claude's own task list (TaskCreate / TaskUpdate, or the older TodoWrite) from the conversation log and reports `{ done, total, current, items }` per session as `progress` in `/api/state`. Pure functions; the checks feed it fake lines. The page shows it with `meterOf` in `app.js` (Settings → Show task progress) and the Flow's progress strip and per-agent checklist (`progRows`, `agentLists`, `drawProg` in `flows.js`; each session's `progress.items` carries up to 40 tasks). |
| `server/accounts.js` | Claude accounts: `$QUBIC_HOME/accounts/<name>/` is a `CLAUDE_CONFIG_DIR` per extra login (its `projects`, settings, skills… are links to `~/.claude`'s, the login itself is not); registry `accounts.json`, current account `accounts-current.json`; routes under `/api/claude-accounts`. A session's `env` is kept in its record and applied again on resume; `startSession` gives new (non-Lab) sessions `defaultEnvFn()`. Sign-in runs `claude auth login` in the account's folder; a second login for the same person is signed out (`twinOf`). Not an experiment: the page hides everything except Settings → AI accounts until there are two accounts (`body.accounts-multi`, set in `public/accounts.js` `load()`); Gemini is labelled early access in the add form. `server/agents.js` holds what differs for Gemini (start command through `sh` so its key file is loaded, approval and ready screen texts, handoff message); a Gemini account's entry in `accounts.json` has `kind: 'gemini'`, its folder is `GEMINI_CLI_HOME` and its key is in `<folder>/env` (mode 600). A session on it has `agent: 'gemini'` in its record; `startSession` starts `gemini` instead of `claude`, `deriveStatus` uses `geminiPrompt`, `firstmessage.js` uses `geminiReady`, and a switch between tools types a handoff (`handoffOf()` in `server/index.js`) as the first message. Plan usage per account: `buildState` records each chat's `rate_limits` under its account (`noteLimits`, kept in `$QUBIC_HOME/limits-by-account.json`) and sends `limitsBy` in the state; `renderLimits()` lets `accountLimits()` draw the box when AI accounts is on. Browser side: `public/accounts.js` (hides Claude-only controls with `body[data-agent=gemini]`). |
| `bin/` | Launchers, the status line wrapper and the code index command line. |
| `tools/` | `mock.mjs`, `chrome.mjs`, `check.mjs`, `check-use.mjs`, `check-lab.mjs`. |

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
   Then `tools/check-use.mjs`, on its own sandbox: slips and Claude's own panels and questions (`/status`, "Switch model?", a second click on the rename pencil, asking before notes are deleted, Flow progress).
4. **Lab:** on a throwaway git clone of this folder inside the sandbox: a new idea's copy and branch, the chat's start options and environment, the idea waiting for the trust question and arriving once, reopening, both kinds of preview, the check runner, deleting (with and without commits or uncommitted files), and the dialog at all five sizes.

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

## Groups and teams

`server/groups.js` and `public/groups.js`. Groups are in `$QUBIC_HOME/groups.json` (`{ id, name, color, open, tell, members: [session ids], team }`); a session is in at most one group, and a plain group with fewer than two sessions is removed. Every group has notes at `$QUBIC_HOME/groups/<group id>/notes.md` with a "Shared rules" section: a member starts with a settings file that lists that folder under `permissions.additionalDirectories` and allows editing it (not `--add-dir`: Claude asks about an `--add-dir` folder at every start), and a short brief pointing at it (`groups.launch()`), and with `tell` running members are sent the same as a message once idle (`server/firstmessage.js`, which waits on the status the card shows and for Claude's input box; the divider above it may carry the git branch). `/api/state` lists grouped sessions after the others, in group order, gives each session `group: { id, role, short }`, and includes `groups`. On the page a group is one `.gcard`; when open, `placeDrawers()` puts a `.gdrawer` (a CSS subgrid across the row, so its cards keep the page's columns) right after the last card of that card's row, and `toggleOpen()` slides it (the 2-second redraw waits meanwhile, `groupsBusy()`). Group colours are deliberately soft (`GROUP_COLORS`); drag and drop uses the HTML5 drag events on `#active`. Which groups show their tabs in the dock is kept in the browser (`localStorage 'qubic.dockGroups'`); viewing one group alone is `sessionStorage 'qubic.groupAlone'` (`groupAlone()` replaces the home screen's content).

Teams is experimental: `$QUBIC_HOME/experiments.json` (`{ teams: false }` by default; `GET`/`PUT /api/experiments`, also in `/api/state` as `experiments`) switches it. Off, `POST /api/teams` and `/api/groups/:id/team` answer 403, team flows are not found (so they cannot run), `team.run` in the state is null, and the page hides New → Team (`body.teams-on`), Make it a team and Flow; turning it off stops running team flows (`groups.teamsOff()`). Existing teams still launch with their roles. To make Teams permanent, remove the `teams` experiment and these checks (`teamsOn`).

A team is a group with `team: { goal, briefs, custom, roles: { sessionId: role } }` (`custom` holds custom roles, ids `x-…`, each with a name, `edits: 'all'|'none'` and a job); its per-role Claude settings are next to the notes. A role session's metadata has `team: { team: <group id>, role }`; `startSession` asks `groups.launch()` for its brief (`--append-system-prompt`), `--permission-mode default` and settings, also on resume. Report-only roles get one `permissions.deny` rule, `Edit(/<project>/**)`, which covers every editing tool (skipped when the notes would be inside it). Making a team from a running group sends each role its brief as a message (`server/firstmessage.js`); the launch settings apply from the next start. `team.modes` holds each role's permission mode (`default`, `acceptEdits` or `plan`; the Developer defaults to `acceptEdits`; never a skip-permissions mode). A team needs two roles. Checks: `tools/check-groups.mjs`.

Hand-offs: `server/teams.js` builds each team's flow, `ft-<group id>` in `flows.json` (`buildFlow()`: a Prompt block per role and a Check in `signal` mode after each, repeat links back to the Developer capped at 25), rebuilt when the roles change unless it is running. A Prompt block's turn ends when the screen is quiet and the transcript's last assistant message has `stop_reason: "end_turn"` (`turnEnded()`; a minute of quiet also counts). ▶ on a block after one that already ran gives it that block's output; after a Prompt, the session's latest reply. A new team starts its first role alone, so in a folder Claude has not trusted yet the question comes once; the others start once it is ready. With `auto` and `onTurn` (an option, off by default) the other roles start only when their turn comes instead: before a team Prompt block, `flows.js` calls the `session` hook, and `groups.ensureRole()` returns the role's session, reopening it (`resumeSession`) or starting it (`startRole`) and waiting until it is ready (`whenReady()` in `firstmessage.js`). With `team.rest` (only with `onTurn`) it first closes the team's other role sessions. The hook also reopens a closed role in an ordinary team. The roles in order are `team.order` (older teams: their sessions' roles); the flow is rebuilt when the order or pipeline changes, not when a session starts.

Designed teams: `POST /api/teams/design { goal, max }` runs the **Team Architect**, `claude -p` with `--json-schema`, `--tools ""` and `--no-session-persistence` in the groups folder, and `normalizeDesign()` makes the answer safe (ids `x-…`, the first role the only lead, back links only to earlier non-check roles, at most 2). `POST /api/teams` with `pipeline: [{ role, kind: 'lead'|'make'|'check', back }]`, `review` and `reviewBack` stores them on the team, and `buildFlow()` uses `buildPipeline()`: a column per step, and for each back role of a check a *fix* Prompt block whose DONE goes back to that check (a repeat link). A check's options are `PASS`, `FIX_<ROLE>` per back role (`fixWords()`) and `BLOCKED`; the final review's first is `ACCEPT`. Problems are `FIX <id> | for: …` lines, tracked like bugs. `server/flows.js` calls the team hooks (`onFinish`, `onStart`, `onPause`, `onStop`, `onEnd`, `brake`): a Signal check reads the reply's last `SIGNAL: WORD` and picks output `c<i>`; `{{handoff}}` in a message is the previous reply's `SUMMARY:` and `BUG`/`ISSUE`/`CHANGE`/`FIX` lines; a repeat link hands on the output that sent it back. Brakes are checked before a team flow starts a Prompt block (`f.run.pauseReq`, `f.run.brake` for a bug reported `brakes.sameBug` times, `brakes.usage` against the newest 5-hour usage); the run is then held (`f.run.paused`) and `/resume` carries on there with the repeat counts kept. `teams.js` writes the notes' Status, Bugs and changes and History (`setSection()`), keeps each role block's turns in `node.hist`, and gives `/api/state` `team.run: { state, text, open, flow }` for the card. Checks: `tools/check-teamflow.mjs` (the real engine with scripted role replies).

Edit team: `GET /api/groups/:id/lineup` describes any team as a designed one (a software team through `standardPipeline()`: PM leads, Developer makes, the rest check and send fixes to the Developer, PM reviews), with who plays each role and the members without one. `POST /api/groups/:id/team/edit { goal, rows: [{ role, name, kind, back, edits, job, mode, session }], review, reviewBack }` saves it as a designed team: built-in roles keep their ids with `team.names` / `team.briefs` overrides (`roleOf()` applies a name everywhere), custom ones are rewritten; `session: 'new'` starts one; changed sessions are told their new part. `teamFlow()` keys on the role names too and moves each node's `hist` across by `role:kind`. If the team's run is active it sets `team.rewire` and `makeTeams({ afterRun })` rebuilds when the run stops or ends. Renaming a role's card (`PATCH /api/sessions/:id`) calls `groups.renamed()`, which renames the role. A changed goal (Edit team, Make it a team) is written to the notes' Goal section by `syncGoal()` (its `## ` headings become `###`). `PUT /api/groups/:id/notes` takes up to 1 MB like flows and chat messages (`SEND_PATH`); every other API body is limited to 10 KB. On the page, `roleList()` is the shared row editor of New → Team and Edit team, and `joinGroup()` opens Edit team when a session joins a team. New → Team starts with an empty designed list; the standard software roles are a link.

## Lab

`server/lab.js` and `public/lab.js`. Each idea is a git worktree in `$QUBIC_HOME/build/<slug>` on the branch `mine/<slug>`, with `node_modules` linked to this copy's and excluded in `.git/info/exclude`. Records are in `$QUBIC_HOME/lab/builds.json`, the notebook in `$QUBIC_HOME/lab/notebook/`.

| Part | How it is kept apart |
|---|---|
| Chat | A normal Qubic session marked `lab`, started with `--permission-mode plan`, its own settings (bypass mode disabled, `git push` denied) and a briefing. `TMUX` is removed and `TMUX_TMPDIR` points at a private folder, so tmux commands Claude runs reach neither Qubic's sessions nor yours. `QUBIC_HOME`, `QUBIC_SOCKET` and `QUBIC_PORT` point at throwaway values; `QUBIC_SNAP_DIR` keeps the status line working. Resuming applies all of this again. |
| Idea | Typed into the chat only when Claude shows its own empty input box and has been quiet, so never into the trust question. Waits up to 10 minutes. |
| Preview, sample data | This copy's `tools/mock.mjs --root <idea> --port <779x>`. |
| Preview, real Claude | The idea's server with its own data folder, socket and tmux folder (`/tmp/qubic-lab-<uid>-<hash>/p`; tmux socket paths must stay short). |
| Check | The idea's `npm run check` with a minimal environment, one at a time. |
| Delete | Only folders inside `$QUBIC_HOME/build/`. Refused while files are uncommitted unless the caller states how many will be lost. |

Previews survive a restart of Qubic and are picked up again if the process is still the one Lab started (checked through `/proc` or `/bin/ps`, never a `ps` from `PATH`).

### Your version, updates and the guard (`server/version.js`)

| Part | How it works |
|---|---|
| Stock | The branch Qubic was installed on (usually `main`), recorded in `$QUBIC_HOME/lab/version.json`. |
| Your version | The branch `my-qubic`. **Keep it** merges an idea's branch into it in a scratch worktree, runs `tools/check.mjs --quick` there, and only then moves the branch. A conflict or a failed check changes nothing. |
| Switching | `$QUBIC_HOME/guard/qubic-guard`, written by Qubic but outside its code, so a broken version cannot remove it. It saves the data files to `guard/backups/` (last 10), stops the server, checks out the version (detached), starts it and waits 30 seconds for it to answer. If it does not, it checks out the previous version, puts the data back and starts that. Refused while Qubic's folder has uncommitted changes. |
| Rescue | `qubic rescue` (or `guard/qubic-rescue`): stops the server, puts uncommitted changes in a stash, checks out stock and starts it without mods. |
| Updates | **Look for updates** fetches the remote that stock follows. **Update** moves stock forward (fast-forward only), merges it into `my-qubic` with the same check, and restarts on what you were running. All or nothing. |
| Packages | `bin/qubic-deps.mjs` compares `node_modules` with `package-lock.json` (offline) and, with `--install`, runs `npm install --no-save`. The guard runs it after every checkout (switch, restart, rescue) and goes back if it fails; the update check installs changed packages on a copy; `qubic start` runs it too. It never installs into a linked `node_modules` (Lab ideas and test copies link to the real one). `allowScripts` in `package.json` lets `node-pty` build, which newer npm otherwise skips. |
| Data | `$QUBIC_HOME/data-format.json` holds the data format (`DATA_FORMAT` in `server/index.js`). Raise it when a change would confuse an older Qubic. An older Qubic leaves a newer marker alone and Lab warns, pointing to the backups. |

### Mods (`server/mods.js`, `public/mods.js`)

See [MODS.md](MODS.md). Installed mods are approved by a hash of all their files, stored in `$QUBIC_HOME/mods.json`. `QUBIC_SAFE` turns them all off.

### Sharing (`server/share.js`)

| Part | How it works |
|---|---|
| Recipe | `$QUBIC_HOME/share/<idea>-<time>/`: `recipe.md` (the idea, the commits), `changes.patch` for reference, and screenshots taken in the sandbox. **Start from a recipe…** copies one into the notebook folder and starts an idea that rebuilds it. |
| Push | Only from **Push**, after **I have read the changes** is ticked and any secret-scan findings are confirmed. Never forced. Remotes and forks are added only from the dialog. Push rights are tested with `git push --dry-run`. |
| Secret scan | Added lines of the diff: private keys, common token formats, passwords in code, `.env`-style files, and paths to a home folder. |
| Pull request | Opens GitHub's compare page with the title; the description is copied to the clipboard. |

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
