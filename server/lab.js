// Lab: redesign Qubic from inside Qubic. Each idea gets its own copy of Qubic (a git worktree on
// the branch mine/<slug>), a Claude chat that starts by talking and planning, a preview on a port in
// 7790-7799, and a check runner. Your everyday Qubic is never changed: nothing is activated or pushed.
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const PREVIEW_PORTS = [7790, 7791, 7792, 7793, 7794, 7795, 7796, 7797, 7798, 7799];
const GOAL_WAIT = 10 * 60000;   // the first start asks you to trust the new folder
const CHECK_LIMIT = 10 * 60000;
const OUT_MAX = 20000;
const clip = (s) => (s.length > OUT_MAX ? `…${s.slice(-OUT_MAX)}` : s);

const NOTEBOOK_TEMPLATE = `# My Qubic notebook

Claude reads this at the start of every Lab chat. Keep it short.

## Who I am


## What I want from Qubic


## Decisions


## Parked ideas

`;

// Where the screen shows Claude's own input box, so a message can be typed into it.
export function hasInputBox(screen) {
  const lines = screen.split('\n');
  const rules = [];
  lines.forEach((l, i) => { if (/^[─━]{20,}\s*$/.test(l.trim())) rules.push(i); });
  if (rules.length < 2) return false;
  const a = rules[rules.length - 2], b = rules[rules.length - 1];
  return b > a + 1 && /^\s*❯/.test(lines[a + 1]);
}

export function slugify(name) {
  const s = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length <= 24) return s || 'idea';
  const cut = s.slice(0, 25), at = cut.lastIndexOf('-'); // end on a whole word when possible
  return (at > 8 ? cut.slice(0, at) : s.slice(0, 24)).replace(/-+$/, '');
}

