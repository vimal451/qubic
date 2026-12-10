// Groups. A group gathers sessions under one name and colour, like a group of browser tabs: shown as
// one card on the home screen, opened in a drawer under its row, with shared notes (kept in Qubic's
// data folder) whose "Shared rules" every session in it follows. A session is in at most one group.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sendWhenReady } from './firstmessage.js';

const GROUP_RE = /^g[0-9a-f]{8}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/; // as server/index.js
const TELL_WAIT = 10 * 60000; // how long a message about the group waits for the session to be idle
// Soft on purpose: never Qubic's yellow (needs you), green (working) or red (errors).
export const GROUP_COLORS = ['#8ea2cc', '#8fb5a6', '#a89acb', '#c29bb8', '#c4b08f', '#8db4c2', '#c3a48c', '#c9959f', '#9a9aa6'];
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

export function mountGroups(app, d) {
  const DIR = path.join(d.HOME, 'groups');
  const FILE = path.join(d.HOME, 'groups.json');
  fs.mkdirSync(DIR, { recursive: true });
  let groups = {};
  try { groups = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* none yet */ }
  const save = () => { fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(groups, null, 2)); fs.renameSync(`${FILE}.tmp`, FILE); };

  const groupDir = (id) => path.join(DIR, id);
  const notesFile = (id) => path.join(groupDir(id), 'notes.md');
  const bad = (res, code, error) => res.status(code).json({ error });
  const ordered = () => Object.values(groups).sort((a, b) => a.createdAt - b.createdAt);
  const groupOf = (sid) => Object.values(groups).find((g) => g.members.includes(sid)) || null;
  const nextColor = () => GROUP_COLORS.find((c) => !Object.values(groups).some((g) => g.color === c)) || GROUP_COLORS[Object.keys(groups).length % GROUP_COLORS.length];
  const live = async (sid) => !!sid && (await d.liveSessions()).has(sid) && !d.loadMeta()[sid]?.closedAt;

  // Sessions that no longer exist leave their groups; a group of fewer than two goes away.
  function prune() {
    const meta = d.loadMeta();
    let changed = false;
    for (const g of Object.values(groups)) {
      const keep = g.members.filter((sid) => meta[sid]);
      if (keep.length !== g.members.length) { g.members = keep; changed = true; }
      if (g.members.length < 2) { removeGroup(g.id, false); changed = true; }
    }
    if (changed) save();
  }
  function leave(sid) {
    const g = groupOf(sid);
    if (g) g.members = g.members.filter((x) => x !== sid);
  }
  function removeGroup(id, persist = true) {
    if (!groups[id]) return;
    fs.rmSync(groupDir(id), { recursive: true, force: true });
    delete groups[id];
    if (persist) save();
  }
  function newGroup({ name, members, color = null, tell = false }) {
    const id = `g${crypto.randomBytes(4).toString('hex')}`;
    for (const sid of members) leave(sid);
    groups[id] = { id, name, color: color || nextColor(), open: false, createdAt: Date.now(), members: [...members], tell };
    return groups[id];
  }

  // ---------- notes, and telling the sessions about them ----------
  const notesTemplate = (g) => `# Group notes: ${g.name}\n\nShared by every session in this group. Each one reads this before a task.\n\n## Shared rules\n\nEvery session in this group follows these (for example: code style, the branch to work on, files not to touch).\n\n- \n\n## Notes\n\n`;
  function ensureNotes(g) {
    fs.mkdirSync(groupDir(g.id), { recursive: true });
    if (!fs.existsSync(notesFile(g.id))) fs.writeFileSync(notesFile(g.id), notesTemplate(g));
  }
  const othersOf = (g, sid) => g.members.filter((x) => x !== sid).map((x) => d.loadMeta()[x]?.name || x).join(', ') || 'none yet';
  function groupBrief(g, sid) {
    return `You are one of several Claude sessions the user grouped as "${g.name}" in Qubic. The others: ${othersOf(g, sid)}. The user passes work between you; you cannot message them directly.
Shared group notes: ${notesFile(g.id)}. Read them before each task and follow everything under "## Shared rules". When you do something the others should know about (a decision, a changed interface, a file you are working on), add one short dated line under "## Notes".`;
  }
  // Called by startSession: a session in a group starts with the group's notes. null otherwise.
  function launch(sid) {
    const g = groupOf(sid);
    if (!g) return null;
    ensureNotes(g);
    return { addDirs: [groupDir(g.id)], prompt: groupBrief(g, sid) };
  }
  // Tell running sessions they are in the group, where its notes are and to follow its rules.
  async function tell(g, sids) {
    for (const sid of sids) {
      if (!(await live(sid))) continue;
      const text = `You are now in a group of Claude sessions in Qubic: "${g.name}", with ${othersOf(g, sid)}.\n\nShared group notes: ${notesFile(g.id)}. Read them now, and in your work here follow everything under "## Shared rules". When you do something the others should know about, add one short dated line under "## Notes".\n\nReply in one line to confirm. Don't start any new work.`;
      sendWhenReady(d, sid, text, { wait: TELL_WAIT, stillWanted: () => groups[g.id]?.members.includes(sid) });
    }
  }

  // ---------- for /api/state ----------
  function markOf(sid) {
    const g = groupOf(sid);
    return g ? { id: g.id } : null;
  }
  function summary() {
    prune();
    return ordered().map((g) => ({ id: g.id, name: g.name, color: g.color, open: !!g.open, members: [...g.members] }));
  }

  // ---------- routes ----------
  const known = (sid) => ID_RE.test(String(sid)) && !!d.loadMeta()[sid];
  const group = (req, res) => {
    const g = GROUP_RE.test(req.params.id) ? groups[req.params.id] : null;
    if (!g) bad(res, 404, 'No such group.');
    return g;
  };

  app.get('/api/groups', (_req, res) => res.json({ colors: GROUP_COLORS, groups: summary() }));

  // Drop a card on another: a new group of the two (or more).
  app.post('/api/groups', (req, res) => {
    const members = [...new Set((Array.isArray(req.body?.members) ? req.body.members : []).map(String))];
    if (members.length < 2 || !members.every(known)) return bad(res, 400, 'A group needs two or more sessions.');
    const meta = d.loadMeta();
    const name = clean(req.body?.name, 30) || path.basename(meta[members[0]].cwd) || 'Group';
    const color = GROUP_COLORS.includes(req.body?.color) ? req.body.color : null;
    const g = newGroup({ name, members, color, tell: req.body?.tell !== false });
    ensureNotes(g);
    save();
    if (g.tell) tell(g, members);
    res.json({ id: g.id });
  });

  app.patch('/api/groups/:id', (req, res) => {
    const g = group(req, res); if (!g) return;
    if (req.body?.name != null) { const n = clean(req.body.name, 30); if (!n) return bad(res, 400, 'Name cannot be empty.'); g.name = n; }
    if (req.body?.color != null) { if (!GROUP_COLORS.includes(req.body.color)) return bad(res, 400, 'Unknown colour.'); g.color = req.body.color; }
    if (req.body?.open != null) g.open = !!req.body.open;
    save();
    res.json({ ok: true });
  });

  // Drop a card on a group: it moves there (out of any other group).
  app.post('/api/groups/:id/members', (req, res) => {
    const g = group(req, res); if (!g) return;
    const sid = String(req.body?.session || '');
    if (!known(sid)) return bad(res, 400, 'Unknown session.');
    const added = !g.members.includes(sid);
    if (added) { leave(sid); g.members.push(sid); }
    prune(); save();
    if (added && g.tell && groups[g.id]) tell(g, [sid]);
    res.json({ ok: true });
  });
  // Drag a card out of its group.
  app.delete('/api/groups/:id/members/:sid', (req, res) => {
    const g = group(req, res); if (!g) return;
    if (g.members.includes(req.params.sid)) leave(req.params.sid);
    prune(); save();
    res.json({ ok: true });
  });
  // Ungroup: the sessions stay; the group's notes go.
  app.delete('/api/groups/:id', (req, res) => {
    const g = group(req, res); if (!g) return;
    removeGroup(g.id);
    res.json({ ok: true });
  });

  app.post('/api/groups/:id/close', async (req, res) => {
    const g = group(req, res); if (!g) return;
    for (const sid of g.members) if (await live(sid)) await d.closeSession(sid);
    res.json({ ok: true });
  });
  app.post('/api/groups/:id/resume', async (req, res) => {
    const g = group(req, res); if (!g) return;
    try {
      for (const sid of g.members) if (!(await live(sid))) await d.resumeSession(sid);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
  });

  app.get('/api/groups/:id/notes', (req, res) => {
    const g = group(req, res); if (!g) return;
    let text = ''; try { text = fs.readFileSync(notesFile(g.id), 'utf8'); } catch { /* gone */ }
    res.json({ text, path: notesFile(g.id) });
  });
  app.put('/api/groups/:id/notes', (req, res) => {
    const g = group(req, res); if (!g) return;
    if (typeof req.body?.text !== 'string') return bad(res, 400, 'No text.');
    ensureNotes(g);
    fs.writeFileSync(notesFile(g.id), req.body.text);
    res.json({ ok: true });
  });

  return { launch, markOf, summary, order: ordered };
}
