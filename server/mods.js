// Mods: small additions that survive updates and need no git. Each is a folder with a mod.json and
// up to three parts: client.js (runs in the page), style.css, and server.js (runs in Qubic's server,
// with your permissions). See docs/MODS.md for the hook API.
//
// Where they live:
//   ~/.qubic/mods/<name>   installed by you. Not loaded until you approve exactly these files; any
//                          change to them asks again.
//   <qubic>/mods/<name>    part of a version of Qubic's code (for example an idea that was kept).
//                          Loaded with that version, like the rest of its code.
// Safe mode (QUBIC_SAFE, `qubic start --safe`, or "Restart without mods") loads none of them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { pathToFileURL } from 'node:url';

export const MOD_API = 1;
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const PARTS = { client: 'client.js', style: 'style.css', server: 'server.js' };
const MAX_FILES = 200, MAX_BYTES = 2 << 20;

function walk(dir, rel = '', out = []) {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const r = path.join(rel, e.name);
    if (e.isDirectory()) walk(dir, r, out);
    else if (e.isFile()) out.push(r);
    if (out.length > MAX_FILES) throw new Error(`more than ${MAX_FILES} files`);
  }
  return out;
}

// One hash for every file in the folder: approval is for exactly these contents.
function hashDir(dir) {
  const h = crypto.createHash('sha256');
  let bytes = 0;
  for (const f of walk(dir).sort()) {
    const buf = fs.readFileSync(path.join(dir, f));
    bytes += buf.length;
    if (bytes > MAX_BYTES) throw new Error('larger than 2 MB');
    h.update(`${f}\0${buf.length}\0`).update(buf);
  }
  return h.digest('hex').slice(0, 16);
}

