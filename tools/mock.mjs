// The mock backend: a sealed, made-up world around the real Qubic server. It has its own HOME, data
// folder, tmux socket directory and port, a fake `claude` and a fake process list. Nothing in it can
// reach your real sessions, and everything shown is invented.
//
// By hand:  node tools/mock.mjs            (a second copy, with the badge; Ctrl+C to stop)
//           node tools/mock.mjs --default  (looks like an everyday copy)
// Options:  --root <qubic folder> (whose code to run), --port <n>, --name <badge text>
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const write = (f, text, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); if (mode) fs.chmodSync(f, mode); };

// A free port, never the everyday one (7777) or the range kept for previews (7790-7799).
async function freePort() {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    });
    if (port !== 7777 && !(port >= 7790 && port <= 7799)) return port;
  }
}

// tmux socket paths have a length limit of about 100 characters, so fall back to /tmp when TMPDIR is deep.
function makeBase() {
  const base = fs.realpathSync(os.tmpdir()).length > 60 ? '/tmp' : os.tmpdir();
  return fs.realpathSync(fs.mkdtempSync(path.join(base, 'qchk-')));
}

function fixtures(dir, home, data) {
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', ...a], { env, stdio: 'pipe' });
  const repo = (name, files, branch = 'main') => {
    const d = path.join(home, 'projects', name);
    for (const [f, t] of Object.entries(files)) write(path.join(d, f), t);
    execFileSync('git', ['init', '-q', '-b', branch, d], { env, stdio: 'pipe' });
    git(d, 'add', '-A'); git(d, 'commit', '-qm', 'Set up project');
    return d;
  };
  const auth = "import { findUser } from './users.js';\n\nexport async function signIn(email) {\n  return findUser(email);\n}\n";
  const web = repo('web-app', {
    'package.json': '{ "name": "web-app", "type": "module" }\n',
    'src/auth.js': auth,
    'src/users.js': 'export function findUser(email) {\n  return email;\n}\n',
  }, 'fix/login-form');
  write(path.join(web, 'src/auth.js'), auth.replace('findUser(email);', 'findUser(email.trim().toLowerCase());'));
  write(path.join(web, 'src/validate.js'), "export const isEmail = (t) => t.includes('@');\n");
  const docs = repo('docs-site', { 'README.md': '# Docs site\n' });
  const mobile = repo('mobile-app', { 'search.js': 'export const search = (q) => q;\n' }, 'develop');
  const cli = repo('notes-cli', { 'notes.py': 'def add(note):\n    pass\n' });
  fs.mkdirSync(path.join(home, 'projects', 'playground'), { recursive: true });

  const now = Date.now();
  let n = 0;
  const transcript = (cwd, sid, messages) => {
    const lines = messages.map(([type, content], i) => JSON.stringify({
      type, uuid: `u${++n}`, sessionId: sid, cwd, gitBranch: 'main', timestamp: new Date(now - (messages.length - i) * 180000).toISOString(),
      message: { role: type, content, model: 'claude-sonnet-5-5', ...(type === 'assistant' ? { usage: { input_tokens: 2000, cache_read_input_tokens: 110000 } } : {}) },
    }));
    write(path.join(home, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), `${sid}.jsonl`), `${lines.join('\n')}\n`);
  };
  const text = (t) => [{ type: 'text', text: t }];
  const rule = '─'.repeat(90);
  const idle = (mode) => `\n Claude Code\n\n⏺ Done.\n\n${rule}\n❯ \n${rule}\n  ${mode}\n`;
  const waiting = ' Edit file\n src/auth.js\n\n Do you want to make this edit to auth.js?\n ❯ 1. Yes\n   2. Yes, allow all edits during this session (shift+tab)\n   3. No\n\n Esc to cancel\n';
  const sessions = [
    { id: 'sdemo001', name: 'login-form', cwd: web, screen: idle('⏵⏵ auto mode on (shift+tab to cycle)') },
    { id: 'sdemo002', name: 'unit-tests', cwd: web, screen: waiting },
    { id: 'sdemo003', name: 'search-bug', cwd: mobile, screen: `\n ✻ Working…\n${idle('⏸ manual mode on · esc to interrupt')}` },
    { id: 'sdemo004', name: 'docs-site', cwd: docs, screen: idle('⏸ plan mode on (shift+tab to cycle)') },
  ];
  const meta = {};
  sessions.forEach((s, i) => {
    const sid = `0000000${i}-1111-4222-8333-444455556666`;
    meta[s.id] = { name: s.name, cwd: s.cwd, createdAt: now - (140 - i * 25) * 60000, sessionId: sid };
    // login-form has changed src/auth.js and unit-tests has just read it: the same-file heads-up shows on both.
    const authPath = path.join(web, 'src/auth.js');
    const touch = i === 0 ? [['assistant', [{ type: 'tool_use', id: 'toolu_demo_edit', name: 'Edit', input: { file_path: authPath, old_string: 'findUser(email);', new_string: 'findUser(email.trim().toLowerCase());' } }]],
      ['user', [{ type: 'tool_result', tool_use_id: 'toolu_demo_edit', content: 'The file has been updated.' }]]]
      : i === 1 ? [['assistant', [{ type: 'tool_use', id: 'toolu_demo_read', name: 'Read', input: { file_path: authPath } }]],
        ['user', [{ type: 'tool_result', tool_use_id: 'toolu_demo_read', content: auth }]]]
        // search-bug has a task list of three: one done, one in progress (Settings → Show task progress)
        : i === 2 ? [
          ...['Reproduce the empty results', 'Find where the search drops them', 'Add a test'].flatMap((subject, k) => [
            ['assistant', [{ type: 'tool_use', id: `toolu_demo_task${k + 1}`, name: 'TaskCreate', input: { subject, description: subject, activeForm: k === 1 ? 'Finding where the search drops them' : subject } }]],
            ['user', [{ type: 'tool_result', tool_use_id: `toolu_demo_task${k + 1}`, content: `Task #${k + 1} created successfully: ${subject}` }]],
          ]),
          ['assistant', [{ type: 'tool_use', id: 'toolu_demo_upd1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } }, { type: 'tool_use', id: 'toolu_demo_upd2', name: 'TaskUpdate', input: { taskId: '2', status: 'in_progress' } }]],
        ] : [];
    transcript(s.cwd, sid, [
      ['user', 'Signing in fails when the email has capital letters. Can you fix it?'],
      ...touch,
      ['assistant', text('Fixed.\n\n```js\nconst user = await findUser(email.trim().toLowerCase());\n```\n\n| Case | Result |\n|---|---|\n| `Sam@Example.com` | signs in |')],
    ]);
    write(path.join(data, 'snapshots', `${s.id}.json`), JSON.stringify({
      session_id: sid, model: { display_name: 'Sonnet 5.5' }, effort: { level: 'medium' }, workspace: { current_dir: s.cwd },
      cost: { total_cost_usd: 0.5 + i }, context_window: { used_percentage: 20 + i * 15, context_window_size: 200000 },
      rate_limits: { five_hour: { used_percentage: 38, resets_at: Math.floor(now / 1000) + 7900 }, seven_day: { used_percentage: 21, resets_at: Math.floor(now / 1000) + 350000 } },
    }));
    write(path.join(dir, 'screens', s.id), s.screen);
  });
  for (const [i, name] of ['readme-polish', 'export-notes'].entries()) {
    const sid = `1000000${i}-1111-4222-8333-444455556666`;
    meta[`sdemo10${i}`] = { name, cwd: docs, createdAt: now - 9000000, closedAt: now - 3600000 * (i + 1), sessionId: sid };
    transcript(docs, sid, [['user', 'Tidy this up.'], ['assistant', text('Done.')]]);
  }
  write(path.join(data, 'sessions.json'), JSON.stringify(meta));
  transcript(cli, '99999999-1111-4222-8333-444455556666', [['user', 'Add tags to notes.'], ['assistant', text('Working on tags.')]]);
  return { sessions, cli, playground: path.join(home, 'projects', 'playground') };
}

function fakeCommands(dir, cli) {
  const bin = path.join(dir, 'bin');
  const rule = '─'.repeat(90);
  // Like the real one in a git repository: the branch is written into the divider above the input box.
  write(path.join(dir, 'screens', '_idle'), `\n Claude Code\n\n${rule.slice(0, 70)} main ─\n❯ \n${rule}\n  ⏸ plan mode on (shift+tab to cycle)\n`);
  // Records how it was started and every line typed into it (runs/<id>.args, .env, .inbox). In a
  // Lab copy it first asks to trust the folder, as the real one does.
  write(path.join(bin, 'claude'), `#!/bin/bash
[ "$1" = --version ] && { echo "2.1.336 (Claude Code)"; exit 0; }
[ "$1" = mcp ] && exit 0
# Print mode (the Team Architect): records its arguments and answers with a made-up team.
if [ "$1" = -p ]; then printf '%s\n' "$@" > "${dir}/architect.args"; cat "${dir}/architect.json"; exit 0; fi
R="${dir}/runs"; mkdir -p "$R"
printf '%s\\n' "$@" > "$R/.$$.args" && mv -f "$R/.$$.args" "$R/$CLAUDE_DASH_ID.args"
env > "$R/.$$.env" && mv -f "$R/.$$.env" "$R/$CLAUDE_DASH_ID.env"
clear
# Like the real one: no numbers, "No, exit" selected first, arrows move, Enter answers.
# A folder with a file named .ask-trust asks too (a new project folder for a team).
if { [ -n "$QUBIC_LAB" ] || [ -e .ask-trust ]; } && ! grep -qxF "$PWD" "${dir}/trusted" 2>/dev/null; then
  sel=0
  ask() {
    clear
    printf '%s\\n Accessing workspace:\\n\\n %s\\n\\n Quick safety check: Is this a project you created or one you trust?\\n\\n' "${rule}" "$PWD"
    if [ $sel = 0 ]; then printf ' ❯ No, exit\\n   Yes, I trust this folder\\n'; else printf '   No, exit\\n ❯ Yes, I trust this folder\\n'; fi
    printf '\\n enter to confirm · esc to cancel\\n'
  }
  ask
  while IFS= read -rsn1 k; do
    if [ "$k" = $'\\e' ]; then IFS= read -rsn2 r; case "$r" in '[B') sel=1;; '[A') sel=0;; esac; ask
    elif [ -z "$k" ]; then break; fi
  done
  [ $sel = 0 ] && exit 0
  echo "$PWD" >> "${dir}/trusted"
  clear; printf '\\n%.0s' {1..40}   # the real one redraws in place; leave no question in the scrollback
fi
cat "${dir}/screens/$CLAUDE_DASH_ID" 2>/dev/null || cat "${dir}/screens/_idle"
stty -echo 2>/dev/null
screen() { clear; cat "${dir}/screens/$CLAUDE_DASH_ID" 2>/dev/null || cat "${dir}/screens/_idle"; }
top='${'▔'.repeat(90)}'
# /status opens a panel over the input box; only Esc closes it, and anything else typed into it is lost.
panel() {
  clear; printf '%s\\n  Settings  Status   Config   Usage\\n\\n  Version:   2.1.355\\n  Model:     sonnet\\n\\n  ←/→ to switch · esc to close\\n' "$top"
  while IFS= read -rsn1 k; do [ "$k" = $'\\e' ] && break; done
  screen
}
# /model: arrows move, s picks for this session; in a conversation it then asks "Switch model?".
picker() {
  local names=(default opus sonnet fable haiku) sel=1 i k r
  while :; do
    clear; printf '%s\\n  Select model\\n\\n' "$top"
    for i in 0 1 2 3 4; do [ $i = $sel ] && printf '  ❯ ' || printf '    '; printf '%s.  %s\\n' $((i + 1)) "\${names[$i]}"; done
    printf '\\n  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel\\n'
    IFS= read -rsn1 k
    if [ "$k" = $'\\e' ]; then IFS= read -rsn2 -t 1 r; case "$r" in '[B'|OB) sel=$((sel + 1));; '[A'|OA) sel=$((sel - 1));; *) screen; return;; esac
    elif [ "$k" = s ]; then break; fi
  done
  clear; printf '%s\\n  Switch model?\\n\\n  Your next response will be slower and use more tokens\\n\\n  ❯ 1. Yes, switch to %s\\n    2. No, go back\\n\\n  enter to confirm · esc to cancel\\n' "$top" "\${names[$sel]}"
  IFS= read -rsn1 k
  [ -z "$k" ] && printf 'model=%s\\n' "\${names[$sel]}" >> "$R/$CLAUDE_DASH_ID.inbox"
  screen
}
while IFS= read -r line; do
  printf '%s\\n' "$line" >> "$R/$CLAUDE_DASH_ID.inbox"
  case "$line" in /status) panel;; /model) picker;; esac
done
while :; do sleep 3600; done
`, 0o755);
  // The Team Architect's answer: a small video team (a lead, two makers, a check that sends back to both).
  write(path.join(dir, 'architect.json'), JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: {
    roles: [
      { name: 'Producer', kind: 'lead', job: 'Plan the video and what done means.', edits: 'none', sendsBackTo: [], needs: '' },
      { name: 'Scriptwriter', kind: 'make', job: 'Write the script in script.md.', edits: 'all', sendsBackTo: [], needs: '' },
      { name: 'Animator', kind: 'make', job: 'Animate the script into scenes/.', edits: 'all', sendsBackTo: [], needs: 'ffmpeg' },
      { name: 'Video Checker', kind: 'check', job: 'Watch the result and report problems.', edits: 'none', sendsBackTo: ['Scriptwriter', 'Animator', 'Nobody'], needs: '' },
    ],
    finalReview: true, reviewSendsBackTo: ['Animator'], note: 'A short animated video; you upload it yourself.',
  } }));
  // One made-up "running elsewhere" Claude. The real process list is never read on macOS.
  write(path.join(bin, 'pgrep'), '#!/bin/sh\necho 4242\n', 0o755);
  write(path.join(bin, 'ps'), '#!/bin/sh\ncase "$*" in *eww*) echo claude;; *) echo "ttys009 claude";; esac\n', 0o755);
  write(path.join(bin, 'lsof'), `#!/bin/sh\necho p4242\necho "n${cli}"\n`, 0o755);
  return bin;
}

