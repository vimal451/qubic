// Claude accounts. Claude Code keeps its login in its config folder (CLAUDE_CONFIG_DIR, default ~/.claude).
// An account here is one more config folder, $QUBIC_HOME/accounts/<name>/. Its `projects` folder is a link to
// the default one, so every account sees the same conversations: switching a chat is closing it and resuming
// the same conversation under the other folder. Settings, skills, commands, agents, plugins, hooks and
// CLAUDE.md are links too. The login itself (.credentials.json, .claude.json) is never linked or copied.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { handoffMessage } from './agents.js';

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SHARED = ['projects', 'settings.json', 'skills', 'commands', 'agents', 'plugins', 'hooks', 'CLAUDE.md', 'file-history'];

export function mountAccounts(app, d) {
  const q = {
    sessions: d.sessions,
    route(method, p, handler) {
      app[method](`/api/claude-accounts${p}`, async (req, res) => {
        if (!d.on()) return res.status(403).json({ error: 'Claude accounts is off. Turn it on in Settings → Experimental.' });
        try { await handler(req, res); } catch (e) { if (!res.headersSent) res.status(500).json({ error: String(e.message || e) }); }
      });
    },
  };

  const HOME = process.env.QUBIC_HOME || path.join(os.homedir(), '.qubic');
  const ROOT_DIR = path.join(HOME, 'accounts');
  const FILE = path.join(HOME, 'accounts.json');
  const BASE = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'); // the default account
  const S = q.sessions;
  const CUR = path.join(HOME, 'accounts-current.json');
  const DEF = path.join(HOME, 'accounts-default.json'); // the nickname of the built-in login
  const defaultLabel = () => { try { return String(JSON.parse(fs.readFileSync(DEF, 'utf8')).label || '').slice(0, 40) || 'Default'; } catch { return 'Default'; } };
  const getCurrent = () => { try { const n = JSON.parse(fs.readFileSync(CUR, 'utf8')).account; return n && find(n) ? n : null; } catch { return null; } };
  const setCurrent = (n) => fs.writeFileSync(CUR, JSON.stringify({ account: n || null }), { mode: 0o600 });

  const load = () => { try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return Array.isArray(j) ? j : []; } catch { return []; } };
  const save = (list) => { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(list, null, 2), { mode: 0o600 }); };
  const find = (name) => load().find((a) => a.name === name) || null;
  const dirOf = (name) => path.join(ROOT_DIR, name);
  const kindOf = (a) => (a?.kind === 'gemini' ? 'gemini' : 'claude');
  // Claude: its own config folder. Gemini: only the name here; its key and folder are added when it starts (accountLaunch).
  const envFor = (name) => {
    const a = name && find(name);
    if (!a) return {};
    return kindOf(a) === 'gemini' ? { QUBIC_ACCOUNT: name } : { CLAUDE_CONFIG_DIR: dirOf(name), QUBIC_ACCOUNT: name };
  };
  const keyFile = (name) => path.join(dirOf(name), 'env');
  // Without a chosen sign-in method Gemini asks "How would you like to authenticate?" at every start.
  function chooseAuth(name) {
    const dir = path.join(dirOf(name), '.gemini'), f = path.join(dir, 'settings.json');
    let s = {}; try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* new */ }
    const want = fs.existsSync(keyFile(name)) ? 'gemini-api-key' : 'oauth-personal';
    if (s.security?.auth?.selectedType === want) return;
    s.security = { ...s.security, auth: { ...s.security?.auth, selectedType: want } };
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(f, JSON.stringify(s, null, 2), { mode: 0o600 });
  }
  S.accountLaunch((name) => {
    const a = find(name);
    if (!a || kindOf(a) !== 'gemini') return null;
    try { chooseAuth(name); } catch { /* Gemini will ask */ }
    return { agent: 'gemini', env: { GEMINI_CLI_HOME: dirOf(name) }, envFile: fs.existsSync(keyFile(name)) ? keyFile(name) : '' };
  });
  const accountOf = (m) => m?.env?.QUBIC_ACCOUNT || null;

  // Who is signed in there, read from the account's own folder. Nothing secret leaves this function.
  // The default account keeps its details in ~/.claude.json (beside the folder), the others inside their folder.
  const infoFile = (dir) => (dir === BASE && !process.env.CLAUDE_CONFIG_DIR ? path.join(os.homedir(), '.claude.json') : path.join(dir, '.claude.json'));
  function whoIs(dir) {
    let email = null, signedIn = false, uuid = null;
    try { signedIn = fs.existsSync(path.join(dir, '.credentials.json')); } catch { /* none */ }
    try {
      const j = JSON.parse(fs.readFileSync(infoFile(dir), 'utf8'));
      if (j.oauthAccount) { signedIn = true; email = j.oauthAccount.emailAddress || null; uuid = j.oauthAccount.accountUuid || null; }
    } catch { /* not there yet */ }
    return { signedIn, email, uuid };
  }
  // A Gemini account: an API key kept in a private file, or a Google login in its own folder (GEMINI_CLI_HOME).
  function whoGemini(name) {
    const dir = dirOf(name);
    let email = null, signedIn = fs.existsSync(keyFile(name));
    try { if (fs.existsSync(path.join(dir, '.gemini', 'oauth_creds.json'))) signedIn = true; } catch { /* none */ }
    try { email = JSON.parse(fs.readFileSync(path.join(dir, '.gemini', 'google_accounts.json'), 'utf8')).active || null; } catch { /* none */ }
    return { signedIn, email: email || (fs.existsSync(keyFile(name)) ? 'API key' : null), uuid: null };
  }
  const who = (a) => (kindOf(a) === 'gemini' ? whoGemini(a.name) : whoIs(dirOf(a.name)));
  const pub = ({ signedIn, email }) => ({ signedIn, email }); // what leaves the server: never the account id
  const same = (a, b) => (a.uuid && b.uuid ? a.uuid === b.uuid : !!a.email && !!b.email && a.email.toLowerCase() === b.email.toLowerCase());
  // Another saved account (or the default) signed in as the same person.
  const twinOf = (name) => {
    const mine = find(name), me = who(mine);
    if (!me.signedIn) return null;
    if (kindOf(mine) === 'claude' && same(me, whoIs(BASE))) return 'Default';
    // The same person on the same tool (a Gemini API key has no email to compare).
    const o = load().find((a) => a.name !== name && kindOf(a) === kindOf(mine) && me.email && me.email !== 'API key' && same(me, who(a)));
    return o ? o.label || o.name : null;
  };

  function prepare(name, kind) {
    const dir = dirOf(name);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(ROOT_DIR, 0o700); fs.chmodSync(dir, 0o700);
    if (kind === 'gemini') return; // nothing to share with Claude's folder
    for (const n of SHARED) {
      const target = path.join(BASE, n), link = path.join(dir, n);
      try { fs.lstatSync(link); continue; } catch { /* free */ }
      if (n === 'projects' || n === 'file-history') fs.mkdirSync(target, { recursive: true });
      if (fs.existsSync(target)) fs.symlinkSync(target, link);
    }
  }

  // New chats (and team members started later) run on the account chosen in the top bar.
  S.defaultEnv(() => (d.on() ? envFor(getCurrent()) : {}));

  q.route('get', '/accounts', async (_req, res) => {
    const meta = S.meta(), live = await S.live();
    const using = (name) => Object.entries(meta).filter(([id, m]) => live.has(id) && accountOf(m) === name).length;
    res.json({
      accounts: [
        { name: null, label: defaultLabel(), kind: 'claude', ...pub(whoIs(BASE)), sessions: using(null) },
        ...load().map((a) => ({ name: a.name, label: a.label || a.name, kind: kindOf(a), ...pub(who(a)), sessions: using(a.name) })),
      ],
      current: getCurrent(),
      sessions: Object.fromEntries(Object.entries(meta).map(([id, m]) => [id, accountOf(m)])),
    });
  });

  // Add an account and open a chat on it: Claude asks to sign in on its own at first start.
  q.route('post', '/accounts', async (req, res) => {
    const name = String(req.body?.name || '').trim().toLowerCase();
    const label = String(req.body?.label || '').trim().slice(0, 40);
    if (!NAME_RE.test(name)) return res.status(400).json({ error: 'Use 1 to 24 lowercase letters, digits or dashes.' });
    const list = load();
    if (list.some((a) => a.name === name)) return res.status(409).json({ error: 'That account already exists.' });
    const kind = req.body?.kind === 'gemini' ? 'gemini' : 'claude';
    const key = String(req.body?.apiKey || '').trim();
    if (key && (kind !== 'gemini' || !/^[A-Za-z0-9_-]{10,200}$/.test(key))) return res.status(400).json({ error: 'That does not look like a Gemini API key.' });
    prepare(name, kind);
    if (key) writeKey(name, key);
    list.push({ name, label: label || name, kind, addedAt: Date.now() });
    save(list);
    res.json({ ok: true, name });
  });

  // The key lives in a private file (mode 600); the session starts through sh, which loads it.
  const writeKey = (name, key) => fs.writeFileSync(keyFile(name), `GEMINI_API_KEY='${key}'\n`, { mode: 0o600 });

  q.route('delete', '/accounts/:name', async (req, res) => {
    const { name } = req.params;
    if (!NAME_RE.test(name) || !find(name)) return res.status(404).end();
    const live = await S.live();
    if (Object.entries(S.meta()).some(([id, m]) => live.has(id) && accountOf(m) === name)) {
      return res.status(409).json({ error: 'Chats are running on this account. Switch or close them first.' });
    }
    stopLogin(name);
    save(load().filter((a) => a.name !== name));
    if (getCurrent() === name) setCurrent(null);
    const dir = dirOf(name);
    if (path.dirname(dir) === ROOT_DIR) fs.rmSync(dir, { recursive: true, force: true }); // links are removed, never followed
    S.update((meta) => { for (const m of Object.values(meta)) if (accountOf(m) === name) { delete m.env; delete m.agent; } }); // closed chats go back to the default
    res.json({ ok: true });
  });

  q.route('post', '/current', (req, res) => {
    const account = req.body?.account || null;
    if (account && !find(account)) return res.status(400).json({ error: 'Unknown account.' });
    setCurrent(account);
    res.json({ ok: true });
  });

  // Nickname of the built-in login (the one Claude Code uses everywhere on this computer).
  q.route('put', '/default', (req, res) => {
    const label = String(req.body?.label || '').trim().slice(0, 40);
    fs.writeFileSync(DEF, JSON.stringify({ label: label || 'Default' }), { mode: 0o600 });
    res.json({ ok: true });
  });

  // Nickname.
  q.route('put', '/accounts/:name', (req, res) => {
    const list = load(), a = list.find((x) => x.name === req.params.name);
    const label = String(req.body?.label || '').trim().slice(0, 40);
    const key = String(req.body?.apiKey || '').trim();
    if (!a) return res.status(404).end();
    if (key) {
      if (kindOf(a) !== 'gemini' || !/^[A-Za-z0-9_-]{10,200}$/.test(key)) return res.status(400).json({ error: 'That does not look like a Gemini API key.' });
      writeKey(a.name, key);
    }
    if (!label && !key) return res.status(400).json({ error: 'Give it a nickname.' });
    if (label) a.label = label;
    save(list);
    res.json({ ok: true });
  });

  // Sign in without a chat: `claude auth login` runs in the account's folder. It prints a page to open, and
  // finishes by itself when the browser returns to this computer, or when the code it shows is pasted back.
  const logins = new Map(); // name -> { proc, url, status, note, timer }
  const stopLogin = (name) => { const l = logins.get(name); if (l) { clearTimeout(l.timer); try { l.proc.kill(); } catch { /* gone */ } } };
  q.route('post', '/accounts/:name/login', (req, res) => {
    const { name } = req.params;
    if (!NAME_RE.test(name) || !find(name)) return res.status(404).end();
    if (kindOf(find(name)) !== 'claude') return res.status(400).json({ error: 'Gemini accounts sign in with an API key, or in a chat on that account.' });
    stopLogin(name);
    const email = String(req.body?.email || '').trim();
    const args = ['auth', 'login', ...(/^[^\s@]+@[^\s@]+$/.test(email) ? ['--email', email] : [])];
    const proc = spawn('claude', args, { env: { ...process.env, ...envFor(name), BROWSER: 'true' }, stdio: ['pipe', 'pipe', 'pipe'], cwd: os.homedir() });
    const l = { proc, url: null, status: 'waiting', note: '', timer: setTimeout(() => stopLogin(name), 10 * 60 * 1000) };
    logins.set(name, l);
    const eat = (b) => {
      const t = b.toString().replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
      const u = t.match(/https:\/\/\S+\/oauth\/authorize\S*/); if (u && !l.url) l.url = u[0];
      l.note = (l.note + t).slice(-600);
    };
    proc.stdout.on('data', eat); proc.stderr.on('data', eat);
    proc.on('error', (e) => { l.status = 'failed'; l.note = String(e.message); });
    proc.on('exit', (code) => {
      clearTimeout(l.timer);
      if (code !== 0) { if (l.status === 'waiting') l.status = 'failed'; return; }
      const twin = twinOf(name);
      if (!twin) { l.status = 'done'; return; }
      // One person, one account: sign the new login out again and say so.
      l.status = 'duplicate'; l.note = `That is already the account "${twin}". Sign in with a different Claude account.`;
      const out = spawn('claude', ['auth', 'logout'], { env: { ...process.env, ...envFor(name) }, stdio: 'ignore', cwd: os.homedir() });
      out.on('error', () => {});
    });
    res.json({ ok: true });
  });
  q.route('get', '/accounts/:name/login', (req, res) => {
    const l = logins.get(req.params.name);
    if (!l) return res.json({ status: 'none' });
    res.json({ status: l.status, url: l.url, note: l.status === 'duplicate' ? l.note : l.status === 'failed' ? l.note.trim().split('\n').pop().slice(0, 200) : '' });
  });
  q.route('post', '/accounts/:name/login/code', (req, res) => {
    const l = logins.get(req.params.name);
    const code = String(req.body?.code || '').trim();
    if (!l || l.status !== 'waiting') return res.status(409).json({ error: 'No sign-in is waiting. Press Sign in again.' });
    if (!code || code.length > 500 || /[\r\n]/.test(code)) return res.status(400).json({ error: 'Paste the code from the sign-in page.' });
    l.proc.stdin.write(`${code}\n`);
    res.json({ ok: true });
  });
  q.route('delete', '/accounts/:name/login', (req, res) => { stopLogin(req.params.name); logins.delete(req.params.name); res.json({ ok: true }); });

  // A new chat on an account.
  q.route('post', '/new', async (req, res) => {
    const account = req.body?.account || null;
    if (account && !find(account)) return res.status(400).json({ error: 'Unknown account.' });
    const name = String(req.body?.name || '').trim().slice(0, 40) || 'session';
    let cwd = String(req.body?.cwd || '').trim() || os.homedir();
    if (cwd.startsWith('~')) cwd = path.join(os.homedir(), cwd.slice(1));
    cwd = path.resolve(cwd);
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) return res.status(400).json({ error: `Directory not found: ${cwd}` });
    res.json({ id: await S.start(name, cwd, [], { env: envFor(account) }) });
  });

  // Switch a chat to another account: close it, resume the same conversation there.
  q.route('post', '/switch', async (req, res) => {
    const id = String(req.body?.id || '');
    const account = req.body?.account || null;
    if (!ID_RE.test(id)) return res.status(400).end();
    const m = S.meta()[id];
    if (!m) return res.status(404).json({ error: 'Unknown session.' });
    if (account && !find(account)) return res.status(400).json({ error: 'Unknown account.' });
    // For now a chat moves only between accounts of the same tool: Claude to Claude, Gemini to Gemini.
    const toGemini = kindOf(account ? find(account) : null) === 'gemini', fromGemini = m.agent === 'gemini';
    if (toGemini !== fromGemini) return res.status(400).json({ error: `A ${fromGemini ? 'Gemini' : 'Claude'} chat can only move to another ${fromGemini ? 'Gemini' : 'Claude'} account for now. Start a new chat on a ${toGemini ? 'Gemini' : 'Claude'} account instead.` });
    const handoff = (await S.live()).has(id) ? await S.handoff(id) : { from: 'Claude', text: '' }; // before it is closed
    if ((await S.live()).has(id)) {
      if (S.status(id) !== 'idle' && !req.body?.force) {
        return res.status(409).json({ error: 'Claude is busy or waiting for an answer. Wait for it, or switch anyway.', busy: true });
      }
      await S.close(id); // remembers the conversation id from the snapshot
    }
    const sid = S.meta()[id]?.sessionId;
    if (!toGemini) { // Claude to Claude: the same conversation goes on
      if (!sid) return res.status(409).json({ error: 'This chat has no conversation yet, so there is nothing to continue. Start a new chat on that account instead.' });
      await S.start(m.name, m.cwd, ['--resume', sid], { reuseId: id, sessionId: sid, env: envFor(account) });
      return res.json({ ok: true, id });
    }
    // Gemini to Gemini: it cannot resume the other account's conversation here, so it is handed what happened.
    await S.start(m.name, m.cwd, [], { reuseId: id, sessionId: sid || null, env: envFor(account) });
    if (handoff.text) {
      const note = handoffMessage('Gemini', 'Gemini', handoff.text);
      S.sendWhenReady(id, note).catch(() => {}); // typed once the new tool is ready for input
    }
    res.json({ ok: true, id });
  });
}