export function mountMods(app, d) {
  const USER_DIR = path.join(d.HOME, 'mods');
  const CODE_DIR = path.join(d.ROOT, 'mods');
  const FILE = path.join(d.HOME, 'mods.json');
  fs.mkdirSync(USER_DIR, { recursive: true });
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* none yet */ }
  const save = () => fs.writeFileSync(FILE, JSON.stringify(saved, null, 2));
  const loaded = new Map(); // key -> { hash, router, error }
  const key = (m) => `${m.source}:${m.name}`;

  function scan() {
    const mods = [];
    for (const [source, root] of [['user', USER_DIR], ['code', CODE_DIR]]) {
      let names = [];
      try { names = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { continue; }
      for (const name of names) {
        const dir = path.join(root, name);
        const m = { name, source, dir, parts: [], problems: [] };
        if (!NAME_RE.test(name)) { m.problems.push('Folder name must be lowercase letters, digits and "-".'); mods.push(m); continue; }
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(dir, 'mod.json'), 'utf8'));
          m.title = String(meta.name || name).slice(0, 60);
          m.description = String(meta.description || '').slice(0, 300);
          m.version = String(meta.version || '').slice(0, 20);
          m.api = Number(meta.api);
          if (m.api !== MOD_API) m.problems.push(`Written for mod API ${meta.api ?? '(none)'}; this Qubic has API ${MOD_API}.`);
        } catch (e) { m.problems.push(`mod.json: ${e.message}`); }
        for (const [part, file] of Object.entries(PARTS)) if (fs.existsSync(path.join(dir, file))) m.parts.push(part);
        try { m.hash = hashDir(dir); m.files = walk(dir).sort().slice(0, 30); } catch (e) { m.problems.push(e.message); }
        const s = saved[key(m)] || {};
        if (source === 'user') {
          m.approved = !!m.hash && s.approvedHash === m.hash;
          m.changed = !!s.approvedHash && !m.approved;
        } else m.approved = true; // part of the version of Qubic you are running
        m.enabled = m.approved && s.enabled !== false && !m.problems.length;
        m.active = m.enabled && !d.SAFE;
        mods.push(m);
      }
    }
    return mods;
  }

  async function loadServer(m) {
    const k = key(m);
    if (loaded.get(k)?.hash === m.hash) return;
    const router = express.Router();
    const entry = { hash: m.hash, router, error: null };
    loaded.set(k, entry);
    if (!m.parts.includes('server')) return;
    try {
      const mod = await import(`${pathToFileURL(path.join(m.dir, 'server.js')).href}?v=${m.hash}`);
      const api = {
        version: MOD_API, name: m.name,
        route(method, p, handler) {
          const verb = String(method).toLowerCase();
          if (!['get', 'post', 'put', 'delete'].includes(verb) || typeof p !== 'string' || !p.startsWith('/')) throw new Error('route(method, "/path", handler)');
          router[verb](p, async (req, res) => {
            try { await handler(req, res); } catch (e) { if (!res.headersSent) res.status(500).json({ error: String(e.message || e) }); }
          });
        },
        log: (...a) => console.log(`[mod ${m.name}]`, ...a),
        state: () => d.buildState(),
      };
      await (mod.default || mod.setup)?.(api);
    } catch (e) {
      entry.error = String(e.message || e).slice(0, 500);
      console.log(`[mod ${m.name}] failed to load: ${entry.error}`);
    }
  }

  // Server parts: loaded at start (unless in safe mode) and when approved.
  async function syncServer() {
    if (d.SAFE) return;
    for (const m of scan()) if (m.active) await loadServer(m);
  }

  const view = (m) => ({
    name: m.name, title: m.title || m.name, description: m.description || '', version: m.version || '', source: m.source, dir: m.dir,
    parts: m.parts, files: m.files || [], hash: m.hash || null, approved: m.approved, changed: !!m.changed, enabled: m.enabled, active: m.active,
    problems: m.problems, error: loaded.get(key(m))?.error || null,
  });

  app.get('/api/mods', (_req, res) => res.json({ api: MOD_API, safe: !!d.SAFE, dir: USER_DIR, mods: scan().map(view) }));

  // What the page should load.
  app.get('/api/mods/active', (_req, res) => {
    res.json(scan().filter((m) => m.active && (m.parts.includes('client') || m.parts.includes('style')))
      .map((m) => ({ name: m.name, source: m.source, hash: m.hash, client: m.parts.includes('client'), style: m.parts.includes('style') })));
  });

  app.get('/mods/:source/:name/:file', (req, res) => {
    const { source, name, file } = req.params;
    const m = scan().find((x) => x.source === source && x.name === name);
    if (!m || !m.active || !['client.js', 'style.css'].includes(file) || !m.parts.includes(file === 'client.js' ? 'client' : 'style')) return res.status(404).end();
    res.type(file.endsWith('.css') ? 'text/css' : 'application/javascript').set('cache-control', 'no-store');
    res.send(fs.readFileSync(path.join(m.dir, file)));
  });

  // A mod's own API: /api/mod/<name>/...  Answers only while the mod is active.
  app.use('/api/mod/:name', (req, res, next) => {
    const m = scan().find((x) => x.name === req.params.name && x.active);
    const entry = m && loaded.get(key(m));
    if (!entry || entry.hash !== m.hash || entry.error) return res.status(404).json({ error: 'No such active mod.' });
    entry.router(req, res, next);
  });

  const find = (req, res) => {
    const m = scan().find((x) => x.name === req.params.name && x.source === (req.body?.source || 'user'));
    if (!m) res.status(404).json({ error: 'No such mod.' });
    return m;
  };

  // Approve exactly the files you were shown (the hash must still match).
  app.post('/api/mods/:name/approve', async (req, res) => {
    const m = find(req, res); if (!m) return;
    if (m.source !== 'user') return res.status(400).json({ error: 'Mods in Qubic\'s code come with that version.' });
    if (m.problems.length) return res.status(409).json({ error: m.problems.join(' ') });
    if (!req.body?.hash || req.body.hash !== m.hash) return res.status(409).json({ error: 'The mod changed since you looked at it. Look again, then approve.' });
    saved[key(m)] = { approvedHash: m.hash, enabled: true, approvedAt: Date.now() };
    save();
    if (!d.SAFE) await loadServer({ ...m, approved: true, enabled: true, active: true });
    res.json(view(scan().find((x) => key(x) === key(m))));
  });

  app.post('/api/mods/:name/enable', async (req, res) => {
    const m = find(req, res); if (!m) return;
    const on = req.body?.on !== false;
    if (on && !m.approved) return res.status(409).json({ error: 'Approve it first.' });
    saved[key(m)] = { ...(saved[key(m)] || {}), enabled: on };
    save();
    if (on && !d.SAFE) await loadServer({ ...m, active: true });
    res.json(view(scan().find((x) => key(x) === key(m))));
  });

  // Remove an installed mod (only ever inside ~/.qubic/mods).
  app.delete('/api/mods/:name', (req, res) => {
    const m = find(req, res); if (!m) return;
    if (m.source !== 'user') return res.status(400).json({ error: 'Mods in Qubic\'s code are removed by changing that version.' });
    const real = fs.realpathSync(m.dir);
    if (path.dirname(real) !== fs.realpathSync(USER_DIR)) return res.status(400).json({ error: 'Refusing to remove a folder outside the mods folder.' });
    fs.rmSync(real, { recursive: true, force: true });
    delete saved[key(m)]; save();
    loaded.delete(key(m));
    res.json({ ok: true });
  });

  // Install a mod from a folder (used when keeping an idea that only adds mods/<name>). Not approved yet.
  function install(fromDir, name) {
    if (!NAME_RE.test(name)) throw new Error('Bad mod name.');
    const to = path.join(USER_DIR, name);
    if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true });
    fs.cpSync(fromDir, to, { recursive: true });
    return name;
  }

  syncServer();
  return { scan, install, USER_DIR };
}
