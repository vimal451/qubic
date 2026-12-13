// A team's hand-offs: its flow (ft-<group id>), built from its roles, and what Qubic does when a role
// ends its turn. Each role ends its reply with "SUMMARY: …" and "SIGNAL: WORD"; a Signal check after
// it picks the next role by that word. Bugs, security issues and change requests are one line each
// (BUG b3 | where | repro: … | expected: … | got: …) and are what the developer is handed, so a
// hand-off stays short. Qubic keeps the notes' Status, Bugs and changes and History sections.
// Brakes (no fixed round limit): a bug reported again and again, the 5-hour usage, BLOCKED, Pause, Stop.
import fs from 'node:fs';
import { handoff, signalOf } from './flows.js';

const LOOP_MAX = 25; // a safety cap on each repeat link; the brakes normally stop a run long before
export const BRAKES = { usage: 80, sameBug: 3 };
const W = 260; // columns of the default layout
const ITEM_RE = /^(BUG|ISSUE|CHANGE|FIX)\s+([\w.-]{1,20})\b/;

// What each kind of step says it is done with. The first word goes on to the next role, the middle
// one (if any) goes back to the developer, BLOCKED (or no SIGNAL line) stops and asks you.
const SIGNALS = { start: ['READY', 'BLOCKED'], dev: ['DONE', 'BLOCKED'], qa: ['PASS', 'BUGS', 'BLOCKED'], check: ['PASS', 'ISSUES', 'BLOCKED'], review: ['ACCEPT', 'CHANGES', 'BLOCKED'] };
const END = (kind) => `End your reply with these two lines:\nSUMMARY: <one line: what you did or found>\nSIGNAL: ${(Array.isArray(kind) ? kind : SIGNALS[kind]).join(' or ')}`;
// Which kinds of step report problems (and so open, repeat and close items in the notes).
const CHECKS = new Set(['qa', 'check', 'review']);
// The roles a team works through, in order: as planned (new teams), else as its sessions joined.
export const teamOrder = (g) => (g.team.order?.length ? [...g.team.order] : [...new Set(Object.entries(g.team.roles).filter(([sid]) => g.members.includes(sid)).map(([, r]) => r))]);
const sidFor = (g, role) => Object.entries(g.team.roles).find(([sid, r]) => r === role && g.members.includes(sid))?.[0] || null;

function message(kind, roleName, notes, goal) {
  const read = `Read the team notes first: ${notes}`;
  if (kind === 'start') return `Team goal: ${goal}\n\n${read}\nWrite the requirements and acceptance criteria under "## Requirements" in the notes: short, numbered and testable. If something essential is unclear, ask it in one line and use SIGNAL: BLOCKED.\n\n${END(kind)}`;
  if (kind === 'dev') return `Your turn (${roleName}). ${read}\nHanded to you:\n{{handoff}}\n\nIf that lists BUG, ISSUE or CHANGE lines, fix only those: for each, change what is needed and re-run only its repro, nothing else. Otherwise build what "## Requirements" asks for, in small steps.\nIf you cannot go on without the user, say why in one line and use SIGNAL: BLOCKED.\n\n${END(kind)}`;
  if (kind === 'review') return `Your turn (${roleName}): review. ${read}\nHanded to you:\n{{handoff}}\n\nCheck the work against "## Requirements". For each thing that must change, one line:\nCHANGE <id> | what | why\nUse SIGNAL: CHANGES if there is any, ACCEPT if the goal is met.\n\n${END(kind)}`;
  const word = kind === 'qa' ? 'BUG' : 'ISSUE', many = kind === 'qa' ? 'BUGS' : 'ISSUES';
  const what = kind === 'qa' ? 'Test the work against the acceptance criteria in "## Requirements", the way a user would.' : 'Review the changed work for what your role looks for.';
  return `Your turn (${roleName}). ${read}\nHanded to you:\n{{handoff}}\n\nFirst re-check each open item under "## Bugs and changes" that is yours, with its repro only. Then: ${what}\nReport each problem on one line, keeping the same id for one that is still there:\n${word} <id> | <file:line or screen> | repro: <command or steps> | expected: … | got: …\nUse SIGNAL: ${many} if there is any, PASS if there is none.\n\n${END(kind)}`;
}