// Start the world. `isDefault` makes it look like an everyday copy (still entirely inside the sandbox).
// onStop: receives the stop function as soon as it exists, so a caller can clean up even while it is still starting.
export async function startMock({ root = ROOT, isDefault = false, port: wantPort = 0, name = 'sandbox', extraEnv = {}, onStop } = {}) {
  const dir = makeBase();
  const home = path.join(dir, 'home');
  const data = path.join(home, isDefault ? '.qubic' : 'second-copy');
  const socket = isDefault ? 'qubic' : `qchk-${process.pid}`;
  const tmuxDir = path.join(dir, 't');
  const socketPath = path.join(tmuxDir, `tmux-${process.getuid()}`, socket);
  let server = null;
  let stopped = false;

  // Always address the sandbox tmux by full socket path: with a bare name, tmux can fall back to /tmp,
  // where your real sessions live.
  const tmux = (...args) => execFileSync('tmux', ['-S', socketPath, ...args], { env: { PATH: process.env.PATH }, stdio: 'pipe' }).toString();
  const stop = ({ keep = false } = {}) => {
    if (stopped) return;
    stopped = true;
    try { server?.kill('SIGKILL'); } catch { /* already gone */ }
    try { tmux('kill-server'); } catch { /* never started */ }
    if (!keep) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  };
  onStop?.(stop);

  try {
    fs.mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o700 });
    fs.chmodSync(path.dirname(socketPath), 0o700);
    const world = fixtures(dir, home, data);
    const bin = fakeCommands(dir, world.cli);
    const port = wantPort || await freePort();
    // Built from scratch: no inherited QUBIC_*, TMUX or CLAUDE* variables.
    const env = {
      PATH: [bin, path.dirname(process.execPath), process.env.PATH].join(path.delimiter),
      HOME: home, QUBIC_PORT: String(port), TMUX_TMPDIR: tmuxDir, GIT_CONFIG_NOSYSTEM: '1',
      SHELL: '/bin/bash', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', USER: 'demo',
      ...(isDefault ? {} : { QUBIC_HOME: data, QUBIC_SOCKET: socket, QUBIC_INSTANCE: name }),
      ...extraEnv,
    };
    for (const s of world.sessions) {
      execFileSync('tmux', ['-S', socketPath, 'new-session', '-d', '-s', s.id, '-c', s.cwd, '-x', '120', '-y', '40', '-e', `CLAUDE_DASH_ID=${s.id}`, 'claude'], { env, stdio: 'pipe' });
      tmux('set-option', '-t', s.id, 'status', 'off'); // as Qubic does; also keeps this machine's name off screen
    }
    const logFile = path.join(dir, 'server.log');
    const log = fs.openSync(logFile, 'a');
    server = spawn(process.execPath, [path.join(root, 'server', 'index.js')], { env, cwd: home, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    const url = `http://127.0.0.1:${port}`;
    const readLog = () => { try { return fs.readFileSync(logFile, 'utf8'); } catch { return ''; } };
    for (let i = 0; ; i++) {
      if (server.exitCode !== null) throw new Error(`The server exited during startup:\n${readLog().slice(-2000)}`);
      try { if ((await fetch(`${url}/api/state`, { signal: AbortSignal.timeout(3000) })).ok) break; } catch { /* starting */ }
      if (i > 60) throw new Error(`The server did not answer /api/state:\n${readLog().slice(-2000)}`);
      await sleep(200);
    }
    return { dir, home, data, socket, socketPath, port, url, env, world, logFile, readLog, stop, tmux };
  } catch (e) {
    stop();
    throw e;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const opt = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  // Handle Ctrl+C and Lab's Stop from the very start: a preview can be stopped while it is still starting,
  // and without a handler its tmux and sandbox folder would be left behind.
  let stopMock = () => {};
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopMock(); process.exit(0); });
  const mock = await startMock({
    isDefault: process.argv.includes('--default'), root: opt('--root') ? path.resolve(opt('--root')) : ROOT,
    port: Number(opt('--port')) || 0, name: opt('--name') || 'sandbox', onStop: (stop) => { stopMock = stop; },
  });
  console.log(`Mock Qubic at ${mock.url}  (sandbox: ${mock.dir})\nCtrl+C to stop.`);
  setInterval(() => {}, 1000);
}
