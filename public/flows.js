// Flows: a canvas where blocks are wired together and run in order. Light by design: plain DOM + one SVG,
// no libraries, and it only polls while the Flows view is open or a flow is running.
(() => {
  const W = 210, H = 86;
  const TYPES = {
    prompt: { name: 'Prompt', icon: '✎', tip: 'Send a message to a Claude session' },
    shell: { name: 'Shell', icon: '›_', tip: 'Run a command, such as a test suite' },
    check: { name: 'Check', icon: '?', tip: 'Branch on the previous output' },
    alert: { name: 'Alert', icon: '!', tip: 'Pop-up and sound' },
    wait: { name: 'Wait', icon: '⏸', tip: 'Pause until you continue' },
    decision: { name: 'Decision', icon: '⑂', tip: 'Pause and pick one path to continue' },
    chat: { name: 'Chat', icon: '💬', tip: 'A session you are chatting with' },
  };
  const LOCKED = new Set(['running', 'needs', 'done', 'failed']);
  const PORT_Y = { ok: 30, fail: 58, c0: 14, c1: 32, c2: 50, c3: 68 };
  const PORTS = ['ok', 'fail', 'c0', 'c1', 'c2', 'c3'];
  let cur = null, sel = null, selEdge = null, pan = { x: 24, y: 24 };
  let isOpen = false, version = 0, saved = 0, saveT = 0, pollT = 0, rev = 0, dragging = false;
  const seenN = new Set(), known = new Set(), watch = new Map(); // watch: flow id -> name, for flows that run while you are elsewhere
  const nodeEls = new Map();
  let bgT = 0;

  const q = (id) => document.getElementById(id);
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } } };
  const dur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };
  const isLocked = (n) => !!cur?.run?.active && LOCKED.has(n.st?.state);
  const sessionName = (id) => (state.sessions.find((s) => s.id === id) || {}).name || '';
  const isSignal = (n) => n.type === 'check' && n.cfg.mode === 'signal';
  const picks = (n) => n.type === 'decision' || isSignal(n); // its outputs are c0…c3
  const optsOf = (n) => (n.type === 'decision' ? n.cfg.options : n.cfg.options || []);
  const ownSession = (n) => (n.type === 'chat' ? n.cfg.session : n.st?.session || (n.cfg.session && n.cfg.session !== 'new' ? n.cfg.session : ''));
  // a block's session; a check (a team's Signal block) belongs to the prompt whose reply it reads
  const sessionIdOf = (n) => {
    const own = ownSession(n);
    if (own || n.type !== 'check' || !cur) return own;
    const e = cur.edges.find((x) => x.to === n.id), p = e && cur.nodes.find((m) => m.id === e.from && m.type === 'prompt');
    return p ? ownSession(p) : '';
  };
  // go to a session's chat (from its flow block, or from "The team needs you")
  const openChat = (sid) => {
    if (sid === openId) { setTab('chat'); return; }
    showHome(); openSession(sid); setTab('chat');
  };

  // ---------- state shown on a block ----------
  function shown(n) {
    const st = n.st?.state || 'pending';
    if (n.type === 'chat' && !(cur.run.active && LOCKED.has(st) || cur.run.active && st === 'pending' && n.st.go)) {
      const l = cur.live?.[n.id];
      if (l === 'working') return { cls: 'running', label: 'Claude is working' };
      if (l === 'waiting') return { cls: 'needs', label: 'Needs you' };
      if (l === 'gone') return { cls: 'failed', label: 'Session gone' };
      return { cls: 'done', label: 'Finished' };
    }
    const t = n.st || {};
    const label = {
      pending: 'Not started', skipped: 'Skipped', stopped: 'Stopped',
      running: `Running · ${dur(Date.now() - (t.startedAt || Date.now()))}`,
      needs: n.type === 'wait' ? 'Waiting for you' : n.type === 'decision' ? 'Pick a path' : 'Needs you',
      done: `Done · ${dur((t.endedAt || Date.now()) - (t.startedAt || Date.now()))}`,
      failed: `Failed${t.err ? ` · ${t.err.slice(0, 40)}` : ''}`,
    }[st] || st;
    return { cls: st, label };
  }

  // ---------- the Flow tab of the open session ----------
  // A team role's Flow tab shows the team's flow (Team), or its own (This session).
  let scope = 'team';
  const teamHere = () => { const s = state.sessions.find((x) => x.id === openId), g = s?.group?.role && (state.groups || []).find((x) => x.id === s.group.id); return g?.team?.run?.flow ? g : null; };
  const flowId = () => (scope === 'team' && teamHere() ? `ft-${teamHere().id}` : `fs-${openId}`);
  q('fScope').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || b.dataset.scope === scope) return; scope = b.dataset.scope; showScope(); if (isOpen) load(); });
  function showScope() {
    const t = teamHere();
    q('fScope').classList.toggle('hidden', !t);
    q('fScope').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.scope === (t ? scope : 'session')));
  }
  // The Flow button of a team: its first role, on the Flow tab, showing the team's flow.
  window.openTeamFlow = (gid) => {
    const g = (state.groups || []).find((x) => x.id === gid), sid = g && g.members.find((m) => g.team?.roles[m] && state.sessions.some((s) => s.id === m));
    if (!sid) { toast('Start the team’s sessions first (Resume group).'); return; }
    scope = 'team'; openSession(sid); setTab('flow');
  };
  let openFor = null; // the session whose Flow tab is open
  function enter() { if (isOpen || !openId) return; isOpen = true; openFor = openId; clearTimeout(bgT); showScope(); load(); }
  function leave() {
    if (!isOpen) return;
    isOpen = false; openFor = null; clearTimeout(pollT);
    flushSave();
    if (cur?.run.active) { watch.set(cur.id, cur.name); ensureBg(); } // keep an eye on it from the other tabs
  }
  // setTab handles the tab buttons; leaving the tab or switching session ends our polling
  const origSetTab = window.setTab;
  window.setTab = function (t, ...a) {
    if (t === 'flow' && isOpen && openFor !== openId) leave(); // another session's Flow tab: load its flow, not the last one
    const r = origSetTab.call(this, t, ...a); if (t === 'flow') enter(); else leave(); return r;
  };
  const origHome = window.showHome;
  window.showHome = function (...a) { leave(); return origHome.apply(this, a); }; // back to the dashboard: the flow is no longer on screen
  window.flowShown = () => (isOpen ? cur?.id || null : null); // for the checks

  async function load() {
    if (!openId) return;
    flushSave();
    cur = null; sel = null; selEdge = null; rev = 0; inspKey = '';
    try { apply(await api('GET', `/api/flows/${flowId()}`)); fit(); schedulePoll(); }
    catch (e) { toast(e.message); }
  }
  function apply(f) {
    cur = f; rev = f.rev;
    handleRun(f);
    render();
  }
  function fit() {
    pan = cur?.nodes.length ? { x: 40 - Math.min(...cur.nodes.map((n) => n.x)), y: 40 - Math.min(...cur.nodes.map((n) => n.y)) } : { x: 24, y: 24 };
    render();
  }

  // notices (alerts, waits) and the end of a run, for the open flow and for flows running in the background
  function handleRun(f) {
    const fresh = f.run.notices.filter((n) => !seenN.has(n.id));
    fresh.forEach((n) => seenN.add(n.id));
    if (known.has(f.id)) { // a flow seen for the first time must not replay its old alerts
      for (const n of fresh) {
        toast(n.text ? `${n.title}: ${n.text}` : n.title);
        if (prefs.get('sound')) playChime('needs');
        if (!document.hasFocus() || document.hidden) notify(n.title, n.text || f.name, null);
      }
    }
    known.add(f.id);
    if (f.run.active) watch.set(f.id, f.name);
    else if (watch.has(f.id)) {
      watch.delete(f.id);
      const bad = f.nodes.filter((n) => n.st?.state === 'failed').length, ok = f.nodes.filter((n) => n.st?.state === 'done').length;
      toast(`Flow of “${f.name}” finished · ${ok} done${bad ? ` · ${bad} failed` : ''}`);
      if (prefs.get('sound')) playChime(bad ? 'needs' : 'done');
      if (!document.hasFocus() || document.hidden) notify(`Flow of “${f.name}” finished`, `${ok} done${bad ? `, ${bad} failed` : ''}`, null);
    }
    q('tabFlow').classList.toggle('run', isOpen ? !!cur?.run.active : false);
  }
  // flows running while you are on another tab or session: watch them lightly (2.5 s) until they end
  const ensureBg = () => { if (watch.size && !bgT) bgT = setTimeout(bgPoll, 2500); };
  async function bgPoll() {
    bgT = 0;
    for (const id of [...watch.keys()]) {
      if (isOpen && cur?.id === id) continue; // the open tab already follows this one
      if (id.startsWith('ft-') && !(state.groups || []).some((g) => `ft-${g.id}` === id && g.team)) { watch.delete(id); continue; } // its team is gone
      try { handleRun(await api('GET', `/api/flows/${id}`)); } catch { watch.delete(id); }
    }
    ensureBg();
  }
  // the dashboard state says which sessions have a flow running (also after a page reload)
  const origState = window.onStateChange;
  window.onStateChange = function (prev, next) {
    if (origState) origState.call(this, prev, next);
    for (const s of next.sessions) if (s.flowRunning && !watch.has(`fs-${s.id}`)) watch.set(`fs-${s.id}`, s.name);
    for (const g of next.groups || []) if (g.team?.run?.state === 'running' && !watch.has(`ft-${g.id}`)) watch.set(`ft-${g.id}`, `Team · ${g.name}`);
    for (const id of [...watch.keys()]) if (id.startsWith('ft-') && !(next.groups || []).some((g) => `ft-${g.id}` === id && g.team)) watch.delete(id); // its team is gone
    if (isOpen && openId) { const want = flowId(); showScope(); if (cur && cur.id !== want && version === saved) load(); }
    if (cur && isOpen) renderProg(); // the sessions' task lists move on their own
    const here = next.sessions.find((s) => s.id === openId);
    q('tabFlow').classList.toggle('run', !!here?.flowRunning);
    ensureBg();
  };

  function schedulePoll() {
    clearTimeout(pollT);
    if (!isOpen || !cur) return;
    pollT = setTimeout(poll, cur.run.active || Object.keys(cur.live || {}).length ? 1200 : 3000);
  }
  async function poll() {
    if (!isOpen || !cur) return;
    try {
      const f = await api('GET', `/api/flows/${cur.id}?rev=${rev}`);
      if (f.same) { if (cur.live && JSON.stringify(cur.live) !== JSON.stringify(f.live)) { cur.live = f.live; render(); } }
      else if (version === saved && !dragging) apply(f);
    } catch { /* transient */ }
    schedulePoll();
  }

  // ---------- saving ----------
  const payload = () => ({ name: cur.name, ...(cur.brakes ? { brakes: cur.brakes } : {}), nodes: cur.nodes.map(({ id, type, x, y, label, cfg }) => ({ id, type, x, y, label, cfg })), edges: cur.edges.map(({ id, from, to, port, loop, max }) => ({ id, from, to, port, loop: !!loop, max })) });
  function touch() { version++; clearTimeout(saveT); saveT = setTimeout(save, 500); }
  function flushSave() { if (version !== saved && cur) { clearTimeout(saveT); return save(); } return Promise.resolve(); }
  async function save() {
    if (!cur) return;
    const v = version, id = cur.id;
    try {
      const f = await api('PUT', `/api/flows/${id}`, payload());
      saved = Math.max(saved, v);
      if (cur?.id === id && version === v) { const keep = sel; apply(f); sel = keep; render(); }
    } catch (e) {
      toast(e.message); saved = version;
      if (cur?.id === id) { try { apply(await api('GET', `/api/flows/${id}`)); } catch { /* ignore */ } }
    }
  }

  // ---------- drawing ----------
  const NS = 'http://www.w3.org/2000/svg';
  function nodeEl(n) {
    const d = el('div', 'fnode');
    d.dataset.id = n.id;
    d.append(el('div', 'fh'), el('div', 'fb'), el('div', 'ff'));
    d.append(el('span', 'fport in'));
    for (const p of PORTS) { const o = el('span', `fport out ${p}`); o.dataset.port = p; d.append(o); }
    d.addEventListener('pointerdown', (e) => nodeDown(e, n.id));
    d.addEventListener('dblclick', (e) => { // double-click a block: its session's chat
      if (e.target.closest('button, input, textarea, select, .fport')) return;
      const m = cur?.nodes.find((x) => x.id === n.id), sid = m && sessionIdOf(m);
      if (sid && state.sessions.some((x) => x.id === sid)) openChat(sid);
    });
    return d;
  }
  function summary(n) {
    const c = n.cfg;
    if (n.type === 'prompt') return c.text ? c.text : 'No message yet';
    if (n.type === 'shell') return c.cmd ? `$ ${c.cmd}` : 'No command yet';
    if (isSignal(n)) { const h = n.st?.signal; return `SIGNAL › ${(c.options || []).join(' · ')}${h ? `  (got ${h})` : ''}`; }
    if (n.type === 'prompt' && n.hist?.length) { const h = n.hist[n.hist.length - 1]; return `${h.signal}${h.summary ? ` · ${h.summary}` : ''}${n.hist.length > 1 ? `  (${n.hist.length} turns)` : ''}`; }
    if (n.type === 'check') return c.value ? `${{ contains: 'contains', notcontains: 'does not contain', regex: 'matches' }[c.mode]} “${c.value}”` : 'No text yet';
    if (n.type === 'alert') return c.title || 'Alert';
    if (n.type === 'wait') return c.text || 'Waits for you';
    if (n.type === 'decision') return `${c.text ? `${c.text} ` : ''}› ${(c.options || []).join(' · ')}`;
    return c.text || 'No message yet';
  }
  function title(n) {
    if (n.label) return n.label;
    if (n.type === 'chat') return `Message${n.cfg.at ? ` · ${new Date(n.cfg.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`;
    if (n.type === 'prompt') { const s = n.cfg.session; return s && s !== 'new' ? (s === openId ? 'Prompt · this session' : `Prompt · ${sessionName(s) || 'session'}`) : 'Prompt · new session'; }
    return TYPES[n.type].name;
  }
  function render() {
    if (!cur) return;
    const canvas = q('fCanvas'); q('fWorld').style.transform = `translate(${pan.x}px,${pan.y}px)`;
    const world = q('fWorld'), ids = new Set(cur.nodes.map((n) => n.id));
    for (const [id, d] of nodeEls) if (!ids.has(id)) { d.remove(); nodeEls.delete(id); }
    for (const n of cur.nodes) {
      let d = nodeEls.get(n.id);
      if (!d) { d = nodeEl(n); nodeEls.set(n.id, d); world.append(d); }
      const s = shown(n);
      d.className = `fnode ${n.type} s-${s.cls}${sel === n.id ? ' sel' : ''}`;
      d.style.left = `${n.x}px`; d.style.top = `${n.y}px`;
      const fh = d.children[0]; fh.replaceChildren(el('span', 'fi', TYPES[n.type].icon), el('span', 'ft', title(n)));
      d.children[1].textContent = summary(n);
      const ff = d.children[2]; ff.replaceChildren(el('span', 'fs', s.label));
      const btns = el('span', 'fbtns');
      const mk = (txt, tip, fn) => { const b = el('button', 'fbtn', txt); b.title = tip; b.onpointerdown = (e) => e.stopPropagation(); b.onclick = (e) => { e.stopPropagation(); fn(); }; btns.append(b); };
      const sid = sessionIdOf(n);
      if (n.type === 'wait' && n.st?.state === 'needs') mk('Continue', 'Let the flow continue', () => continueNode(n.id));
      if (n.type === 'decision' && n.st?.state === 'needs') n.cfg.options.forEach((o, i) => mk(o, `Go this way: ${o}`, () => continueNode(n.id, i)));
      if (sid && state.sessions.some((x) => x.id === sid)) mk('Open', sid === openId ? 'Go to this session’s chat' : 'Open this session’s chat', () => openChat(sid));
      if (!cur.run.active) mk('▶', 'Run from this block', () => runFlow(n.id));
      if (!isLocked(n)) mk('✕', 'Delete this block', () => removeNode(n.id));
      ff.append(btns);
      d.querySelectorAll('.fport.out').forEach((p) => {
        const k = p.dataset.port, dec = picks(n);
        const off = /^c\d$/.test(k) ? !dec || +k[1] >= optsOf(n).length : dec || (k === 'fail' && (n.type === 'alert' || n.type === 'wait'));
        p.classList.toggle('off', off);
        if (dec && !off && /^c\d$/.test(k)) p.title = optsOf(n)[+k[1]];
      });
      d.querySelector('.fport.in').classList.toggle('off', n.type === 'chat');
      d.querySelector('.fport.out.ok').title = n.type === 'check' ? 'Yes' : 'On success';
      d.querySelector('.fport.out.fail').title = n.type === 'check' ? 'No' : 'On failure';
    }
    drawEdges();
    const active = cur.run.active, paused = !active && cur.run.paused, team = !!cur.team;
    q('fStop').classList.toggle('hidden', !active && !paused);
    q('fRun').textContent = paused ? '↺ Start over' : '▶ Run'; q('fRun').className = `${paused ? 'ghost' : 'solid'}${active ? ' hidden' : ''}`;
    q('fResume').classList.toggle('hidden', !paused);
    q('fPause').classList.toggle('hidden', !(team && active)); q('fPause').disabled = !!cur.run.pauseReq;
    q('fPause').textContent = cur.run.pauseReq ? '⏸ Pausing…' : '⏸ Pause';
    q('fRun').disabled = !cur.nodes.length;
    q('fStat').textContent = active ? `Running · ${dur(Date.now() - cur.run.startedAt)}` : paused ? `Held · ${paused.why}` : cur.team?.state === 'needs' ? 'Needs you · see the side panel' : cur.run.endedAt ? `Last run · ${dur(cur.run.endedAt - cur.run.startedAt)}` : '';
    q('fStat').classList.toggle('needs', !active && cur.team?.state === 'needs');
    q('fStat').title = q('fStat').textContent;
    q('fHint').classList.toggle('hidden', cur.nodes.length > 0);
    renderProg();
    renderInsp(false);
  }

  // Progress strip: the whole flow's percentage (the tasks its sessions have done, out of all their tasks; with no
  // task lists yet, the steps that finished) and, beside it, the session that is working now.
  // The blocks the flow always goes through. A block reached only through a check's other outputs (a fix-and-retry
  // branch, BLOCKED), or only from such a block, is optional: it runs only when something goes wrong.
  function requiredIds(flow) {
    const byId = new Map(flow.nodes.map((n) => [n.id, n]));
    const edges = (flow.edges || []).filter((e) => !e.loop);
    const hasIn = new Set(edges.map((e) => e.to));
    const main = (e) => { const from = byId.get(e.from); return !!from && (picks(from) ? e.port === 'c0' : e.port === 'ok'); };
    const req = new Set(), todo = flow.nodes.filter((n) => !hasIn.has(n.id)).map((n) => n.id);
    while (todo.length) {
      const id = todo.pop();
      if (req.has(id)) continue;
      req.add(id);
      for (const e of edges) if (e.from === id && main(e)) todo.push(e.to);
    }
    return req;
  }
  // The steps of a plain flow's run, of every kind (Shell, Check…): while it runs, those it goes through if all
  // goes well and any it took instead; once it has ended, those that ran. Chat messages nothing is linked to are
  // no steps, unless there is nothing else. Started from one block (run.from), only that block and those after it.
  function runSteps(flow) {
    const edges = flow.edges || [], linked = (n) => edges.some((e) => e.from === n.id);
    let nodes = flow.nodes;
    if (flow.run.from) {
      const down = new Set(), todo = [flow.run.from];
      while (todo.length) { const id = todo.pop(); if (down.has(id)) continue; down.add(id); for (const e of edges) if (e.from === id && !e.loop) todo.push(e.to); }
      nodes = nodes.filter((n) => down.has(n.id));
    }
    const real = nodes.filter((n) => n.type !== 'chat' || linked(n));
    if (real.length) nodes = real;
    const ran = (n) => !['pending', 'skipped', undefined].includes(n.st?.state);
    if (!flow.run.active && nodes.some(ran)) return nodes.filter(ran);
    const req = requiredIds({ nodes, edges: edges.filter((e) => nodes.some((n) => n.id === e.from)) });
    return nodes.filter((n) => req.has(n.id) || ran(n));
  }
  // The rows, from the flow, a session's task list (id -> progress) and each block's session (block -> id).
  // A team's overall number is how many of its required steps are done (100% once it has finished); a plain flow's
  // is the share of its sessions' tasks.
  function progRows(flow, prog, sidOf, nameOf) {
    const steps = flow.nodes.filter((n) => n.type === 'prompt' || n.type === 'chat');
    let done = 0, total = 0;
    for (const id of new Set(steps.map(sidOf).filter(Boolean))) { const p = prog(id); if (p) { done += p.done; total += p.total; } }
    const tasks = total ? ` · ${done} of ${total} tasks` : '';
    const rows = [];
    if (flow.team) {
      const req = requiredIds(flow), must = steps.filter((n) => req.has(n.id));
      const d = must.filter((n) => n.st?.state === 'done').length;
      if (flow.team.state === 'done') rows.push({ label: 'Team', pct: 100, text: `Finished${tasks}` });
      else if (must.length && (flow.run.active || flow.run.endedAt || d)) rows.push({ label: 'Team', pct: Math.round((d / must.length) * 100), text: `${d} of ${must.length} steps${tasks}` });
      else if (total) rows.push({ label: 'Team', pct: Math.round((done / total) * 100), text: `${done} of ${total} tasks` });
    } else if (total) rows.push({ label: 'Flow', pct: Math.round((done / total) * 100), text: `${done} of ${total} tasks` });
    else if (flow.run.active || flow.run.endedAt) {
      const all = runSteps(flow), d = all.filter((n) => n.st?.state === 'done').length;
      if (all.length) rows.push({ label: 'Run', pct: Math.round((d / all.length) * 100), text: `${d} of ${all.length} steps` });
    }
    const now = steps.find((n) => n.st?.state === 'running');
    const p = now && prog(sidOf(now));
    if (p && p.total) rows.push({ label: now.label || nameOf(sidOf(now)) || 'Running', pct: Math.round((p.done / p.total) * 100), text: `${p.done} of ${p.total}${p.current ? ` · ${p.current}` : ''}`, now: true });
    return rows;
  }
  // Each agent (one per session in the flow) with its own checklist, in the order the blocks sit in the flow.
  function agentLists(flow, prog, sidOf, nameOf) {
    const out = [], seen = new Set();
    for (const n of flow.nodes.filter((x) => x.type === 'prompt' || x.type === 'chat')) {
      const id = sidOf(n);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, label: n.label || nameOf(id) || 'Session', p: prog(id) || null, now: n.st?.state === 'running' });
    }
    return out;
  }
  window.flowProgRows = progRows; // for the checks
  function renderProg() {
    const h = q('fProg');
    if (!h) return;
    if (!cur || !isOpen) { h.classList.add('hidden'); return; }
    const prog = (id) => state.sessions.find((s) => s.id === id)?.progress;
    drawProg(progRows(cur, prog, sessionIdOf, sessionName), agentLists(cur, prog, sessionIdOf, sessionName));
  }
  window.flowDrawProg = (rows, agents) => drawProg(rows, agents || []); // for the checks and previews
  let progKey = '';
  const MARK = { completed: '✓', in_progress: '●', pending: '○' };
  function drawProg(rows, agents = []) {
    const h = q('fProg');
    const any = agents.some((a) => a.p);
    h.classList.toggle('hidden', !rows.length && !any);
    const open = prefs.get('flowChecklist') !== false;
    const key = JSON.stringify([rows, agents, open]);
    if (key === progKey) return; // nothing changed: leave it alone, so a list you scrolled stays where it is
    progKey = key;
    const kids = rows.map((r) => {
      const d = el('div', `fpr${r.now ? ' now' : ''}`), bar = el('div', 'fbar'), i = el('i');
      i.style.width = `${r.pct}%`; bar.append(i);
      d.append(el('span', 'fpl', r.label), bar, el('b', null, `${r.pct}%`), el('span', 'fpt', r.text));
      d.title = `${r.label}: ${r.pct}% · ${r.text}`;
      return d;
    });
    if (any) {
      const tg = el('button', 'ghost fcl-toggle', `Checklist ${open ? '▾' : '▸'}`); tg.type = 'button';
      tg.title = open ? "Hide each agent's checklist" : "Show each agent's checklist";
      tg.onclick = () => { prefs.set('flowChecklist', !open); renderProg(); };
      kids.push(tg);
      if (open) {
        const box = el('div', 'fcl');
        for (const a of agents) {
          const card = el('div', `fcl-a${a.now ? ' now' : ''}`), p = a.p, hd = el('div', 'fcl-h');
          hd.append(el('b', null, a.label), el('span', null, p ? `${p.done}/${p.total}${a.now ? ' · working' : ''}` : 'no checklist yet'));
          card.append(hd);
          if (p) {
            const ul = el('ul', 'fcl-l');
            for (const it of p.items) { const li = el('li', it.status); li.append(el('i', null, MARK[it.status] || '○'), el('span', null, it.text)); ul.append(li); }
            if (p.total > p.items.length) ul.append(el('li', 'more', `+ ${p.total - p.items.length} more`));
            card.append(ul);
          }
          box.append(card);
        }
        kids.push(box);
      }
    }
    h.replaceChildren(...kids);
  }

  const portPos = (n, port) => ({ x: n.x + W, y: n.y + PORT_Y[port] });
  const curve = (a, b) => { const dx = Math.max(40, Math.abs(b.x - a.x) / 2); return `M${a.x} ${a.y} C${a.x + dx} ${a.y} ${b.x - dx} ${b.y} ${b.x} ${b.y}`; };
  function drawEdges() {
    const svg = q('fEdges'); svg.replaceChildren();
    const byId = new Map(cur.nodes.map((n) => [n.id, n]));
    for (const e of cur.edges) {
      const a = byId.get(e.from), b = byId.get(e.to);
      if (!a || !b) continue;
      const p1 = portPos(a, e.port), p2 = { x: b.x, y: b.y + H / 2 };
      const lp = e.loop ? Math.max(a.y, b.y) + H + 50 : 0;
      const d = e.loop ? `M${p1.x} ${p1.y} C${p1.x + 90} ${lp} ${p2.x - 90} ${lp} ${p2.x} ${p2.y}` : curve(p1, p2);
      const g = document.createElementNS(NS, 'g');
      const hit = document.createElementNS(NS, 'path'); hit.setAttribute('d', d); hit.setAttribute('class', 'ehit');
      const vis = document.createElementNS(NS, 'path'); vis.setAttribute('d', d);
      const fired = picks(a) ? a.st?.state === 'done' && e.port === `c${a.st.pick}` : (a.st?.state === 'done' && e.port === 'ok') || (a.st?.state === 'failed' && e.port === 'fail');
      vis.setAttribute('class', `edge ${e.port}${e.loop ? ' loop' : ''}${selEdge === e.id ? ' sel' : ''}${fired && cur.run.active ? ' fired' : ''}`);
      hit.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); selEdge = e.id; sel = null; render(); renderInsp(true); });
      g.append(vis, hit);
      if (e.loop) {
        const lt = document.createElementNS(NS, 'text'); lt.setAttribute('class', 'eloop'); lt.setAttribute('text-anchor', 'middle');
        lt.setAttribute('x', (p1.x + p2.x) / 2); lt.setAttribute('y', lp * 0.75 + Math.min(a.y, b.y) * 0.25 + 4);
        lt.textContent = `↻ ${e.n || 0}/${e.max || 3}`; g.append(lt);
      }
      if (selEdge === e.id) {
        const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
        const x = document.createElementNS(NS, 'g'); x.setAttribute('class', 'ex'); x.setAttribute('transform', `translate(${mx} ${my})`);
        const c = document.createElementNS(NS, 'circle'); c.setAttribute('r', '9');
        const t = document.createElementNS(NS, 'text'); t.setAttribute('text-anchor', 'middle'); t.setAttribute('dy', '4'); t.textContent = '✕';
        x.append(c, t);
        x.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); removeEdge(e.id); });
        g.append(x);
      }
      svg.append(g);
    }
  }

  // ---------- editing the graph ----------
  const rid = () => `n${Math.random().toString(36).slice(2, 8)}`;
  // Where a new block goes: beside the selected one (or in the middle), at the nearest visible place no block is on.
  function freeSpot(c) {
    const from = cur.nodes.find((n) => n.id === sel), M = 12;
    const at = from ? { x: from.x + W + 50, y: from.y } : { x: c.width / 2 - pan.x - W / 2, y: c.height / 2 - pan.y - H / 2 };
    const x0 = M - pan.x, y0 = M - pan.y, x1 = c.width - pan.x - W - M, y1 = c.height - pan.y - H - M;
    const free = (x, y) => !cur.nodes.some((n) => Math.abs(n.x - x) < W + 20 && Math.abs(n.y - y) < H + 14);
    let best = null;
    for (let y = y0; y <= y1; y += 20) for (let x = x0; x <= x1; x += 20) {
      const far = Math.hypot(x - at.x, y - at.y);
      if ((!best || far < best.far) && free(x, y)) best = { x, y, far };
    }
    if (at.x >= x0 && at.x <= x1 && at.y >= y0 && at.y <= y1 && free(at.x, at.y)) best = at;
    if (best) return { x: Math.round(best.x), y: Math.round(best.y) };
    const y = Math.max(...cur.nodes.map((n) => n.y)) + H + 24, x = Math.round(Math.max(x0, Math.min(at.x, x1))); // no room in view: below everything, and show it
    pan.y = Math.min(pan.y, c.height - y - H - M);
    return { x, y };
  }
  function addNode(type) {
    if (!cur) return;
    const c = q('fCanvas').getBoundingClientRect(), spot = freeSpot(c);
    const first = openId || '', dir = currentSession()?.cwd || '';
    const cfg = {
      prompt: { session: first || 'new', name: '', cwd: dir, text: '', timeoutMin: 60 },
      shell: { cmd: '', cwd: dir, timeoutMin: 30 },
      check: { mode: 'contains', value: '', options: [] },
      alert: { title: 'Flow alert', text: '' },
      wait: { text: '' },
      decision: { text: '', options: ['Option 1', 'Option 2'] },
    }[type];
    const n = { id: rid(), type, label: '', x: spot.x, y: spot.y, cfg, st: { state: 'pending' } };
    cur.nodes.push(n); sel = n.id; selEdge = null;
    touch(); render(); renderInsp(true);
  }
  function removeNode(id) {
    const n = cur.nodes.find((x) => x.id === id);
    if (!n || isLocked(n)) return;
    cur.nodes = cur.nodes.filter((x) => x.id !== id);
    cur.edges = cur.edges.filter((e) => e.from !== id && e.to !== id);
    if (sel === id) sel = null;
    touch(); render(); renderInsp(true);
  }
  function removeEdge(id) {
    const e = cur.edges.find((x) => x.id === id), t = e && cur.nodes.find((n) => n.id === e.to);
    if (!e) return;
    if (t && isLocked(t)) { toast('That block already ran, so its link stays.'); return; }
    cur.edges = cur.edges.filter((x) => x.id !== id); selEdge = null;
    touch(); render();
  }
  function reaches(from, to) { // would from -> to be a loop (is `from` reachable from `to`)?
    const seen = new Set(), st = [to];
    while (st.length) { const i = st.pop(); if (i === from) return true; if (seen.has(i)) continue; seen.add(i); cur.edges.filter((e) => e.from === i).forEach((e) => st.push(e.to)); }
    return false;
  }
  function connect(from, port, to) {
    const t = cur.nodes.find((n) => n.id === to);
    if (!t || from === to || t.type === 'chat') return;
    if (isLocked(t)) { toast('That block already ran. Add a new block after it instead.'); return; }
    if (cur.edges.some((e) => e.from === from && e.to === to && e.port === port)) return;
    const loop = reaches(from, to);
    if (loop) toast('Repeat link: it goes back up to 3 times. Click it to change the number.');
    cur.edges.push({ id: `e${Math.random().toString(36).slice(2, 8)}`, from, to, port, loop, max: 3 });
    touch(); render();
  }

  // ---------- pointer handling: move blocks, draw links, pan ----------
  const world = (e) => { const r = q('fCanvas').getBoundingClientRect(); return { x: e.clientX - r.left - pan.x, y: e.clientY - r.top - pan.y }; };
  function nodeDown(e, id) {
    if (e.button !== 0) return;
    const n = cur.nodes.find((x) => x.id === id);
    if (e.target.classList.contains('fport') && e.target.classList.contains('out')) { startLink(e, n, e.target.dataset.port); return; }
    if (e.target.closest('.fbtn')) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y };
    let moved = false;
    dragging = true; selEdge = null;
    const mv = (ev) => {
      const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true; n.x = Math.round(start.nx + dx); n.y = Math.round(start.ny + dy);
      const d = nodeEls.get(id); d.style.left = `${n.x}px`; d.style.top = `${n.y}px`; drawEdges();
    };
    const up = () => {
      document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
      dragging = false;
      if (moved) touch();
      if (sel !== id) { sel = id; render(); renderInsp(true); }
    };
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
  }
  function startLink(e, n, port) {
    e.preventDefault(); e.stopPropagation();
    const svg = q('fEdges'), p = document.createElementNS(NS, 'path');
    p.setAttribute('class', `edge ${port} temp`); svg.append(p);
    const a = portPos(n, port); dragging = true;
    const mv = (ev) => { const w = world(ev); p.setAttribute('d', curve(a, w)); };
    const up = (ev) => {
      document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
      p.remove(); dragging = false;
      const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.fnode');
      if (t) connect(n.id, port, t.dataset.id);
    };
    mv(e); document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
  }
  q('fCanvas').addEventListener('pointerdown', (e) => {
    if (e.target.closest('.fnode') || e.button !== 0 || e.target.closest('.ehit,.ex')) return;
    const start = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    let moved = false; dragging = true;
    const mv = (ev) => { moved = true; pan = { x: start.px + ev.clientX - start.x, y: start.py + ev.clientY - start.y }; q('fWorld').style.transform = `translate(${pan.x}px,${pan.y}px)`; };
    const up = () => {
      document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
      dragging = false;
      if (!moved && (sel || selEdge)) { sel = null; selEdge = null; render(); renderInsp(true); }
    };
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
  });
  document.addEventListener('keydown', (e) => {
    if (!isOpen || (e.key !== 'Delete' && e.key !== 'Backspace') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    if (selEdge) { e.preventDefault(); removeEdge(selEdge); }
    else if (sel) { e.preventDefault(); removeNode(sel); }
  });

  // ---------- inspector ----------
  let inspKey = '';
  function field(label, control, hint) {
    const w = el('label', 'ffield'); w.append(el('span', 'fl', label), control);
    if (hint) w.append(el('span', 'fhint', hint));
    return w;
  }
  const input = (v, set, ph, dis) => { const i = el('input'); i.value = v ?? ''; if (ph) i.placeholder = ph; i.disabled = dis; i.oninput = () => set(i.value); i.autocomplete = 'off'; return i; };
  const area = (v, set, ph, dis, rows = 5) => { const t = el('textarea'); t.rows = rows; t.value = v ?? ''; if (ph) t.placeholder = ph; t.disabled = dis; t.oninput = () => set(t.value); return t; };
  const select = (opts, v, set, dis) => { const s = el('select'); for (const [val, txt] of opts) { const o = el('option', null, txt); o.value = val; s.append(o); } s.value = v; s.disabled = dis; s.onchange = () => set(s.value); return s; };

  function renderInsp(force) {
    const host = q('fInsp'), n = cur?.nodes.find((x) => x.id === sel);
    const key = `${cur?.id}|${sel}|${selEdge}|${n ? isLocked(n) : ''}`;
    if (!force && key === inspKey) { // same block: only refresh the output, where you were reading
      const o = host.querySelector('.fout'), text = n && outText(n);
      if (o && n && o.textContent !== text) {
        const atEnd = o.scrollHeight - o.scrollTop - o.clientHeight < 24, top = o.scrollTop;
        o.textContent = text;
        o.scrollTop = atEnd ? o.scrollHeight : top; // at the end: keep following it
      }
      return;
    }
    // rebuilt for the same block (its state changed): keep the scroll position of the panel and of its output
    const same = inspKey.split('|').slice(0, 3).join('|') === key.split('|').slice(0, 3).join('|');
    const was = same ? { panel: host.scrollTop, out: host.querySelector('.fout')?.scrollTop || 0 } : null;
    inspKey = key; host.replaceChildren();
    if (was) requestAnimationFrame(() => { host.scrollTop = was.panel; const o = host.querySelector('.fout'); if (o) o.scrollTop = was.out; });
    const se = !n && selEdge && cur?.edges.find((x) => x.id === selEdge);
    if (se && se.loop) {
      host.append(el('h3', null, 'Repeat link'), el('p', 'fhint', 'When the block at the start of this link ends that way, the flow jumps back to the block it points at and runs from there again. After the limit, the other links from the same dot run instead.'));
      const eid = se.id;
      host.append(field('Repeat at most (times, up to 99)', input(String(se.max || 3), (v) => { const m = cur?.edges.find((x) => x.id === eid); if (!m) return; m.max = Math.max(1, Math.min(99, parseInt(v, 10) || 3)); touch(); drawEdges(); }, '3', false)));
      host.append(el('p', 'fhint', `Used so far this run: ${se.n || 0}`));
      return;
    }
    if (!n && cur?.brakes) { // a team flow: its brakes, then how it works
      if (cur.team?.state === 'needs' && !cur.run.active) {
        const w = el('div', 'fneeds');
        w.append(el('b', null, 'The team needs you'), el('p', null, cur.team.status.replace(/^Needs you: /, '')),
          el('p', 'fhint', 'Sort it out in that role’s chat (for example, ask it to finish and end with its SUMMARY and SIGNAL lines), then press ▶ on its Signal block to carry on from there. Resume continues a paused team.'));
        // the block that stopped last, and its role's session
        const stopped = cur.nodes.filter((m) => ['failed', 'needs', 'stopped'].includes(m.st?.state)).sort((a, b) => (b.st.endedAt || b.st.startedAt || 0) - (a.st.endedAt || a.st.startedAt || 0))[0];
        const nsid = stopped && sessionIdOf(stopped);
        if (nsid && state.sessions.some((x) => x.id === nsid)) {
          const go = el('button', 'solid', `Open ${sessionName(nsid) || 'its'} chat`); go.type = 'button'; go.id = 'fNeedsOpen';
          go.onclick = () => openChat(nsid);
          w.append(go);
        }
        host.append(w);
      }
      host.append(el('h3', null, 'Brakes'), el('p', 'fhint', 'The team keeps handing off until every role passes. These stop it before the next role starts, so you can look.'));
      const b = cur.brakes, setB = (k, v, lo, hi) => { if (!cur?.brakes) return; const x = parseInt(v, 10); cur.brakes[k] = Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : cur.brakes[k]; touch(); };
      host.append(field('Stop at 5-hour usage (%)', input(String(b.usage), (v) => setB('usage', v, 0, 100), '80', false), '0 turns this brake off.'));
      host.append(field('Stop when the same bug is reported (times)', input(String(b.sameBug), (v) => setB('sameBug', v, 0, 20), '3', false), 'A bug the developer could not fix. 0 turns this brake off.'));
      const ul = el('ul', 'ftips');
      ['A role ending with SIGNAL: BLOCKED (or no SIGNAL line) stops the team and asks you.', 'Pause lets the current role finish its turn, then holds. Resume carries on from there.', 'The dashed links send work back to the developer. Each has a safety cap; click one to change it.', 'Click a role’s block to see its turns: each one’s signal and summary.'].forEach((t) => ul.append(el('li', null, t)));
      host.append(el('span', 'fl', 'How it works'), ul);
      return;
    }
    if (!n) {
      host.append(el('h3', null, 'How it works'));
      const tips = ['Every message you send in Chat appears here as a block. Wire steps after it, such as a test run or an alert.', 'Add more blocks with the buttons above, then drag from a block’s right-hand dots to another block to link them.', 'Green dot: on success. Red dot: on failure.', 'Link a block back to an earlier one to repeat (dashed link, up to 3 times by default). Run starts every block with nothing before it. ▶ on a block starts from there.', 'While it runs you can add and edit blocks that have not started yet.'];
      const ul = el('ul', 'ftips'); tips.forEach((t) => ul.append(el('li', null, t))); host.append(ul);
      return;
    }
    // handlers look the block up when they fire: a save or poll can replace the objects under the inspector
    const lock = isLocked(n), c = n.cfg, nid = n.id, now = () => cur?.nodes.find((x) => x.id === nid);
    const set = (k, v) => { const m = now(); if (!m) return; m.cfg[k] = v; touch(); const d = nodeEls.get(nid); if (d) { d.children[1].textContent = summary(m); d.children[0].lastChild.textContent = title(m); } };
    host.append(el('h3', null, TYPES[n.type].name), el('p', 'fhint', TYPES[n.type].tip));
    if (lock) host.append(el('p', 'flock', 'This block is running or finished, so it can’t be edited until the run ends. You can still add blocks after it.'));
    if (n.type !== 'chat') host.append(field('Name', input(n.label, (v) => { const m = now(); if (!m) return; m.label = v; touch(); const d = nodeEls.get(nid); if (d) d.children[0].lastChild.textContent = title(m); }, TYPES[n.type].name, lock)));
    const sess = [...state.sessions.filter((s) => s.id === openId).map((s) => [s.id, `${s.name} (this session)`]), ...state.sessions.filter((s) => s.id !== openId).map((s) => [s.id, s.name])];
    const known = (v) => (v && v !== 'new' && !sess.some((s) => s[0] === v) ? [[v, '(session not running)']] : []);
    if (n.type === 'prompt') {
      host.append(field('Send to', select([['new', 'A new session'], ...sess, ...known(c.session)], c.session || 'new', (v) => { set('session', v); renderInsp(true); }, lock)));
      if (!c.session || c.session === 'new') {
        host.append(field('Session name', input(c.name, (v) => set('name', v), 'e.g. fixer', lock)));
        host.append(field('Folder', input(c.cwd, (v) => set('cwd', v), '~/Workspace/project', lock)));
      }
      host.append(field('Message', area(c.text, (v) => set('text', v), 'What should Claude do?', lock, 6), 'Use {{prev}} for the previous block’s output.'));
      host.append(field('Give up after (minutes)', input(c.timeoutMin, (v) => set('timeoutMin', Number(v) || 60), '60', lock)));
    } else if (n.type === 'shell') {
      host.append(field('Command', area(c.cmd, (v) => set('cmd', v), 'npm test', lock, 4), 'The previous block’s output is in $QUBIC_PREV. Success means exit code 0.'));
      host.append(field('Folder', input(c.cwd, (v) => set('cwd', v), '~/Workspace/project', lock)));
      host.append(field('Give up after (minutes)', input(c.timeoutMin, (v) => set('timeoutMin', Number(v) || 30), '30', lock)));
    } else if (n.type === 'check') {
      host.append(field('Previous output', select([['contains', 'contains'], ['notcontains', 'does not contain'], ['regex', 'matches pattern'], ['signal', 'SIGNAL line picks the way']], c.mode, (v) => { set('mode', v); const m = now(); if (m && v === 'signal' && !m.cfg.options?.length) m.cfg.options = ['DONE', 'BLOCKED']; render(); renderInsp(true); }, lock)));
      if (c.mode !== 'signal') host.append(field('Text', input(c.value, (v) => set('value', v), 'e.g. FAIL', lock), 'Green dot = yes, red dot = no.'));
      else {
        host.append(el('p', 'fhint', 'Reads the last “SIGNAL: WORD” line of the previous reply. Each word has its own dot; a word with no link, or no SIGNAL line, ends the run.'));
        (c.options || []).forEach((o, i) => host.append(field(`Signal ${i + 1}`, input(o, (v) => { const m = now(); if (!m) return; m.cfg.options[i] = v.toUpperCase().replace(/[^A-Z_]/g, ''); touch(); const d = nodeEls.get(nid); if (d) d.children[1].textContent = summary(m); }, 'DONE', lock))));
        if (!lock) {
          const row = el('div', 'frow');
          if ((c.options || []).length < 4) { const b = el('button', 'ghost', '+ Signal'); b.onclick = () => { const m = now(); if (!m) return; m.cfg.options.push('NEW'); touch(); render(); renderInsp(true); }; row.append(b); }
          if ((c.options || []).length > 1) { const b = el('button', 'ghost', '− Last signal'); b.onclick = () => { const m = now(); if (!m) return; const k = m.cfg.options.length - 1; cur.edges = cur.edges.filter((e) => !(e.from === nid && e.port === `c${k}`)); m.cfg.options.pop(); touch(); render(); renderInsp(true); }; row.append(b); }
          host.append(row);
        }
      }
    } else if (n.type === 'alert') {
      host.append(field('Title', input(c.title, (v) => set('title', v), 'Tests failed', lock)));
      host.append(field('Text', input(c.text, (v) => set('text', v), '{{prev}}', lock), 'Use {{prev}} for the previous block’s output.'));
    } else if (n.type === 'decision') {
      host.append(field('Question', input(c.text, (v) => set('text', v), 'Which way?', lock), 'The flow stops here and asks you. Each option has its own coloured dot on the right of the block.'));
      c.options.forEach((o, i) => host.append(field(`Option ${i + 1}`, input(o, (v) => { const m = now(); if (!m) return; m.cfg.options[i] = v; touch(); const d = nodeEls.get(nid); if (d) d.children[1].textContent = summary(m); }, `Option ${i + 1}`, lock))));
      if (!lock) {
        const row = el('div', 'frow');
        if (c.options.length < 4) { const b = el('button', 'ghost', '+ Option'); b.onclick = () => { const m = now(); if (!m) return; m.cfg.options.push(`Option ${m.cfg.options.length + 1}`); touch(); render(); renderInsp(true); }; row.append(b); }
        if (c.options.length > 2) { const b = el('button', 'ghost', '− Last option'); b.onclick = () => { const m = now(); if (!m) return; const k = m.cfg.options.length - 1; cur.edges = cur.edges.filter((e) => !(e.from === nid && e.port === `c${k}`)); m.cfg.options.pop(); touch(); render(); renderInsp(true); }; row.append(b); }
        host.append(row);
      }
      if (n.st?.state === 'needs') c.options.forEach((o, i) => { const b = el('button', 'solid', `Go: ${o}`); b.onclick = () => continueNode(nid, i); host.append(b); });
    } else if (n.type === 'wait') {
      host.append(field('Note', input(c.text, (v) => set('text', v), 'Approve before deploying?', lock)));
    } else if (n.type === 'chat') {
      host.append(field('Message you sent', area(c.text, () => {}, '', true, 4), 'Done when Claude finishes replying to it. The reply becomes this block’s output.'));
    }
    if (n.hist?.length) { // a team role: its turns, newest first
      host.append(el('span', 'fl', `Turns (${n.hist.length})`));
      const ul = el('ul', 'fhist');
      for (const h of [...n.hist].reverse()) { const li = el('li'); li.append(el('b', `sig sig-${h.signal.replace(/\W/g, '')}`, h.signal), ` ${new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${h.summary || '(no summary)'}`); ul.append(li); }
      host.append(ul);
    }
    const out = outText(n);
    host.append(el('span', 'fl', 'Output'));
    const pre = el('pre', 'fout', out); host.append(pre);
  }
  const outText = (n) => [n.st?.err && n.st.state === 'failed' ? n.st.err : '', n.st?.out || ''].filter(Boolean).join('\n\n') || '(nothing yet)';

  // ---------- running ----------
  async function runFlow(from) {
    await flushSave();
    if (!cur?.nodes.length) return;
    if (!ls.get('qubic.flowOk') && cur.nodes.some((n) => n.type === 'shell' || n.type === 'prompt')) {
      if (!await askUser({ title: 'Run this flow?', text: 'Flows run real commands and send real messages to your sessions. This is asked only once.', ok: 'Run' })) return;
      ls.set('qubic.flowOk', '1');
    }
    try { apply(await api('POST', `/api/flows/${cur.id}/run`, from ? { from } : {})); watch.set(cur.id, cur.name); schedulePoll(); }
    catch (e) { toast(e.message); }
  }
  async function stopFlow() { try { apply(await api('POST', `/api/flows/${cur.id}/stop`)); } catch (e) { toast(e.message); } }
  async function continueNode(id, pick) { try { apply(await api('POST', `/api/flows/${cur.id}/nodes/${id}/continue`, pick == null ? undefined : { pick })); } catch (e) { toast(e.message); } }

  // ---------- toolbar ----------
  const add = q('fAdd');
  for (const t of Object.keys(TYPES).filter((k) => k !== 'chat')) { const b = el('button', `fadd-btn ${t}`, `+ ${TYPES[t].name}`); b.title = TYPES[t].tip; b.onclick = () => addNode(t); add.append(b); }
  q('fRun').onclick = () => runFlow();
  q('fStop').onclick = stopFlow;
  q('fPause').onclick = async () => { try { apply(await api('POST', `/api/flows/${cur.id}/pause`)); toast('The current role finishes its turn, then the team holds.'); } catch (e) { toast(e.message); } };
  q('fResume').onclick = async () => { await flushSave(); try { apply(await api('POST', `/api/flows/${cur.id}/resume`)); watch.set(cur.id, cur.name); schedulePoll(); } catch (e) { toast(e.message); } };

})();