// The default wiring, from the team's roles in order (product manager first).
export function buildFlow(g, { roleName, notesFile }) {
  if (g.team.pipeline?.length) return buildPipeline(g, { roleName, notesFile });
  const sidOf = (role) => sidFor(g, role);
  const order = teamOrder(g);
  const pm = order.includes('pm') ? 'pm' : null, dev = order.includes('dev') ? 'dev' : null;
  const checkers = order.filter((r) => r !== 'pm' && r !== 'dev');
  const steps = [];
  if (pm) steps.push({ role: pm, kind: 'start' });
  if (dev) steps.push({ role: dev, kind: 'dev' });
  for (const r of checkers) steps.push({ role: r, kind: r === 'qa' ? 'qa' : 'check' });
  if (pm && steps.length > 1) steps.push({ role: pm, kind: 'review', label: `${roleName(g, pm)} · review` });
  const nodes = [], edges = [], roleOfNode = {};
  let k = 0;
  const id = (p) => `${p}${++k}`;
  const st = () => ({ state: 'pending' });
  let prevCheck = null, devId = null;
  steps.forEach((s, i) => {
    const pid = id('r'), cid = id('s');
    const name = s.label || roleName(g, s.role);
    nodes.push({ id: pid, type: 'prompt', x: 40 + i * W, y: 40, label: name, cfg: { session: sidOf(s.role), name: '', cwd: '', text: message(s.kind, roleName(g, s.role), notesFile(g.id), g.team.goal), timeoutMin: s.kind === 'dev' ? 180 : 90 }, st: st() });
    nodes.push({ id: cid, type: 'check', x: 40 + i * W, y: 170, label: `${name} · signal`, cfg: { mode: 'signal', value: '', options: SIGNALS[s.kind] }, st: st() });
    roleOfNode[pid] = { role: s.role, kind: s.kind };
    edges.push({ id: id('e'), from: pid, to: cid, port: 'ok', loop: false, max: 3, n: 0, seen: null });
    if (prevCheck) edges.push({ id: id('e'), from: prevCheck, to: pid, port: 'c0', loop: false, max: 3, n: 0, seen: null });
    // "fix it": back to the developer (a repeat link)
    if (devId && (s.kind === 'qa' || s.kind === 'check' || s.kind === 'review')) edges.push({ id: id('e'), from: cid, to: devId, port: 'c1', loop: true, max: LOOP_MAX, n: 0, seen: null });
    if (!devId && s.kind !== 'start' && s.kind !== 'dev') edges.push({ id: id('e'), from: cid, to: null, port: 'c1' }); // replaced below
    if (s.kind === 'dev') devId = pid;
    prevCheck = cid;
  });
  const done = id('a');
  nodes.push({ id: done, type: 'alert', x: 40 + steps.length * W, y: 105, label: 'Team finished', cfg: { title: `Team “${g.name}” finished`, text: '{{prev}}' }, st: st() });
  if (prevCheck) edges.push({ id: id('e'), from: prevCheck, to: done, port: 'c0', loop: false, max: 3, n: 0, seen: null });
  // with no developer, a role that finds something still passes the work on (its findings stay open in the notes)
  for (const e of edges.filter((x) => x.to === null)) { const next = edges.find((x) => x.from === e.from && x.port === 'c0'); e.to = next?.to || null; if (e.to) e.id = id('e'); }
  return {
    name: `Team · ${g.name}`, nodes, edges: edges.filter((e) => e.to), run: { active: false, notices: [] },
    brakes: { ...BRAKES }, team: { group: g.id, nodes: roleOfNode, done, bugs: {}, state: null, status: '' },
  };
}