// A short name for an idea, from the first words of what the user asked for.
export function nameFrom(prompt) {
  const words = String(prompt || '').split('\n').find((l) => l.trim())?.replace(/[^\p{L}\p{N}'\s-]/gu, ' ').trim().split(/\s+/) || [];
  let name = '';
  for (const w of words.slice(0, 6)) { if ((`${name} ${w}`).trim().length > 40) break; name = `${name} ${w}`.trim(); }
  return name ? name[0].toUpperCase() + name.slice(1) : 'Idea';
}

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// The command line of a process, read without trusting PATH (a "ps" found there could be anything).
async function commandOf(pid) {
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim(); } catch { /* not Linux */ }
  const ps = ['/bin/ps', '/usr/bin/ps'].find((p) => fs.existsSync(p));
  try { return ps ? (await run(ps, ['-o', 'command=', '-p', String(pid)])).stdout.trim() : ''; } catch { return ''; }
}

export function mountLab(app, d) {
  const DATA = path.join(d.HOME, 'lab');
  const BUILD_DIR = path.join(d.HOME, 'build');
  const RUN_DIR = path.join(DATA, 'run');
  const FILE = path.join(DATA, 'builds.json');
  const NOTE_DIR = path.join(DATA, 'notebook');
  const NOTEBOOK = path.join(NOTE_DIR, 'notebook.md');
  const SETTINGS = path.join(DATA, 'settings.json');
  // Private tmux folders for build chats and real-Claude previews. tmux socket paths must stay under
  // about 100 characters, so they live in a short folder in /tmp that only you can open.
  const TMUX_BASE = path.join('/tmp', `qubic-lab-${process.getuid()}-${crypto.createHash('sha1').update(DATA).digest('hex').slice(0, 8)}`);
  const CHAT_TMUX = path.join(TMUX_BASE, 'c');
  const PREVIEW_TMUX = path.join(TMUX_BASE, 'p');
  // Lab was called Studio before: move its folder once, and leave a link for chats started under the old name.
  const OLD_DATA = path.join(d.HOME, 'studio');
  try {
    if (!fs.existsSync(DATA) && fs.lstatSync(OLD_DATA).isDirectory()) {
      fs.renameSync(OLD_DATA, DATA);
      fs.symlinkSync('lab', OLD_DATA);
    }
  } catch { /* nothing to move */ }
  for (const dir of [DATA, BUILD_DIR, RUN_DIR, NOTE_DIR]) fs.mkdirSync(dir, { recursive: true });
  const tmuxDir = (dir) => { // made when first needed
    for (const d of [TMUX_BASE, dir]) {
      fs.mkdirSync(d, { recursive: true, mode: 0o700 });
      const st = fs.lstatSync(d);
      if (!st.isDirectory() || st.uid !== process.getuid()) throw new Error(`Lab: ${d} is not a folder of yours.`);
      fs.chmodSync(d, 0o700);
    }
    return dir;
  };
  if (!fs.existsSync(NOTEBOOK)) fs.writeFileSync(NOTEBOOK, NOTEBOOK_TEMPLATE);
  // Build chats: Qubic's status line, no way to turn on bypass mode, and no pushing.
  fs.writeFileSync(SETTINGS, JSON.stringify({
    statusLine: { type: 'command', command: `bash ${JSON.stringify(path.join(d.ROOT, 'bin/dash-statusline.sh'))}` },
    permissions: { disableBypassPermissionsMode: 'disable', deny: ['Bash(git push:*)'] },
  }, null, 2));

  let builds = {};
  try { builds = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* none yet */ }
  const save = () => { fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(builds, null, 2)); fs.renameSync(`${FILE}.tmp`, FILE); };
  const previews = new Map();     // slug -> { proc, ... } started by this server
  const goalRuns = new Set();     // slugs whose goal is being delivered
  let checking = null;            // slug whose check is running (one at a time)

  const git = (cwd, ...args) => run('git', ['-C', cwd, ...args], { timeout: 30000, maxBuffer: 8 << 20 }).then((r) => r.stdout);
  const inside = (p, dir) => { const r = path.relative(dir, p); return r && !r.startsWith('..') && !path.isAbsolute(r); };
  const realOr = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

  // A restart ends goal delivery and checks that were in progress. Previews may still be running.
  for (const b of Object.values(builds)) {
    if (b.goalState === 'waiting' || b.goalState === 'trust') b.goalState = 'unsent';
    if (b.check?.state === 'running') b.check = { ...b.check, state: 'done', ok: false, output: `${b.check.output || ''}\nQubic was restarted during the check.` };
  }
  save();

  // ---------- can Lab be used here? ----------
  let availCache = null;
  async function availability() {
    if (availCache && Date.now() - availCache.at < 5000) return availCache.value;
    let value;
    try {
      if (d.ISOLATED) throw new Error('This is a second copy of Qubic. Use Lab from your everyday Qubic.');
      let top;
      try { top = (await git(d.ROOT, 'rev-parse', '--show-toplevel')).trim(); } catch { throw new Error('Qubic\'s folder is not a git clone, so it cannot make copies of itself.'); }
      if (realOr(top) !== realOr(d.ROOT)) throw new Error('Qubic\'s folder is inside another git repository. Clone Qubic on its own.');
      if ((await git(d.ROOT, 'rev-parse', '--git-dir')).trim() !== (await git(d.ROOT, 'rev-parse', '--git-common-dir')).trim()) {
        throw new Error('This Qubic runs from a Lab copy. Use Lab from your everyday Qubic.');
      }
      let head = '';
      try { head = await git(d.ROOT, 'show', 'HEAD:server/index.js'); await git(d.ROOT, 'cat-file', '-e', 'HEAD:tools/mock.mjs'); } catch { /* not committed */ }
      if (!head.includes('QUBIC_SOCKET')) throw new Error('The last commit predates safe second copies. Commit Qubic first, so new copies cannot reach your real sessions.');
      const dirty = (await git(d.ROOT, 'status', '--porcelain')).split('\n').filter(Boolean).length;
      value = { available: true, dirty, head: (await git(d.ROOT, 'rev-parse', '--short', 'HEAD')).trim() };
    } catch (e) { value = { available: false, why: e.message }; }
    availCache = { at: Date.now(), value };
    return value;
  }

  // ---------- build chats ----------
  const portFor = (slug) => 7780 + ([...slug].reduce((a, c) => a + c.charCodeAt(0), 0) % 10);
  const runDir = (slug) => path.join(RUN_DIR, slug);
  const briefing = (b) => `You are in Qubic Lab. The current folder is a separate copy of Qubic (branch ${b.branch}) made so the user can reshape Qubic into what they want. The Qubic they use every day runs from another folder and must not be changed.
- First read docs/DEVELOPING.md and the user's notebook at ${NOTEBOOK}. Keep the notebook up to date with what you learn about the user and what you decide together.
- Talk first. Ask what you need, then propose a plan. Change files only after the user agrees.
- After a change run \`npm run check\` and report the result honestly, including what you could not test. The user previews the copy from the Lab dialog in Qubic.
- Never touch the user's real data (~/.qubic), port 7777, or the tmux socket "qubic" of their everyday Qubic. If you start a server yourself, use the environment already set here: it points at throwaway values.
- Never push, and never add a git remote. Commit on this branch only when the user asks.
- node_modules is a link to the everyday copy's. Remove the link before any npm install, so the everyday copy is not changed.
- Keep the existing look unless the user asks to change it.
- A small addition (a button, a panel, a style, an extra API route) can be a mod instead of a change to Qubic's code: put it in mods/<name>/ in this copy, following docs/MODS.md. Mods survive updates. Prefer a mod when it is enough; say which you chose and why.
- When the user is happy, commit, and tell them to use Keep it in the Lab dialog.`;

  // Called by startSession for a session marked as a Lab chat: how to launch Claude.
  function launch(slug) {
    const b = builds[slug];
    if (!b) return null;
    const rd = runDir(slug);
    fs.mkdirSync(path.join(rd, 'home'), { recursive: true });
    return {
      settings: SETTINGS,
      addDirs: [NOTE_DIR],
      args: ['--permission-mode', 'plan'],
      prompt: briefing(b),
      // No TMUX inside the chat, and a private tmux folder: tmux commands Claude runs reach neither
      // this Qubic's sessions nor your everyday ones. Throwaway Qubic settings for any server it starts.
      wrap: ['env', '-u', 'TMUX', '-u', 'TMUX_PANE'],
      env: {
        QUBIC_HOME: path.join(rd, 'home'), QUBIC_SOCKET: `chat-${slug}`, QUBIC_PORT: String(portFor(slug)),
        QUBIC_INSTANCE: slug, QUBIC_SNAP_DIR: d.SNAP_DIR, QUBIC_LAB: slug, TMUX_TMPDIR: tmuxDir(CHAT_TMUX),
      },
    };
  }

  const sessionLive = async (b) => !!b.session && (await d.liveSessions()).has(b.session) && !d.loadMeta()[b.session]?.closedAt;

  async function deliverGoal(slug) {
    if (goalRuns.has(slug)) return;
    goalRuns.add(slug);
    const b = () => builds[slug];
    try {
      const text = `My idea for this copy of Qubic: ${b().goal}\n\nLet's talk it through first. Ask me what you need, then propose a plan. Don't change any files until I agree.`;
      b().goalState = 'waiting'; save();
      const end = Date.now() + GOAL_WAIT;
      let idleSince = 0;
      for (;;) {
        if (!b()) return;
        if (!(await sessionLive(b()))) { b().goalState = 'unsent'; save(); return; }
        await d.pollPane(b().session);
        const st = d.deriveStatus(b().session);
        const state = st === 'waiting' ? 'trust' : 'waiting';
        if (b().goalState !== state) { b().goalState = state; save(); }
        // Send only into Claude's own input box, and only once it has been quiet for a moment.
        if (st === 'idle' && hasInputBox(d.paneTail(b().session))) {
          if (!idleSince) idleSince = Date.now();
          if (Date.now() - idleSince > 1500) {
            const out = await d.sendToSession(b().session, text);
            if (out.code === 200) { b().goalState = 'sent'; b().goalSentAt = Date.now(); save(); return; }
            idleSince = 0;
          }
        } else idleSince = 0;
        if (Date.now() > end) { b().goalState = 'unsent'; save(); return; }
        await sleep(1000);
      }
    } catch { if (b()) { b().goalState = 'unsent'; save(); } }
    finally { goalRuns.delete(slug); }
  }

  // ---------- previews ----------
  async function stopPreview(slug) {
    const b = builds[slug];
    const p = b?.preview;
    previews.delete(slug);
    if (!p) return;
    // Only stop a process that is still the preview we started.
    if (p.pid && alive(p.pid) && (await commandOf(p.pid)).includes(p.marker)) {
      try { process.kill(-p.pid, 'SIGTERM'); } catch { try { process.kill(p.pid, 'SIGTERM'); } catch { /* gone */ } }
      for (let i = 0; i < 30 && alive(p.pid); i++) await sleep(100);
      if (alive(p.pid)) { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } }
    }
    if (p.kind === 'real') {
      const sock = path.join(PREVIEW_TMUX, `tmux-${process.getuid()}`, p.socket);
      await run('tmux', ['-S', sock, 'kill-server'], { env: { PATH: process.env.PATH } }).catch(() => {});
      fs.rmSync(sock, { force: true }); // tmux can leave the socket file behind
    }
    b.preview = null; save();
  }

  async function startPreview(slug, kind) {
    const b = builds[slug];
    await stopPreview(slug);
    let port = null;
    for (const p of PREVIEW_PORTS) if (![...Object.values(builds)].some((x) => x.preview?.port === p) && await portFree(p)) { port = p; break; }
    if (!port) throw new Error('All preview ports (7790-7799) are in use. Stop another preview first.');
    const rd = runDir(slug);
    fs.mkdirSync(rd, { recursive: true });
    const log = path.join(rd, 'preview.log');
    const fd = fs.openSync(log, 'w');
    const base = { PATH: process.env.PATH, HOME: os.homedir(), LANG: process.env.LANG || 'en_US.UTF-8', TERM: 'xterm-256color', SHELL: process.env.SHELL || '/bin/bash', USER: process.env.USER || '', LOGNAME: process.env.LOGNAME || process.env.USER || '', ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) };
    let proc, marker, socket = null;
    if (kind === 'sample') {
      // The made-up world from this Qubic's own tools, running the idea's code.
      marker = path.join(d.ROOT, 'tools', 'mock.mjs');
      proc = spawn(process.execPath, [marker, '--root', b.dir, '--port', String(port), '--name', slug], { env: base, cwd: rd, detached: true, stdio: ['ignore', fd, fd] });
    } else {
      socket = `pv-${slug}`;
      const home = path.join(rd, 'preview-home');
      fs.mkdirSync(home, { recursive: true });
      marker = path.join(b.dir, 'server', 'index.js');
      proc = spawn(process.execPath, [marker], {
        env: { ...base, QUBIC_PORT: String(port), QUBIC_HOME: home, QUBIC_SOCKET: socket, QUBIC_INSTANCE: slug, TMUX_TMPDIR: tmuxDir(PREVIEW_TMUX) },
        cwd: os.homedir(), detached: true, stdio: ['ignore', fd, fd],
      });
    }
    fs.closeSync(fd);
    proc.unref();
    b.preview = { kind, port, url: `http://127.0.0.1:${port}`, pid: proc.pid, marker, socket, startedAt: Date.now(), state: 'starting' };
    previews.set(slug, proc);
    save();
    const tail = () => { try { return fs.readFileSync(log, 'utf8').slice(-3000); } catch { return ''; } };
    for (let i = 0; i < 150; i++) {
      if (proc.exitCode !== null || proc.signalCode) { b.preview = { ...b.preview, state: 'failed', error: tail() || 'The preview exited.' }; save(); return; }
      try {
        if ((await fetch(`${b.preview.url}/api/state`, { signal: AbortSignal.timeout(2000) })).ok) { b.preview.state = 'running'; save(); return; }
      } catch { /* starting */ }
      await sleep(200);
    }
    b.preview.state = 'failed'; b.preview.error = `No answer on port ${port} after 30 seconds.\n${tail()}`; save();
  }

  // A preview from before a restart: keep it only if it is still the process we started.
  (async () => {
    for (const [slug, b] of Object.entries(builds)) {
      const p = b.preview;
      if (!p) continue;
      if (!p.pid || !alive(p.pid) || !(await commandOf(p.pid)).includes(p.marker)) { b.preview = null; save(); }
    }
  })();

  // ---------- checks ----------
  async function runCheck(slug) {
    const b = builds[slug];
    checking = slug;
    const t0 = Date.now();
    b.check = { state: 'running', startedAt: t0, output: '' };
    save();
    let changedCheck = false;
    try {
      const diff = await git(b.dir, 'diff', '--name-only', b.base, '--', 'tools', 'package.json');
      const extra = await git(b.dir, 'ls-files', '--others', '--exclude-standard', '--', 'tools');
      changedCheck = !!(diff.trim() || extra.trim());
    } catch { /* treat as unchanged */ }
    const env = { PATH: process.env.PATH, HOME: os.homedir(), LANG: process.env.LANG || 'en_US.UTF-8', TERM: 'dumb', USER: process.env.USER || '', ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}), ...(process.env.CHROME ? { CHROME: process.env.CHROME } : {}) };
    await new Promise((resolve) => {
      const p = spawn('npm', ['run', '--silent', 'check'], { cwd: b.dir, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      const add = (c) => { out = clip(out + c.toString()); b.check.output = out; };
      p.stdout.on('data', add); p.stderr.on('data', add);
      const timer = setTimeout(() => { add('\nStopped: the check ran for more than 10 minutes.'); try { process.kill(-p.pid, 'SIGTERM'); } catch { /* gone */ } }, CHECK_LIMIT);
      p.on('error', (e) => { add(`\n${e.message}`); });
      p.on('close', (code) => {
        clearTimeout(timer);
        b.check = { state: 'done', ok: code === 0, code, at: Date.now(), ms: Date.now() - t0, output: out, changedCheck };
        save();
        resolve();
      });
    });
    checking = null;
  }

  // ---------- views ----------
  async function view(b) {
    let changes = null, commits = null, onlyMods = [];
    try {
      changes = (await git(b.dir, 'status', '--porcelain')).split('\n').filter(Boolean).length;
      commits = Number((await git(b.dir, 'rev-list', '--count', `${b.base}..HEAD`)).trim());
      // An idea that only adds mods/<name> can be installed as a mod, which survives updates.
      const files = commits ? (await git(b.dir, 'diff', '--name-only', `${b.base}..HEAD`)).split('\n').filter(Boolean) : [];
      if (files.length && files.every((f) => /^mods\/[a-z0-9][a-z0-9-]{0,31}\//.test(f))) onlyMods = [...new Set(files.map((f) => f.split('/')[1]))];
    } catch { /* folder gone */ }
    const live = await sessionLive(b);
    return {
      slug: b.slug, name: b.name, goal: b.goal, branch: b.branch, dir: b.dir, createdAt: b.createdAt,
      session: b.session, chat: live ? d.statusOf(b.session) : 'closed', goalState: b.goalState,
      preview: b.preview ? { kind: b.preview.kind, port: b.preview.port, url: b.preview.url, state: b.preview.state, error: b.preview.error || null } : null,
      check: b.check || null, changes, commits, onlyMods, keptAt: b.keptAt || null, exists: fs.existsSync(b.dir),
    };
  }

  const bad = (res, code, error, extra = {}) => res.status(code).json({ error, ...extra });
  const getBuild = (req, res) => {
    const { slug } = req.params;
    if (!SLUG_RE.test(slug) || !builds[slug]) { bad(res, 404, 'No such idea.'); return null; }
    return builds[slug];
  };

  app.get('/api/lab', async (_req, res) => {
    try {
      const a = await availability();
      const list = await Promise.all(Object.values(builds).sort((x, y) => y.createdAt - x.createdAt).map(view));
      res.json({ ...a, builds: list, checking, notebook: NOTEBOOK, tmux: { chats: CHAT_TMUX, previews: PREVIEW_TMUX } });
    } catch (e) { bad(res, 500, String(e.message || e)); }
  });

  // A new idea: its own copy of the Qubic you are running now, and a chat. Used by the dialog, the
  // occasional question and recipe imports.
  async function createIdea({ name: rawName = '', prompt = '' }) {
    const a = await availability();
    if (!a.available) throw Object.assign(new Error(a.why), { code: 409 });
    // One prompt is all it takes; the name comes from its first words.
    const goal = String(prompt || '').trim().slice(0, 4000);
    const name = (String(rawName || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || (goal ? nameFrom(goal) : '')).slice(0, 40);
    if (!name) throw Object.assign(new Error('Say what you would like to change.'), { code: 400 });
    const stem = slugify(name);
    let slug = stem;
    for (let n = 2; builds[slug] || fs.existsSync(path.join(BUILD_DIR, slug)) || await git(d.ROOT, 'show-ref', '--verify', '--quiet', `refs/heads/mine/${slug}`).then(() => true, () => false); n++) {
      slug = `${stem.slice(0, 24 - String(n).length - 1)}-${n}`;
    }
    const dir = path.join(BUILD_DIR, slug), branch = `mine/${slug}`;
    const base = (await git(d.ROOT, 'rev-parse', 'HEAD')).trim();
    await git(d.ROOT, 'worktree', 'add', '-q', '-b', branch, dir, base);
    // node_modules is shared with this copy. git keeps one exclude file for all worktrees, and the
    // ".gitignore" rule "node_modules/" does not match a link, so exclude the name itself.
    const exclude = path.join(path.resolve(d.ROOT, (await git(d.ROOT, 'rev-parse', '--git-common-dir')).trim()), 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    const ex = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
    if (!ex.split('\n').includes('node_modules')) fs.appendFileSync(exclude, `${ex && !ex.endsWith('\n') ? '\n' : ''}node_modules\n`);
    fs.symlinkSync(path.join(d.ROOT, 'node_modules'), path.join(dir, 'node_modules'));
    builds[slug] = { slug, name, goal, dir, branch, base, createdAt: Date.now(), session: null, goalState: goal ? 'waiting' : 'none', preview: null, check: null };
    save();
    builds[slug].session = await d.startSession(`Lab: ${name}`.slice(0, 40), dir, [], { lab: slug });
    save();
    if (goal) deliverGoal(slug);
    return { slug, id: builds[slug].session };
  }

  app.post('/api/lab/builds', async (req, res) => {
    try { res.json(await createIdea({ name: req.body?.name, prompt: req.body?.prompt ?? req.body?.goal })); }
    catch (e) { bad(res, e.code >= 400 ? e.code : 500, String(e.stderr || e.message || e)); }
  });

  // Open the idea's chat, starting it again if it was closed.
  app.post('/api/lab/builds/:slug/open', async (req, res) => {
    try {
      const b = getBuild(req, res); if (!b) return;
      if (!fs.existsSync(b.dir)) return bad(res, 410, 'This idea\'s folder is gone.');
      if (await sessionLive(b)) return res.json({ id: b.session });
      const m = b.session && d.loadMeta()[b.session];
      const args = m?.sessionId && /^[0-9a-f-]{36}$/i.test(m.sessionId) ? ['--resume', m.sessionId] : [];
      b.session = await d.startSession(`Lab: ${b.name}`.slice(0, 40), b.dir, args, { lab: b.slug, ...(m ? { reuseId: b.session, sessionId: m.sessionId } : {}) });
      save();
      if (b.goal && b.goalState !== 'sent') deliverGoal(b.slug);
      res.json({ id: b.session });
    } catch (e) { bad(res, 500, String(e.stderr || e.message || e)); }
  });

  // Answer Claude's "trust this folder?" with Yes. The real question has no numbers and may start on
  // "No, exit", so pressing Enter on it would quit Claude: move to the Yes line first.
  app.post('/api/lab/builds/:slug/trust', async (req, res) => {
    try {
      const b = getBuild(req, res); if (!b) return;
      if (!(await sessionLive(b))) return bad(res, 409, 'Open the chat first.');
      await d.pollPane(b.session);
      // The question as it is now: an earlier copy can still sit higher up in the scrollback.
      const lines = d.paneTail(b.session).split('\n');
      const yes = lines.findLastIndex((l) => /Yes, I trust this folder/.test(l));
      const sel = lines.findLastIndex((l, i) => i >= yes - 3 && /^\s*❯\s*\S/.test(l));
      if (yes < 0 || sel < 0 || !lines.some((l) => /Enter to confirm/.test(l))) return bad(res, 409, 'Claude is not asking to trust the folder right now.');
      const moves = yes > sel ? Array(yes - sel).fill('Down') : Array(sel - yes).fill('Up');
      await d.sendKeys(b.session, ...moves);
      await sleep(250);
      await d.pollPane(b.session);
      if (!/^\s*❯.*Yes, I trust this folder/.test(d.paneTail(b.session).split('\n').findLast((l) => /Yes, I trust this folder/.test(l)) || '')) {
        return bad(res, 409, 'Could not select "Yes, I trust this folder". Answer it in the chat.');
      }
      await d.sendKeys(b.session, 'Enter');
      if (b.goal && b.goalState !== 'sent') deliverGoal(b.slug);
      res.json({ ok: true });
    } catch (e) { bad(res, 500, String(e.stderr || e.message || e)); }
  });

  app.post('/api/lab/builds/:slug/goal', async (req, res) => {
    const b = getBuild(req, res); if (!b) return;
    if (!b.goal) return bad(res, 400, 'This idea has no goal to send.');
    if (!(await sessionLive(b))) return bad(res, 409, 'Open the chat first.');
    deliverGoal(b.slug);
    res.json({ ok: true });
  });

  app.post('/api/lab/builds/:slug/preview', async (req, res) => {
    try {
      const b = getBuild(req, res); if (!b) return;
      const kind = req.body?.kind === 'real' ? 'real' : 'sample';
      if (kind === 'real' && req.body?.confirm !== true) return bad(res, 400, 'A real preview needs confirmation.');
      if (!fs.existsSync(b.dir)) return bad(res, 410, 'This idea\'s folder is gone.');
      await startPreview(b.slug, kind);
      res.json((await view(b)).preview);
    } catch (e) { bad(res, 500, String(e.message || e)); }
  });

  app.delete('/api/lab/builds/:slug/preview', async (req, res) => {
    const b = getBuild(req, res); if (!b) return;
    await stopPreview(b.slug);
    res.json({ ok: true });
  });

  app.post('/api/lab/builds/:slug/check', async (req, res) => {
    const b = getBuild(req, res); if (!b) return;
    if (checking) return bad(res, 409, checking === b.slug ? 'The check is already running.' : 'Another idea\'s check is running. Try again when it is done.');
    if (!fs.existsSync(b.dir)) return bad(res, 410, 'This idea\'s folder is gone.');
    runCheck(b.slug);
    res.json({ ok: true });
  });

  app.delete('/api/lab/builds/:slug', async (req, res) => {
    try {
      const b = getBuild(req, res); if (!b) return;
      if (checking === b.slug) return bad(res, 409, 'Wait for the check to finish.');
      const real = realOr(b.dir);
      const exists = fs.existsSync(b.dir);
      if (exists && !inside(real, realOr(BUILD_DIR))) return bad(res, 400, 'Refusing to delete a folder outside Lab.');
      let dirty = [];
      if (exists) dirty = (await git(b.dir, 'status', '--porcelain')).split('\n').filter(Boolean);
      if (dirty.length && req.body?.discard !== dirty.length) {
        return bad(res, 409, `${dirty.length} uncommitted file(s) would be lost.`, { dirty: dirty.length, files: dirty.slice(0, 12).map((l) => l.slice(3)) });
      }
      await stopPreview(b.slug);
      if (b.session) await d.forgetSession(b.session);
      if (exists) {
        try { fs.unlinkSync(path.join(b.dir, 'node_modules')); } catch { /* not a link */ }
        await git(d.ROOT, 'worktree', 'remove', ...(dirty.length ? ['--force'] : []), b.dir);
      }
      await git(d.ROOT, 'worktree', 'prune').catch(() => {});
      let kept = false;
      const ahead = Number((await git(d.ROOT, 'rev-list', '--count', `${b.base}..${b.branch}`).catch(() => '0')).trim());
      if (ahead > 0) kept = true;
      else await git(d.ROOT, 'branch', '-D', b.branch).catch(() => {});
      fs.rmSync(runDir(b.slug), { recursive: true, force: true });
      delete builds[b.slug];
      save();
      res.json({ ok: true, keptBranch: kept ? b.branch : null, commits: ahead });
    } catch (e) { bad(res, 500, String(e.stderr || e.message || e)); }
  });

  app.get('/api/lab/notebook', (_req, res) => {
    try { res.json({ text: fs.readFileSync(NOTEBOOK, 'utf8'), path: NOTEBOOK }); } catch { res.json({ text: '', path: NOTEBOOK }); }
  });
  app.put('/api/lab/notebook', (req, res) => {
    const text = req.body?.text;
    if (typeof text !== 'string' || text.length > 100000) return bad(res, 400, 'bad request');
    fs.writeFileSync(`${NOTEBOOK}.tmp`, text); fs.renameSync(`${NOTEBOOK}.tmp`, NOTEBOOK);
    res.json({ ok: true });
  });

  // Lab's own previews end with Qubic.
  const stopAll = () => { for (const proc of previews.values()) { try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* gone */ } } };
  process.once('exit', stopAll);

  // Screenshots of an idea for a recipe: its code in the made-up world, in a headless browser.
  async function screenshots(dir, outDir) {
    const { startMock } = await import(path.join(d.ROOT, 'tools', 'mock.mjs'));
    const { launch: browser } = await import(path.join(d.ROOT, 'tools', 'chrome.mjs'));
    const mock = await startMock({ root: dir, isDefault: true });
    let page = null;
    try {
      page = await browser();
      await page.resize(1366, 768);
      await page.goto(mock.url);
      await page.waitFor("document.querySelectorAll('#active .card').length > 0", 'the home screen', 15000);
      await page.js("localStorage.setItem('qubic.prefs', JSON.stringify({ sound: false, alerts: false, labNudge: 'off' }))");
      await sleep(600);
      await page.screenshot(path.join(outDir, 'home.png'));
      await page.js("document.querySelector('#active .card').click()");
      await page.waitFor("document.querySelector('#msgs .msg')", 'a chat', 15000);
      await sleep(800);
      await page.screenshot(path.join(outDir, 'chat.png'));
      return ['home.png', 'chat.png'];
    } finally { page?.close(); mock.stop(); }
  }

  return {
    launch, availability, createIdea, screenshots, NOTE_DIR,
    getBuild: (slug) => (SLUG_RE.test(slug) ? builds[slug] || null : null),
    saveBuilds: save,
  };
}
