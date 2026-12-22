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
import { spawn } from 'node:child_process';
import { sendWhenReady, whenReady } from './firstmessage.js';
import { makeTeams, teamOrder, setSection } from './teams.js';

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
const MAX_ROLES = 12;
const KINDS = new Set(['lead', 'make', 'check']); // a designed team's steps (see server/teams.js)
// How a role session asks before acting. Never the mode that skips permissions. Auto is Claude Code's
// auto mode: it checks each action itself and asks only about risky ones (so a checking role is not
// stopped by every read-only command).
export const MODES = [['default', 'Manual'], ['acceptEdits', 'Auto-accept edits'], ['auto', 'Auto'], ['plan', 'Plan']];
const MODE_OK = new Set(MODES.map(([m]) => m));
// Which Claude model a role uses: '' is your Claude Code default; the others are Claude Code's aliases
// for the latest model of each family.
export const MODELS = [['', 'Default model'], ['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']];
const MODEL_OK = new Set(MODELS.map(([m]) => m).filter(Boolean));
const modelsFrom = (want, roles) => Object.fromEntries(roles.filter((r) => MODEL_OK.has(want?.[r])).map((r) => [r, want[r]]));
const modelArgs = (g, role) => (MODEL_OK.has(g.team?.models?.[role]) ? ['--model', g.team.models[role]] : []);
const defaultMode = (role) => (role === 'dev' ? 'acceptEdits' : 'default');
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

