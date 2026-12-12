// Groups and teams. A group gathers sessions under one name and colour, like a group of browser tabs:
// shown as one card on the home screen until you open it, with shared notes (kept in Qubic's data
// folder) whose "Shared rules" every session in it follows. A team is a group with a job: a goal, a
// role for each member (product manager, developer, QA, security, code quality, DevOps, planner, or
// a custom one) and per-role briefs and permission settings.
// A role session's metadata carries { team: <group id>, role }, so startSession can launch it as that
// role (also on resume). A session is in at most one group.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sendWhenReady, whenReady } from './firstmessage.js';
import { makeTeams } from './teams.js';

const GROUP_RE = /^g[0-9a-f]{8}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/; // as server/index.js
const GOAL_WAIT = 10 * 60000; // a new folder first asks whether to trust it
// Soft on purpose: never Qubic's yellow (needs you), green (working) or red (errors).
export const GROUP_COLORS = ['#8ea2cc', '#8fb5a6', '#a89acb', '#c29bb8', '#c4b08f', '#8db4c2', '#c3a48c', '#c9959f', '#9a9aa6'];
const OLD_COLORS = { '#5b8cff': '#8ea2cc', '#ff4d4d': '#c9959f', '#fbbf24': '#c4b08f', '#4ade80': '#8fb5a6', '#ff9ad5': '#c29bb8', '#a78bfa': '#a89acb', '#4de1ff': '#8db4c2', '#ffa63d': '#c3a48c', '#9ca3af': '#9a9aa6' };

// edits: 'all' (changes code), 'tests' or 'ci' (only those files, by its brief), 'none' (reports in
// the notes; project edits are blocked in its settings).
export const ROLES = [
  { id: 'pm', as: 'product manager', name: 'Product manager', short: 'PM', edits: 'none', on: true,
    job: 'Turn the goal into clear requirements and acceptance criteria. Keep them current as decisions are made. Answer the team\'s questions about what to build.' },
  { id: 'dev', as: 'developer', name: 'Developer', short: 'Dev', edits: 'all', on: true,
    job: 'Build what the requirements describe, in small steps. Fix the bugs, security findings and review points the others report, and note in the notes what you changed.' },
  { id: 'qa', as: 'QA engineer', name: 'QA', short: 'QA', edits: 'tests', on: true,
    job: 'Write and run tests against the requirements, and try the app the way a user would. Report bugs with exact steps to reproduce. Change only test files.' },
  { id: 'sec', as: 'security reviewer', name: 'Security', short: 'Sec', edits: 'none', on: false,
    job: 'Look for vulnerabilities: secrets in code, unsafe input handling, injection, weak authentication, risky or outdated packages. Report each with where it is, why it matters and a suggested fix. Do not fix it yourself.' },
  { id: 'cq', as: 'code quality reviewer', name: 'Code quality', short: 'CQ', edits: 'none', on: false,
    job: 'Review structure, naming, readability, duplication and error handling. Suggest concrete improvements, most important first. Do not change the code yourself.' },
  { id: 'ops', as: 'DevOps engineer', name: 'DevOps', short: 'Ops', edits: 'ci', on: false,
    job: 'Own the build, CI and delivery: GitHub Actions or other CI workflows, build and deploy scripts, containers. Change only those files, and say what each change does.' },
  { id: 'plan', as: 'planner', name: 'Planner', short: 'Plan', edits: 'none', on: false,
    job: 'Look at the whole thing as a user would. Suggest what to improve or build next, and keep a short, ordered plan of next steps.' },
];
const ROLE = Object.fromEntries(ROLES.map((r) => [r.id, r]));
const EDITS = {
  all: 'You may change the project\'s code.',
  tests: 'Change only test files (and test setup). For anything else, report it in the notes.',
  ci: 'Change only CI, build and deploy files (for example .github/workflows, Dockerfile, build scripts). For anything else, report it in the notes.',
  none: 'Do not change the project\'s files: report in the team notes instead. Editing project files is blocked for you; the notes file is not.',
};
const CUSTOM_RE = /^x-[a-z0-9]{1,12}$/; // a custom role's id
// How a role session asks before acting. Never the mode that skips permissions.
export const MODES = [['default', 'Manual'], ['acceptEdits', 'Auto-accept edits'], ['plan', 'Plan']];
const MODE_OK = new Set(MODES.map(([m]) => m));
const defaultMode = (role) => (role === 'dev' ? 'acceptEdits' : 'default');
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