// ---------- a designed team: its roles in order, with review loops ----------
// pipeline: [{ role, kind: 'lead' | 'make' | 'check', back: [role, …] }]. A check's back roles (up to
// two) fix what it finds: it answers SIGNAL: FIX_<ROLE> and that role gets a "fix" turn, then the
// work comes straight back to the same check. team.review: the lead checks the finished work last,
// sending fixes to team.reviewBack. Each check answers PASS (a final review ACCEPT) to go on.
const LEAD = ['READY', 'BLOCKED'], MADE = ['DONE', 'BLOCKED'];
export function fixWords(names) {
  const taken = new Set(['PASS', 'ACCEPT', 'BLOCKED', 'DONE', 'READY']);
  return names.map((name) => {
    const base = `FIX_${(String(name).toUpperCase().match(/[A-Z]+/)?.[0] || 'ROLE').slice(0, 12)}`;
    let w = base;
    for (let i = 2; taken.has(w); i++) w = `${base}${i}`;
    taken.add(w);
    return w;
  });
}
function pipeMessage(step, g, roleName, notes) {
  const name = roleName(g, step.role), goal = g.team.goal, read = `Read the team notes first: ${notes}`;
  if (step.kind === 'lead') return `Team goal: ${goal}\n\n${read}\nYou lead this team. Write the plan under "## Requirements" in the notes: what the team must deliver, what each role should produce, and how to tell it is done. Short, numbered and checkable. If something essential is unclear, ask it in one line and use SIGNAL: BLOCKED.\n\n${END(LEAD)}`;
  if (step.kind === 'make') return `Your turn (${name}). Team goal: ${goal}\n${read}\nHanded to you:\n{{handoff}}\n\nDo your part, as your brief says, building on what the roles before you made (see the notes and the project folder). Save what you make in the project folder and note in your section of the notes what you made and where.\nIf you cannot go on without the user, say why in one line and use SIGNAL: BLOCKED.\n\n${END(MADE)}`;
  if (step.kind === 'fix') return `Your turn (${name}): fix what the ${roleName(g, step.from)} found. ${read}\nHanded to you:\n{{handoff}}\n\nFix only the FIX lines meant for you (for: ${name}). For each, change what is needed and note it in your section of the notes. Nothing else.\nIf you cannot fix one without the user, say why in one line and use SIGNAL: BLOCKED.\n\n${END(MADE)}`;
  const pass = step.final ? 'ACCEPT' : 'PASS';
  const who = step.back.map((b, i) => `${step.words[i]} sends them to the ${roleName(g, b)}`).join('; ');
  return `Your turn (${name}): ${step.final ? 'final review' : 'check'}. ${read}\nHanded to you:\n{{handoff}}\n\nFirst re-check each open item under "## Bugs and changes" that you reported. Then check the work against "## Requirements"${step.final ? ' and the team goal' : ', for what your role looks for'}.\nReport each problem on one line, keeping the same id for one that is still there:\nFIX <id> | for: <the role that must fix it> | where | what is wrong | what it should be\n${
    step.back.length ? `Who fixes them: ${who}. If the problems are for more than one of them, use the first word that fits, in that order; the others stay open for the next round.\n` : 'Nobody on the team fixes these: if one must be fixed before the work goes on, say so and use SIGNAL: BLOCKED.\n'
  }Use SIGNAL: ${pass} if there is no problem.\n\n${END([pass, ...step.words, 'BLOCKED'])}`;
}
function buildPipeline(g, { roleName, notesFile }) {
  const steps = g.team.pipeline.map((s) => ({ role: s.role, kind: s.kind, back: s.kind === 'check' ? (s.back || []).slice(0, 2) : [] }));
  const lead = steps.find((s) => s.kind === 'lead');
  if (g.team.review && lead && steps.length > 1) steps.push({ role: lead.role, kind: 'check', final: true, back: (g.team.reviewBack || []).slice(0, 2) });
  const nodes = [], edges = [], roleOfNode = {};
  let k = 0;
  const id = (p) => `${p}${++k}`;
  const st = () => ({ state: 'pending' });
  const notes = notesFile(g.id);
  const link = (from, to, port, loop = false) => edges.push({ id: id('e'), from, to, port, loop, max: loop ? LOOP_MAX : 3, n: 0, seen: null });
  const addRole = (step, x, y, label) => {
    const pid = id('r'), cid = id('s');
    const options = step.kind === 'lead' ? LEAD : step.kind === 'check' ? [step.final ? 'ACCEPT' : 'PASS', ...step.words, 'BLOCKED'] : MADE;
    nodes.push({ id: pid, type: 'prompt', x, y, label, cfg: { session: sidFor(g, step.role), name: '', cwd: '', text: pipeMessage(step, g, roleName, notes), timeoutMin: step.kind === 'make' || step.kind === 'fix' ? 180 : 90 }, st: st() });
    nodes.push({ id: cid, type: 'check', x, y: y + 130, label: `${label} · signal`, cfg: { mode: 'signal', value: '', options }, st: st() });
    roleOfNode[pid] = { role: step.role, kind: step.kind };
    link(pid, cid, 'ok');
    return { pid, cid };
  };
  let prevCheck = null;
  steps.forEach((s, i) => {
    if (s.kind === 'check') s.words = fixWords(s.back.map((b) => roleName(g, b)));
    const x = 40 + i * W;
    const { pid, cid } = addRole(s, x, 40, s.final ? `${roleName(g, s.role)} · review` : roleName(g, s.role));
    if (prevCheck) link(prevCheck, pid, 'c0');
    // each back role: a "fix" turn, then straight back to this check (a repeat link)
    s.back.forEach((b, j) => {
      const fx = addRole({ role: b, kind: 'fix', from: s.role }, x, 300 + j * 260, `${roleName(g, b)} · fix`);
      link(cid, fx.pid, `c${j + 1}`);
      link(fx.cid, pid, 'c0', true);
    });
    prevCheck = cid;
  });
  const done = id('a');
  nodes.push({ id: done, type: 'alert', x: 40 + steps.length * W, y: 105, label: 'Team finished', cfg: { title: `Team “${g.name}” finished`, text: '{{prev}}' }, st: st() });
  if (prevCheck) link(prevCheck, done, 'c0');
  return {
    name: `Team · ${g.name}`, nodes, edges, run: { active: false, notices: [] },
    brakes: { ...BRAKES }, team: { group: g.id, nodes: roleOfNode, done, bugs: {}, state: null, status: '' },
  };
}