// ---------- the Team Architect: suggests a team for a goal ----------
// One short run of Claude Code in print mode, with no tools, answering in the shape below. You edit
// what it suggests before the team starts.
const DESIGN_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['roles', 'finalReview', 'reviewSendsBackTo', 'note'],
  properties: {
    roles: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'kind', 'job', 'edits', 'sendsBackTo', 'needs'], properties: {
      name: { type: 'string' }, kind: { type: 'string', enum: ['lead', 'make', 'check'] }, job: { type: 'string' },
      edits: { type: 'string', enum: ['all', 'none'] }, sendsBackTo: { type: 'array', items: { type: 'string' } }, needs: { type: 'string' },
    } } },
    finalReview: { type: 'boolean' }, reviewSendsBackTo: { type: 'array', items: { type: 'string' } }, note: { type: 'string' },
  },
};
const designPrompt = (goal, max) => `You design teams of AI agents. Each agent is a separate coding-assistant session. They all work in one shared project folder, where each can read and write files and run commands, and they share one notes file. The work passes from one agent to the next in the order you give; checking agents can send problems back to an earlier agent to fix.

Design a team for this goal:
${goal}

Rules:
- At most ${max} roles; fewer if fewer do the job well. List them in the order the work flows.
- The first role is the lead (kind "lead"): it turns the goal into a plan with checkable requirements. Only the first role is the lead.
- A "make" role produces something: files, code, documents, scripts or media. A "check" role reviews earlier work and reports problems; it does not make the main work.
- sendsBackTo: for a check role, the exact names of the one or two earlier make roles that fix what it finds. Empty for other roles, or when nobody earlier could fix it.
- finalReview: true if the lead should check the finished work at the end. reviewSendsBackTo: up to two make roles that fix what that review finds.
- edits: "all" if the role creates or changes files in the project folder, "none" if it only reports in the notes.
- job: one to three concrete sentences: what it makes or checks, and where it saves its work in the project folder.
- needs: tools, accounts or keys the role needs on this computer that a coding assistant does not have by itself (for example a text-to-speech service, ffmpeg, an image generator, a design program). Empty if none.
- Anything outward-facing (publishing, uploading, sending, buying, signing) is prepared only, never done: the user does it.
- note: one or two plain sentences for the user: what the team will deliver, and anything it cannot do.
- Names are short (at most 30 characters). Write in the language of the goal.`;
export function runArchitect(goal, max, cwd) {
  return new Promise((resolve, reject) => {
    const args = ['-p', designPrompt(goal, max), '--output-format', 'json', '--json-schema', JSON.stringify(DESIGN_SCHEMA), '--tools', '', '--no-session-persistence'];
    let out = '', err = '';
    const p = spawn('claude', args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { p.kill('SIGTERM'); reject(new Error('The Team Architect took too long. Try again, or choose the roles yourself.')); }, 240000);
    p.stdout.on('data', (b) => { out += b; });
    p.stderr.on('data', (b) => { err += b; });
    p.on('error', (e) => { clearTimeout(timer); reject(new Error(e.code === 'ENOENT' ? 'Claude Code was not found on this computer.' : e.message)); });
    p.on('close', () => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(out);
        if (j.is_error) throw new Error(String(j.result || 'no answer'));
        const design = j.structured_output || JSON.parse(String(j.result || '').replace(/^```(?:json)?\s*|\s*```$/g, ''));
        resolve(design);
      } catch (e) { reject(new Error(`The Team Architect gave no usable answer: ${String(e.message || err || out).trim().slice(0, 200)}`)); }
    });
  });
}
// The suggestion, made safe: ids for the roles, at most `max`, one lead (the first), back links only to earlier makers.
export function normalizeDesign(raw, max) {
  const list = (Array.isArray(raw?.roles) ? raw.roles : []).slice(0, max);
  const roles = [], byName = new Map();
  for (const x of list) {
    let name = clean(x?.name, 30) || `Role ${roles.length + 1}`;
    for (let i = 2; [...byName.keys()].includes(name.toLowerCase()); i++) name = `${clean(x?.name, 27)} ${i}`;
    const kind = roles.length === 0 ? 'lead' : KINDS.has(x?.kind) && x.kind !== 'lead' ? x.kind : 'make';
    const r = { id: `x-${crypto.randomBytes(4).toString('hex')}`, name, kind, edits: x?.edits === 'none' ? 'none' : 'all',
      job: String(x?.job || '').trim().slice(0, 2000) || `Do the ${name} part of the goal.`, needs: clean(x?.needs, 300), back: [] };
    r.mode = r.kind === 'make' && r.edits === 'all' ? 'acceptEdits' : 'default';
    const earlier = roles.filter((p) => p.kind !== 'check');
    if (kind === 'check') r.back = [...new Set((Array.isArray(x?.sendsBackTo) ? x.sendsBackTo : []).map((n) => earlier.find((p) => p.name.toLowerCase() === String(n).trim().toLowerCase())?.id).filter(Boolean))].slice(0, 2);
    roles.push(r); byName.set(name.toLowerCase(), r);
  }
  const makers = roles.filter((p) => p.kind === 'make');
  const reviewBack = [...new Set((Array.isArray(raw?.reviewSendsBackTo) ? raw.reviewSendsBackTo : []).map((n) => makers.find((p) => p.name.toLowerCase() === String(n).trim().toLowerCase())?.id).filter(Boolean))].slice(0, 2);
  return { roles, review: !!raw?.finalReview && roles.length > 1, reviewBack, note: clean(raw?.note, 600) };
}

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
  // A role's definition. A built-in role can be renamed for a team (team.names): its new name is
  // also what the role is called in its brief, its notes section and the flow.
  const roleOf = (g, role) => {
    const base = ROLE[role] || g?.team?.custom?.[role] || null;
    const n = base && ROLE[role] && g?.team?.names?.[role];
    if (base && !ROLE[role]) return { ...base, short: base.name }; // older teams saved a cut-off short name
    return n ? { ...base, name: n, short: n, as: n.toLowerCase() } : base;
  };
  const roleName = (g, role) => roleOf(g, role)?.name || role;
  // Custom roles from a request: [{ id: 'x-…', name, edits: 'all'|'none', job }].
  function customRoles(list) {
    const out = {};
    for (const c of Array.isArray(list) ? list : []) {
      const id = String(c?.id || ''), name = clean(c?.name, 30), job = String(c?.job || '').trim().slice(0, 2000);
      if (!CUSTOM_RE.test(id) || !name || !job) continue;
      out[id] = { id, name, short: name, as: name.toLowerCase(), edits: c.edits === 'none' ? 'none' : 'all', job, custom: true };
    }
    return out;
  }
  // While a new team is starting, its planned roles (not all started yet) are its roles.
  const teamRoles = (g) => (g.team.order?.length ? g.team.order : g.creating && g.team.plan ? g.team.plan : g.members.filter((sid) => g.team.roles[sid]).map((sid) => g.team.roles[sid]));
  const leadOf = (g) => (g.team.pipeline ? g.team.pipeline.find((p) => p.kind === 'lead')?.role : 'pm') || null;
  const REQS = (g) => (g.team?.pipeline ? '(The lead writes the plan and how to tell it is done here.)' : '(The product manager writes the requirements and acceptance criteria here.)');
  const RULES = '## Shared rules\n\nEvery session in this group follows these (for example: code style, the branch to work on, files not to touch).\n\n- \n\n';
  function notesTemplate(g) {
    if (!g.team) return `# Group notes: ${g.name}\n\nShared by every session in this group. Each one reads this before a task.\n\n${RULES}## Notes\n\n`;
    return `# Team notes: ${g.name}\n\nThe team's ticket. Every role reads this before starting a task, follows the shared rules, and writes only in its own section. Keep entries short and dated. Qubic keeps Status, Bugs and changes and History up to date.\n\n## Goal\n\n${g.team.goal || '(not set)'}\n\n${RULES}${TICKET(g)}## Decisions\n\n${roleSections(g)}`;
  }
  const TICKET = (g) => `## Requirements\n\n${REQS(g)}\n\n## Status\n\nNot started.\n\n## Bugs and changes\n\nNone open.\n\n## History\n\n`;
  const roleSections = (g, have = '') => [...new Set(teamRoles(g))].map((r) => roleName(g, r)).filter((n) => !have.includes(`## ${n}\n`)).map((n) => `## ${n}\n\n`).join('');
  // A team's goal, kept in its notes: the Goal section follows the goal when the goal is changed.
  // Headings in the goal are demoted so they cannot split the notes into more sections.
  function syncGoal(g) {
    const f = notesFile(g.id);
    if (!g.team?.goal || !fs.existsSync(f)) return;
    fs.writeFileSync(f, setSection(fs.readFileSync(f, 'utf8'), 'Goal', g.team.goal.replace(/^## /gm, '### ')));
  }
  function ensureNotes(g) {
    fs.mkdirSync(teamDir(g.id), { recursive: true });
    const f = notesFile(g.id);
    if (!fs.existsSync(f)) { fs.writeFileSync(f, notesTemplate(g)); return; }
    if (!g.team) return;
    let text = fs.readFileSync(f, 'utf8');
    if (!text.includes('## Goal\n')) text += `\n## Goal\n\n${g.team.goal}\n\n`;
    for (const [name, body] of [['Requirements', REQS(g)], ['Status', 'Not started.'], ['Bugs and changes', 'None open.'], ['History', '']]) {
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
Shared team notes (the team's ticket): ${notesFile(g.id)}. Read them before each task and follow everything under "## Shared rules". Write only in the "## ${r.name}" section${role === leadOf(g) ? ' and "## Requirements"' : ''} (and "## Decisions" when the user agrees on something). Keep entries short and dated, newest first. Qubic writes "## Status", "## Bugs and changes" and "## History"; don't edit those.
Hand-offs are short: ${g.team.pipeline ? 'each problem is one line (FIX f3 | for: <role that fixes it> | where | what is wrong | what it should be)' : 'each bug, issue or change is one line (BUG b3 | file:line | repro: command | expected: … | got: …)'}, with no long explanations. When a message from the team flow asks for them, end your reply with "SUMMARY: <one line>" and "SIGNAL: <word>". Otherwise, when you finish a piece of work, say in one line who should look at it next.`;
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
      args: ['--permission-mode', MODE_OK.has(g.team.modes?.[mark.role]) ? g.team.modes[mark.role] : defaultMode(mark.role), ...modelArgs(g, mark.role)],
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
  const teams = d.flows ? makeTeams({ flows: d.flows, limits: d.limits || (() => null), group: (id) => groups[id], roleName, notesFile, ensureRole: (gid, role, o) => ensureRole(gid, role, o),
    afterRun: (gid) => { const g = groups[gid]; if (g?.team?.rewire) { delete g.team.rewire; save(); teamFlow(g, true); } } }) : null;
  if (d.flows) for (const id of d.flows.ids()) if (!groups[id]?.team) d.flows.remove(id); // its team is gone
  // (Re)build a team's flow when its roles change, unless it is running.
  function teamFlow(g, force = false) {
    if (!teams || !g.team) return;
    const f = d.flows.get(g.id);
    // the roles in order and how they hand off; which session plays a role is looked up when its turn comes
    // (and their names, which the flow's blocks and messages use)
    const key = JSON.stringify([teamOrder(g), g.team.pipeline || null, !!g.team.review, g.team.reviewBack || null, teamOrder(g).map((r) => roleName(g, r))]);
    if (f?.run?.active) { if (force || f.team?.key !== key) { g.team.rewire = true; save(); } return false; } // wired again when the run ends
    if (f && !force && f.team?.key === key) return false;
    const nf = teams.buildFlow(g, { roleName, notesFile });
    nf.team.key = key;
    if (f?.brakes) nf.brakes = f.brakes;
    if (f?.team?.bugs) nf.team.bugs = f.team.bugs;
    if (f?.team && !f.run?.paused) { nf.team.state = f.team.state; nf.team.status = f.team.status; }
    // each role keeps its turns (a software team's kinds match a designed team's)
    const KIND = { start: 'lead', dev: 'make', qa: 'check', review: 'check' };
    const keyOf = (fl, n) => { const m = fl.team?.nodes?.[n.id]; return m && `${m.role}:${KIND[m.kind] || m.kind}`; };
    const hist = new Map();
    for (const n of f?.nodes || []) if (n.hist?.length && keyOf(f, n)) hist.set(keyOf(f, n), n.hist);
    for (const n of nf.nodes) if (hist.has(keyOf(nf, n))) n.hist = hist.get(keyOf(nf, n));
    d.flows.put(g.id, nf);
    return true;
  }
  // A software team (no pipeline) as a designed one: product manager leads, developer makes, the
  // others check and send fixes to the developer, the product manager reviews.
  function standardPipeline(g) {
    const order = teamOrder(g).filter((r) => roleOf(g, r));
    const sorted = [...order.filter((r) => r === 'pm'), ...order.filter((r) => r === 'dev'), ...order.filter((r) => r !== 'pm' && r !== 'dev')];
    const dev = sorted.includes('dev');
    return sorted.map((role) => ({ role, kind: role === 'pm' ? 'lead' : role === 'dev' ? 'make' : 'check', back: role !== 'pm' && role !== 'dev' && dev ? ['dev'] : [] }));
  }
  // Everything Edit team shows: the roles in order, how each hands off, which session plays it, and
  // the group's sessions without a role. A card renamed by you suggests its role's name.
  function lineupOf(g) {
    const meta = d.loadMeta();
    const pipe = g.team.pipeline || standardPipeline(g);
    const rows = pipe.filter((p) => roleOf(g, p.role)).map((p) => {
      const r = roleOf(g, p.role);
      const sid = g.members.find((x) => g.team.roles[x] === p.role) || '';
      const card = meta[sid]?.name || '';
      const auto = !card || card === r.name || card === `${r.short} · ${g.name}` || card.endsWith(` · ${g.name}`);
      return { role: p.role, builtIn: !!ROLE[p.role], name: auto ? r.name : clean(card, 30), kind: p.kind, back: p.back || [], edits: r.edits,
        job: (ROLE[p.role] && g.team.briefs?.[p.role]) || r.job, mode: g.team.modes?.[p.role] || defaultMode(p.role), model: g.team.models?.[p.role] || '', session: sid, card };
    });
    const hasDev = rows.some((x) => x.role === 'dev');
    return {
      goal: g.team.goal, rows,
      review: g.team.pipeline ? !!g.team.review : rows[0]?.kind === 'lead' && rows.length > 1,
      reviewBack: g.team.pipeline ? g.team.reviewBack || [] : hasDev ? ['dev'] : [],
      unassigned: g.members.filter((sid) => !g.team.roles[sid]).map((sid) => ({ session: sid, name: meta[sid]?.name || sid })),
      running: !!d.flows?.get(g.id)?.run?.active,
    };
  }
  // Your card renamed: a role's card and its role keep one name.
  function renamed(sid, name) {
    const g = groupOf(sid), role = g?.team?.roles[sid];
    if (!role || !teamsOn() || !roleOf(g, role)) return;
    const n = clean(String(name).split(` · ${g.name}`)[0], 30);
    const r = roleOf(g, role);
    if (!n || n === r.name || n === r.short) return;
    if (ROLE[role]) (g.team.names ||= {})[role] = n;
    else Object.assign(g.team.custom[role], { name: n, short: n, as: n.toLowerCase() });
    save(); ensureNotes(g); teamFlow(g);
  }
  // A role's session for its turn: running already, reopened (it was closed), or started now (a role
  // starts only when the work first reaches it). With team.rest the other roles close meanwhile, so
  // only the role at work is open; each reopens with its conversation when the work comes back.
  // A role's card: its name (short for a built-in role, whole for your own) and the team's.
  const cardName = (g, role) => `${ROLE[role] && !g.team.names?.[role] ? roleOf(g, role).short : roleName(g, role)} · ${g.name}`;
  const roleCwd = (g) => g.team.cwd || d.loadMeta()[g.members[0]]?.cwd || d.HOMEDIR;
  async function startRole(g, role) {
    // The team runs on one account: the one its first role is on (a role started later, on its turn or after the
    // group was closed, joins it). With no role yet, the account chosen now applies (left to startSession).
    const meta = d.loadMeta(), first = g.members.find((m) => g.team.roles[m] && meta[m]);
    const env = first ? (meta[first].env?.CLAUDE_CONFIG_DIR ? meta[first].env : {}) : undefined;
    const sid = await d.startSession(cardName(g, role), roleCwd(g), [], { team: { team: g.id, role }, env });
    g.members.push(sid); g.team.roles[sid] = role;
    save();
    return sid;
  }
  async function ensureRole(gid, role, { live: still = () => true, setState = () => {} } = {}) {
    const g = groups[gid];
    if (!g?.team || !roleOf(g, role)) return { err: 'That role is no longer in the team.' };
    let sid = g.members.find((x) => g.team.roles[x] === role) || null;
    try {
      if (g.team.rest) for (const other of g.members) if (other !== sid && g.team.roles[other] && (await live(other))) await d.closeSession(other);
      if (!still()) return {};
      if (sid && (await live(sid))) return { id: sid };
      if (sid) await d.resumeSession(sid); else sid = await startRole(g, role);
    } catch (e) { return { err: `Could not start ${roleName(g, role)}: ${e.message || e}` }; }
    const ok = await whenReady(d, sid, { wait: GOAL_WAIT, stillWanted: () => still() && !!groups[gid], setState: (s) => setState(s === 'trust' ? 'needs' : 'running') });
    if (!ok) return still() && groups[gid] ? { err: `${roleName(g, role)} did not start (closed, or a question was not answered in time).` } : {};
    return { id: sid };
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
      team: g.team ? { goal: g.team.goal, goalState: g.team.goalState || null, roles: { ...g.team.roles }, modes: { ...(g.team.modes || {}) }, models: { ...(g.team.models || {}) }, run: (teamsOn() && teams?.view(g.id)) || null,
        later: g.creating ? [] : teamOrder(g).filter((r) => !g.members.some((sid) => g.team.roles[sid] === r)).map((r) => ({ id: r, name: roleName(g, r) })),
        designed: !!g.team.pipeline, rest: !!g.team.rest, rewire: !!g.team.rewire,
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
    modes: MODES, models: MODELS,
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

  // A designed team's steps from a request: [{ role, kind, back }] over the team's roles, in order.
  // One lead at most (the first); a check sends back only to earlier roles that are not checks.
  function pipelineOf(list, roles) {
    if (!Array.isArray(list) || !list.length) return null;
    const out = [];
    for (const p of list) {
      const role = String(p?.role || '');
      if (!roles.includes(role) || out.some((x) => x.role === role)) continue;
      let kind = KINDS.has(p.kind) ? p.kind : 'make';
      if (kind === 'lead' && out.length) kind = 'make';
      const earlier = out.filter((x) => x.kind !== 'check').map((x) => x.role);
      const back = kind === 'check' ? [...new Set((Array.isArray(p.back) ? p.back : []).map(String))].filter((b) => earlier.includes(b)).slice(0, 2) : [];
      out.push({ role, kind, back });
    }
    return out.length >= 2 ? out : null;
  }

  // A new team: a session per role, grouped, the lead (product manager) first; every role starts, one
  // after the other. With onTurn (and automatic hand-offs) only the first starts now and each other
  // role when the work first reaches it: lighter for a big team, but its card shows up only then.
  app.post('/api/teams', async (req, res) => {
    if (!teamsOn()) return bad(res, 403, OFF);
    try {
      const name = clean(req.body?.name, 30);
      const goal = String(req.body?.goal || '').trim().slice(0, 4000);
      let cwd = String(req.body?.cwd || '').trim();
      const custom = customRoles(req.body?.custom);
      const roles = [...new Set((Array.isArray(req.body?.roles) ? req.body.roles : []).map(String))].filter((r) => ROLE[r] || custom[r]).slice(0, MAX_ROLES);
      if (!name) return bad(res, 400, 'Give the team a name.');
      if (!goal) return bad(res, 400, 'Say what the team should work on.');
      if (roles.length < 2) return bad(res, 400, 'A team needs at least two roles.');
      const pipeline = pipelineOf(req.body?.pipeline, roles);
      if (req.body?.pipeline && !pipeline) return bad(res, 400, 'A designed team needs at least two roles in order.');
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
      // the order of work: a designed team's own, else the product manager first
      const order = pipeline ? pipeline.map((p) => p.role) : [...ROLES.map((r) => r.id), ...Object.keys(custom)].filter((r) => roles.includes(r));
      for (const k of Object.keys(custom)) if (!order.includes(k)) delete custom[k];
      const team = { goal, briefs, custom, modes, models: modelsFrom(req.body?.models, roles), roles: {}, goalState: 'waiting', plan: order, order, cwd };
      if (pipeline) {
        const lead = pipeline.find((p) => p.kind === 'lead');
        team.pipeline = pipeline;
        team.review = !!(req.body?.review && lead);
        if (team.review) team.reviewBack = [...new Set((Array.isArray(req.body?.reviewBack) ? req.body.reviewBack : []).map(String))].filter((b) => pipeline.some((p) => p.role === b && p.kind === 'make')).slice(0, 2);
      }
      const lazy = auto && !!teams && !!req.body?.onTurn; // an option: by default every role starts, so the group shows them all
      if (lazy && req.body?.rest) team.rest = true;
      const g = newGroup({ name, members: [], team });
      g.creating = true;
      fs.mkdirSync(teamDir(g.id), { recursive: true });
      save();
      // The first role starts alone. In a folder Claude has not been told to trust yet it asks first
      // (the card says so); once you answer, the others start in a trusted folder and don't ask again.
      const first = await startRole(g, order[0]);
      res.json({ id: g.id, sessions: [first], starting: lazy ? [] : order.slice(1), later: lazy ? order.slice(1) : [] });
      (async () => {
        const ready = await whenReady(d, first, { wait: GOAL_WAIT, stillWanted: () => !!groups[g.id], setState: (s) => { if (groups[g.id]?.team) { g.team.goalState = s; save(); } } });
        if (!groups[g.id]) return;
        try { if (ready && !lazy) for (const role of order.slice(1)) { if (!groups[g.id]) return; await startRole(g, role); } }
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

  // Edit team: the lineup, and saving it. Saving makes the team a designed one (its own order), wires
  // the flow again (when the current run ends, if one is running), starts a session for each new
  // role, tells running sessions whose role changed, and gives a renamed role's card the new name.
  app.get('/api/groups/:id/lineup', (req, res) => {
    const g = group(req, res); if (!g) return;
    if (!g.team) return bad(res, 400, 'This group is not a team.');
    res.json(lineupOf(g));
  });
  app.post('/api/groups/:id/team/edit', async (req, res) => {
    if (!teamsOn()) return bad(res, 403, OFF);
    const g = group(req, res); if (!g) return;
    if (!g.team) return bad(res, 400, 'This group is not a team.');
    const rows = [];
    for (const x of (Array.isArray(req.body?.rows) ? req.body.rows : []).slice(0, MAX_ROLES)) {
      const role = String(x?.role || '');
      if (!(ROLE[role] || CUSTOM_RE.test(role)) || rows.some((y) => y.role === role)) continue;
      const name = clean(x.name, 30), job = String(x.job || '').trim().slice(0, 2000);
      if (!name || !job) return bad(res, 400, 'Give each role a name and say what it does.');
      let session = String(x.session || '');
      if (!g.members.includes(session) || rows.some((y) => y.session === session)) session = 'new';
      rows.push({ role, name, job, kind: x.kind, back: x.back, edits: x.edits, mode: x.mode, model: MODEL_OK.has(x.model) ? x.model : '', session });
    }
    if (rows.length < 2) return bad(res, 400, 'A team needs at least two roles.');
    const pipeline = pipelineOf(rows.map((x) => ({ role: x.role, kind: x.kind, back: x.back })), rows.map((x) => x.role));
    const before = { roles: { ...g.team.roles }, names: Object.fromEntries(rows.map((x) => [x.role, roleOf(g, x.role) ? roleName(g, x.role) : null])), jobs: Object.fromEntries(rows.map((x) => [x.role, roleOf(g, x.role) ? ((ROLE[x.role] && g.team.briefs?.[x.role]) || roleOf(g, x.role).job) : null])) };
    const custom = {}, names = {}, briefs = {}, modes = {}, models = {}, oldModels = { ...(g.team.models || {}) };
    for (const x of rows) {
      if (ROLE[x.role]) { if (x.name !== ROLE[x.role].name) names[x.role] = x.name; if (x.job !== ROLE[x.role].job) briefs[x.role] = x.job; }
      else custom[x.role] = { id: x.role, name: x.name, short: x.name, as: x.name.toLowerCase(), edits: x.edits === 'none' ? 'none' : 'all', job: x.job, custom: true };
      modes[x.role] = MODE_OK.has(x.mode) ? x.mode : defaultMode(x.role);
      if (x.model) models[x.role] = x.model;
    }
    const roles = Object.fromEntries(rows.filter((x) => x.session !== 'new').map((x) => [x.session, x.role]));
    const lead = pipeline.find((p) => p.kind === 'lead');
    const goal = String(req.body?.goal ?? g.team.goal).trim().slice(0, 4000) || g.team.goal;
    const goalChanged = goal !== g.team.goal;
    const cwd = g.team.cwd || roleCwd(g);
    Object.assign(g.team, { goal, custom, names, briefs, modes, models, roles, order: pipeline.map((p) => p.role), pipeline, cwd,
      review: !!(req.body?.review && lead), reviewBack: [...new Set((Array.isArray(req.body?.reviewBack) ? req.body.reviewBack : []).map(String))].filter((b) => pipeline.some((p) => p.role === b && p.kind === 'make')).slice(0, 2) });
    for (const sid of g.members) setRoleMark(sid, roles[sid] ? { team: g.id, role: roles[sid] } : null);
    // a role renamed, or a session given another role: its card takes the role's name
    d.updateMeta((meta) => { for (const [sid, role] of Object.entries(roles)) if (meta[sid] && (before.names[role] !== roleName(g, role) || before.roles[sid] !== role)) meta[sid].name = roleName(g, role); });
    save();
    ensureNotes(g);
    if (goalChanged) syncGoal(g);
    const applied = teamFlow(g, true) !== false;
    const fresh = rows.filter((x) => x.session === 'new').map((x) => x.role);
    res.json({ ok: true, applied, starting: fresh.map((r) => roleName(g, r)) });
    (async () => {
      for (const role of fresh) { if (!groups[g.id]?.team?.order?.includes(role)) break; try { await startRole(g, role); } catch (e) { console.error('team edit:', e); } }
      const meta = d.loadMeta();
      // a running role whose model changed switches now (back to the default model: from its next start)
      for (const [sid, role] of Object.entries(roles)) {
        if (!models[role] || (models[role] === oldModels[role] && before.roles[sid] === role) || !(await live(sid))) continue;
        const wanted = () => groups[g.id]?.team?.models?.[role] === models[role] && groups[g.id]?.team?.roles[sid] === role;
        (async () => { // through Claude's picker, for this session only; busy just then: wait and try again
          for (let i = 0; i < 5 && await whenReady(d, sid, { wait: GOAL_WAIT, stillWanted: wanted }); i++) {
            try { await d.switchModel(sid, models[role]); return; } catch (e) { if (i === 4) console.error('team edit, model:', e.message); }
          }
        })();
      }
      for (const [sid, role] of Object.entries(roles)) {
        const changed = before.roles[sid] !== role || before.names[role] !== roleName(g, role) || before.jobs[role] !== ((ROLE[role] && g.team.briefs?.[role]) || roleOf(g, role).job);
        if (!changed || !(await live(sid))) continue;
        const text = `Your part in the team changed.\n\n${brief(g, role, meta[sid].cwd)}\n\nReply in one or two lines to confirm. Don't start work until your turn comes.`;
        sendWhenReady(d, sid, text, { wait: GOAL_WAIT, stillWanted: () => groups[g.id]?.team?.roles[sid] === role });
      }
    })();
  });

  // The Team Architect: a suggested team for a goal, to edit before starting it.
  app.post('/api/teams/design', async (req, res) => {
    if (!teamsOn()) return bad(res, 403, OFF);
    const goal = String(req.body?.goal || '').trim().slice(0, 4000);
    const max = Math.min(MAX_ROLES, Math.max(2, Math.round(Number(req.body?.max) || 6)));
    if (!goal) return bad(res, 400, 'Say what the team should work on first.');
    try {
      const design = normalizeDesign(await runArchitect(goal, max, DIR), max);
      if (design.roles.length < 2) return bad(res, 502, 'The Team Architect suggested fewer than two roles. Say a little more about the goal and try again.');
      res.json(design);
    } catch (e) { res.status(502).json({ error: String(e.message || e) }); }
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
    const hadTeam = !!g.team;
    g.team = { goal, briefs, custom, modes, models: g.team?.models || {}, roles, goalState: null };
    for (const sid of g.members) setRoleMark(sid, roles[sid] ? { team: g.id, role: roles[sid] } : null);
    ensureNotes(g);
    if (hadTeam && goalChanged) syncGoal(g);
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

  return { launch, markOf, summary, order: ordered, teamsOff, renamed };
}