export function mountGroups(app, d) {
  const DIR = path.join(d.HOME, 'groups'); // the same folder as plain groups' notes
  const FILE = path.join(d.HOME, 'groups.json');
  fs.mkdirSync(DIR, { recursive: true });
  let groups = {};
  try { groups = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* none yet */ }
  const save = () => { fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(groups, null, 2)); fs.renameSync(`${FILE}.tmp`, FILE); };
  // A restart ends goal delivery that was in progress.
  for (const g of Object.values(groups)) {
    if (OLD_COLORS[g.color]) g.color = OLD_COLORS[g.color]; // groups made with the first, brighter colours
    if (g.team && (g.team.goalState === 'waiting' || g.team.goalState === 'trust')) g.team.goalState = 'unsent';
    if (g.creating) { delete g.creating; if (g.team) delete g.team.plan; } // stopped while starting
  }
  save();

  const teamDir = (id) => path.join(DIR, id);
  const notesFile = (id) => path.join(teamDir(id), 'notes.md');
  const bad = (res, code, error) => res.status(code).json({ error });
  const ordered = () => Object.values(groups).sort((a, b) => a.createdAt - b.createdAt);
  const groupOf = (sid) => Object.values(groups).find((g) => g.members.includes(sid)) || null;
  const nextColor = () => GROUP_COLORS.find((c) => !Object.values(groups).some((g) => g.color === c)) || GROUP_COLORS[Object.keys(groups).length % GROUP_COLORS.length];
  const live = async (sid) => !!sid && (await d.liveSessions()).has(sid) && !d.loadMeta()[sid]?.closedAt;

  // Sessions that no longer exist leave their groups; a plain group of fewer than two goes away.
  function prune() {
    const meta = d.loadMeta();
    let changed = false;
    for (const g of Object.values(groups)) {
      if (g.creating) continue; // a new team, still starting its roles
      const keep = g.members.filter((sid) => meta[sid]);
      if (keep.length !== g.members.length) { g.members = keep; changed = true; }
      if (g.team) for (const sid of Object.keys(g.team.roles)) if (!keep.includes(sid)) { delete g.team.roles[sid]; changed = true; }
      if (!g.team && g.members.length < 2) { delete groups[g.id]; changed = true; }
      else if (g.team && !g.members.length) { removeGroup(g.id, false); changed = true; }
      if (groups[g.id]?.team) teamFlow(g); // a role left: the hand-offs are wired again
    }
    if (changed) save();
  }
  function setRoleMark(sid, mark) {
    d.updateMeta((meta) => { if (!meta[sid]) return; if (mark) meta[sid].team = mark; else delete meta[sid].team; });
  }
  function leave(sid) {
    const g = groupOf(sid);
    if (!g) return;
    g.members = g.members.filter((x) => x !== sid);
    if (g.team?.roles[sid]) { delete g.team.roles[sid]; setRoleMark(sid, null); }
  }
  function removeGroup(id, persist = true) {
    const g = groups[id];
    if (!g) return;
    if (g.team) for (const sid of g.members) setRoleMark(sid, null);
    fs.rmSync(teamDir(id), { recursive: true, force: true });
    d.flows?.remove(id);
    delete groups[id];
    if (persist) save();
  }
  function newGroup({ name, members, team = null, color = null, tell = false }) {
    const id = `g${crypto.randomBytes(4).toString('hex')}`;
    for (const sid of members) leave(sid);
    groups[id] = { id, name, color: color || nextColor(), open: false, createdAt: Date.now(), members: [...members], team, tell };
    fs.mkdirSync(teamDir(id), { recursive: true });
    return groups[id];
  }

  // ---------- teams: briefs, settings, notes ----------
  const roleOf = (g, role) => ROLE[role] || g?.team?.custom?.[role] || null;
  const roleName = (g, role) => roleOf(g, role)?.name || role;
  // Custom roles from a request: [{ id: 'x-…', name, edits: 'all'|'none', job }].
  function customRoles(list) {
    const out = {};
    for (const c of Array.isArray(list) ? list : []) {
      const id = String(c?.id || ''), name = clean(c?.name, 30), job = String(c?.job || '').trim().slice(0, 2000);
      if (!CUSTOM_RE.test(id) || !name || !job) continue;
      out[id] = { id, name, short: name.slice(0, 12), as: name.toLowerCase(), edits: c.edits === 'none' ? 'none' : 'all', job, custom: true };
    }
    return out;
  }
  // While a new team is starting, its planned roles (not all started yet) are its roles.
  const teamRoles = (g) => (g.creating && g.team.plan ? g.team.plan : g.members.filter((sid) => g.team.roles[sid]).map((sid) => g.team.roles[sid]));
  const RULES = '## Shared rules\n\nEvery session in this group follows these (for example: code style, the branch to work on, files not to touch).\n\n- \n\n';
  function notesTemplate(g) {
    if (!g.team) return `# Group notes: ${g.name}\n\nShared by every session in this group. Each one reads this before a task.\n\n${RULES}## Notes\n\n`;
    return `# Team notes: ${g.name}\n\nThe team's ticket. Every role reads this before starting a task, follows the shared rules, and writes only in its own section. Keep entries short and dated. Qubic keeps Status, Bugs and changes and History up to date.\n\n## Goal\n\n${g.team.goal || '(not set)'}\n\n${RULES}${TICKET}## Decisions\n\n${roleSections(g)}`;
  }
  const TICKET = '## Requirements\n\n(The product manager writes the requirements and acceptance criteria here.)\n\n## Status\n\nNot started.\n\n## Bugs and changes\n\nNone open.\n\n## History\n\n';
  const roleSections = (g, have = '') => [...new Set(teamRoles(g))].map((r) => roleName(g, r)).filter((n) => !have.includes(`## ${n}\n`)).map((n) => `## ${n}\n\n`).join('');
  function ensureNotes(g) {
    fs.mkdirSync(teamDir(g.id), { recursive: true });
    const f = notesFile(g.id);
    if (!fs.existsSync(f)) { fs.writeFileSync(f, notesTemplate(g)); return; }
    if (!g.team) return;
    let text = fs.readFileSync(f, 'utf8');
    if (!text.includes('## Goal\n')) text += `\n## Goal\n\n${g.team.goal}\n\n`;
    for (const [name, body] of [['Requirements', '(The product manager writes the requirements and acceptance criteria here.)'], ['Status', 'Not started.'], ['Bugs and changes', 'None open.'], ['History', '']]) {
      if (!text.includes(`## ${name}\n`)) text += `\n## ${name}\n\n${body}\n`;
    }
    if (!text.includes('## Decisions\n')) text += '\n## Decisions\n\n';
    text += roleSections(g, text);
    fs.writeFileSync(f, text);
  }
  const othersOf = (g, sid) => g.members.filter((x) => x !== sid).map((x) => d.loadMeta()[x]?.name || x).join(', ') || 'none yet';
  // A session in a plain group (or without a role in a team): the group and its notes.
  function groupBrief(g, sid) {
    return `You are one of several Claude sessions the user grouped as "${g.name}" in Qubic. The others: ${othersOf(g, sid)}. The user passes work between you; you cannot message them directly.
Shared group notes: ${notesFile(g.id)}. Read them before each task and follow everything under "## Shared rules". When you do something the others should know about (a decision, a changed interface, a file you are working on), add one short dated line under "## Notes".`;
  }
  function brief(g, role, cwd) {
    const r = roleOf(g, role);
    const others = teamRoles(g).filter((x) => x !== role).map((x) => roleName(g, x)).join(', ') || 'none';
    return `You are the ${r.as} in a team of Claude sessions in Qubic, working on "${g.name}" in ${cwd}.
Team goal: ${g.team.goal || '(ask the user)'}
Your teammates (other Claude sessions): ${others}. You cannot message them directly: Qubic's team flow hands the work from one role to the next (or the user does).
Your job: ${g.team.briefs?.[role] || r.job}
${EDITS[r.edits]}
Shared team notes (the team's ticket): ${notesFile(g.id)}. Read them before each task and follow everything under "## Shared rules". Write only in the "## ${r.name}" section${role === 'pm' ? ' and "## Requirements"' : ''} (and "## Decisions" when the user agrees on something). Keep entries short and dated, newest first. Qubic writes "## Status", "## Bugs and changes" and "## History"; don't edit those.
Hand-offs are short: each bug, issue or change is one line (BUG b3 | file:line | repro: command | expected: … | got: …), with no long explanations. When a message from the team flow asks for them, end your reply with "SUMMARY: <one line>" and "SIGNAL: <word>". Otherwise, when you finish a piece of work, say in one line who should look at it next.`;
  }
  // Qubic's status line; the notes folder as an extra working folder that may be edited without asking (in settings, not --add-dir:
  // Claude asks about an --add-dir folder at every start); and for roles that do not change code,
  // edits to the project folder blocked (not when the notes would be inside it, e.g. a team in the
  // home folder). One Edit rule covers every editing tool. role null: a group member without a role.
  function settingsFor(g, role, cwd) {
    const file = path.join(teamDir(g.id), `settings-${role || 'member'}.json`);
    const base = JSON.parse(fs.readFileSync(d.SETTINGS_FILE, 'utf8'));
    const rel = path.relative(cwd, teamDir(g.id));
    const notesInside = !rel.startsWith('..') && !path.isAbsolute(rel);
    // the notes are Qubic's file, outside the project: writing them never needs asking
    const permissions = { ...(base.permissions || {}), additionalDirectories: [...(base.permissions?.additionalDirectories || []), teamDir(g.id)],
      allow: [...(base.permissions?.allow || []), `Edit(/${teamDir(g.id)}/**)`] };
    if (role && roleOf(g, role).edits === 'none' && !notesInside) permissions.deny = [...(base.permissions?.deny || []), `Edit(/${cwd}/**)`];
    fs.mkdirSync(teamDir(g.id), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...base, permissions }, null, 2));
    return file;
  }
  // Called by startSession: how to launch a session in a group (role: true for a team role, which
  // also gets its permission settings and Manual mode). null for a session in no group.
  function launch(sid, mark, cwd) {
    const g = (mark?.team && groups[mark.team]) || groupOf(sid);
    if (!g) return null;
    if (!(g.team && mark?.team === g.id && roleOf(g, mark.role))) {
      if (!g.members.includes(sid)) return null;
      ensureNotes(g);
      return { settings: settingsFor(g, null, cwd), prompt: groupBrief(g, sid) };
    }
    return {
      role: true,
      settings: settingsFor(g, mark.role, cwd),
      args: ['--permission-mode', MODE_OK.has(g.team.modes?.[mark.role]) ? g.team.modes[mark.role] : defaultMode(mark.role)],
      prompt: brief(g, mark.role, cwd),
    };
  }
  async function deliverGoal(id) {
    const g = groups[id];
    const lead = g?.members[0];
    if (!lead || !g.team?.goal) return;
    const text = `Team goal: ${g.team.goal}\n\nPlease write the requirements and acceptance criteria in your section of the team notes, then give me a short summary and any questions.`;
    await sendWhenReady(d, lead, text, {
      wait: GOAL_WAIT,
      stillWanted: () => !!groups[id],
      setState: (s) => { if (!groups[id]?.team) return; groups[id].team.goalState = s; save(); },
    });
  }

  // Tell running sessions they are in the group, where its notes are and to follow its rules.
  async function tell(g, sids) {
    for (const sid of sids) {
      if (g.team?.roles[sid] || !(await live(sid))) continue;
      const text = `You are now in a group of Claude sessions in Qubic: "${g.name}", with ${othersOf(g, sid)}.\n\nShared group notes: ${notesFile(g.id)}. Read them now, and in your work here follow everything under "## Shared rules". When you do something the others should know about, add one short dated line under "## Notes".\n\nReply in one line to confirm. Don't start any new work.`;
      sendWhenReady(d, sid, text, { wait: GOAL_WAIT, stillWanted: () => groups[g.id]?.members.includes(sid) });
    }
  }

  // Teams is experimental (Settings → Experimental). Off: no new teams or role changes, no hand-offs.
  const teamsOn = () => !d.teamsOn || d.teamsOn();
  const OFF = 'Teams is an experimental feature. Turn it on in Settings → Experimental.';
  const teamsOff = () => { for (const g of Object.values(groups)) if (g.team) d.flows?.stop(g.id); };

  // ---------- the team flow ----------
  const teams = d.flows ? makeTeams({ flows: d.flows, limits: d.limits || (() => null), group: (id) => groups[id], roleName, notesFile }) : null;
  if (d.flows) for (const id of d.flows.ids()) if (!groups[id]?.team) d.flows.remove(id); // its team is gone
  // (Re)build a team's flow when its roles change, unless it is running.
  function teamFlow(g, force = false) {
    if (!teams || !g.team) return;
    const f = d.flows.get(g.id);
    const key = JSON.stringify(Object.entries(g.team.roles).filter(([sid]) => g.members.includes(sid)));
    if (f && (f.run?.active || (!force && f.team?.key === key))) return;
    const nf = teams.buildFlow(g, { roleName, notesFile });
    nf.team.key = key;
    if (f?.brakes) nf.brakes = f.brakes;
    if (f?.team?.bugs) nf.team.bugs = f.team.bugs;
    d.flows.put(g.id, nf);
  }
  // A new team that hands off on its own: once every role is ready, the flow starts with the product manager.
  async function autoRun(id) {
    const g = groups[id];
    if (!g?.team || !teams) return;
    const sids = g.members.filter((sid) => g.team.roles[sid]);
    const lead = sids[0];
    const set = (s) => { if (!groups[id]?.team) return; groups[id].team.goalState = s; save(); };
    for (const sid of sids) {
      const ok = await whenReady(d, sid, { wait: GOAL_WAIT, stillWanted: () => !!groups[id], setState: sid === lead ? set : () => {} });
      if (!ok) { if (groups[id]?.team) set('unsent'); return; }
    }
    if (!teamsOn()) return set('unsent');
    try { d.flows.run(id); set('sent'); } catch { set('unsent'); }
  }

  // ---------- for /api/state ----------
  function markOf(sid, roleMark) {
    const g = groupOf(sid);
    if (!g) return null;
    const role = g.team && roleMark?.team === g.id && roleOf(g, roleMark.role) ? roleMark.role : null;
    return { id: g.id, role, short: role ? roleOf(g, role).short : null };
  }
  function summary() {
    prune();
    return ordered().map((g) => ({
      id: g.id, name: g.name, color: g.color, open: !!g.open, members: [...g.members],
      team: g.team ? { goal: g.team.goal, goalState: g.team.goalState || null, roles: { ...g.team.roles }, modes: { ...(g.team.modes || {}) }, run: (teamsOn() && teams?.view(g.id)) || null,
        custom: Object.fromEntries(Object.entries(g.team.custom || {}).map(([k, r]) => [k, { id: k, name: r.name, short: r.short, edits: r.edits, job: r.job }])) } : null,
    }));
  }

  // ---------- routes ----------
  const known = (sid) => ID_RE.test(String(sid)) && !!d.loadMeta()[sid];
  const group = (req, res) => {
    const g = GROUP_RE.test(req.params.id) ? groups[req.params.id] : null;
    if (!g) bad(res, 404, 'No such group.');
    return g;
  };

  app.get('/api/groups', (_req, res) => res.json({
    roles: ROLES.map(({ id, name, short, edits, on, job }) => ({ id, name, short, edits, on, job, mode: defaultMode(id) })),
    modes: MODES,
    colors: GROUP_COLORS,
    groups: summary(),
  }));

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
    if (added && g.tell) tell(g, [sid]);
    res.json({ ok: true });
  });
  // Drag a card out of its group.
  app.delete('/api/groups/:id/members/:sid', (req, res) => {
    const g = group(req, res); if (!g) return;
    if (g.members.includes(req.params.sid)) leave(req.params.sid);
    prune(); save();
    res.json({ ok: true });
  });
  // Ungroup: the sessions stay; a team's roles and notes go.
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

  // A new team: one new session per role, grouped, the product manager first and sent the goal.
  app.post('/api/teams', async (req, res) => {
    if (!teamsOn()) return bad(res, 403, OFF);
    try {
      const name = clean(req.body?.name, 30);
      const goal = String(req.body?.goal || '').trim().slice(0, 4000);
      let cwd = String(req.body?.cwd || '').trim();
      const custom = customRoles(req.body?.custom);
      const roles = [...new Set((Array.isArray(req.body?.roles) ? req.body.roles : []).map(String))].filter((r) => ROLE[r] || custom[r]);
      if (!name) return bad(res, 400, 'Give the team a name.');
      if (!goal) return bad(res, 400, 'Say what the team should work on.');
      if (roles.length < 2) return bad(res, 400, 'A team needs at least two roles.');
      const modes = {};
      for (const r of roles) modes[r] = MODE_OK.has(req.body?.modes?.[r]) ? req.body.modes[r] : defaultMode(r);
      const auto = req.body?.auto !== false;
      if (cwd.startsWith('~')) cwd = path.join(d.HOMEDIR, cwd.slice(1));
      cwd = path.resolve(cwd || d.HOMEDIR);
      if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) return bad(res, 400, `Folder not found: ${cwd}`);
      const briefs = {};
      for (const [r, text] of Object.entries(req.body?.briefs || {})) {
        if (ROLE[r] && roles.includes(r) && typeof text === 'string' && text.trim() && text.trim() !== ROLE[r].job) briefs[r] = text.trim().slice(0, 2000);
      }
      const order = [...ROLES.map((r) => r.id), ...Object.keys(custom)].filter((r) => roles.includes(r)); // the product manager first
      for (const k of Object.keys(custom)) if (!roles.includes(k)) delete custom[k];
      const g = newGroup({ name, members: [], team: { goal, briefs, custom, modes, roles: {}, goalState: 'waiting', plan: order } });
      g.creating = true;
      fs.mkdirSync(teamDir(g.id), { recursive: true });
      save();
      const startRole = async (role) => {
        const sid = await d.startSession(`${roleOf(g, role).short} · ${name}`, cwd, [], { team: { team: g.id, role } });
        g.members.push(sid); g.team.roles[sid] = role;
        save();
        return sid;
      };
      // The first role starts alone. In a folder Claude has not been told to trust yet it asks first
      // (the card says so); once you answer, the others start in a trusted folder and don't ask again.
      const first = await startRole(order[0]);
      res.json({ id: g.id, sessions: [first], starting: order.slice(1) });
      (async () => {
        const ready = await whenReady(d, first, { wait: GOAL_WAIT, stillWanted: () => !!groups[g.id], setState: (s) => { if (groups[g.id]?.team) { g.team.goalState = s; save(); } } });
        if (!groups[g.id]) return;
        try { if (ready) for (const role of order.slice(1)) { if (!groups[g.id]) return; await startRole(role); } }
        catch (e) { console.error('team start:', e); }
        delete g.creating; delete g.team.plan;
        if (!ready) g.team.goalState = 'unsent'; // the first role did not start (it was told No, or closed)
        save();
        ensureNotes(g);
        teamFlow(g, true);
        if (!ready) return;
        if (auto && teams) autoRun(g.id); else deliverGoal(g.id);
      })();
    } catch (e) {
      for (const g of Object.values(groups)) if (g.creating) delete g.creating; // whatever started stays grouped
      save();
      res.status(500).json({ error: String(e.stderr || e.message || e) });
    }
  });

  // Make an existing group a team: a goal and a role for each member (or none). Running members are
  // told their role now; their brief and permission settings apply in full from their next start.
  app.post('/api/groups/:id/team', (req, res) => {
    if (!teamsOn()) return bad(res, 403, OFF);
    const g = group(req, res); if (!g) return;
    const goal = String(req.body?.goal || '').trim().slice(0, 4000);
    if (!goal) return bad(res, 400, 'Say what the team should work on.');
    const want = req.body?.roles && typeof req.body.roles === 'object' ? req.body.roles : {};
    const custom = { ...(g.team?.custom || {}), ...customRoles(req.body?.custom) };
    const roles = {};
    for (const sid of g.members) if (ROLE[want[sid]] || custom[want[sid]]) roles[sid] = want[sid];
    for (const k of Object.keys(custom)) if (!Object.values(roles).includes(k)) delete custom[k];
    if (!Object.keys(roles).length) return bad(res, 400, 'Give at least one session a role.');
    const briefs = {};
    for (const [r, text] of Object.entries(req.body?.briefs || {})) if (ROLE[r] && typeof text === 'string' && text.trim() && text.trim() !== ROLE[r].job) briefs[r] = text.trim().slice(0, 2000);
    const before = g.team?.roles || {};
    const modes = {};
    for (const r of new Set(Object.values(roles))) modes[r] = MODE_OK.has(req.body?.modes?.[r]) ? req.body.modes[r] : g.team?.modes?.[r] || defaultMode(r);
    const goalChanged = g.team?.goal !== goal;
    g.team = { goal, briefs, custom, modes, roles, goalState: null };
    for (const sid of g.members) setRoleMark(sid, roles[sid] ? { team: g.id, role: roles[sid] } : null);
    ensureNotes(g);
    save();
    teamFlow(g, goalChanged);
    const meta = d.loadMeta();
    (async () => {
      for (const sid of Object.keys(roles)) {
        if (before[sid] === roles[sid] || !(await live(sid))) continue;
        const text = `You are now part of a team in Qubic.\n\n${brief(g, roles[sid], meta[sid].cwd)}\n\nReply in one or two lines to confirm your role. Don't start work until I ask.`;
        sendWhenReady(d, sid, text, { wait: GOAL_WAIT, stillWanted: () => groups[g.id]?.team?.roles[sid] === roles[sid] });
      }
    })();
    res.json({ ok: true });
  });

  app.get('/api/groups/:id/notes', (req, res) => {
    const g = group(req, res); if (!g) return;
    let text = ''; try { text = fs.readFileSync(notesFile(g.id), 'utf8'); } catch { /* gone */ }
    res.json({ text, path: notesFile(g.id) });
  });
  app.put('/api/groups/:id/notes', (req, res) => {
    const g = group(req, res); if (!g) return;
    if (typeof req.body?.text !== 'string') return bad(res, 400, 'No text.');
    fs.writeFileSync(notesFile(g.id), req.body.text);
    res.json({ ok: true });
  });

  return { launch, markOf, summary, order: ordered, teamsOff };
}
