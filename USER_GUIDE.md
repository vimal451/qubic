# Qubic User Guide

What everything on screen means and how to use it.

> The animations in this guide use sample data (made-up sessions and projects), not real work.


## 1. The home screen

- **Top dock** — one tab per running session, showing its buddy and name; the line under it shows how full its context is (hover for the exact %). Click to jump straight in.
- **Cards** — one per running session (the main area).
- **Recent** — sessions you closed. Resume them any time. It lists the latest 10; **Show more** adds 10 more.
- **Running elsewhere** — Claude sessions started in other terminals. Adopt them to manage them here.
- **Bottom right** — your Claude plan's session and weekly usage limits.
- **Top right** — **New** starts a session, the flask opens **Lab** (change Qubic itself), the gear opens **Settings**.

<img src="docs/animations/01-dashboard.gif" alt="The dashboard: one card per session, the dock along the top, usage limits at the bottom right" width="760">


## 2. Reading a session card

| Part | Meaning |
|---|---|
| Buddy + name + folder | The session and where it runs. |
| State text (right of the title) | `working` = busy, `needs you` = waiting on you. Blank = idle. |
| **Context %** and meter | How much of Claude's context window is used. |
| Clock row | **Active time** in this conversation, and active time **today**. Gaps longer than 10 minutes are not counted. |
| Footer | Git branch, model (and effort), and the session's cost in USD. |
| Hover buttons | ✎ rename, **i** project info, × close. |
| ⚠ line (only when two sessions share a file) | Another open session is on the same file, and at least one of them has changed it in the last 20 minutes, for example *auth.js is also open in unit-tests*. Click it to open the other session. Inside a session, the same warning sits under the header and lists each file. Qubic only warns; nothing is paused, so you choose which session carries on. Two sessions that only read a file are not flagged, and separate git worktrees count as different files. A group's or team's own shared notes are never counted: every member writes in them on purpose. |
| Yellow box (only when Claude is waiting) | The question Claude is asking, with **Accept** and **Decline** (Esc) buttons so you can answer without opening the session. **Accept** confirms the highlighted option, except when a *No* option is highlighted and there is a *Yes*: then it answers *Yes* (Claude's *trust this folder* question starts on *No, exit*). ↑ ↓ move the highlight; for anything else, open the card. |

## 3. The Ice buddy symbols

### Buddies — session state

Each session has its own buddy, a little ice cube with a face. Its look tells you what the session is doing. Click the buddy at the top left of a session to pick its colour from 8 (Frost blue, Coral, Pink, Aqua, Peach, Mint, Lilac, Snow), or **Auto** to go back to the default. The choice is remembered.

| Buddy | Means |
|---|---|
| Smiling, gently floating | **Idle.** Claude has finished and is waiting for your next message. |
| Focused, with speed lines, bobbing fast | **Working.** Claude is running a prompt or tools. |
| Wide-eyed, with a yellow glow and **!** | **Needs you.** Claude is asking for permission or an answer. |
| Grey, eyes closed, with "z" | **Asleep.** No update from that session for over 5 minutes. |

### Meters — context and usage

A small buddy slides along a row of dots from left to right as a value grows.

- On cards, the dock tabs and the session header the meter shows **context used**. With **Settings → Show task progress** on (the default), it shows Claude's own **task progress** instead ("3/7 tasks", with the bar at 43% and the task it is on now under it), for every chat that has a task list. A chat with no task list keeps showing context. The side panel's Context card always shows context.
- Task progress comes from the checklist Claude keeps while it works. Qubic only counts what is on that list (done out of all); it does not guess from other output, such as a test run. A finished list is cleared when you send the next request.
- Bottom right it shows your **Session** and **Weekly** usage limits.
- Dots it has passed are dim, remaining ones bright.
- At **80% and above** the remaining dots turn reddish and the buddy looks worried — you're close to full.
- On a card the buddy is grey while the session is not working.

### Other symbols

| Symbol | Means |
|---|---|
| A buddy with a trail of dots under the chat ("Claude is working…") | Claude is busy on this session. |
| The Frost blue buddy (logo and browser tab) | The Qubic logo. |
| Buddies sliding along the bottom | Decoration only. Hidden when a dialog is open. |
| Buddies on the empty screen ("The buddies are waiting.") | You have no sessions running. |

## 4. Working in a session

Click a card to zoom into it. **Back** (or **Alt+←**; on a Mac, **Option+←**) zooms back out.

<img src="docs/animations/02-chat.gif" alt="A session in the chat view with the side panel" width="760">

- **Chat tab** — the buttons under the message box show only an icon; point at one to see its label.
  - Type in the box at the bottom. **Enter** sends, **Shift+Enter** adds a new line.
  - Claude's replies appear as formatted text. Tool calls appear as one-line rows; click one to expand its output.
  - **Review before you accept:** when Claude asks to edit or create a file, the *Claude is waiting for you* card shows a diff of the exact change (file, line numbers, red/green lines, +/− counts) above Claude's options, so you can check it before anything is written. Click an option (for example **Yes** or **Yes, allow all edits during this session**), or move the highlight with ↑ ↓ and choose **Confirm** (Enter); **Decline** (Esc) says no. For a shell command it shows the full command. The home card shows a compact preview with the same buttons. *Terminal view* under the diff shows the raw terminal text. Qubic reads this from the permission dialog on the session's terminal screen (Claude Code only records a change in its transcript after you approve it), so it shows what the terminal shows, and falls back to the raw terminal text if a dialog looks different. The **Changes** tab shows changes that have already been applied.

    <img src="docs/animations/06-review-before-approve.gif" alt="Reviewing a proposed edit before approving it" width="760">

  - **Compact conversation:** the *Context* card in the side panel has a **Compact conversation** button, and every home card has a small compact icon next to the context percentage. It runs Claude Code's `/compact`, which summarizes the conversation to free up context. You are asked to confirm first and can add an optional *focus* (for example "keep the login fix work"). Some earlier detail is lost, and Claude Code also compacts automatically when the window is nearly full. The button is disabled while Claude is working or waiting, and is highlighted once a session is above 70% context. In **Settings** you can show the card button *Always* or only *Above 70%*.
  - **Slash command output:** commands that print a result, such as `/context`, show it in a terminal-style box. Commands that open a panel in Claude, such as `/status`, `/usage` or `/config`, show it in a card, *Claude opened a panel*, with **Close (Esc)** and arrow buttons. The next message you send closes the panel first.
  - **Conversations in the background:** if you type `/resume` and pick one that Claude runs in the background, the chat shows that conversation, like the terminal. If you then switch to another one inside Claude's own agents list, the chat cannot tell: use the **Terminal** tab, or `/resume` in a new session.
  - **Model and effort:** pick *Default*, *Opus*, *Sonnet*, *Fable* or *Haiku* and an effort from *Low* to *Max*, then **Apply**. It changes this session only; your saved default is not touched. Claude must be idle. In a conversation that has started, the new model reads it again once, so the next reply is slower and uses more of your limit.

    <img src="docs/animations/12-model-picker.gif" alt="The model and effort picker" width="760">

  - **Send to another chat** (the arrow beside **Send**, or *Send to chat…* on a message): pick a running chat. *Ask & bring back reply* waits for its answer and shows it here as a card; *Hand off* sends it and tells you when that chat finishes. You can attach this chat's last reply or ask for a short answer. A busy chat receives it when free; a chat waiting for your answer can't be picked. Waiting stops after 20 minutes.

    <img src="docs/animations/14-send-to-chat.gif" alt="Sending a message to another chat" width="760">

  - **Mode pill** (bottom left of the chat box): shows the session's permission mode — *Manual*, *Auto-accept edits*, *Plan mode*, *Auto mode* (or *Bypass permissions* if you started it that way). Click it to pick another, or press **Shift+Tab** in the chat box to cycle, like in the terminal. Qubic reads the mode from the session's footer line, and switching presses Shift+Tab for you until the mode you picked shows up. A mode that Claude Code hasn't enabled for that session can't be reached, and Qubic tells you. It is disabled while Claude is waiting on a question. **On the home cards** the mode tag (for example `auto mode` or `manual`) is a button too: click it to open the same menu and change the session's mode without opening the session. It is disabled while Claude is waiting on a question.

    <img src="docs/animations/04-mode-menu.gif" alt="The permission mode menu" width="760">

  - **Background work:** Claude Code can leave shells (a test suite started in the background, for example), monitors and agents running while it sits at the prompt. Qubic reads this from the terminal's footer line (for example `2 shells, 1 monitor`). While anything is running, the card and chat header say **background** instead of idle, the ghost keeps its working look, and the *finished* sound and pop-up wait until it is really over. In the chat a **Running in the background** panel shows the **live output** of the running shells (the last lines, refreshed every few seconds), the agents that are active, and the latest step of an agent. **Hide** collapses it. The panel reads the output files Claude Code keeps under `/tmp`, so it shows what the terminal would show. Background work isn't stopped by **Interrupt** or Ctrl+C; use the Terminal tab or ask Claude to stop it. The footer's `← 2 agents` is always there and doesn't mean work is running.
  - **Token saver pill** (next to the mode pill): asks Claude to keep its replies short, so they are quicker to read and use fewer tokens. Choose **Off**, **Lite** (no filler or recaps, full sentences), **Full** (terse, fragments and short words) or **Ultra** (shortest, with abbreviations and arrows). Qubic sends Claude a short instruction message (shown in the chat as a small *Token saver: …* note), and the setting stays in effect for that session until you change it. Code, commands, file paths and error messages stay exact, and warnings are still written out in full. It only shortens **replies**: Claude's reasoning, tool output and the files it reads are not shortened, so the saving on your usage limits is smaller than the saving in reply length. In one test question the reply was about 30% shorter on Lite, 50% on Full and 57% on Ultra; results vary by question. It can only be changed while Claude is idle. If Claude seems to have forgotten it (for example after a compact), pick the level again to re-send it.
  - **Attach** an image or file: paste a screenshot, drop a file on the chat box, or click the paperclip. Images, PDF and text files up to 15 MB are supported. They are sent to Claude as `@file` references.
  - Type **`/`** to complete slash commands (built-in ones, your own commands and skills) and **`@`** to complete file names from the project. Use ↑ ↓, then Tab or Enter.

    <img src="docs/animations/03-autocomplete.gif" alt="Slash command autocomplete" width="760">
  - **Suggested next message:** after a turn, Claude Code sometimes offers a faded suggestion for what to say next in its own input box. Qubic shows it as a small dashed chip above the message box (*Suggested … Tab*). Click it, or press **Tab** while the box is empty, to put the text in the box; you can edit it before you send. The **×** hides it. Nothing is sent for you. It only appears while Claude is idle and the box is empty, and only if Claude Code is offering one.

  - **Select to copy:** select text in the chat with the mouse (drag, or double-click a word) and it is copied when you let go, as in a terminal. The message box is not affected. Turn it off in **Settings → Select to copy**.
  - Hover a message for actions: **Copy**; **Edit** (puts your message back in the chat box so you can change it, then **Enter** sends it as a *new* message — Claude Code can't change a message it has already received, so the original stays in the conversation; if the box already has text you are asked before it is replaced); **Retry** (sends your message again unchanged); **Fork** (continues a copy of the whole conversation in a new session — the terminal's `--fork-session`).
  - Code blocks have a language label, light syntax colouring and a **Copy** button; tables render as tables.
  - **Interrupt** (button, or **Ctrl+C**) stops Claude mid-task — it sends Esc, like in the terminal. Ctrl+C only interrupts while Claude is working and nothing is selected, so copying selected text still works. In the Terminal tab Ctrl+C goes to the terminal as usual.
  - **Voice:** click the microphone to dictate into the chat box; click it again to stop. Or **hold the Space bar** to talk and release it to stop. If there is already text in the box, what you say goes after it. A quick tap types a space as usual (in an empty box it does nothing). It can be switched off in Settings (*Hold Space to talk*). Turn on *Voice: send when I stop talking* in Settings to send automatically. Turn on *Read replies aloud* to hear Claude's new replies (code blocks are skipped). Dictation uses the browser's speech recognition — in Chrome the audio is processed by Google's speech service, so it needs an internet connection and microphone permission. The mic button is hidden if the browser doesn't support it.
  - Any other question from Claude appears in the same **Claude is waiting for you** card, with its options, **Confirm**, **Decline** and **Open terminal**.
- **Changes tab** — every file changed since the last commit (the count shows on the tab). Pick a file on the left to see a coloured diff with line numbers. It refreshes every few seconds. Only available when the folder is a git repository.

  <img src="docs/animations/05-changes-list.gif" alt="The Changes tab with a coloured diff" width="760">

- **Index tab and Code index button** — see *Code index* below.
- **Terminal tab** — the real terminal for that session, for anything the chat view can't do. If its connection drops (for example while the computer sleeps), it reconnects to the same session by itself.
- **Side panel** (wide windows) — context, time (conversation / today / whole project), model, branch, cost, conversation stats, most-used tools and the files Claude touched most.
- **i button** — project info drawer: language and scripts, README title, git branch and status, recent commits, time totals and conversation stats.

  <img src="docs/animations/07-project-info.gif" alt="The project info drawer" width="760">

- **Rename** — click the pencil (on the card, in the session header, or in Recent). **Enter** saves, **Esc** cancels. The new name is only a display label.

## 4a. Code index

The code index is a map of a project's files, symbols and imports, so Claude can look things up instead of searching through files. It is saved under `~/.qubic/index/`, not in your project.

1. Click the **Code index** button under the message box and choose **Index project** (or open the **Index** tab).
2. When it finishes, Qubic sends the session a short message explaining how to use it, once Claude is idle. **Tell Claude** or **Remind** sends it again.
3. **Open map** shows the **Index** tab: each dot is a file and lines show what depends on what. Click a dot for details, drag to move, scroll to zoom, double-click to reset. Use the search box and filters to narrow it down.

The button shows when the index is *Out of date* (new commits); choose **Update index**. **Ask with the index** fills in ready-made questions. **Remove index** deletes the saved map only. Results are based on names and imports, so treat them as leads and confirm by reading the code.

<img src="docs/animations/13-code-index.gif" alt="Building the code index and viewing the map" width="760">

## 5. Sessions

| Action | How |
|---|---|
| Start | **New** → name and folder. |
| Close | × on a card. The session stops but moves to **Recent**. |
| Resume | **Resume** in Recent. Continues the same conversation. |
| Remove from Recent | × in the Recent row, then confirm. Its flow is deleted; the conversation transcript on disk is untouched. |
| Adopt | **Adopt** under *Running elsewhere*. Qubic stops that terminal's Claude and restarts the same conversation inside Qubic. Save your work first. It is disabled if another Claude is running in the same folder. Qubic first checks that it can start a session there; if it can't, your session is left running and the reason is shown. |

**New** asks for a name and a folder. **Browse…** opens a folder picker so you don't have to type the path. In the picker, the **folder-with-a-plus icon** (top right of the picker, tooltip *New folder*) makes a new folder inside the folder you are looking at: type a name, press Enter (or **Create**), and the picker opens it; then **Use this folder**. A name can't contain / or \ and can't already exist. The same picker is used for New → Team.

<img src="docs/animations/09-new-session.gif" alt="The New session dialog" width="760">

<img src="docs/animations/10-folder-picker.gif" alt="The folder picker" width="760">

## 5a. The Flow tab

Every session has a **Flow** tab next to Chat, Changes and Terminal. It is a canvas where you wire steps together for that session and run them. Use it for routines such as *when Claude finishes, run the tests, and if they fail alert me and ask Claude to fix them*. Each session has its own flow, saved with the session.

**Your chat becomes blocks.** Every message you send in Chat appears in the Flow tab as a **Message** block, showing your text and whether Claude is working on it or has finished. The latest 8 are kept (a block you have wired is never dropped). Link steps after a Message block and they start when Claude finishes replying to it.

**Progress strip.** Under the toolbar the Flow shows how far it is. For a **team**, the number is how many of its *required* steps are done: the roles the work always goes through. The optional fix-and-retry steps (they only run when a check sends work back) are not counted, so a team that passes first time reaches **100%**, and it shows *Finished* when the team has finished. For a plain flow it is the share of the tasks its sessions have done. The session that is working now has its own bar and the task it is on. Before any session has a task list, it counts the steps that have finished instead.

**Checklist per agent.** Under the strip, **Checklist** shows one card for each agent (each session in the flow), in the order of their blocks: its tasks with ✓ done, ● on now and ○ still to do, and `3/5`, plus *working* on the one running. An agent with no task list says so. Click **Checklist** to fold the cards away or bring them back; Qubic remembers your choice. The cards update by themselves as Claude ticks tasks off.

**Blocks**

| Block | What it does | It finishes when |
|---|---|---|
| **Message** | A message you sent in Chat. Added for you. | Claude finishes replying to it. The reply is its output. |
| **Prompt** | Sends a message to a session: this one by default, another one, or a new session started for the block. | Claude is back at the prompt. Its reply is kept as the output. |
| **Shell** | Runs a command in a folder (this session's folder by default), such as `npm test`. | The command exits. Exit code 0 means success. |
| **Check** | Looks at the previous block's output (contains, does not contain, or matches a pattern). | At once. Green = yes, red = no. |
| **Alert** | Shows a pop-up and plays the sound. | At once. |
| **Wait** | Pauses until you press **Continue**. | You continue. |

<img src="docs/animations/15-flow.gif" alt="A flow that runs tests and branches on the result" width="760">

**Building a flow**

1. Open the **Flow** tab and add blocks with the **+** buttons. Drag them where you like; drag the empty canvas to pan.
2. Drag from a block's right-hand dot to another block to link them. The **green** dot fires when the block succeeds, the **red** one when it fails. Click a link and press **Delete** (or its ✕) to remove it. Drag a link back to an earlier block and it becomes a dashed **repeat link** (↻): when its dot fires, the flow jumps back and runs from that block again, up to 3 times by default (click the link to change it, max 10). After the limit, the other links from the same dot run instead, so wire a "giving up" Alert there.
   **Decision block:** add one when *you* want to choose the path: the flow stops there and asks you. Give it a question and 2 to 4 options. Each option has its own coloured dot on the right, so link each one to the block that path should run. At run time, click an option on the block (or in the side panel) and only that path continues; the others show *Skipped*. The previous block's output carries on as `{{prev}}`.
3. Click a block to set it up in the panel on the right. In a Prompt message or an Alert text, `{{prev}}` is replaced by the previous block's output. In a Shell command, the previous output is in `$QUBIC_PREV`.

**Running it**

- **Run** starts every block that has nothing before it. **▶** on a block starts from that block. **Stop** ends the run and stops any command it started.
- Each block shows its state: not started, running, needs you, done, failed or skipped. Click a block to see its output in the side panel (a tall box you can scroll; it keeps your place while the flow refreshes, and follows the end if you are already there). **Open** (or double-clicking the block) goes to the chat of the session a block uses; on a team's flow every role's block and its Signal block have it. When a team stops and needs you, the side panel has a button to that role's chat.
- The first run asks for confirmation, because Shell blocks run real commands. A pulsing dot on the **Flow** tab shows a flow is running. An Alert block, a Wait block and the end of a run show a pop-up and play the sound even if you are on another tab or session.

**Changing a flow while it runs**

- You can add blocks, link them and edit any block that has not started yet. A new step linked after a block that is still running starts when that block ends.
- Blocks that are running or finished are locked until the run ends, and links into them stay. You can still add steps after them.

Flows are saved in `~/.qubic/flows.json` and are removed with the session when you delete it from **Recent**. A flow that is running when the server restarts is marked failed, because its commands stop with the server.

## 5b. Settings, notifications and themes

Click the gear (top right).

<img src="docs/animations/08-settings.gif" alt="The settings dialog" width="760">

**Appearance**

- **Theme** — Dark, Light or System.
- **Animations** — turn them off for a still, calm interface: no moving buddies, no zoom, no strip along the bottom. The page reloads when you change this.
- **While Claude works** — a ring around the message box, a text line above it, or **Random wording**: the same line, with a playful ice word ("Chilling…", "Defrosting ideas…") that changes every few seconds at random. With animations off, or reduced motion on your computer, it stays on one word. Background work always uses the plain text line, because it says what is running.

<img src="docs/animations/11-light-theme.gif" alt="The light theme" width="760">

**Sessions**

- **Default view** — where a session opens the first time (Chat or Terminal). After that it reopens on the tab you last used.
- **Previous chat shortcut** — change the keys that flip between your last two chats (default **Alt + 0**; on a Mac, **Option + 0**).
- **Lab reminders** — now and then, ask whether you would like to change something in Qubic (Sometimes / Off).
- **Select to copy** — text you select in the chat with the mouse is copied at once (on by default).
- **Compact button on cards** — show it on every card, or only above 70% context.
- **Show task progress** — on cards, tabs and the chat header, show how many of Claude's own tasks are done instead of the context window (on by default; chats with no task list keep showing context).

**Alerts**

- **Highlight the session** — mark the card and dock tab, and show a pop-up with an **Open** button (see below).
- **Desktop notifications** — the browser asks permission when you switch it on. You get an alert when a session **finishes** or **needs you**, but only if you are not already looking at that session. Clicking it jumps to the session.
- **Sound** — on/off, and a separate sound for each event, each with a **Test** button. *Work finished* is soft and rising (Chime, Soft bell, Success arpeggio or Ice clink). *Action required* is sharper and repeats (Alert, Two-tone siren, Triple knock or Melting drips), so you can tell them apart without looking.

**Voice** — *Hold Space to talk*, *Send when I stop talking* and *Read replies aloud* (see the chat section).

The window title shows `(n)` when *n* sessions are waiting for you.

**Which session was it?** When a session finishes or needs you and you aren't already looking at it:
- Its **card** gets a coloured ring (green for finished, yellow for needs you) and a badge — **✓ finished** or **needs you**. A *finished* mark stays until you open that session, click the badge to dismiss it, or Claude starts working on it again. A *needs you* mark stays as long as Claude is waiting.
- Its **dock tab** at the top gets a glowing dot in the same colour.
- A **pop-up** at the top right names the session ("login-form — finished") with an **Open** button. It goes away by itself after about 10 seconds (20 for *needs you*), when you click ×, or when you open the session. Up to four pop-ups are shown at once.

These marks and pop-ups can be turned off with *Highlight the session*.

A session counts as "finished" after it has worked for more than 8 seconds and then stays idle for 6 seconds, so brief pauses between tool calls don't trigger alerts.

## 5c. Lab: change Qubic itself

The flask button opens **Lab**. Qubic is a starting point: describe what you want different, and Claude builds it in a separate copy of Qubic while you keep using this one.

<img src="docs/animations/16-lab.gif" alt="Starting an idea in Lab: a copy of Qubic and a Claude chat to plan it with" width="760">

1. Type what you would like to change, in a sentence, and choose **Start** (or Ctrl/Cmd+Enter). The first words become the idea's name. Qubic makes a copy of itself (a git worktree in `~/.qubic/build/`, on the branch `mine/<name>`) and opens a Claude chat in it. The idea is listed under **Your ideas**; **Open chat** takes you back to its chat.
2. The first time, Claude asks whether to trust the new folder. Answer it in the chat or with **Accept** on the card; your idea is sent after that. The chat starts in plan mode: Claude asks questions and proposes a plan before changing anything.
3. **Try it** runs the copy on a port from 7790 to 7799 with made-up sessions. **Try with real Claude…** runs it with real sessions, after you confirm; its sessions list, data and tmux stay separate from this Qubic.
4. **Run check** runs the copy's `npm run check`. If the idea changed the check itself, Lab says so.
5. **Delete…** removes the copy and its chat. Uncommitted files need a second confirmation. A branch with commits is kept.

Now and then, when you open Qubic, a small card on the home screen asks a question such as *What would make Qubic feel more like yours?* Answer it to start an idea, or choose **Not now** or **Stop asking**. It appears at most once every two days; turn it off or on in **Settings → Lab reminders**.

The **Notebook** holds who you are, what you want and what you decided. Every Lab chat reads it and keeps it current.

Lab works only in a git clone of Qubic whose last commit includes safe second copies, and not in a second copy. New ideas start from the last commit.

**Keep what you like.** When an idea's chat has committed its work, **Keep it** adds it to *your version* of Qubic (the branch `my-qubic`). It is combined with your earlier ideas and checked first; if that fails, nothing changes. Under **Your Qubic**:

- **Use my version…** restarts Qubic on your version. Your sessions keep running. If it does not start within 30 seconds, Qubic goes back by itself and tells you why.
- **Back to stock…** returns to the Qubic you installed.
- **Look for updates** and **Update…** take new versions of Qubic and combine them with yours, checked first. If a new version needs other packages, they are installed before it starts (this needs the internet). If Qubic says its packages are out of date, run `npm install` in its folder, then `qubic restart`.
- **If Qubic will not open**: run `qubic rescue` in a terminal. It goes back to stock without mods. Your data is saved before every switch and can be put back from the same place.

**Mods** are small additions (a button, a style, an API route) in their own folder, `~/.qubic/mods/<name>`. They survive updates. An idea that only adds a mod offers **Install as mod** instead of **Keep it**. A mod runs only after you choose **Review and approve…**, and if its files change Qubic asks again. **Restart without mods** (or `qubic start --safe`) starts Qubic with none. How to write one: [docs/MODS.md](docs/MODS.md).

**Share** what you built from an idea's **Share…**:

- **Make a recipe** saves the idea, what changed and screenshots in a folder you can send. Someone else chooses **Start from a recipe…** and their Lab rebuilds it in their own Qubic.
- **Push** sends the branch to a repository you choose, after you have read the changes and the secret scan has run. If you cannot push to the original, add your fork. Then open the pull request page. Nothing is sent until you click **Push**.

## 5d. Groups and teams

### Groups

Like tab groups in a browser, a group keeps related sessions together and takes the space of one card.

- **Make a group:** drag a card onto another card, or use the group button on a card (the stack of layers, next to rename), then **New group with…**. Qubic asks for the group's name and colour first.
- **Add to a group:** drag a card onto the group's card, or pick the group from a card's group button. To take a card out, pick **Remove from group** there.
- **Take one out:** open the group and drag the card out onto the empty space around the cards, or pick **Remove from group**. A group left with one session goes away.
- **Open and close:** a group is one card, the same size as the others, listing its sessions (the ones that need you first) and a short summary ("1 needs you · 2 working"). Click a session in the list to open it. Click the card to open the group: the card stays where it is and its sessions slide open in a drawer under that row, as full cards. Click the card again, or the arrow in the drawer, to slide it shut. Opening another group in the same row closes the first. A group with a session that needs you is highlighted even when closed. Qubic remembers which groups are open.
- **Colours:** a group's colour is a small dot and a thin edge on its card, in soft shades that never look like Qubic's yellow (needs you), green (working) or red (problems).
- **Shared notes and rules:** every group has notes (**Notes** on the open group, or **⋯**). Write the rules all its sessions should follow under **Shared rules** (for example the code style, the branch, files not to touch); sessions add short notes for each other under **Notes**. Each session is told where the notes are when it starts. When you make a group, **Tell these sessions…** (on by default) also sends running sessions a short message about them once they are idle, and so does adding a session to the group later.
- **⋯ on a group:** rename, pick a colour, open or fold, notes, **Make it a team…**, close all its sessions, or **Ungroup** (asks first: the sessions stay, just not grouped; the group's notes are deleted).
- **View a group alone:** **View alone** (on the group's card, its heading, or in **⋯**) shows only that group's sessions, as full cards, with its notes and options at the top. **← All sessions** or Esc goes back.
- **The tabs at the top** work like browser tab groups: a group is one tab with its colour's dot. Click it to show its sessions' tabs after it; click again to hide them. This is separate from opening the group on the home screen. While its tabs are hidden, the session you are in is named on the group's tab. On a phone the tabs have their own row under the header.
- **Closed groups:** when every session in a group is closed, the group is one row under Recent with **Resume group**, which brings them all back. **×** on that row ungroups it.

A session is in one group at a time. Groups are kept by Qubic, so they look the same on every device.

### Teams: a group with roles (experimental)

Teams is **experimental**: it is off until you turn it on in **Settings → Experimental → Teams**. While it is off there is no Team in New, no **Make it a team…** on a group, and no team Flow. Turning it off again stops any hand-offs that are running; teams you already made stay as groups, and their sessions keep their roles.

A team is a group whose sessions each have a job, a shared goal and shared notes. There are two ways to make one:

- **New → Team.** Give the team a name, the project folder and what it should do, then choose the roles (at least two). The list starts empty: press **Design the team** and the **Team Architect** suggests roles for your goal (below), or add your own with **+ Role**. For a software project, **Use the standard software roles** gives the usual list (Product manager, Developer and QA ticked). Each role has a mode picker: the Developer starts in **Auto-accept edits**, the others in **Manual**; **Auto** (Claude Code's auto mode: it decides which actions are safe and asks only about risky ones, so a checking role isn't stopped by every read-only command) and **Plan** are there too. Auto mode needs a Claude plan that offers it. Each role also has a **model** picker: **Default model** (your Claude Code default) or **Fable**, **Opus**, **Sonnet** or **Haiku** (always the latest of each). For example, a strong model for the developer and a lighter one for a checker. Changing a running role's model in Edit team switches it straight away; going back to Default model applies from its next start. Skip-permissions is never offered. The first role starts straight away; if Claude asks whether to trust the folder, answer it there, and the other roles then start in the same folder without asking again, so the group shows every role's card. Roles can write the team notes without asking, even in Manual mode.
  - With **Hand off automatically** ticked (the default), the team runs on its own once every role is ready: see *Hand-offs* below. Untick it and only the first role is sent the goal; you pass the work on yourself.
  - **Start each role only when the work first reaches it** (off by default): lighter for a big team, since idle roles don't run, but a role's card shows in the group only once it has started. The team's card lists the others as *starts on its turn*.
  - **Close roles while they wait** (offered with the option above): only the role at work stays open. The others close, and each reopens with its conversation when work comes back to it. Lighter still, but each reopening takes a few seconds.
- **⋯ → Make it a team…** on a group you already have. Give a goal and pick a role for each session (or "No role"). Running sessions are told their role straight away. Their full brief and permission settings apply from their next start (fold, **Close all its sessions**, then **Resume group**).
- **⋯ → Edit team…** on a team changes it later: the goal, and the roles in work order, with the same rows as New → Team plus **Played by** (a session in the group, or a new one started when you save). Rename a role, move it with ↑ ↓, remove it with ✕, or add one with **+ Role**, including in between. Saving wires the hand-offs again in the new order. A changed goal is also written into the notes' Goal section (headings in it become sub-headings). Each role keeps its history, and a renamed role's card takes the new name. If the team is running, your changes are saved and the hand-offs change when the run ends (the team's drawer says so).
  - **Renaming a role's card** (double-click its name) renames the role too: the flow, its brief and its notes section use the new name.
  - **Dropping a session into a team** (or **Move to group**) opens Edit team with it, so you can give it a role and a place in the order. A session without a role takes no turns.

| Role | Its job | Changes code? |
|---|---|---|
| **Product manager** | Turns the goal into requirements and acceptance criteria. | No, reports only |
| **Developer** | Builds, and fixes what the others report. | Yes |
| **QA** | Writes and runs tests, tries the app as a user, reports bugs. | Test files only |
| **Security** | Looks for vulnerabilities and reports each with a suggested fix. | No, reports only |
| **Code quality** | Reviews structure and readability, suggests improvements. | No, reports only |
| **DevOps** | CI, GitHub Actions, build and deploy scripts. | Those files only |
| **Planner** | Looks at it as a user and suggests what to do next. | No, reports only |

Security, Code quality, DevOps and Planner are unticked to start with; tick the ones the task needs.

**Brief** next to a role (in New → Team) shows what that role is told; you can change it before starting.

#### The Team Architect: a team designed for your goal

Not every goal is software. In **New → Team**, write the goal (for example *"a video factory that animates the videos I describe"* or *"plan the building of our house"*), choose how many roles at most (6 to start with), and press **Design the team**. The Team Architect takes 15 to 60 seconds and suggests:

- the roles, in the order the work flows, each with what it makes or checks and where it saves it. The first role **leads**: it writes the plan. The others **make** something or **check** earlier work;
- for each checking role, who fixes what it finds (one or two of the roles before it);
- whether the lead **reviews the finished work** at the end, and who fixes what that review finds;
- what each role **needs** that it does not have by itself, such as a text-to-speech service, ffmpeg or an image generator, so you can set it up first;
- a short note on what the team will deliver and what it cannot do. Anything outward-facing, like uploading or publishing, is only prepared: you do it.

Everything is editable before you start: rename a role, change what it does, whether it changes files, its mode, what it is (Leads, Makes, Checks) and who fixes what; move roles with ↑ ↓, remove one with ✕, or add one with **+ Role**. **Use the standard software roles** gives the usual list instead. The Team Architect runs once on your Claude account, using a little of your usage.

In **Make it a team**, **Brief** next to a session's role shows what that role is told, to read or change; sessions with the same role share one brief.

**Custom roles:** **+ Custom role** in New → Team, or **Custom role…** in a session's role list in Make it a team. Give it a name (for example Designer), say whether it changes code or reports only, and what it does. A reports-only custom role cannot edit the project's files, like the built-in ones.

- Roles that report only cannot edit the project's files: their Claude Code settings block it. QA and DevOps are asked to stay within their files, and Manual mode means you approve every edit anyway.
- **Team notes are the team's ticket:** the goal, the shared rules, **Requirements** (the product manager writes them), **Status**, **Bugs and changes**, **History**, decisions and a section per role. Qubic keeps Status, Bugs and changes (open ones, and the ones fixed) and History up to date; the roles write the rest. They are kept in Qubic's data folder, never in your project.
- Every running role uses your Claude limits, so tick only the ones the task needs.

#### Hand-offs

A team hands work from role to role through its own flow: **product manager → developer → QA → (security → code quality, if ticked) → product manager's review → Team finished**. A designed team follows its own order instead (see *Designed teams* below). Each role ends its turn with two lines, `SUMMARY: …` and `SIGNAL: …`, and the signal decides who goes next:

| Role | Signals |
|---|---|
| Product manager (first) | **READY** (requirements written) or BLOCKED |
| Developer | **DONE** or BLOCKED |
| QA | **PASS**, **BUGS** (back to the developer) or BLOCKED |
| Security, code quality, other roles | **PASS**, **ISSUES** (back to the developer) or BLOCKED |
| Product manager (review) | **ACCEPT** (the team is finished) or **CHANGES** (back to the developer) |

Hand-offs are kept short to save your usage. A bug is one line, `BUG b3 | app.js:12 | repro: npm test -- empty | expected: refused | got: saved`, and the developer is handed only the summary and those lines, fixes only them and re-runs only their repro. QA re-checks the open bugs first.

**Designed teams** hand off in the order you set. The lead says **READY**, each making role **DONE**, each checking role **PASS**, and the lead's final review **ACCEPT**. A checking role reports each problem as one line, `FIX f3 | for: Animator | scene 2 | the title is cut off | show it for 5 s`, and sends it straight to whoever fixes it with a word like **FIX_ANIMATOR**. That role gets a *fix* turn with just those lines, and the work comes straight back to the same check, without running the roles in between again.

There is no fixed number of rounds. The team stops, before the next role starts, when:

- a role says **BLOCKED**, or ends without a SIGNAL line: the team shows **needs you** and you get an alert;
- the **same bug** is reported 3 times (the developer could not fix it);
- your **5-hour usage** reaches 80%;
- you press **Pause** (the current role finishes its turn first) or **Stop**.

**Flow** on an open team (or a team viewed alone) shows its flow: a block per role with its latest signal and summary, and a Signal block after each. Click a role's block to see all its turns. With nothing selected the side panel has the **Brakes** (usage % and same-bug count; 0 turns one off). The dashed links back to the developer each have a safety cap of 25 (click one to change it). **Pause**, **Resume**, **Stop** and **Run** (start over) are at the top. You can rewire it like any flow. In a role's Flow tab, **Team / This session** switches between the team's flow and that session's own.

The team's card shows whether it is **running**, **paused**, **needs you** or **finished**, and the latest hand-off. Click that marker to open the team's Flow.

**When the team needs you**, the Flow's side panel says why. Sort it out in that role's chat: answer its question, or, if it forgot its lines, ask it to finish and end with its SUMMARY and SIGNAL lines. Then press **▶** on that role's Signal block. It reads the role's latest reply and carries on from there, without running that role again.
- **Ungroup** on a team ends the team: its sessions become ordinary ones and the team notes are deleted.

## 5e. AI accounts (Claude and Gemini)

Add your first extra account in Settings → AI accounts → Manage…. Until you have a second account Qubic looks and works as it always did; after that the controls below appear.

Run chats on more than one Claude login and move a chat between them.

- **Top bar:** the account button shows the account new chats start on. Its menu lists your saved accounts (nickname, email, a green dot when signed in, chats open), a switch to show the chats of all accounts, and **Manage accounts…**.
- **Home:** a row of tabs (All, then each account) filters the cards. A group shows when at least one member is on the chosen account.
- **Card:** the chip at the right of the footer shows the account; click it to move that chat to another account. In a chat, the account pill beside the model pill does the same. A switch closes Claude and resumes the same conversation on the other login, so Claude should be idle (otherwise you are asked to confirm).
- **Usage limits (bottom right):** with one account selected, the box shows that account's own Session and Weekly usage (with "seen 2h ago" when no chat on it is open). With **All accounts** it shows the average of every Claude account; click **Session avg** to open a list with each account's Session and Weekly. Inside a chat the box always shows that chat's own account. Gemini accounts have no limits to show. Qubic remembers the last numbers seen per account.
- **New session:** pick the account in the dialog; it starts on the current one.
- **Teams and groups:** each member is a card with its own account. A team's roles all start on the account that was chosen when the team was made, and a role started later (on its turn, or after Resume group) joins the account of the team's first role. Change a role's account with its chip. A Gemini account is for chats, not team roles.
- **Manage accounts:** add an account with a nickname (and optionally its email), sign in inside the card (open the page, or paste the code it shows), rename, or remove. The same Claude account cannot be added twice: a second login for the same person is signed out again.

**Gemini:** in Manage accounts choose Gemini as the kind when adding an account. Paste a Gemini API key (kept in a private file on your computer), or leave it empty and a chat opens where Gemini asks you to sign in with Google. Needs the Gemini CLI installed (`npm i -g @google/gemini-cli`). A Gemini chat is a card with its terminal and the message box; Claude's mode, model, token saver, code index, Flow and Index are hidden, and there is no chat history, cost or context yet. Moving a chat between Claude and Gemini cannot carry the conversation itself: the new tool is handed a summary of the recent messages (or terminal text) as its first message and carries on from there. Gemini support is new: its screens were checked against Gemini CLI 0.74 (folder trust, sign-in choice, input box), but approval questions for tools were not, so adjust `server/agents.js` if a card does not show "needs you".

Each account is a separate login kept on your computer; conversations and settings are shared between them. Check the terms of the Claude plans you use before pooling accounts.

## 6. Usage limits (bottom right)

- **Session** is your Claude plan's usage in the current 5-hour session window; **Weekly** is the 7-day window. Both count all your Claude use, not only Qubic's sessions.
- Each shows a meter, the percentage used, and **↻** the time until it resets (hover for the exact reset time). Click the box to show the reset time instead, for both at once; the tooltip then gives the time left. Click again to switch back. Qubic remembers your choice.
- The small **refresh** button at the end of the box reads the newest numbers now. Claude Code reports usage while a chat is open, so the numbers only move when one is; the button just shows what has arrived without waiting for the next automatic update.
- They show `—` until a Qubic session has reported its first status update, and only where Claude Code reports rate limits for your plan.

## 7. Keyboard shortcuts

| Keys | Action |
|---|---|
| Arrow keys | Move the selection between cards (home screen). |
| Enter | Open the selected card. |
| Alt + ← | Back to the home screen. |
| Alt + 1…9 | Jump to the 1st…9th session. |
| Alt + 0 | Flip between this session and the one you were in before. Press again to come back. |

On a Mac, Alt is the **Option (⌥)** key, and Qubic shows it as Option.
| Enter / Shift+Enter | Send / new line in the chat box. |
| Esc | Cancel a rename. |
| Hold Space | Dictate in the chat (after any text already in the box); release to stop. A tap types a space. |
| Shift + Tab | Cycle the permission mode (in the chat box). |
| Ctrl + C | Interrupt Claude while it is working (chat and changes tabs). |

## 8. Tips

- Text you've typed (and files you've attached) but not sent is remembered separately for each session, so you can switch sessions without losing or mixing up what you were writing. It is cleared when you send, and forgotten if you reload the page.
- Closing the window doesn't stop your sessions; they keep running in tmux. Reopen with `qubic start` or `bin/qubic.sh`.
- Want the real tmux sessions? They live on a private socket: `tmux -L qubic ls`.
- If something looks stale after an update, hard-refresh with **Ctrl+Shift+R** (**Cmd+Shift+R** on macOS).
