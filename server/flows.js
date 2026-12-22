// Flows: wire blocks together on a canvas and run them. Light by design: nothing runs (no timer, no
// polling) unless a flow is running, and every block keeps at most 8 KB of output.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { hasInputBox } from './firstmessage.js';

const TYPES = new Set(['prompt', 'shell', 'check', 'alert', 'wait', 'decision', 'chat']);
const PORTS = new Set(['ok', 'fail', 'c0', 'c1', 'c2', 'c3']);
const MAX_OPTS = 4;
const LOCKED = new Set(['running', 'needs', 'done', 'failed']); // while a run is active these can't be edited
const OUT_MAX = 8000;
const ID_RE = /^[\w-]{1,40}$/;
const SESSION_PREFIX = 'fs-'; // one flow per session: fs-<session id>
const TEAM_PREFIX = 'ft-'; // and one per team: ft-<group id>, made by server/teams.js
const MAX_CHATS = 8; // chat blocks kept per session; wired ones are never dropped
const rid = (p) => `${p}${crypto.randomBytes(4).toString('hex')}`;
const clip = (s, n = OUT_MAX) => { s = String(s ?? ''); return s.length > n ? `…${s.slice(-n)}` : s; };
const num = (v, def, lo = 1, hi = 1440) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const str = (v, n) => String(v ?? '').slice(0, n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expand = (p) => { p = String(p || '').trim(); if (!p) return os.homedir(); return path.resolve(p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p); };
// The hand-off part of a reply: its SUMMARY line and BUG / ISSUE / CHANGE lines (one per item).
export const handoff = (t) => String(t || '').split('\n').map((l) => l.trim().replace(/^[-*]\s+/, '').replace(/^\*\*(\w+)\*\*/, '$1')).filter((l) => /^(SUMMARY:|BUG\b|ISSUE\b|CHANGE\b|FIX\b)/.test(l)).join('\n');
// The last "SIGNAL: WORD" line of a reply, or ''.
export const signalOf = (t) => { const m = [...String(t || '').matchAll(/^[\s>*_`-]*SIGNAL:?[\s*_`]*([A-Za-z_]+)/gm)]; return m.length ? m[m.length - 1][1].toUpperCase() : ''; };
const fill = (t, prev, code) => String(t || '').split('{{prev}}').join(prev).split('{{code}}').join(code ?? '').split('{{handoff}}').join(handoff(prev) || '(nothing listed)');

export function mountFlows(app, d) {
  const FILE = path.join(d.HOME, 'flows.json');
  let flows = {};
  try { flows = JSON.parse(fs.readFileSync(FILE, 'utf8')).flows || {}; } catch { /* first run */ }
  let rev = 1, saveT = null, timer = null;
  const procs = new Map(); // "flow:node" -> { kill }

  const save = () => { try { fs.writeFileSync(`${FILE}.tmp`, JSON.stringify({ flows })); fs.renameSync(`${FILE}.tmp`, FILE); } catch { /* disk issue: keep running */ } };
  const dirty = () => { rev++; clearTimeout(saveT); saveT = setTimeout(save, 800); };
  const mkSt = () => ({ state: 'pending' });
  const getNode = (f, id) => f.nodes.find((n) => n.id === id);
  const locked = (f, n) => !!f.run?.active && LOCKED.has(n.st?.state);

  // Anything that was running when the server stopped can't be resumed.
  for (const f of Object.values(flows)) {
    for (const n of f.nodes) if (n.st && (n.st.state === 'running' || n.st.state === 'needs')) n.st = { ...n.st, state: 'failed', err: 'Server restarted.', endedAt: Date.now() };
    if (f.run) f.run.active = false;
  }
  for (const id of Object.keys(flows)) if (!id.startsWith(SESSION_PREFIX) && !id.startsWith(TEAM_PREFIX)) delete flows[id]; // flows belong to a session or a team
  let hooks = {}; // a team flow's: onFinish(f, n) after a block ends, brake(f) before the next one starts

  // ---------- graph editing ----------
  function cleanNode(raw, old) {
    const type = old?.type || raw.type;
    if (!TYPES.has(type)) return null;
    const c = raw.cfg || {};
    let cfg;
    if (type === 'prompt') cfg = { session: str(c.session, 64), name: str(c.name, 40), cwd: str(c.cwd, 300), text: str(c.text, 20000), timeoutMin: num(c.timeoutMin, 60) };
    else if (type === 'shell') cfg = { cmd: str(c.cmd, 4000), cwd: str(c.cwd, 300), timeoutMin: num(c.timeoutMin, 30) };
    else if (type === 'check') {
      // signal: the reply's last "SIGNAL: WORD" line picks one of up to 4 outputs (none: the red dot)
      const opts = (Array.isArray(c.options) ? c.options : []).map((o) => str(o, 20).toUpperCase().replace(/[^A-Z_]/g, '')).filter(Boolean).slice(0, MAX_OPTS);
      cfg = { mode: ['contains', 'notcontains', 'regex', 'signal'].includes(c.mode) ? c.mode : 'contains', value: str(c.value, 500), options: opts.length ? opts : ['DONE', 'BLOCKED'] };
    }
    else if (type === 'alert') cfg = { title: str(c.title, 80), text: str(c.text, 300) };
    else if (type === 'wait') cfg = { text: str(c.text, 200) };
    else if (type === 'decision') {
      const o = (Array.isArray(c.options) ? c.options : []).slice(0, MAX_OPTS).map((x, i) => str(x, 40) || `Option ${i + 1}`);
      while (o.length < 2) o.push(`Option ${o.length + 1}`);
      cfg = { text: str(c.text, 200), options: o };
    }
    else cfg = { session: str(c.session, 64), label: str(c.label, 60), text: str(c.text, 200), at: old?.cfg.at ?? num(c.at, 0, 0, 1e15), mark: old?.cfg.mark ?? num(c.mark, 0, 0, 1e15) };
    return { type, x: num(raw.x, 0, -5000, 5000), y: num(raw.y, 0, -5000, 5000), label: str(raw.label, 60), cfg };
  }

  function hasCycle(ids, edges) {
    const indeg = new Map(ids.map((i) => [i, 0])), out = new Map(ids.map((i) => [i, []]));
    for (const e of edges) { indeg.set(e.to, indeg.get(e.to) + 1); out.get(e.from).push(e.to); }
    const q = ids.filter((i) => indeg.get(i) === 0); let seen = 0;
    while (q.length) { const i = q.pop(); seen++; for (const t of out.get(i)) { indeg.set(t, indeg.get(t) - 1); if (indeg.get(t) === 0) q.push(t); } }
    return seen !== ids.length;
  }

  function applyGraph(f, body) {
    const oldN = new Map(f.nodes.map((n) => [n.id, n]));
    const nodes = [], seen = new Set();
    for (const raw of (Array.isArray(body.nodes) ? body.nodes : []).slice(0, 80)) {
      const id = String(raw?.id || '');
      if (!ID_RE.test(id) || seen.has(id)) continue;
      seen.add(id);
      const old = oldN.get(id);
      if (old && locked(f, old)) { old.x = num(raw.x, old.x, -5000, 5000); old.y = num(raw.y, old.y, -5000, 5000); nodes.push(old); continue; } // moving is fine, content is frozen
      const cn = cleanNode(raw, old);
      if (cn) nodes.push({ id, ...cn, st: old?.st || mkSt(), ...(old?.hist ? { hist: old.hist } : {}) });
    }
    for (const [id, old] of oldN) if (!seen.has(id) && locked(f, old)) nodes.push(old); // can't delete what already ran
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const cand = [], have = new Set(), oldE = new Map(f.edges.map((e) => [e.id, e]));
    const add = (e) => {
      const from = String(e?.from || ''), to = String(e?.to || ''), port = String(e?.port || 'ok');
      const k = `${from}>${to}>${port}`;
      if (!byId.has(from) || !byId.has(to) || from === to || !PORTS.has(port) || have.has(k) || byId.get(to).type === 'chat') return;
      have.add(k);
      const id = ID_RE.test(String(e.id || '')) ? e.id : rid('e'), o = oldE.get(id);
      cand.push({ id, from, to, port, loop: !!e.loop, max: num(e.max, o?.max ?? 3, 1, 99), n: o?.n || 0, seen: o?.seen || null });
    };
    for (const e of f.edges) if (byId.has(e.to) && locked(f, byId.get(e.to))) add(e); // links into a block that already ran stay
    for (const e of (Array.isArray(body.edges) ? body.edges : []).slice(0, 300)) { const t = byId.get(String(e?.to || '')); if (t && locked(f, t)) continue; add(e); }
    // a link that would close a circle becomes a repeat link: it fires at most `max` times, then the other links from that dot take over
    const ids = nodes.map((n) => n.id), fwd = [];
    for (const e of cand) { if (!e.loop && hasCycle(ids, [...fwd, e])) e.loop = true; if (!e.loop) fwd.push(e); }
    for (const e of cand) {
      if (!e.loop) continue;
      const seenN = new Set(), st = [e.to]; let ok = false;
      while (st.length && !ok) { const i = st.pop(); if (i === e.from) ok = true; else if (!seenN.has(i)) { seenN.add(i); fwd.filter((x) => x.from === i).forEach((x) => st.push(x.to)); } }
      if (!ok) throw Object.assign(new Error('A repeat link must go back to an earlier block.'), { code: 400 });
    }
    f.nodes = nodes; f.edges = cand;
    if (typeof body.name === 'string' && body.name.trim()) f.name = body.name.trim().slice(0, 60);
    if (f.brakes && body.brakes && typeof body.brakes === 'object') {
      f.brakes = { usage: num(body.brakes.usage, f.brakes.usage, 0, 100), sameBug: num(body.brakes.sameBug, f.brakes.sameBug, 0, 20) };
    }
    dirty();
  }

  // ---------- running ----------
  function finish(f, n, ok, r = {}) {
    const s = n.st;
    if (!s || (s.state !== 'running' && s.state !== 'needs')) return;
    n.st = { ...s, state: ok ? 'done' : 'failed', endedAt: Date.now(), out: clip(r.out ?? s.out), code: r.code ?? s.code ?? null, err: r.err || '', go: false };
    procs.delete(`${f.id}:${n.id}`);
    if (f.id.startsWith(TEAM_PREFIX)) try { hooks.onFinish?.(f, n); } catch (e) { console.error('team flow:', e); }
    dirty();
  }
  const isSignal = (n) => n.type === 'check' && n.cfg.mode === 'signal';
  function notice(f, title, text) {
    const notices = ((f.run ||= { active: false }).notices ||= []);
    notices.push({ id: rid('n'), at: Date.now(), flow: f.id, title, text });
    if (notices.length > 20) notices.shift();
    dirty();
  }

  // does this link fire, given how its source block ended? (a Decision fires only the path you picked)
  const fires = (s, e) => (s.type === 'decision' || isSignal(s) ? s.st.state === 'done' && e.port === `c${s.st.pick}` : (s.st.state === 'done' && e.port === 'ok') || (s.st.state === 'failed' && e.port === 'fail'));

  function startNode(f, n, prev, code) {
    const token = rid('t');
    n.st = { state: 'running', startedAt: Date.now(), out: '', code: null, err: '', token };
    dirty();
    const live = () => n.st.token === token && (n.st.state === 'running' || n.st.state === 'needs');
    const fail = (err) => finish(f, n, false, { err });
    const go = n.type === 'shell' ? runShell : n.type === 'prompt' ? runPrompt : null;
    if (go) { go(f, n, prev, code, live).catch((e) => fail(String(e.message || e))); return; }
    if (isSignal(n)) {
      const sig = signalOf(prev), pick = n.cfg.options.indexOf(sig);
      n.st.pick = pick; n.st.signal = sig;
      finish(f, n, pick >= 0, { out: prev, err: pick >= 0 ? '' : sig ? `Unknown signal ${sig}.` : 'No SIGNAL line.' });
    } else if (n.type === 'check') {
      const t = String(prev || ''), v = n.cfg.value;
      let ok;
      try { ok = n.cfg.mode === 'regex' ? new RegExp(v, 'i').test(t) : n.cfg.mode === 'notcontains' ? !t.toLowerCase().includes(v.toLowerCase()) : t.toLowerCase().includes(v.toLowerCase()); }
      catch { return fail('That pattern is not valid.'); }
      finish(f, n, ok, { out: prev, err: ok ? '' : 'No match.' });
    } else if (n.type === 'alert') {
      const notices = (f.run.notices ||= []);
      notices.push({ id: rid('n'), at: Date.now(), flow: f.id, title: fill(n.cfg.title, clip(prev, 300), code) || 'Flow alert', text: fill(n.cfg.text, clip(prev, 300), code) });
      if (notices.length > 20) notices.shift();
      finish(f, n, true, { out: prev });
    } else if (n.type === 'wait' || n.type === 'decision') {
      n.st.state = 'needs'; n.st.out = clip(prev);
      const notices = (f.run.notices ||= []);
      notices.push({ id: rid('n'), at: Date.now(), flow: f.id, title: 'Flow needs you', text: n.cfg.text || (n.type === 'wait' ? 'A Wait block is waiting for you to continue.' : 'A Decision block is waiting for you to pick a path.') });
      if (notices.length > 20) notices.shift();
    }
  }

  async function runShell(f, n, prev, code, live) {
    const cfg = n.cfg;
    if (!cfg.cmd.trim()) return finish(f, n, false, { err: 'No command set.' });
    const cwd = expand(cfg.cwd);
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) return finish(f, n, false, { err: `Folder not found: ${cwd}` });
    const child = spawn('bash', ['-lc', cfg.cmd], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, QUBIC_PREV: clip(prev, 4000) } });
    let buf = '';
    const on = (b) => { buf += b.toString(); if (buf.length > 24000) buf = buf.slice(-16000); if (live()) n.st.out = clip(buf); };
    child.stdout.on('data', on); child.stderr.on('data', on);
    const key = `${f.id}:${n.id}`;
    const kill = () => { try { process.kill(-child.pid, 'SIGTERM'); setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, 3000).unref(); } catch { /* gone */ } };
    procs.set(key, { kill });
    const to = setTimeout(() => { n.st.err = 'Timed out.'; kill(); }, cfg.timeoutMin * 60000);
    child.on('error', (e) => { clearTimeout(to); finish(f, n, false, { err: e.message }); });
    child.on('close', (c, sig) => {
      clearTimeout(to);
      if (!live()) return;
      finish(f, n, c === 0, { out: buf, code: c, err: c === 0 ? '' : n.st.err || (sig ? `Killed (${sig}).` : `Exit code ${c}.`) });
    });
  }

  async function runPrompt(f, n, prev, code, live) {
    const cfg = n.cfg;
    let id = cfg.session;
    if (f.team && hooks.session) { // a team role: its session is started, or reopened, when its turn comes
      const r = await hooks.session(f, n, live, (s) => { if (live()) { n.st.state = s; dirty(); } });
      if (!live()) return;
      if (r?.err) return finish(f, n, false, { err: r.err });
      if (r?.id) id = r.id;
    }
    if (!id || id === 'new') {
      const cwd = expand(cfg.cwd);
      if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) return finish(f, n, false, { err: `Folder not found: ${cwd}` });
      id = await d.startSession(cfg.name || n.label || 'flow', cwd);
      n.st.session = id;
      let ready = false;
      for (let i = 0; i < 120 && live(); i++) { // up to 2 minutes (a trust-folder question counts as "needs you")
        await d.pollPane(id);
        const tail = d.paneTail(id) || '';
        n.st.state = d.deriveStatus(id) === 'waiting' ? 'needs' : 'running';
        if (/❯/.test(tail) && /shortcuts|mode on/.test(tail) && d.deriveStatus(id) !== 'waiting') { ready = true; break; }
        await sleep(1000);
      }
      if (!live()) return;
      if (!ready) return finish(f, n, false, { err: 'The new session did not become ready.' });
    } else {
      if (!d.loadMeta()[id] || !(await d.liveSessions()).has(id)) return finish(f, n, false, { err: 'That session is not running. Start it again (for a team: Resume group), then run.' });
      n.st.session = id;
      // Only type into Claude's own input box: never into a question (such as "trust this folder",
      // where Enter would pick "No, exit") or a screen that is still starting.
      const t0w = Date.now();
      for (;;) {
        if (!live()) return;
        await d.pollPane(id);
        const st = d.deriveStatus(id);
        n.st.state = st === 'waiting' ? 'needs' : 'running';
        if (st !== 'waiting' && hasInputBox(d.paneTail(id))) break;
        if (Date.now() - t0w > cfg.timeoutMin * 60000) return finish(f, n, false, { err: 'The session never showed its input box.' });
        if (!(await d.liveSessions()).has(id)) return finish(f, n, false, { err: 'The session ended.' });
        await sleep(1000);
      }
      n.st.state = 'running';
    }
    const text = fill(cfg.text, clip(prev, 4000), code);
    if (!text.trim()) return finish(f, n, false, { err: 'No message set.' });
    const limit = cfg.timeoutMin * 60000, t0 = Date.now();
    const mark = d.replyMark(id);
    let r;
    for (;;) { // a question on screen blocks sending: wait for it to be answered
      r = await d.sendToSession(id, text, false);
      if (r.code !== 409) break;
      n.st.state = 'needs';
      if (!live() || Date.now() - t0 > limit) return live() && finish(f, n, false, { err: 'Timed out waiting for your answer.' });
      await sleep(1500);
    }
    if (r.code !== 200) return finish(f, n, false, { err: r.error || 'Could not send.' });
    n.st.state = 'running';
    let seen = false, idle = 0, i = 0;
    while (live() && Date.now() - t0 < limit) {
      await sleep(1000);
      if (!live()) return;
      await d.pollPane(id);
      if (++i % 5 === 0 && !(await d.liveSessions()).has(id)) return finish(f, n, false, { err: 'The session ended.' });
      const st = d.statusOf(id);
      n.st.state = st === 'waiting' ? 'needs' : 'running';
      if (st === 'working' || st === 'waiting') { seen = true; idle = 0; continue; }
      if (d.replyMark(id) !== mark) seen = true; // the transcript grew: Claude did take the turn
      if (!seen && Date.now() - t0 < 30000) continue;
      idle++;
      // done: quiet for 3 s and the transcript says the turn is over (or a whole minute of quiet)
      if (idle >= 3 && (!d.turnEnded || d.turnEnded(id, mark) || idle >= 60)) break;
    }
    if (!live()) return;
    if (Date.now() - t0 >= limit) return finish(f, n, false, { err: 'Timed out.' });
    finish(f, n, true, { out: d.replySince(id, mark) });
  }

  // Of a session's chat blocks only the newest one follows the session live; older ones are already done.
  const isLatestChat = (f, n) => !f.nodes.some((m) => m.type === 'chat' && m !== n && m.cfg.session === n.cfg.session && (m.cfg.at || 0) > (n.cfg.at || 0));
  const chatOut = (n) => (n.cfg.mark ? d.replyAfter(n.cfg.session, n.cfg.mark) : d.lastReply(n.cfg.session));

  function stepChat(f, n) {
    const s = n.st;
    if (!s || !['pending', 'running', 'needs'].includes(s.state)) return false;
    if (s.state === 'pending') { if (!s.go) return false; n.st = { state: 'running', startedAt: Date.now(), idle: 0 }; return true; }
    const id = n.cfg.session;
    if (!d.loadMeta()[id]) { finish(f, n, false, { err: 'Session not found.' }); return true; }
    if (!isLatestChat(f, n)) { finish(f, n, true, { out: chatOut(n) }); return true; }
    const st = d.statusOf(id), next = st === 'waiting' ? 'needs' : 'running';
    let ch = false;
    if (s.state !== next) { s.state = next; ch = true; }
    if (st === 'working' || st === 'waiting') { s.idle = 0; return ch; }
    s.idle = (s.idle || 0) + 1;
    if (s.idle >= 2) { finish(f, n, true, { out: chatOut(n) }); return true; }
    return ch;
  }

  function endRun(f) {
    f.run.active = false; f.run.endedAt = Date.now();
    if (f.id.startsWith(TEAM_PREFIX)) setTimeout(() => { try { hooks.onEnd?.(f); } catch (e) { console.error('team flow:', e); } dirty(); });
    for (const n of f.nodes) {
      if (n.st?.state === 'pending') { if (f.edges.some((e) => e.to === n.id && !e.loop)) n.st = { state: 'skipped' }; else n.st.go = false; }
    }
  }

  function tick() {
    let any = false;
    for (const f of Object.values(flows)) {
      if (!f.run?.active) continue;
      any = true;
      let changed = false;
      for (const n of f.nodes) if (n.type === 'chat') changed = stepChat(f, n) || changed;
      // A block that ends at once (a Check) can make the next one start, or a repeat link fire, in the
      // same tick: go round until nothing more moves.
      for (let pass = 0, moved = true; moved && pass < 20 && f.run.active; pass++) {
      moved = false;
      for (const e of f.edges) { // repeat links: send the flow back to an earlier block, up to `max` times
        if (!e.loop) continue;
        const s = getNode(f, e.from), t = getNode(f, e.to);
        if (!s || !t || !s.st) continue;
        const hit = fires(s, e);
        const stamp = s.st.endedAt || 1;
        if (!hit || e.seen === stamp) continue;
        e.seen = stamp;
        if ((e.n || 0) >= e.max || t.st?.state === 'running' || t.st?.state === 'needs') continue;
        e.n = (e.n || 0) + 1;
        const handed = s.st.out || ''; // what made it go back, for the block it goes back to
        const q = [t.id], seenN = new Set();
        while (q.length) {
          const i = q.pop(); if (seenN.has(i)) continue; seenN.add(i);
          const m = getNode(f, i);
          if (m && m.type !== 'chat' && m.st?.state !== 'running' && m.st?.state !== 'needs') m.st = mkSt();
          f.edges.filter((x) => x.from === i && !x.loop).forEach((x) => q.push(x.to));
        }
        s.st = mkSt(); t.st.go = true; t.st.prev = handed; changed = moved = true;
      }
      for (const n of f.nodes) {
        if (n.type === 'chat' || n.st?.state !== 'pending') continue;
        let go = n.st.go ? { prev: n.st.prev || '', code: '' } : null;
        for (const e of f.edges) {
          if (go || e.to !== n.id || e.loop) continue;
          const s = getNode(f, e.from);
          if (s && fires(s, e)) go = { prev: s.st.out || '', code: s.st.code };
        }
        if (go && f.id.startsWith(TEAM_PREFIX) && n.type === 'prompt') { // brakes: hold before the next role starts
          const why = f.run.pauseReq ? 'Paused.' : f.run.brake || hooks.brake?.(f) || '';
          if (why) { pause(f, n, go.prev, why); changed = true; break; }
        }
        if (go) { startNode(f, n, go.prev, go.code); changed = moved = true; }
      }
      }
      if (!f.run.active) { dirty(); continue; }
      if (!f.nodes.some((n) => n.st?.state === 'running' || n.st?.state === 'needs')) { endRun(f); changed = true; }
      if (changed) dirty(); else rev++; // live output of a running block
    }
    if (!any) { clearInterval(timer); timer = null; }
  }
  const ensureTimer = () => { if (!timer) timer = setInterval(tick, 1000); };

  // Paused (by you or a brake) before block n: Resume starts there with the same input, counts kept.
  function pause(f, n, prev, why) {
    f.run.paused = { at: Date.now(), from: n.id, prev: clip(prev), why };
    delete f.run.pauseReq; delete f.run.brake;
    for (const m of f.nodes) if (m.st?.state === 'pending') m.st.go = false;
    f.run.active = false; f.run.endedAt = Date.now();
    notice(f, why === 'Paused.' ? 'Team paused' : 'Team stopped by a brake', why === 'Paused.' ? `Before ${n.label || 'the next block'}. Resume when you are ready.` : why);
    hooks.onPause?.(f, why);
  }
  function resumeRun(f) {
    const p = f.run?.paused;
    if (!p || !getNode(f, p.from)) throw Object.assign(new Error('Nothing to resume.'), { code: 409 });
    startRun(f, p.from, { keep: true, prev: p.prev });
  }
  function startRun(f, from, { keep = false, prev = '' } = {}) {
    if (f.run?.active) throw Object.assign(new Error('This flow is already running.'), { code: 409 });
    // ▶ on a block after one that already ran: it gets that block's output, as in a run. After a
    // Prompt, the session's latest reply (you may have asked it to finish or add its SIGNAL line).
    if (from && !prev) {
      const e = f.edges.find((x) => x.to === from && !x.loop && getNode(f, x.from)?.st?.state === 'done');
      const up = e && getNode(f, e.from);
      if (up) {
        const sid = up.st.session || up.cfg.session;
        prev = (up.type === 'prompt' && sid && d.lastReply?.(sid)) || up.st.out || '';
        if (up.type === 'prompt') up.st.out = clip(prev);
      }
    }
    const down = new Set();
    if (from) { const q = [from]; while (q.length) { const i = q.pop(); if (down.has(i)) continue; down.add(i); f.edges.filter((e) => e.from === i && !e.loop).forEach((e) => q.push(e.to)); } }
    for (const n of f.nodes) if (!from || down.has(n.id)) n.st = mkSt();
    if (!keep) for (const e of f.edges) { e.n = 0; e.seen = null; }
    f.run = { active: true, startedAt: Date.now(), endedAt: null, from: from || null, notices: f.run?.notices || [] };
    const entry = from ? [from] : f.nodes.filter((n) => !f.edges.some((e) => e.to === n.id && !e.loop)).map((n) => n.id);
    for (const id of entry) { const n = getNode(f, id); n.st.go = true; if (prev) n.st.prev = prev; }
    if (f.id.startsWith(TEAM_PREFIX)) hooks.onStart?.(f, keep);
    dirty(); ensureTimer(); tick();
  }

  function stopRun(f) {
    for (const n of f.nodes) {
      if (n.st?.state === 'running' || n.st?.state === 'needs') { procs.get(`${f.id}:${n.id}`)?.kill(); n.st = { ...n.st, state: 'stopped', endedAt: Date.now(), err: 'Stopped.' }; }
      else if (n.st?.state === 'pending') n.st.go = false;
    }
    if (f.run) { f.run.active = false; f.run.endedAt = Date.now(); delete f.run.paused; delete f.run.pauseReq; }
    if (f.id.startsWith(TEAM_PREFIX)) hooks.onStop?.(f);
    dirty();
  }

  // ---------- every message you send in a session's chat becomes a block in its flow ----------
  function sessionFlow(sid) {
    const id = SESSION_PREFIX + sid, meta = d.loadMeta()[sid];
    if (flows[id]) return flows[id];
    if (!meta || !/^[\w-]{1,32}$/.test(sid)) return null;
    flows[id] = { id, name: meta.name || 'Flow', nodes: [], edges: [], run: { active: false, notices: [] } };
    dirty();
    return flows[id];
  }

  function noteChat(sid, text, mark) {
    const f = sessionFlow(sid);
    if (!f) return;
    const chats = f.nodes.filter((n) => n.type === 'chat');
    const y = chats.length ? Math.max(...chats.map((n) => n.y)) + 110 : 40;
    f.nodes.push({ id: rid('chat-'), type: 'chat', x: 40, y, label: '', cfg: { session: sid, label: '', text: str(text, 200).replace(/\s+/g, ' '), at: Date.now(), mark: mark || 0 }, st: mkSt() });
    // keep the newest few; a block you wired stays
    const wired = (n) => f.edges.some((e) => e.from === n.id || e.to === n.id);
    const all = f.nodes.filter((n) => n.type === 'chat').sort((a, b) => a.cfg.at - b.cfg.at);
    for (const n of all) {
      if (f.nodes.filter((m) => m.type === 'chat').length <= MAX_CHATS) break;
      if (!wired(n) && !(f.run?.active && n.st?.state === 'running')) f.nodes = f.nodes.filter((m) => m !== n);
    }
    dirty();
  }

  const forget = (sid) => { const f = flows[SESSION_PREFIX + sid]; if (!f) return; if (f.run?.active) stopRun(f); delete flows[f.id]; dirty(); };
  const activeOf = (sid) => !!flows[SESSION_PREFIX + sid]?.run?.active;

  // ---------- API ----------
  const liveOf = (f) => {
    const out = {};
    for (const n of f.nodes) if (n.type === 'chat') out[n.id] = !d.loadMeta()[n.cfg.session] ? 'gone' : isLatestChat(f, n) ? d.statusOf(n.cfg.session) : 'idle';
    return out;
  };
  const view = (f) => ({ id: f.id, name: f.name, builtin: !!f.builtin, rev, run: { active: !!f.run?.active, startedAt: f.run?.startedAt || null, endedAt: f.run?.endedAt || null, from: f.run?.from || null, notices: f.run?.notices || [], paused: f.run?.paused ? { at: f.run.paused.at, from: f.run.paused.from, why: f.run.paused.why } : null, pauseReq: !!f.run?.pauseReq }, team: f.team ? { group: f.team.group, state: f.team.state || null, status: f.team.status || '' } : null, brakes: f.brakes || null, nodes: f.nodes, edges: f.edges, live: liveOf(f) });
  const find = (req, res) => {
    const id = req.params.id;
    const f = !ID_RE.test(id) ? null : id.startsWith(SESSION_PREFIX) ? sessionFlow(id.slice(SESSION_PREFIX.length)) : id.startsWith(TEAM_PREFIX) && (!d.teamsOn || d.teamsOn()) ? flows[id] || null : null; // team flows: only with Teams on
    if (!f) res.status(404).json({ error: 'Flow not found.' });
    return f;
  };
  const guard = (fn) => (req, res) => { try { fn(req, res); } catch (e) { res.status(e.code && e.code < 600 ? e.code : 500).json({ error: String(e.message || e) }); } };

  app.get('/api/flows/:id', guard((req, res) => {
    const f = find(req, res); if (!f) return;
    if (req.query.rev && Number(req.query.rev) === rev) return res.json({ same: true, rev, live: liveOf(f) });
    res.json(view(f));
  }));
  app.put('/api/flows/:id', guard((req, res) => { const f = find(req, res); if (!f) return; applyGraph(f, req.body || {}); res.json(view(f)); }));
  app.post('/api/flows/:id/run', guard((req, res) => {
    const f = find(req, res); if (!f) return;
    const from = req.body?.from ? String(req.body.from) : null;
    if (from && !getNode(f, from)) throw Object.assign(new Error('Block not found.'), { code: 404 });
    startRun(f, from); res.json(view(f));
  }));
  app.post('/api/flows/:id/stop', guard((req, res) => { const f = find(req, res); if (!f) return; stopRun(f); res.json(view(f)); }));
  // A team flow: Pause holds it before the next role starts (the current one finishes its turn).
  app.post('/api/flows/:id/pause', guard((req, res) => {
    const f = find(req, res); if (!f) return;
    if (!f.id.startsWith(TEAM_PREFIX) || !f.run?.active) throw Object.assign(new Error('Nothing to pause.'), { code: 409 });
    f.run.pauseReq = true; dirty(); res.json(view(f));
  }));
  app.post('/api/flows/:id/resume', guard((req, res) => { const f = find(req, res); if (!f) return; resumeRun(f); res.json(view(f)); }));
  app.post('/api/flows/:id/nodes/:nid/continue', guard((req, res) => {
    const f = find(req, res); if (!f) return;
    const n = ID_RE.test(req.params.nid) ? getNode(f, req.params.nid) : null;
    if (!n || (n.type !== 'wait' && n.type !== 'decision') || n.st?.state !== 'needs') throw Object.assign(new Error('Nothing to continue.'), { code: 409 });
    if (n.type === 'decision') {
      const pick = Number(req.body?.pick);
      if (!Number.isInteger(pick) || pick < 0 || pick >= n.cfg.options.length) throw Object.assign(new Error('Pick one of the paths.'), { code: 400 });
      n.st.pick = pick;
    }
    finish(f, n, true, { out: n.st.out }); ensureTimer(); res.json(view(f));
  }));

  if (Object.values(flows).some((f) => f.run?.active)) ensureTimer();
  // ---------- for server/teams.js ----------
  const team = {
    get: (gid) => flows[TEAM_PREFIX + gid] || null,
    put(gid, f) { const old = flows[TEAM_PREFIX + gid]; if (old?.run?.active) stopRun(old); flows[TEAM_PREFIX + gid] = { ...f, id: TEAM_PREFIX + gid }; dirty(); return flows[TEAM_PREFIX + gid]; },
    remove(gid) { const f = flows[TEAM_PREFIX + gid]; if (!f) return; if (f.run?.active) stopRun(f); delete flows[f.id]; dirty(); },
    ids: () => Object.keys(flows).filter((id) => id.startsWith(TEAM_PREFIX)).map((id) => id.slice(TEAM_PREFIX.length)),
    run: (gid) => startRun(flows[TEAM_PREFIX + gid]),
    stop: (gid) => { const f = flows[TEAM_PREFIX + gid]; if (f?.run?.active) stopRun(f); },
    notice, dirty, setHooks: (h) => { hooks = h; },
  };
  return { noteChat, forget, activeOf, team };
}