// ---------- the notes as a ticket ----------
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function setSection(text, name, body) {
  const re = new RegExp(`(^## ${esc(name)}\\n)([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm');
  const block = `## ${name}\n\n${body.trim()}\n\n`;
  return re.test(text) ? text.replace(re, block) : `${text.replace(/\s*$/, '\n\n')}${block}`;
}
const sectionBody = (text, name) => (new RegExp(`^## ${esc(name)}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(text)?.[1] || '').trim();
const hhmm = (t = Date.now()) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const oneLine = (s, n = 200) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

export function makeTeams({ flows, limits, group, roleName, notesFile, ensureRole, afterRun = () => {} }) {
  const gidOf = (f) => String(f.id).replace(/^ft-/, ''); // a team flow's group
  const nameOf = (f, role) => { const g = group(f.team.group); return g ? roleName(g, role) : role; };
  function writeNotes(f, { history } = {}) {
    const file = notesFile(f.team.group);
    let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
    text = setSection(text, 'Status', f.team.status || 'Not started.');
    const items = Object.entries(f.team.bugs);
    const open = items.filter(([, b]) => b.open), fixed = items.filter(([, b]) => !b.open);
    text = setSection(text, 'Bugs and changes', [
      open.length ? open.map(([, b]) => `- [ ] ${b.line}${b.n > 1 ? ` (reported ${b.n} times)` : ''}`).join('\n') : 'None open.',
      fixed.length ? `\nFixed:\n${fixed.slice(-15).map(([, b]) => `- [x] ${b.line}`).join('\n')}` : '',
    ].join('\n'));
    if (history) {
      const old = sectionBody(text, 'History').split('\n').filter((l) => l.startsWith('- ')).slice(0, 60);
      text = setSection(text, 'History', [`- ${hhmm()} ${history}`, ...old].join('\n'));
    }
    fs.writeFileSync(file, text);
  }
  const setState = (f, state, status, history) => { f.team.state = state; if (status != null) f.team.status = status; writeNotes(f, { history }); };
  const needs = (f, why) => { setState(f, 'needs', `Needs you: ${why}`, `Stopped, needs you: ${why}`); flows.notice(f, 'Team needs you', why); };

  const hooks = {
    // the session that plays this block's role, started or reopened if it is not running
    async session(f, n, live, setState) {
      const meta = f.team.nodes[n.id];
      if (!meta || !ensureRole) return null;
      const r = await ensureRole(f.team.group, meta.role, { live, setState });
      if (r?.id) n.cfg.session = r.id;
      return r;
    },
    onStart(f, resumed) {
      if (!resumed) for (const b of Object.values(f.team.bugs)) b.n = b.open ? 1 : b.n; // a fresh run: old reports count once
      setState(f, 'running', resumed ? 'Resumed.' : 'Started.', resumed ? 'Resumed.' : 'Run started.');
    },
    onPause(f, why) { if (why === 'Paused.') setState(f, 'paused', 'Paused by you.', 'Paused by you.'); else needs(f, why); },
    onStop(f) { if (['running', 'paused', 'needs'].includes(f.team.state)) setState(f, 'stopped', 'Stopped by you.', 'Stopped by you.'); setTimeout(() => afterRun(gidOf(f))); },
    onEnd(f) {
      setTimeout(() => afterRun(gidOf(f))); // an edit made while it ran is applied now
      if (f.team.state !== 'running') return;
      const finished = f.nodes.some((n) => n.id === f.team.done && n.st?.state === 'done');
      if (finished) setState(f, 'done', 'Finished: every role passed and the work was accepted.', 'Team finished.');
      else needs(f, 'The flow ended before the team finished.');
    },
    onFinish(f, n) {
      const t = f.team;
      if (n.type === 'prompt' && t.nodes[n.id] && n.st.state === 'failed') return needs(f, `${n.label}: ${n.st.err || 'failed'}`);
      if (!(n.type === 'check' && n.cfg.mode === 'signal')) return;
      const from = f.edges.find((e) => e.to === n.id && t.nodes[e.from]);
      const meta = from && t.nodes[from.from], src = from && f.nodes.find((m) => m.id === from.from);
      if (!meta) return;
      const out = String(n.st.out || ''), sig = signalOf(out) || '(none)';
      const summary = oneLine(/^[\s*_-]*SUMMARY:[\s*_]*(.*)$/m.exec(out)?.[1] || '', 200);
      src.hist = [...(src.hist || []), { at: Date.now(), signal: sig, summary }].slice(-30);
      const who = src.label || nameOf(f, meta.role);
      // what a reviewing role reported: new and repeated items open, its earlier ones not repeated are fixed
      if (CHECKS.has(meta.kind)) {
        const lines = handoff(out).split('\n').filter((l) => ITEM_RE.test(l));
        const seen = new Set();
        for (const line of lines) {
          const id = ITEM_RE.exec(line)[2]; seen.add(id);
          const b = t.bugs[id] || (t.bugs[id] = { n: 0, by: meta.role });
          b.line = oneLine(line, 300); b.open = true; b.n += 1; b.by = meta.role;
        }
        for (const [id, b] of Object.entries(t.bugs)) if (b.by === meta.role && b.open && !seen.has(id)) b.open = false;
        const worst = Object.entries(t.bugs).filter(([id]) => seen.has(id)).sort((a, b) => b[1].n - a[1].n)[0];
        if (f.brakes?.sameBug && worst && worst[1].n >= f.brakes.sameBug && f.run?.active) f.run.brake = `${worst[0]} was reported ${worst[1].n} times and is still not fixed.`;
      }
      const line = `${who}: ${sig}${summary ? ` · ${summary}` : ''}`;
      if (n.st.pick == null || n.st.pick < 0 || sig === 'BLOCKED') { t.status = line; return needs(f, sig === '(none)' ? `${who} ended without a SIGNAL line.` : `${who} is blocked${summary ? `: ${summary}` : '.'}`); }
      setState(f, 'running', line, line);
    },
    brake(f) {
      const u = limits()?.five?.used_percentage;
      if (f.brakes?.usage && typeof u === 'number' && u >= f.brakes.usage) return `Your 5-hour usage is at ${Math.round(u)}% (the brake is at ${f.brakes.usage}%).`;
      return '';
    },
  };
  flows.setHooks(hooks);

  // For the team card: running / paused / needs you / finished, and the latest hand-off.
  function view(gid) {
    const f = flows.get(gid);
    if (!f?.team) return null;
    let state = f.team.state, text = f.team.status || '';
    if (f.run?.active) {
      state = 'running';
      const busy = f.nodes.find((n) => n.type === 'prompt' && (n.st?.state === 'running' || n.st?.state === 'needs'));
      if (busy) text = `${busy.label} ${busy.st.state === 'needs' ? 'needs you' : 'working'}${f.run.pauseReq ? ' · pausing after this turn' : ''}`;
    }
    const open = Object.values(f.team.bugs).filter((b) => b.open).length;
    return { state: state || null, text, open, flow: f.id };
  }
  return { view, buildFlow };
}
