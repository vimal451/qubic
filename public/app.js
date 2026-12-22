'use strict';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
// The card's group button: a stack of layers (sessions stacked together in a group).
const SVG_GROUP = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 14 5.2 8 8.4 2 5.2z"/><path d="M2 8.2 8 11.4 14 8.2"/><path d="M2 11 8 14.2 14 11"/></svg>';
const SVG_X = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>';

const SVG_I = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="6.2"/><path d="M8 7.2v4.2"/><circle cx="8" cy="4.9" r=".5" fill="currentColor"/></svg>';
const SVG_CLOCK = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="6.2"/><path d="M8 4.6V8l2.4 1.5"/></svg>';

let state = { sessions: [], recent: [], external: [], limits: null };
let openId = null;      // session shown in the session view, or null for home
let tab = 'chat';       // 'chat' | 'diff' | 'term'
let sel = 0;            // keyboard selection on home grid
let term = null, fit = null, ws = null;
let lastKey = '';
const seenCards = new Set();
let kbd = false;        // show keyboard selection ring only after arrow-key use

// ---------- sprites: the Ice buddy (static markup only; colours come from the palette below) ----------
// Session colours. The saved value is a key (the colour's old hex code, so choices saved before the
// buddies keep working); each maps to a name and the two shades of its ice tint.
const TINTS = {
  '#5b8cff': ['Frost blue', '#8cc0ec', '#3f78ad'],
  '#ff4d4d': ['Coral', '#ffab9e', '#e0574a'],
  '#ff9ad5': ['Pink', '#ffc2e3', '#e06bab'],
  '#4de1ff': ['Aqua', '#9ef0ff', '#2fb3cf'],
  '#ffa63d': ['Peach', '#ffcf98', '#e48a2c'],
  '#6ee7a0': ['Mint', '#a9f2c8', '#3db878'],
  '#a78bfa': ['Lilac', '#cdbcff', '#7f5fe0'],
  '#f5f5f5': ['Snow', '#ffffff', '#b9c3cf'],
};
const FROST = '#5b8cff';
const AUTO_COLORS = ['#ff4d4d', '#ff9ad5', '#4de1ff', '#ffa63d'];
const COLOR_PICK = Object.keys(TINTS);
const sessionColor = (id, pick) => (TINTS[pick] ? pick : AUTO_COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % AUTO_COLORS.length]);
const tintBg = (c) => { const t = TINTS[c] || TINTS[FROST]; return `linear-gradient(135deg, ${t[1]}, ${t[2]})`; };

let buddyN = 0;
// mood: normal | work | scared (needs you) | sleep | giggle (the logo, tickled). At 24 px and below a simpler face stays readable.
// still: no movement (used where there can be hundreds, like message avatars). bare: the face only, without
// speed lines, glow or badge.
function buddySVG(color, mood = 'normal', size = 22, { still = false, cls = '', bare = false } = {}) {
  const t = TINTS[color] || TINTS[FROST];
  const [c1, c2] = mood === 'sleep' ? ['#a3abb8', '#5d6573'] : [t[1], t[2]];
  const small = size <= 24, ink = '#10233a', sw = small ? 5 : 3.2, g = `bd${buddyN++}`;
  const eye = (x) => mood === 'scared' ? `<circle cx="${x}" cy="50" r="${small ? 8.5 : 7.5}" fill="#fff"/><circle cx="${x}" cy="50.5" r="${small ? 4.6 : 3.6}" fill="${ink}"/>`
    : mood === 'sleep' ? `<path d="M${x - 6} 51q6 5.5 12 0" stroke="${ink}" stroke-width="${sw}" fill="none" stroke-linecap="round"/>`
      : mood === 'work' || mood === 'giggle' ? `<path d="M${x - 6.5} 51q6.5-6.5 13 0" stroke="${ink}" stroke-width="${sw}" fill="none" stroke-linecap="round"/>`
        : small ? `<ellipse cx="${x}" cy="50" rx="7" ry="8.5" fill="${ink}"/>`
          : `<ellipse cx="${x}" cy="50" rx="5" ry="6.5" fill="${ink}"/><circle cx="${x + 1.5}" cy="47.5" r="1.8" fill="#fff"/>`;
  const mouth = mood === 'scared' ? `<ellipse cx="50" cy="66" rx="5" ry="6" fill="${ink}"/>`
    : mood === 'normal' ? `<path d="M42 64q8 7 16 0" stroke="${ink}" stroke-width="${sw}" fill="none" stroke-linecap="round"/>`
      : mood === 'giggle' ? `<path d="M40 61q10 14 20 0z" fill="${ink}"/><ellipse cx="26" cy="62" rx="6" ry="3.5" fill="#ff8fb8" opacity=".8"/><ellipse cx="74" cy="62" rx="6" ry="3.5" fill="#ff8fb8" opacity=".8"/>`
      : `<path d="M44 66h12" stroke="${ink}" stroke-width="${sw}" stroke-linecap="round"/>`;
  const extra = bare ? '' : mood === 'work' ? `<g stroke="${t[1]}" stroke-width="4" stroke-linecap="round" opacity=".85"><path d="M11 40H3M12 52H1M11 64H4"/></g>`
    : mood === 'scared' ? `<rect x="9" y="13" width="82" height="78" rx="22" fill="none" stroke="#ffd23f" stroke-width="6" opacity=".7"/>` +
      `<circle cx="87" cy="14" r="10" fill="#ffd23f"/><rect x="85.2" y="8" width="3.6" height="7.5" rx="1.7" fill="#08080d"/><circle cx="87" cy="18.6" r="1.9" fill="#08080d"/>`
      : mood === 'sleep' && !small ? '<text class="bz" x="80" y="24">z</text>' : '';
  const anim = still ? '' : { normal: 'b-float', work: 'b-work', scared: 'b-needs', sleep: 'b-sleep', giggle: 'b-float' }[mood];
  return `<svg class="buddy ${anim} ${cls}" width="${size}" height="${size}" viewBox="0 2 100 96" aria-hidden="true">` +
    `<defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>` +
    `<rect x="14" y="18" width="72" height="68" rx="17" fill="url(#${g})"/>` +
    `<rect class="b-edge" x="14" y="18" width="72" height="68" rx="17" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="${small ? 4 : 2.5}"/>` +
    (small ? '' : '<path d="M24 30q4-6 12-6" stroke="rgba(255,255,255,.85)" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M60 80l20-26" stroke="rgba(255,255,255,.18)" stroke-width="9" stroke-linecap="round"/>') +
    eye(38) + eye(62) + mouth + extra + '</svg>';
}

// The logo: the Frost blue buddy, floating.
const logoSVG = (size = 30) => buddySVG(FROST, 'normal', size, { cls: 'logo' });

const moodOf = (s) =>
  s.status === 'working' ? 'work'
    : s.status === 'waiting' ? 'scared'
      : s.snapshotAt && state.now - s.snapshotAt > 5 * 60e3 ? 'sleep' : 'normal';

const buddyEl = (s, size) => { const w = el('span'); w.style.display = 'inline-flex'; w.innerHTML = buddySVG(sessionColor(s.id, s.color), moodOf(s), size); return w; };

// Meter: a buddy slides along the dots as the value grows; passed dots go dim. Above 80% it looks worried.
// What a session's meter shows. By default the context window; with Settings → "Show task progress" on, the
// session's own task list (done out of all) wherever it has one, and the context everywhere else.
function meterOf(s) {
  const p = s.progress;
  if (prefs.get('taskProgress') && p && p.total) {
    const pct = Math.round((p.done / p.total) * 100);
    return { tasks: true, pct, big: `${p.done}/${p.total}`, label: 'tasks', current: p.current || '', title: `${p.done} of ${p.total} tasks done (${pct}%)${p.current ? ` · now: ${p.current}` : ''}` };
  }
  return { tasks: false, pct: s.contextPct, big: s.contextPct == null ? '—' : `${Math.round(s.contextPct)}%`, label: 'context', current: '', title: s.contextPct == null ? '' : `context ${Math.round(s.contextPct)}% full` };
}
function track(pct, { sm = false, active = true, color = FROST, calm = false } = {}) {
  const n = sm ? 12 : 18;
  const p = Math.max(0, Math.min(100, pct ?? 0));
  const hi = p >= 80 && !calm; // a full context is a warning; a nearly finished task list is not
  const t = el('div', `track${sm ? ' sm' : ''}${hi ? ' hi' : ''}`);
  for (let i = 0; i < n; i++) {
    const d = el('i', 'pd');
    if (((i + 0.5) / n) * 100 <= p) d.classList.add('eaten');
    t.append(d);
  }
  t.insertAdjacentHTML('beforeend', `<span class="runner${active ? '' : ' still'}">${buddySVG(color, hi ? 'scared' : 'normal', sm ? 11 : 14, { still: true, bare: true })}</span>`);
  t.lastElementChild.style.left = `${p}%`;
  return t;
}

// A row of buddies sliding past (the bottom strip and the empty home screen).
function runRow(colors) {
  const r = el('div', 'run');
  r.innerHTML = colors.map((c) => buddySVG(c, 'normal', 18)).join('');
  return r;
}

// ---------- data ----------
async function api(method, url, body) {
  const r = await fetch(url, {
    method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}
// Ask in Qubic's own dialog instead of the browser's. askUser resolves to true or false, askText to the text or null.
function askBox({ title, text = '', ok = 'OK', cancel = 'Cancel', danger = false, field = null }) {
  return new Promise((resolve) => {
    const d = el('dialog', 'askdlg'); d.setAttribute('aria-label', title);
    const form = el('form'); form.method = 'dialog';
    form.append(el('h2', null, title));
    String(text).split('\n\n').filter(Boolean).forEach((p) => form.append(el('p', 'cmp-note', p)));
    let inp = null;
    if (field) {
      inp = el('input'); inp.type = field.secret ? 'password' : 'text'; inp.value = field.value || ''; inp.autocomplete = 'off'; inp.spellcheck = false;
      inp.setAttribute('aria-label', title); if (field.max) inp.maxLength = field.max;
      form.append(inp);
    }
    const no = el('button', 'ghost', cancel); no.type = 'button';
    const yes = el('button', danger ? 'solid danger' : 'solid', ok); yes.type = 'submit';
    const menu = el('menu'); menu.append(no, yes); form.append(menu);
    let answer = field ? null : false;
    no.onclick = () => d.close();
    form.onsubmit = (e) => { e.preventDefault(); answer = field ? inp.value : true; d.close(); };
    d.onclose = () => { d.remove(); resolve(answer); };
    d.append(form); document.body.append(d); d.showModal();
    if (inp) { inp.focus(); inp.select(); } else (danger ? no : yes).focus();
  });
}
const askUser = (o) => askBox(o);
const askText = (o) => askBox({ ...o, field: { value: o.value, secret: o.secret, max: o.max } });
async function refresh() {
  try {
    const next = await api('GET', '/api/state');
    // Skip identical polls so hover/focus/clicks aren't disrupted by DOM rebuilds.
    const { now, ...rest } = next;
    const key = JSON.stringify(rest);
    const prev = state;
    state = next;
    if (typeof onStateChange === 'function') onStateChange(prev, next);
    if (typeof qubicMods === 'object') qubicMods.emit('state', next);
    if (renaming && !document.querySelector('.rename-input')) renaming = false; // the field is gone: never stay stuck
    if (renaming) return; // don't rebuild the DOM under an open rename field
    if (key === lastKey) return;
    lastKey = key;
    render();
  } catch { /* server restarting */ }
}

// ---------- rename ----------
let renaming = false;
function renameInline(target, id, current) {
  // A second click on the pencil: the first one's field has just closed (and saved), so there is nothing to open.
  if (renaming || !target?.isConnected) return;
  renaming = true;
  const input = el('input', 'rename-input');
  input.value = current; input.maxLength = 40; input.spellcheck = false;
  input.onclick = (e) => e.stopPropagation();
  input.ondblclick = (e) => e.stopPropagation();
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  };
  input.onblur = () => finish(true);
  let done = false;
  async function finish(save) {
    if (done) return;
    done = true;
    const name = input.value.trim();
    try {
      if (save && name && name !== current) await api('PATCH', `/api/sessions/${id}`, { name });
    } catch (e) { toast(e.message); }
    renaming = false;
    lastKey = '';
    await refresh();
    if (!input.isConnected) return;
    input.replaceWith(target);
  }
  target.replaceWith(input);
  input.focus(); input.select();
}
const MODES = {
  default: { label: 'Manual', short: null, hint: 'Asks before edits and commands' },
  accept: { label: 'Auto-accept edits', short: 'auto-accept', hint: 'Edits go through without asking; commands still ask' },
  plan: { label: 'Plan mode', short: 'plan mode', hint: 'Claude plans first and changes nothing until you approve' },
  auto: { label: 'Auto mode', short: 'auto mode', hint: 'Claude decides which prompts to approve itself' },
  bypass: { label: 'Bypass permissions', short: 'bypass', hint: 'No permission prompts at all' },
};
const SVG_PEN = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 2.5l3 3L6 13l-3.5.5L3 10z"/></svg>';
const sRename = $('sRename');
sRename.innerHTML = SVG_PEN;
$('sBuddy').onclick = (e) => {
  const s = currentSession(); if (!s) return; e.stopPropagation();
  const old = document.getElementById('colorPick'); if (old) { old.remove(); return; }
  const pop = el('div', 'color-pick'); pop.id = 'colorPick';
  const pick = async (c) => { pop.remove(); try { await api('PATCH', '/api/sessions/' + s.id, { color: c }); s.color = c || null; renderStage(); refresh && refresh(); } catch (er) { toast(er.message || 'Could not change colour'); } };
  const auto = el('button', 'ghost', 'Auto'); auto.onclick = () => pick('');
  pop.append(...COLOR_PICK.map((c) => { const b = el('button', 'sw'); b.style.background = tintBg(c); b.title = TINTS[c][0]; b.setAttribute('aria-label', TINTS[c][0]); if (c === sessionColor(s.id, s.color)) b.classList.add('on'); b.onclick = () => pick(c); return b; }), auto);
  $('sBuddy').after(pop);
  setTimeout(() => document.addEventListener('click', function f() { pop.remove(); document.removeEventListener('click', f); }, { once: true }), 0);
};
sRename.onclick = () => { const s = currentSession(); if (s) renameInline($('sName'), s.id, s.name); };
$('sName').ondblclick = sRename.onclick;

// ---------- helpers ----------
const shortPath = (p) => p.replace(/^\/(home|Users)\/[^/]+/, '~');
const fmtTokens = (n) => (n == null ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}k`);
const ago = (t) => {
  if (!t) return '—';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
const dur = (ms) => {
  if (ms == null) return '—';
  const m = Math.floor(ms / 60000);
  if (m < 1) return '<1m';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 100 ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${h}h`;
};
// Same-file heads-up: another open session is on a file this one is reading or changing.
const fileBase = (f) => f.split('/').pop();
function sameFileText(list) {
  const names = [...new Set(list.flatMap((c) => c.with.map((w) => w.name)))].join(', ');
  const what = list.length === 1 ? fileBase(list[0].file) : `${fileBase(list[0].file)} and ${list.length - 1} more file${list.length > 2 ? 's' : ''}`;
  return `${what} ${list.length === 1 ? 'is' : 'are'} also open in ${names}`;
}
const sameFileTitle = (list) => `${list.map((c) => `${c.file}: also in ${c.with.map((w) => w.name).join(', ')}`).join('\n')}\nBoth may change it. Click to open the other session.`;
const WARN_ICON = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.2 14.3 13H1.7z"/><path d="M8 6.6v2.9M8 11.4v.1"/></svg>';
const stateText = (s) => (s.status === 'working' ? (s.background ? 'background' : 'working') : s.status === 'waiting' ? 'needs you' : '');
const section = (title, note) => {
  const h = el('div', 'sect', title);
  if (note) h.append(el('em', null, note));
  return h;
};
const iconBtn = (title, onclick) => {
  const b = el('button', 'ghost icon');
  b.innerHTML = SVG_X; b.title = title; b.onclick = onclick;
  return b;
};
const currentSession = () => state.sessions.find((s) => s.id === openId);

// A badge on any copy that is not your everyday Qubic, so the two are never confused.
function renderInstance() {
  const i = state.instance, badge = $('instance');
  badge.classList.toggle('hidden', !i || i.isDefault);
  if (!i || i.isDefault) return;
  badge.textContent = i.name;
  badge.title = `Second copy of Qubic\nPort ${i.port}\nData ${shortPath(i.home)}${i.branch ? `\nBranch ${i.branch}` : ''}${i.isolated ? '\nIts sessions are separate from your everyday Qubic.' : '\nIt shares tmux sessions with your everyday Qubic.'}`;
}

// ---------- rendering: home ----------
function render() {
  const { sessions, recent, external } = state;
  const none = !sessions.length && !recent.length && !external.length;
  $('empty').classList.toggle('hidden', !none);

  renderDock();
  renderActive();
  renderRecent();
  renderExternal();
  renderLimits();
  renderInstance();
  if (openId) {
    if (!currentSession()) { showHome(); return; }
    renderStage();
  }
}

// A finished-but-unseen session shows a "finished" badge; a waiting one shows "needs you".
function stateEl(s) {
  const done = typeof unseenDone === 'function' && unseenDone(s.id) && s.status !== 'working' && s.status !== 'waiting';
  const e = el('span', `state ${done ? 'done' : s.status}`, done ? '✓ finished' : stateText(s));
  if (done) { e.title = 'Finished while you were away. Click to dismiss.'; e.onclick = (ev) => { ev.stopPropagation(); clearUnseen(s.id); }; }
  return e;
}
const markClass = (s) => (s.status === 'waiting' ? ' needs-you' : typeof unseenDone === 'function' && unseenDone(s.id) && s.status !== 'working' ? ' unseen-done' : '');

function renderDock() {
  const shown = new Set();
  $('dock').replaceChildren(...state.sessions.flatMap((s, i) => {
    // A group, as in a browser's tab strip: its colour on each tab, and while closed one tab for all.
    const g = s.group && typeof groupById === 'function' ? groupById(s.group.id) : null;
    const lead = g && !shown.has(g.id) ? (shown.add(g.id), dockGroupChip(g)) : null;
    // a group is one tab; click it to show its sessions' tabs after it, as in a browser
    if (g && !dockOpen(g.id)) return lead ? [lead] : [];
    const c = el('button', `chip${s.id === openId ? ' active' : ''}${markClass(s)}`);
    if (g) { c.classList.add('ingroup'); c.style.setProperty('--gc', g.color); }
    c.append(el('i', 'chip-dot'), buddyEl(s, 18), el('span', null, s.name)); // the line under it shows how full the context is
    const mini = el('div', 'mini');
    const mt0 = meterOf(s), i2 = el('i'); i2.style.width = `${Math.min(100, mt0.pct ?? 0)}%`;
    mini.append(i2); c.append(mini);
    c.title = `${s.name}${mt0.title ? ` · ${mt0.title}` : ''} · ${combo.label(`Alt+Digit${i + 1}`)}`;
    c.onclick = () => openSession(s.id);
    return lead ? [lead, c] : [c];
  }));
}

// "Needs you" prompt shown right on the card with one-click answers.
function quickAnswer(s) {
  const box = el('div', 'qa');
  // drop the terminal's ───── rules and box-drawing lines so the real question is what's left
  const lines = s.prompt.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() && !/^[\s─━═╌╍\-_│┃┌┐└┘├┤]{6,}$/.test(l));
  const pend = !s.panel && typeof pendingOf === 'function' ? pendingOf(s.id) : null;
  box.append(pend && typeof pendingMini === 'function' ? pendingMini(pend) : el('pre', null, lines.slice(-12).join('\n')));
  const btns = el('div', 'btns');
  const yes = el('button', 'solid', 'Accept');
  const no = el('button', 'ghost', 'Decline');
  no.title = 'Press Esc in the session';
  const answer = (key) => async (e) => {
    e.stopPropagation(); yes.disabled = no.disabled = true;
    try { await api('POST', `/api/sessions/${s.id}/key`, { key }); } catch (err) { toast(err.message); }
    setTimeout(refresh, 600);
  };
  yes.onclick = answer('enter'); no.onclick = answer('escape');
  yes.title = 'Confirm the highlighted option (the one marked ❯)';
  const menu = promptOptions(s.prompt);
  // Some questions start on "No" (Claude's "trust this folder" question has "No, exit" highlighted).
  // Accept means yes, so move to the first "Yes" option before confirming.
  const yesAt = menu ? menu.labels.findIndex((l) => /^yes\b/i.test(l)) : -1;
  if (menu && yesAt >= 0 && !/^yes\b/i.test(menu.labels[menu.cur])) {
    yes.title = `Answer "${menu.labels[yesAt]}"`;
    yes.onclick = async (e) => {
      e.stopPropagation(); yes.disabled = no.disabled = true;
      try { await pickOption(menu.cur, yesAt, s.id); } catch (err) { toast(err.message); }
      setTimeout(refresh, 600);
    };
  }
  if (menu) btns.append(...arrowButtons(s.id), yes, no); // ↑ ↓ move the highlight, Accept confirms it
  else if (s.panel) { no.textContent = 'Close'; no.className = 'solid'; no.title = 'Close the panel Claude opened'; btns.append(no); }
  else btns.append(yes, no);
  box.append(btns);
  box.onclick = (e) => e.stopPropagation();
  return box;
}

function sessionCard(s, i) {
  const c = el('div', 'card');
  c.tabIndex = 0;
  c.dataset.id = s.id;
  c.dataset.nav = '';
  c.draggable = true; // drop it on another card to group them (groups.js)
  if (!seenCards.has(s.id)) { seenCards.add(s.id); c.classList.add('enter'); c.style.setProperty('--i', i); }
  const head = el('div', 'head');
  const titles = el('div', 'titles');
  const nm = el('div', 'name', s.name);
  titles.append(nm, el('div', 'path', shortPath(s.cwd)));
  head.append(buddyEl(s, 30), titles, stateEl(s));
  c.className += markClass(s);
  const x = el('button', 'x'); x.innerHTML = SVG_X; x.title = 'Close (keeps it under Recent)';
  x.onclick = (e) => { e.stopPropagation(); closeSession(s); };
  const ib = el('button', 'ib'); ib.innerHTML = SVG_I; ib.title = 'Project info';
  ib.onclick = (e) => { e.stopPropagation(); openInfo(s.id); };
  const rb = el('button', 'ib rb'); rb.innerHTML = SVG_PEN; rb.title = 'Rename';
  rb.onclick = (e) => { e.stopPropagation(); renameInline(nm, s.id, s.name); };
  const ctx = el('div', 'ctx');
  const mtr = meterOf(s);
  ctx.append(el('b', null, mtr.big), el('span', null, mtr.label));
  if (mtr.tasks) ctx.title = mtr.title;
  const ctxRight = el('div', 'ctx-r');
  if (typeof cardModeMenu === 'function') {
    const mode = MODES[s.mode] ? s.mode : 'default';
    const mt = el('button', 'modetag'); mt.type = 'button';
    mt.append(el('i', `md md-${mode}`), MODES[mode].short || 'manual');
    mt.disabled = s.status === 'waiting';
    mt.title = s.status === 'waiting' ? "Answer Claude's question first" : `${MODES[mode].label}: ${MODES[mode].hint}. Click to change.`;
    mt.onclick = (e) => { e.stopPropagation(); cardModeMenu(mt, s); };
    ctxRight.append(mt);
  }
  if (typeof compactButton === 'function') { const cb = compactButton(s, true); if (cb) ctxRight.append(cb); }
  if (ctxRight.childNodes.length) ctx.append(ctxRight);
  const foot = el('div', 'foot');
  [[s.branch, 'br'], [[s.model, s.effort].filter(Boolean).join(' '), 'md1'], [s.cost == null ? null : `$${s.cost.toFixed(2)}`, 'cs']]
    .filter(([t]) => t).forEach(([t, cls]) => foot.append(el('span', cls, t)));
  foot.title = [s.branch, [s.model, s.effort].filter(Boolean).join(' '), s.cost == null ? null : `$${s.cost.toFixed(2)}`].filter(Boolean).join(' · ');
  const time = el('div', 'time');
  time.innerHTML = SVG_CLOCK;
  time.title = 'Active time in this conversation (gaps over 10 min are not counted)';
  const tb = el('b', null, dur(s.activeMs));
  time.append(tb, el('span', null, 'active'));
  if (s.todayMs != null) time.append(el('span', 'sep', '·'), el('span', null, `${dur(s.todayMs)} today`));
  if (typeof groupMenuFor === 'function') {
    const gb = el('button', 'ib gb'); gb.innerHTML = SVG_GROUP; gb.title = s.group ? 'Group: move or leave' : 'Add to a group';
    gb.onclick = (e) => { e.stopPropagation(); groupMenuFor(gb, s); };
    c.append(gb);
  }
  const ptask = mtr.tasks && mtr.current ? el('div', 'ptask', mtr.current) : null; // the task it is on now
  if (ptask) ptask.title = mtr.title;
  c.append(rb, ib, x, head, ctx, track(mtr.pct, { active: s.status === 'working', color: sessionColor(s.id, s.color), calm: mtr.tasks }), ...(ptask ? [ptask] : []), time, foot);
  if (s.sameFile?.length) {
    const sf = el('button', 'samefile'); sf.type = 'button';
    sf.innerHTML = WARN_ICON; sf.append(el('span', null, sameFileText(s.sameFile)));
    sf.title = sameFileTitle(s.sameFile);
    sf.onclick = (e) => { e.stopPropagation(); openSession(s.sameFile[0].with[0].id); };
    c.append(sf);
  }
  if (s.status === 'waiting' && s.prompt) c.append(quickAnswer(s));
  c.onclick = () => openSession(s.id);
  c.onkeydown = (e) => { if (e.key === 'Enter') openSession(s.id); };
  return c;
}

function renderActive(force) {
  const host = $('active');
  if (document.body.classList.contains('dragging')) return; // a redraw would drop the card being dragged
  if (!force && typeof groupsBusy === 'function' && groupsBusy()) return; // a group's drawer is sliding
  const alone = typeof groupAlone === 'function' ? groupAlone() : null;
  document.body.classList.toggle('gfocus', !!alone);
  if (alone) { host.replaceChildren(...alone); afterActive(); return; }
  if (!state.sessions.length) { host.replaceChildren(); return; }
  // Sessions without a group as cards; a group as one stacked card, or open in place across the row
  // (groups.js). The server lists a group's sessions together, after the others.
  const grid = el('div', 'grid'); grid.id = 'activeGrid';
  let last = null;
  state.sessions.forEach((s, i) => {
    if (!s.group || typeof groupCell !== 'function') { grid.append(sessionCard(s, i)); return; }
    if (s.group.id === last) return;
    last = s.group.id;
    grid.append(groupCell(s.group.id));
  });
  host.replaceChildren(section('Active'), grid);
  afterActive();
}
function afterActive() {
  if (typeof placeDrawers === 'function') placeDrawers();
  $('active').querySelectorAll('.qa pre').forEach(showSelector);
  const nav = navItems();
  sel = Math.min(sel, Math.max(0, nav.length - 1));
  if (kbd && !openId) nav[sel]?.classList.add('sel');
}
// What the arrow keys move between on the home screen: cards and closed groups, as shown.
const navItems = () => [...document.querySelectorAll('#active [data-nav]')];

let recentShown = 10; // how many closed sessions Recent lists; Show more adds 10
function renderRecent() {
  const host = $('recent');
  // A group whose sessions are all closed is one row (Resume group), not one row per session.
  const teamRows = typeof closedGroupRows === 'function' ? closedGroupRows() : { rows: [], hide: new Set() };
  const recent = state.recent.filter((r) => !teamRows.hide.has(r.id));
  if (!recent.length && !teamRows.rows.length) { host.replaceChildren(); return; }
  const list = el('div', 'list');
  list.append(...teamRows.rows);
  recent.slice(0, recentShown).forEach((r) => {
    const row = el('div', 'row');
    row.dataset.id = r.id;
    const acts = el('div', 'acts');
    const resume = el('button', 'ghost', 'Resume');
    resume.onclick = () => resumeSession(r, resume);
    const nm = el('div', 'n', r.name);
    const pen = el('button', 'ghost icon'); pen.innerHTML = SVG_PEN; pen.title = 'Rename';
    pen.onclick = () => renameInline(nm, r.id, r.name);
    acts.append(resume, pen, iconBtn('Remove from list', () => forgetSession(r)));
    row.append(nm, el('div', 'p', shortPath(r.cwd)), el('div', 'when', [r.activeMs != null ? `${dur(r.activeMs)} active` : null, `closed ${ago(r.closedAt)}`].filter(Boolean).join(' · ')), acts);
    list.append(row);
  });
  if (recent.length > recentShown) {
    const more = el('button', 'ghost', `Show more (${recent.length - recentShown} more)`);
    more.style.margin = '8px 0 0';
    more.onclick = () => { recentShown += 10; renderRecent(); };
    list.append(more);
  }
  host.replaceChildren(section('Recent', 'closed sessions · Resume continues the same conversation'), list);
}

function renderExternal() {
  const host = $('elsewhere');
  if (!state.external.length) { host.replaceChildren(); return; }
  const list = el('div', 'list');
  state.external.forEach((x) => {
    const row = el('div', 'row');
    const acts = el('div', 'acts');
    const b = el('button', 'ghost', 'Adopt');
    b.disabled = !x.adoptable;
    b.onclick = () => adopt(x);
    acts.append(b);
    const meta = [x.branch, x.tokens == null ? null : `~${fmtTokens(x.tokens)} tokens`, x.activeMs != null ? `${dur(x.activeMs)} active` : null, ago(x.lastActive)].filter(Boolean).join(' · ');
    row.append(el('div', 'n', x.name), el('div', 'p', shortPath(x.cwd)), el('div', 'when', meta), acts);
    if (x.adoptNote) row.append(el('div', 'note', x.adoptNote));
    list.append(row);
  });
  host.replaceChildren(section('Running elsewhere', 'other terminals · view only until adopted'), list);
}

function resetIn(sec) {
  const ms = sec * 1000 - Date.now();
  if (ms <= 0) return 'reset';
  const m = Math.ceil(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : `${mm}m`;
}
// The reset shows as time left ("2h 14m") or as the clock time it happens ("18:00", or "Fri 09:00" on another day).
// One click on the box swaps both, and the tooltip always gives the other one. The choice is remembered.
function resetAt(sec) {
  const t = new Date(sec * 1000);
  return t.toDateString() === new Date().toDateString()
    ? t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : t.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}
function limitBox(label, about, d) {
  const box = el('div', 'lim');
  const at = prefs.get('limitShow') === 'at';
  if (d?.resets_at) {
    const left = resetIn(d.resets_at), when = resetAt(d.resets_at);
    box.title = at ? (left === 'reset' ? `Reset at ${when}` : `Resets in ${left}`) : `Resets ${when}`;
  } else box.title = about;
  const pct = d?.used_percentage;
  box.append(el('span', null, label), track(pct, { sm: true }), el('b', null, pct == null ? '—' : `${Math.round(pct)}%`));
  if (d?.resets_at) box.append(el('i', 'rst', `↻ ${at ? resetAt(d.resets_at) : resetIn(d.resets_at)}`));
  return box;
}
// A small refresh button at the end of the usage box: reads the newest numbers now (they change while a chat is open).
function limitsRefreshBtn(before) {
  const b = el('button', 'ghost icon limrefresh'); b.type = 'button';
  b.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1"/><path d="M13.5 2.5v3h-3"/></svg>';
  b.title = 'Refresh usage. The numbers update while a chat is open.';
  b.setAttribute('aria-label', 'Refresh usage');
  b.onclick = async (ev) => { ev.stopPropagation(); b.classList.add('spin'); try { if (before) await before(); await refresh(); } finally { setTimeout(() => b.classList.remove('spin'), 500); } };
  return b;
}
function renderLimits() {
  if (typeof accountLimits === 'function' && accountLimits()) return; // AI accounts draws its own (public/accounts.js)
  const l = state.limits;
  const host = $('limits');
  host.onclick = () => { prefs.set('limitShow', prefs.get('limitShow') === 'at' ? 'left' : 'at'); renderLimits(); };
  host.replaceChildren(
    limitBox('Session', '5-hour window', l?.five),
    limitBox('Weekly', '7-day window', l?.seven),
    limitsRefreshBtn(),
  );
}
setInterval(renderLimits, 30000);

// ---------- rendering: session view ----------
function renderStage() {
  const s = currentSession();
  if (!s) return;
  $('sBuddy').replaceChildren(buddyEl(s, 34)); $('sBuddy').title = 'Change colour'; $('sBuddy').style.cursor = 'pointer';
  $('sName').textContent = s.name;
  const st = $('sState');
  st.textContent = stateText(s) || 'idle';
  st.className = `sstate ${s.status}`;
  $('sMeta').textContent = [shortPath(s.cwd), s.branch, [s.model, s.effort].filter(Boolean).join(' '),
    meterOf(s).tasks ? `tasks ${meterOf(s).big}` : s.contextPct == null ? null : `context ${Math.round(s.contextPct)}%`,
    s.activeMs == null ? null : `${dur(s.activeMs)} active`].filter(Boolean).join(' · ');
  $('sTrack').replaceChildren(track(meterOf(s).pct, { active: s.status === 'working', color: sessionColor(s.id, s.color), calm: meterOf(s).tasks }));
  $('sTrack').title = meterOf(s).title; // the long path can cut the text off the line above, so the meter says it too

  // Same-file heads-up: which files, which sessions, and a way over to them.
  const sfs = $('sameFile'), sfl = s.sameFile || [];
  sfs.classList.toggle('hidden', !sfl.length);
  const sfKey = JSON.stringify(sfl);
  if (sfl.length && sfs.dataset.key !== sfKey) {
    sfs.dataset.key = sfKey;
    const t = el('div', 'sf-t'); t.innerHTML = WARN_ICON;
    t.append(el('span', null, `${sfl.length === 1 ? 'This file is' : 'These files are'} also open in another session. Both may change ${sfl.length === 1 ? 'it' : 'them'}; you choose which one carries on.`));
    const rows = sfl.map((c) => {
      const r = el('div', 'sf-r'); r.append(el('code', null, c.file));
      for (const w of c.with) { const b = el('button', 'st-link', `Open ${w.name}`); b.type = 'button'; b.onclick = () => openSession(w.id); r.append(b); }
      return r;
    });
    sfs.replaceChildren(t, ...rows);
  }

  // "needs you" card: show what Claude is asking, with one-tap replies
  const attn = $('attn');
  if (s.prompt && tab === 'chat') {
    const t = el('div', 'at');
    t.innerHTML = buddySVG(sessionColor(s.id, s.color), 'scared', 18);
    t.append(s.panel ? 'Claude opened a panel' : 'Claude is waiting for you');
    const pend = !s.panel && typeof pendingOf === 'function' ? pendingOf(s.id) : null;
    // the exact change Claude wants to make (diff / command); the raw terminal text stays available underneath
    const pre = pend && typeof pendingView === 'function' ? pendingView(pend, s.prompt) : el('pre', s.panel ? 'panel' : null, s.prompt);
    const btns = el('div', 'btns');
    const yes = el('button', 'solid', 'Confirm (Enter)');
    yes.onclick = () => sendKey('enter');
    const no = el('button', 'ghost', 'Decline (Esc)');
    no.onclick = () => sendKey('escape');
    const open = el('button', 'ghost', 'Open terminal');
    open.onclick = () => setTab('term');
    const menu = s.panel ? null : promptOptions(s.prompt);
    if (s.panel) { // /status, /usage, /config…: read it, move in it, close it
      const close = el('button', 'solid', 'Close (Esc)'); close.title = 'Close the panel. Sending a message closes it too.';
      close.onclick = async () => { await sendKey('escape'); setTimeout(refresh, 450); };
      const side = ['left', 'right'].map((k) => {
        const b = el('button', 'ghost arr', k === 'left' ? '←' : '→'); b.title = k === 'left' ? 'Tab to the left' : 'Tab to the right';
        b.onclick = async () => { await sendKeys([k], s.id); setTimeout(refresh, 450); };
        return b;
      });
      btns.append(close, ...side, ...arrowButtons(s.id), open);
    } else if (menu) { // pick any option, not only the highlighted one
      menu.labels.forEach((lab, i) => {
        const b = el('button', /^yes/i.test(lab) ? 'solid' : 'ghost', lab.length > 38 ? `${lab.slice(0, 37)}…` : lab);
        b.title = i === menu.cur ? `${lab} (highlighted now)` : lab;
        if (i === menu.cur) b.classList.add('cur');
        b.onclick = () => pickOption(menu.cur, i);
        btns.append(b);
      });
      btns.append(...arrowButtons(s.id), yes, no, open);
    } else btns.append(yes, no, open);
    const at = s.panel && attn.dataset.sid === s.id ? attn.querySelector('pre.panel')?.scrollTop : null; // a panel that redraws keeps your place
    attn.dataset.sid = s.id;
    attn.replaceChildren(t, pre, btns);
    attn.querySelectorAll('pre').forEach(showSelector);
    if (at != null) pre.scrollTop = at;
    attn.classList.remove('hidden');
  } else attn.classList.add('hidden');

  const stoppedAt = interruptAt.get(s.id) || 0;
  if (s.status !== 'working') interruptAt.delete(s.id); // it really stopped; a later turn starts clean
  const working = s.status === 'working' && !(stoppedAt && Date.now() - stoppedAt < STOP_HIDE_MS);
  const th = $('thinking');
  // The style for "while Claude works" (Settings): the ring circles the message box; the text line (and Random
  // wording, the same line with changing words, in workstyle.js) sits above it. Background tasks always keep the
  // plain text line because it says what is running.
  const style = wsStyleOf(s);
  $('composer').classList.toggle('busy', working && style === 'ring' && tab === 'chat');
  if (working && tab === 'chat' && (style === 'text' || style === 'words')) {
    const what = s.background ? `Running in the background${s.bg?.text ? `: ${s.bg.text}` : ''}${s.bg?.agents?.length ? ` · ${s.bg.agents.length} agent${s.bg.agents.length > 1 ? 's' : ''} active` : ''}` : style === 'words' ? workWord(s.id) : 'Claude is working…';
    th.innerHTML = buddySVG(sessionColor(s.id, s.color), 'work', 16) + '<span class="trail"><i></i><i></i><i></i><i></i></span>';
    th.append(el('span', style === 'words' ? 'wd' : null, what));
    th.classList.remove('hidden');
  } else th.classList.add('hidden');
  $('stop').classList.toggle('hidden', !working || !!s.background);
  renderSide(s);
  if (typeof renderMode === 'function') renderMode(s);
  if (typeof renderSaver === 'function') renderSaver(s);
  if (typeof renderModel === 'function') renderModel(s);
  if (typeof gnLoad === 'function') gnLoad(false);
  if (typeof renderBg === 'function') renderBg(s);
}

// ---------- side panel ----------
const sideData = { id: null, convo: null, time: null, at: 0, busy: false };
function kvList(rows) {
  const g = el('div', 'kv');
  rows.filter((r) => r[1] != null && r[1] !== '').forEach(([k, v]) => g.append(el('span', null, k), el('b', null, String(v))));
  return g;
}
function card(title, ...kids) { const c = el('div', 'sc'); c.append(el('h4', null, title), ...kids); return c; }
function renderSide(s) {
  const host = $('side');
  if (!host || tab !== 'chat') return;
  if (sideData.id !== s.id) Object.assign(sideData, { id: s.id, convo: null, time: null, at: 0 });
  const big = el('div', 'big');
  big.append(el('b', null, s.contextPct == null ? '—' : `${Math.round(s.contextPct)}%`), el('span', null, 'of context used'));
  const ctxRows = s.ctxSize ? kvList([['Used', fmtTokens(s.ctxUsed)], ['Left', fmtTokens(Math.max(0, s.ctxSize - s.ctxUsed))], ['Window', fmtTokens(s.ctxSize)]]) : null;
  const compactBtn = typeof compactButton === 'function' ? compactButton(s, false) : null;
  const kids = [
    card('Context', big, track(s.contextPct, { active: s.status === 'working', color: sessionColor(s.id, s.color) }), ...(ctxRows ? [ctxRows] : []), ...(compactBtn ? [compactBtn] : [])),
    card('Time', kvList([['This conversation', dur(s.activeMs)], ['Today', s.todayMs != null ? dur(s.todayMs) : null],
      ['Whole project', sideData.time ? dur(sideData.time.projectMs) : null]])),
    card('Session', kvList([['Model', [s.model, s.effort].filter(Boolean).join(' ')], ['Branch', s.branch],
      ['Cost', s.cost == null ? null : `$${s.cost.toFixed(2)}`], ['Folder', shortPath(s.cwd).split('/').slice(-2).join('/')]])),
  ];
  const cv = sideData.convo;
  if (cv) {
    const c = card('Conversation', kvList([['Your messages', cv.userMessages], ['Replies', cv.assistantMessages], ['Tool calls', cv.toolCalls],
      ['Context tokens', cv.tokens != null ? fmtTokens(cv.tokens) : null]]));
    if (cv.tools?.length) { const ul = el('ul', 'files'); cv.tools.slice(0, 5).forEach(([n, k]) => { const li = el('li'); li.append(el('span', null, n), el('em', null, k)); ul.append(li); }); c.append(ul); }
    kids.push(c);
    if (cv.files?.length) {
      const ul = el('ul', 'files');
      cv.files.slice(0, 6).forEach(([f, k]) => { const li = el('li'); li.append(el('span', null, `\u200E${shortPath(f)}`), el('em', null, k)); li.title = f; ul.append(li); });
      kids.push(card('Files touched', ul));
    }
  } else kids.push(card('Conversation', el('div', 'sk'), el('div', 'sk')));
  host.replaceChildren(...kids);
  if (!sideData.busy && Date.now() - sideData.at > 20000) loadSide(s.id);
}
async function loadSide(id) {
  sideData.busy = true; sideData.at = Date.now();
  try {
    const [c, t] = await Promise.all([api('GET', `/api/sessions/${id}/info?part=convo`), api('GET', `/api/sessions/${id}/info?part=time`)]);
    if (sideData.id === id) { sideData.convo = c.convo; sideData.time = t.time; }
  } catch { /* retry on next tick */ }
  sideData.busy = false;
  const s = currentSession();
  if (s && s.id === id && tab === 'chat') renderSide(s);
}

// ---------- chat ----------
const chat = { sessionId: null, offset: null, seen: new Set(), tools: new Map(), local: [], busy: false, loaded: false };

function resetChat() {
  Object.assign(chat, { sessionId: null, offset: null, seen: new Set(), tools: new Map(), local: [], busy: false, loaded: false, hist: [] });
  hist.i = -1;
  $('msgs').replaceChildren();
}

function inline(parent, text) {
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    const t = m[0];
    if (t[0] === '`') parent.append(el('code', null, t.slice(1, -1)));
    else if (t.startsWith('**')) parent.append(el('strong', null, t.slice(2, -2)));
    else {
      const mm = t.match(/^\[([^\]]+)\]\((.+)\)$/);
      const a = el('a', null, mm[1]);
      a.href = mm[2]; a.target = '_blank'; a.rel = 'noopener noreferrer';
      parent.append(a);
    }
    last = re.lastIndex;
  }
  if (last < text.length) parent.append(text.slice(last));
}

const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const isTableStart = (lines, i) => i + 1 < lines.length && lines[i].includes('|') && lines[i + 1].includes('-') && TABLE_SEP.test(lines[i + 1]);
function splitRow(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

// Code block: language label, copy button and light syntax colouring (all DOM, no innerHTML).
function codeBlock(text, lang) {
  const wrap = el('div', 'code');
  const bar = el('div', 'codebar');
  bar.append(el('span', 'lang', lang || 'text'));
  const btn = el('button', 'copy', 'Copy');
  btn.type = 'button';
  btn.onclick = async () => { if (await copyText(text)) { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy'; }, 1400); } };
  bar.append(btn);
  const pre = el('pre'), code = el('code');
  if (text.length < 40000 && typeof highlight === 'function') code.append(highlight(text, lang)); else code.textContent = text;
  pre.append(code);
  wrap.append(bar, pre);
  return wrap;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* fall through */ }
  const ta = el('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;opacity:0';
  document.body.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove(); return ok;
}

// Small, DOM-based markdown renderer (no innerHTML, so message text can't inject markup).
function md(text) {
  const frag = document.createDocumentFragment();
  const lines = text.replace(/\r/g, '').split('\n');
  const LIST = /^\s*([-*]|\d+\.)\s+/;
  const QUOTE = /^\s{0,3}>/, RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const lang = line.replace(/^```\s*/, '').trim().split(/\s+/)[0].toLowerCase();
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      frag.append(codeBlock(buf.join('\n'), lang));
      continue;
    }
    if (isTableStart(lines, i)) {
      const tStart = i;
      const head = splitRow(lines[i]);
      const aligns = splitRow(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
      const table = el('table'), thead = el('thead'), tbody = el('tbody'), htr = el('tr');
      head.forEach((c, k) => { const th = el('th'); inline(th, c); if (aligns[k]) th.style.textAlign = aligns[k]; htr.append(th); });
      thead.append(htr);
      rows.forEach((r) => {
        const tr = el('tr');
        head.forEach((_, k) => { const td = el('td'); inline(td, r[k] ?? ''); if (aligns[k]) td.style.textAlign = aligns[k]; tr.append(td); });
        tbody.append(tr);
      });
      table.append(thead, tbody);
      const src = lines.slice(tStart, i).join('\n');
      const tbar = el('div', 'codebar'); tbar.append(el('span', 'lang', 'table'));
      const tbtn = el('button', 'copy', 'Copy'); tbtn.type = 'button';
      tbtn.onclick = async () => { if (await copyText(src)) { tbtn.textContent = 'Copied'; setTimeout(() => { tbtn.textContent = 'Copy'; }, 1400); } };
      tbar.append(tbtn);
      const scroll = el('div', 'tscroll'); scroll.append(table);
      const wrap = el('div', 'tablewrap'); wrap.append(tbar, scroll); frag.append(wrap);
      continue;
    }
    // > quoted lines: one block, with whatever markdown is inside it (lists, code, more quotes)
    if (QUOTE.test(line)) {
      const buf = [];
      while (i < lines.length && QUOTE.test(lines[i])) buf.push(lines[i++].replace(/^\s{0,3}> ?/, ''));
      const q = el('blockquote'); q.append(md(buf.join('\n'))); frag.append(q);
      continue;
    }
    if (RULE.test(line)) { frag.append(el('hr')); i++; continue; }
    const h = line.match(/^(#{1,3})\s+(.*)/);
    if (h) { const e = el(`h${h[1].length}`); inline(e, h[2]); frag.append(e); i++; continue; }
    if (LIST.test(line) && !RULE.test(line)) {
      const list = el(/^\s*\d+\./.test(line) ? 'ol' : 'ul');
      while (i < lines.length && LIST.test(lines[i])) {
        const li = el('li'); inline(li, lines[i].replace(LIST, '')); list.append(li); i++;
      }
      frag.append(list);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^```|^#{1,3}\s/.test(lines[i]) && !LIST.test(lines[i]) && !QUOTE.test(lines[i]) && !RULE.test(lines[i]) && !isTableStart(lines, i)) buf.push(lines[i++]);
    const p = el('p'); inline(p, buf.join('\n')); frag.append(p);
  }
  return frag;
}

const ATTACH_RE = /@(\/\S*\/uploads\/[A-Za-z0-9_-]+\/\d+-[^\s]+)/g;
function userBubble(text, local) {
  if (/^\s*<task-notification>/.test(text)) { // Claude Code's own report that a background task ended
    const sum = text.match(/<summary>([\s\S]*?)<\/summary>/)?.[1]?.trim();
    return el('div', 'msg cmd', sum ? sum.slice(0, 160) : 'Background task update');
  }
  const sv = text.match(/^\[Qubic token saver: (off|lite|full|ultra)\]/);
  if (sv) return el('div', 'msg cmd', `Token saver: ${sv[1]}`);
  const b = el('div', `msg user${local ? ' local' : ''}`);
  let last = 0, m;
  ATTACH_RE.lastIndex = 0;
  while ((m = ATTACH_RE.exec(text))) {
    if (m.index > last) b.append(text.slice(last, m.index));
    b.append(el('span', 'attach-chip', `📎 ${m[1].split('/').pop().replace(/^\d+-/, '')}`));
    last = ATTACH_RE.lastIndex;
  }
  if (last < text.length) b.append(text.slice(last));
  if (!b.childNodes.length) b.append(text);
  if (!local) {
    const acts = [['Copy', () => copyThen(text)], ['Retry', () => sendMessage(text.trim())], ['Send to chat…', () => typeof openRelayMenu === 'function' && openRelayMenu(text.trim()), 'Send this message to another chat']];
    if (text.trim() && text.trim() !== '[image]') acts.splice(1, 0, ['Edit', () => editMessage(text), 'Put this message back in the box to change it, then send it again as a new message']);
    b.append(msgActions(acts));
  }
  return b;
}
// Claude Code cannot change a message that was already sent, so Edit puts the text back in the
// chat box; sending it again goes to Claude as a new message and the original stays in the history.
async function editMessage(text) {
  const t = text.trim(), id = openId;
  if (input.value.trim() && input.value.trim() !== t && !await askUser({ title: 'Replace what you have typed?', text: 'The message box already has text. It is replaced with this message.', ok: 'Replace' })) return;
  if (openId !== id) return;
  input.value = t; autosize(); saveDraft(openId);
  input.focus(); input.setSelectionRange(t.length, t.length); input.scrollTop = input.scrollHeight;
  toast('Edit the message, then press Enter to send it as a new message');
}
async function copyThen(t) { toast((await copyText(t)) ? 'Copied' : 'Could not copy'); }
function msgActions(list) {
  const bar = el('div', 'macts');
  list.forEach(([label, fn, title]) => {
    const b = el('button', null, label); b.type = 'button'; if (title) b.title = title;
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    bar.append(b);
  });
  return bar;
}
async function forkSession() {
  try {
    const j = await api('POST', `/api/sessions/${openId}/fork`);
    toast('Forked into a new session');
    await refresh();
    goHome();
    setTimeout(() => state.sessions.some((x) => x.id === j.id) && openSession(j.id), 450);
  } catch (e) { toast(e.message); }
}

function toolNode(e) {
  const wrap = el('div', 'tool run');
  const bar = el('button', 'bar');
  bar.append(el('span', 'tst'), el('span', 'tn', e.name), el('span', 'ts', e.summary || ''));
  const rec = { wrap, text: null, pre: null };
  bar.onclick = () => {
    if (rec.pre) { rec.pre.remove(); rec.pre = null; return; }
    rec.pre = el('pre', null, rec.text == null ? '(running…)' : rec.text || '(no output)');
    wrap.append(rec.pre);
  };
  wrap.append(bar);
  chat.tools.set(e.id, rec);
  return wrap;
}

const normText = (t) => t.replace(/<\/?pasted_content[^>]*>/g, '').replace(/\s+/g, ' ').trim();

function appendEntries(entries) {
  const box = $('msgs');
  const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const first = !chat.loaded;
  const animate = chat.loaded; // don't animate the initial history load
  const add = (node) => { if (animate) node.classList.add('in'); box.append(node); };
  for (const e of entries) {
    if (chat.seen.has(e.id)) continue;
    chat.seen.add(e.id);
    if (e.k === 'user') {
      // Claude Code stores pasted text wrapped in <pasted_content …> tags; show and match it without them
      const clean = e.text.replace(/<\/?pasted_content[^>]*>/g, '').replace(/\n{3,}/g, '\n\n').trim();
      const ne = normText(clean);
      const i = chat.local.findIndex((l) => {
        const nl = normText(l.text);
        return nl === ne || (ne.length > 30 && nl.length > 30 && (ne.startsWith(nl.slice(0, 60)) || nl.startsWith(ne.slice(0, 60))));
      });
      if (i >= 0) { chat.local[i].node.remove(); chat.local.splice(i, 1); }
      if (clean && !/^<task-notification>|^\[Qubic token saver/.test(clean)) chat.hist.push(clean);
      add(userBubble(clean));
    } else if (e.k === 'assistant') {
      const row = el('div', 'msg assistant');
      const av = el('div', 'av'); av.innerHTML = buddySVG(FROST, 'normal', 18, { still: true });
      const body = el('div', 'body'); body.append(md(e.text));
      if (animate && typeof speakReply === 'function') speakReply(e.text);
      row.append(av, body, msgActions([
        ['Copy', () => copyThen(e.text)],
        ['Send to chat…', () => typeof openRelayMenu === 'function' && openRelayMenu(e.text), 'Send this reply to another chat'],
        ['Fork', () => forkSession(), 'Continue a copy of this whole conversation in a new session'],
      ]));
      add(row);
    } else if (e.k === 'cmd') {
      // the temporary bubble for the typed command is replaced by the command row
      const i = chat.local.findIndex((l) => l.text.split(/\s/)[0] === e.text.split(/\s/)[0]);
      if (i >= 0) { chat.local[i].node.remove(); chat.local.splice(i, 1); }
      add(el('div', 'msg cmd', e.text));
    } else if (e.k === 'out') {
      add(el('pre', 'msg cmdout', e.text));
    } else if (e.k === 'tool') {
      add(toolNode(e));
    } else if (e.k === 'result') {
      const rec = chat.tools.get(e.toolId);
      if (rec) {
        rec.text = e.text;
        rec.wrap.classList.remove('run');
        rec.wrap.classList.add(e.error ? 'err' : 'ok');
        if (rec.pre) rec.pre.textContent = e.text || '(no output)';
      }
    }
  }
  // a temporary bubble that never got matched (e.g. the text was reformatted) must not stay forever
  const stillWorking = currentSession()?.status === 'working';
  chat.local = chat.local.filter((l) => {
    const limit = l.queued && stillWorking ? 30 * 60000 : 60000; // a queued message waits as long as Claude is busy
    if (Date.now() - l.at > limit) { l.node.remove(); return false; }
    return true;
  });
  // keep optimistic bubbles last
  chat.local.forEach((l) => box.append(l.node));
  if (stick) {
    if (first) { // opening a session: jump to the latest message instead of scrolling through the whole history
      box.style.scrollBehavior = 'auto';
      box.scrollTop = box.scrollHeight;
      requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; box.style.scrollBehavior = ''; });
    } else box.scrollTop = box.scrollHeight; // new messages in an open session keep the smooth scroll
  }
}

async function pollChat() {
  if (!openId || tab !== 'chat' || chat.busy) return;
  chat.busy = true;
  const id = openId;
  try {
    const j = await api('GET', `/api/sessions/${id}/messages${chat.offset != null ? `?offset=${chat.offset}` : ''}`);
    await animGate; // don't build the message DOM while the zoom is running
    if (id !== openId) return;
    if (chat.offset != null && j.sessionId !== chat.sessionId) { // conversation changed (/clear, or /resume to one in the background): reload
      const keep = chat.local;
      resetChat(); chat.local = keep; chat.sessionId = j.sessionId;
      return;
    }
    chat.sessionId = j.sessionId;
    chat.offset = j.offset;
    if (j.entries.length) appendEntries(j.entries);
    chat.loaded = true;
  } catch { /* transient */ } finally { chat.busy = false; }
}
setInterval(pollChat, 1000);

async function sendMessage(text, { decline = false } = {}) {
  interruptAt.delete(openId); // a new message starts a new turn
  const node = userBubble(text, true);
  // Claude Code holds a message sent mid-turn and runs it afterwards: say so instead of looking idle.
  const cur = currentSession();
  const queued = !!cur && cur.status === 'working' && !cur.background;
  if (queued) node.append(el('span', 'qtag', 'queued'));
  const rec = { text: text.trim(), node, at: Date.now(), queued };
  chat.local.push(rec);
  const box = $('msgs');
  box.append(node);
  box.scrollTop = box.scrollHeight;
  try { await api('POST', `/api/sessions/${openId}/send`, decline ? { text, decline: true } : { text }); }
  catch (e) {
    node.remove(); chat.local = chat.local.filter((l) => l !== rec);
    if (!input.value) { input.value = text; autosize(); } // give the text back so nothing is lost
    toast(e.message);
  }
}
// Claude had not started on the message when you interrupted it, so (as in the terminal) it comes back
// into the message box to edit and send again.
function giveBack(text) {
  const t = text.trim();
  const ne = normText(t);
  const i = chat.local.findIndex((l) => { const nl = normText(l.text); return nl === ne || (ne.length > 30 && nl.length > 30 && (ne.startsWith(nl.slice(0, 60)) || nl.startsWith(ne.slice(0, 60)))); });
  if (i >= 0) { chat.local[i].node.remove(); chat.local.splice(i, 1); }
  else { // already recorded in the chat: take the latest matching bubble away, as the terminal does, if nothing answered it
    const users = [...$('msgs').querySelectorAll('.msg.user')];
    const last = users[users.length - 1];
    if (last) {
      const c = last.cloneNode(true); c.querySelector('.macts')?.remove();
      let answered = false; for (let n = last.nextElementSibling; n; n = n.nextElementSibling) if (n.classList.contains('assistant')) answered = true;
      if (!answered && normText(c.textContent) === ne) last.remove();
    }
  }
  const draft = input.value.trim();
  input.value = draft && draft !== t ? `${t}\n\n${draft}` : t;
  autosize(); saveDraft(openId);
  input.focus(); input.setSelectionRange(t.length, t.length);
  toast('Interrupted. Your message is back in the box to edit and send again.');
}
const interruptAt = new Map(); // session id -> when you pressed Interrupt
const STOP_HIDE_MS = 3500;
async function interruptClaude() {
  const s = currentSession();
  if (!s || s.status !== 'working' || s.background) return false; // background work isn't interrupted with Esc
  // Show the stop at once: the ring and "working" line go away now. If Claude is somehow still working
  // after a few seconds, the real status brings them back.
  interruptAt.set(s.id, Date.now());
  renderStage();
  setTimeout(() => { if (currentSession()?.id === s.id) renderStage(); }, STOP_HIDE_MS + 100);
  let restored = '';
  try { restored = (await api('POST', `/api/sessions/${s.id}/interrupt`)).restored || ''; }
  catch { await sendKey('escape'); } // an older server without the endpoint: just press Esc
  if (restored && openId === s.id) giveBack(restored);
  else toast('Interrupted');
  [250, 800, 1600].forEach((ms) => setTimeout(refresh, ms)); // show the stop as soon as Claude has stopped
  return true;
}
async function sendKey(key) {
  try { await api('POST', `/api/sessions/${openId}/key`, { key }); } catch (e) { toast(e.message); }
}
async function sendKeys(keys, id = openId) {
  try { await api('POST', `/api/sessions/${id}/key`, { keys }); } catch (e) { toast(e.message); }
}

// The choices in a menu Claude is showing ("❯ No, exit / Yes, I trust this folder"), so any of them can be picked from the chat.
function promptOptions(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/\s+$/, ''));
  const edge = /^[\s│┃|]*/, mark = /^[\s│┃|]*❯\s+\S/;
  let sel = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (mark.test(lines[i])) { sel = i; break; }
  if (sel < 0) return null;
  const label = (l) => l.replace(edge, '').replace(/^❯\s+/, '').replace(/^\d+\.\s+/, '').trim();
  const numbered = lines.map((l, i) => [i, /^[\s│┃|]*(?:❯\s*)?\d+\.\s+\S/.test(l)]).filter((x) => x[1]).map((x) => x[0]);
  let idx;
  if (numbered.length >= 2 && numbered.includes(sel)) idx = numbered;
  else {
    if (!lines.slice(sel).some((l) => /enter to (confirm|select)|esc to cancel/i.test(l))) return null; // a real menu always has its footer
    const stop = (l) => !l.trim() || /enter to (confirm|select)|esc to cancel/i.test(l);
    let a = sel, b = sel;
    while (a > 0 && !stop(lines[a - 1])) a--;
    while (b < lines.length - 1 && !stop(lines[b + 1])) b++;
    idx = []; for (let i = a; i <= b; i++) idx.push(i);
  }
  if (idx.length < 2 || idx.length > 9) return null;
  return { labels: idx.map((i) => label(lines[i])), cur: idx.indexOf(sel) };
}
// A re-render resets the prompt's scroll to the top, so scroll to the ❯ line to keep the moving selector in view.
function showSelector(pre) {
  const lines = pre.textContent.split('\n'), i = lines.map((l) => /^[\s│┃|]*❯/.test(l)).lastIndexOf(true);
  if (i < 0 || lines.length < 2) return;
  pre.scrollTop = Math.max(0, (i / (lines.length - 1)) * pre.scrollHeight - pre.clientHeight / 2);
}
// ↑ / ↓: move the highlight in Claude's menu without confirming; Accept / Enter then confirms the highlighted one.
function arrowButtons(id, after) {
  return ['up', 'down'].map((k) => {
    const b = el('button', 'ghost arr', k === 'up' ? '↑' : '↓');
    b.title = k === 'up' ? 'Move the highlight up' : 'Move the highlight down';
    b.onclick = async (e) => { e.stopPropagation(); await sendKeys([k], id); setTimeout(after || refresh, 450); };
    return b;
  });
}
async function pickOption(from, to, id = openId) {
  const keys = Array(Math.abs(to - from)).fill(to > from ? 'down' : 'up'); keys.push('enter');
  await sendKeys(keys, id);
}

const input = $('input');

// Up / Down in the chat box walk through earlier messages, like a terminal.
const hist = { i: -1, draft: '', set: false };
const histList = () => {
  const all = [...chat.hist, ...chat.local.map((l) => l.text)];
  return all.filter((t, k) => t && t !== all[k - 1]);
};
function histShow(text) {
  hist.set = true; input.value = text; autosize(); hist.set = false;
  const n = input.value.length; input.setSelectionRange(n, n);
}
input.addEventListener('input', () => { if (!hist.set) hist.i = -1; });
input.addEventListener('keydown', (e) => {
  if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
  if (!$('ac').classList.contains('hidden')) return; // the autocomplete list owns the arrows
  const list = histList();
  const before = input.value.slice(0, input.selectionStart), after = input.value.slice(input.selectionEnd);
  if (e.key === 'ArrowUp') {
    if (before.includes('\n') || !list.length) return;       // not on the first line: move the cursor normally
    if (hist.i === -1) { if (input.value.trim()) return; hist.draft = input.value; hist.i = list.length; }
    if (hist.i <= 0) { e.preventDefault(); return; }
    e.preventDefault(); hist.i--; histShow(list[hist.i]);
  } else {
    if (hist.i === -1 || after.includes('\n')) return;
    e.preventDefault();
    if (hist.i < list.length - 1) { hist.i++; histShow(list[hist.i]); }
    else { hist.i = -1; histShow(hist.draft); }
  }
});
// A hidden box measures 0px, so never size it from a hidden stage (that left the typing area collapsed).
// Normally the box grows with the text up to 220px. "Expand" gives it room for about 60% of the window, so a
// long message can be read and edited without scrolling inside a small box.
let boxExpanded = false;
const boxMax = () => (boxExpanded ? Math.max(240, Math.min(Math.round(innerHeight * 0.6), 620)) : 220);
const autosize = () => {
  if (!input.value) boxExpanded = false; // sending or clearing puts it back to normal
  input.style.height = 'auto';
  const h = input.scrollHeight;
  input.style.height = h ? `${boxExpanded ? Math.min(Math.max(h, Math.round(boxMax() * 0.7)), boxMax()) : Math.min(h, 220)}px` : '';
  // The button only shows once the text no longer fits in the normal box (or while expanded).
  const long = boxExpanded || h > 118;
  $('expandBtn').classList.toggle('hidden', !long);
  $('composer').classList.toggle('expanded', boxExpanded);
  const b = $('expandBtn'); b.title = boxExpanded ? 'Make the message box smaller' : 'Expand the message box'; b.setAttribute('aria-label', b.title);
  b.innerHTML = boxExpanded
    ? '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v4h4M6 14v-4H2M14 6l-4 0M2 10l4 0"/></svg>'
    : '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2H14v4.5M6.5 14H2V9.5M14 2l-5 5M2 14l5-5"/></svg>';
};
$('expandBtn').onclick = () => { boxExpanded = !boxExpanded; autosize(); input.focus(); };
addEventListener('resize', () => { if (boxExpanded) autosize(); });
input.addEventListener('input', autosize);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
});
$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = input.value, id = openId;
  if (!text.trim()) return;
  // Claude is asking a question: typing would land inside the question. Offer to answer it or chat instead.
  let decline = false;
  // (An open panel, such as /status, is only closed: nothing to decline.)
  if (currentSession()?.status === 'waiting' && !currentSession().panel) {
    if (!await askUser({ title: 'Claude is waiting for your answer', text: 'Decline its question and send your message instead? Or keep typing, and answer with the buttons on the question.', ok: 'Decline and send', cancel: 'Keep typing' })) { input.focus(); return; }
    if (openId !== id || input.value !== text) return; // moved on meanwhile
    decline = true;
  }
  input.value = ''; autosize(); hist.i = -1; sugHide(); sug.hidden = '';
  sendMessage(text, { decline });
});

// ---------- Claude's suggested next message ----------
// After a turn Claude Code offers a faded next message in its own box. The server reads it (suggest.js); here
// it shows as a chip above the message box. Click it, or press Tab in an empty box, to put it in the box.
const sug = { id: null, text: '', hidden: '', busy: false };
const sugEl = $('suggest');
function sugHide() { sug.id = null; sug.text = ''; sugEl.classList.add('hidden'); }
function sugUse() {
  if (!sug.text || input.value) return;
  const t = sug.text;
  sugHide();
  input.value = t; autosize(); saveDraft(openId); input.focus();
  input.setSelectionRange(t.length, t.length);
}
async function pollSuggestion() {
  const s = currentSession();
  if (!openId || tab !== 'chat' || !s || s.status !== 'idle' || input.value || document.hidden) { if (!sugEl.classList.contains('hidden')) sugHide(); return; }
  if (sug.busy || (sug.id === openId && !sugEl.classList.contains('hidden'))) return; // already showing it
  sug.busy = true;
  const id = openId;
  try {
    const j = await api('GET', `/api/sessions/${id}/suggestion`);
    if (id !== openId || input.value || currentSession()?.status !== 'idle') return;
    if (!j.suggestion || j.suggestion === sug.hidden) { sugHide(); return; }
    if (sug.id !== id || sug.text !== j.suggestion) { sug.id = id; sug.text = j.suggestion; sugEl.querySelector('.sg-t').textContent = j.suggestion; }
    sugEl.classList.remove('hidden');
  } catch { /* transient */ } finally { sug.busy = false; }
}
setInterval(pollSuggestion, 1500);
sugEl.querySelector('.sg-use').onclick = sugUse;
sugEl.querySelector('.sg-x').onclick = () => { sug.hidden = sug.text; sugHide(); input.focus(); };
input.addEventListener('input', () => { if (input.value && !sugEl.classList.contains('hidden')) sugHide(); });
input.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing && !input.value && sug.text && !sugEl.classList.contains('hidden')) { e.preventDefault(); sugUse(); }
});
$('stop').onclick = () => interruptClaude();

// ---------- navigation ----------
const TABS_KEY = 'qubic.tabs';
function tabMemory(id, set) {
  let m = {}; try { m = JSON.parse(localStorage.getItem(TABS_KEY) || '{}'); } catch { /* ignore */ }
  if (set === undefined) return m[id];
  m[id] = set;
  const ks = Object.keys(m); if (ks.length > 200) delete m[ks[0]];
  try { localStorage.setItem(TABS_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
function setTab(t, remember = true) {
  tab = t;
  if (remember && openId) tabMemory(openId, t);
  $('tabChat').classList.toggle('on', t === 'chat');
  $('tabDiff').classList.toggle('on', t === 'diff');
  $('tabTerm').classList.toggle('on', t === 'term');
  $('tabFlow').classList.toggle('on', t === 'flow');
  $('tabIdx').classList.toggle('on', t === 'idx');
  $('idxWrap').classList.toggle('hidden', t !== 'idx');
  $('flowWrap').classList.toggle('hidden', t !== 'flow');
  $('chat').classList.toggle('hidden', t !== 'chat');
  $('diffWrap').classList.toggle('hidden', t !== 'diff');
  $('termWrap').classList.toggle('hidden', t !== 'term');
  $('stage').classList.toggle('wide', t !== 'chat');
  if (t === 'term') { closeTerm(); openTerm(openId); }
  else {
    closeTerm();
    if (t === 'chat') { if (!animating) input.focus({ preventScroll: true }); pollChat(); }
    else if (t === 'diff' && typeof loadDiff === 'function') loadDiff(true);
    else if (t === 'idx' && typeof loadIndexView === 'function') loadIndexView(false);
  }
  renderStage();
}
$('tabDiff').onclick = () => setTab('diff');
$('tabChat').onclick = () => setTab('chat');
$('tabTerm').onclick = () => setTab('term');
$('tabFlow').onclick = () => setTab('flow');
$('tabIdx').onclick = () => setTab('idx');

// ---- TV-style zoom between a card and its session ----
// Only transform + opacity are animated (compositor-only), so it stays smooth even though the
// session view is a big page. Heavy chat rendering waits until the zoom has finished.
const reduceMotion = () => !prefs.animOn() || matchMedia('(prefers-reduced-motion: reduce)').matches;
let animating = false;
let releaseGate = () => {};
let animGate = Promise.resolve(); // chat rendering waits on this until the zoom has finished

// Decorative motion (the buddies, the logo) is paused during the zoom so the GPU only has the zoom to do.
function setZooming(on) {
  document.body.classList.toggle('zooming', on);
  document.querySelectorAll('svg').forEach((v) => { try { on ? v.pauseAnimations() : v.unpauseAnimations(); } catch { /* not an animated svg */ } });
}

// A transform that maps the whole session view onto the given card rectangle.
function zoomTransform(stage, rect) {
  const r = stage.getBoundingClientRect();
  const s = Math.min(rect.width / r.width, rect.height / r.height);
  const dx = rect.left + rect.width / 2 - (r.left + r.width / 2);
  const dy = rect.top + rect.height / 2 - (r.top + r.height / 2);
  return `translate(${dx}px, ${dy}px) scale(${s})`;
}

function goHome() {
  if (!openId || animating) return;
  const stage = $('stage');
  const id = openId;
  showHome(true); // home appears underneath while the session view shrinks back into its card
  const card = reduceMotion() ? null : document.querySelector(`#active .card[data-id="${id}"]`);
  if (!card) { stage.classList.add('hidden'); return; }
  const to = zoomTransform(stage, card.getBoundingClientRect());
  animating = true;
  setZooming(true);
  stage.style.willChange = 'transform, opacity';
  const a = stage.animate(
    [{ transform: 'none', opacity: 1 }, { opacity: 1, offset: 0.55 }, { transform: to, opacity: 0 }],
    { duration: 300, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' });
  const done = () => { stage.classList.add('hidden'); a.cancel(); stage.style.willChange = ''; animating = false; setZooming(false); };
  a.finished.then(done, done);
  card.animate(
    [{ transform: 'scale(1)' }, { transform: 'scale(1.035)', offset: 0.6 }, { transform: 'scale(1)' }],
    { duration: 420, delay: 180, easing: 'ease-out' });
}

// Each session keeps its own unsent text and attachments; there is only one chat box on the page.
const drafts = new Map(); // session id -> { text, attached }
function saveDraft(id) {
  if (!id) return;
  const text = input.value, att = typeof attached !== 'undefined' ? attached.slice() : [];
  if (text || att.length) drafts.set(id, { text, attached: att }); else drafts.delete(id);
}
function loadDraft(id) {
  const d = drafts.get(id);
  input.value = d?.text || ''; autosize();
  if (typeof attached !== 'undefined') { attached.length = 0; (d?.attached || []).forEach((a) => attached.push(a)); if (typeof renderAttached === 'function') renderAttached(); }
  if (typeof acClose === 'function') acClose();
}

function showHome(keepStage = false) {
  closeTerm();
  if (typeof voiceStop === 'function') voiceStop();
  saveDraft(openId);
  openId = null;
  renderLimits(); // back to the home screen's numbers
  $('home').classList.remove('hidden');
  if (!keepStage) $('stage').classList.add('hidden');
  $('parade').classList.remove('hidden');
  $('back').classList.add('hidden');
  $('brand').classList.remove('hidden');
  render();
}

// Sessions in the order you last visited them, so Alt+0 can flip between the current and the previous one.
let visited = [];
function openSession(id) {
  if (openId === id || animating) return;
  visited = [id, ...visited.filter((x) => x !== id)].slice(0, 20);
  const stage = $('stage');
  const cameFromHome = !openId;
  const card = cameFromHome && !reduceMotion() ? document.querySelector(`#active .card[data-id="${id}"]`) : null;
  const rect = card?.getBoundingClientRect();
  if (rect) { animating = true; animGate = new Promise((r) => { releaseGate = r; }); setZooming(true); }
  doOpen(id, !!rect);
  if (!rect) {
    if (!cameFromHome && !reduceMotion()) stage.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    return;
  }
  stage.style.willChange = 'transform, opacity';
  const a = stage.animate(
    [{ transform: zoomTransform(stage, rect), opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: 'none', opacity: 1 }],
    { duration: 360, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  const done = () => {
    $('home').classList.add('hidden');
    stage.style.willChange = '';
    animating = false;
    setZooming(false);
    releaseGate();
    pollChat();
    if (tab === 'chat') input.focus({ preventScroll: true });
    else if (tab === 'term') { try { fit?.fit(); } catch { /* not ready */ } term?.focus(); }
  };
  a.finished.then(done, done);
}

function doOpen(id, keepHome = false) {
  if (typeof qubicMods === 'object') setTimeout(() => qubicMods.emit('open', id));
  closeTerm();
  if (typeof voiceStop === 'function') voiceStop();
  saveDraft(openId);   // leaving another session directly (dock / shortcuts): keep what was typed there
  resetChat();
  openId = id;
  if (typeof relayReset === 'function') relayReset(); // the other chat's cards do not belong here
  renderLimits(); // inside a chat: its own account's numbers
  if (!keepHome) $('home').classList.add('hidden'); // otherwise hidden once the zoom ends
  $('stage').classList.remove('hidden');
  loadDraft(id); // after the stage is visible, so the box can be measured
  if (typeof clearUnseen === 'function') clearUnseen(id, false); // you're looking at it now
  $('parade').classList.add('hidden');
  $('back').classList.remove('hidden');
  $('brand').classList.add('hidden');
  render();
  const last = tabMemory(id), def = prefs.get('defaultView') === 'term' ? 'term' : 'chat';
  setTab(['chat', 'diff', 'term', 'flow', 'idx'].includes(last) ? last : def, false);
  if (typeof diffTabLabel === 'function') { diffTabLabel(0); loadDiff(false); }
}

function closeTerm() {
  clearTimeout(termRetry); termRetry = 0;
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  if (term) { term.dispose(); term = null; }
  $('term').replaceChildren();
}

function openTerm(id) {
  term = new Terminal({
    cursorBlink: true, fontSize: 14, scrollback: 5000, allowProposedApi: true,
    fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, Menlo, Consolas, monospace',
    theme: { background: '#000000', foreground: '#ececf1' },
  });
  fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open($('term'));

  // Let Alt+key reach the page (navigation) instead of Claude.
  term.attachCustomKeyEventHandler((e) => !(e.altKey && !e.ctrlKey && !e.metaKey));

  connectTerm(id, false);
  term.onData((d) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'i', d })); });
  term.onResize(() => sendTermSize());
}

const sendTermSize = () => {
  if (ws?.readyState === 1 && term) ws.send(JSON.stringify({ t: 'r', cols: term.cols, rows: term.rows }));
};
// The connection to the terminal. It drops when the computer sleeps or the network blinks; the
// session itself keeps running in tmux, so connect again on our own, and at once on wake.
let termRetry = 0, termTries = 0;
function connectTerm(id, again) {
  clearTimeout(termRetry); termRetry = 0;
  const sock = new WebSocket(`ws://${location.host}/term/${id}`);
  ws = sock;
  // The server isn't listening yet when the socket opens, so the first size can be lost and
  // tmux stays at its default 120x30. Fit + send again once output arrives and as layout settles.
  const syncSize = () => {
    if (!term || ws !== sock) return;
    const box = $('term');
    if (!box.clientWidth || !box.clientHeight) return;
    try { fit.fit(); } catch { /* not ready */ }
    sendTermSize();
  };
  sock.onopen = () => { syncSize(); term?.focus(); [150, 500, 1200].forEach((ms) => setTimeout(syncSize, ms)); };
  let first = true;
  sock.onmessage = (m) => {
    const o = JSON.parse(m.data);
    if (o.t !== 'o' || !term) return;
    // tmux draws the whole screen again on attach: start from a clean one after a reconnect
    if (first && again) term.reset();
    if (first) termTries = 0;
    term.write(o.d);
    if (first) { first = false; syncSize(); }
  };
  sock.onclose = (e) => {
    if (ws !== sock || !term) return;
    if (e.code === 1008) { term.write('\r\n\x1b[90m[this session has ended — press Back]\x1b[0m\r\n'); return; }
    if (first && again) termTries++; else { termTries = 0; term.write('\r\n\x1b[90m[connection lost — reconnecting…]\x1b[0m\r\n'); }
    termRetry = setTimeout(() => { if (term && openId === id && tab === 'term') connectTerm(id, true); }, Math.min(5000, 400 * 2 ** termTries));
  };
}
// Back from sleep or offline: don't wait for the next try.
const termWake = () => {
  if (!term || !openId || tab !== 'term' || document.hidden) return;
  if (ws && ws.readyState <= 1) return; // connecting or connected
  connectTerm(openId, true);
};
document.addEventListener('visibilitychange', termWake);
addEventListener('online', termWake);
addEventListener('focus', termWake);

new ResizeObserver(() => { try { fit?.fit(); } catch { /* not ready */ } }).observe($('term'));

// ---------- actions ----------
async function closeSession(s) {
  try { await api('DELETE', `/api/sessions/${s.id}`); } catch (e) { toast(e.message); }
  if (openId === s.id) showHome();
  refresh();
}
async function forgetSession(r) {
  if (!await askUser({ title: `Remove “${r.name}” from Recent?`, text: 'You can no longer resume it from Qubic, and its flow is deleted. The conversation itself stays on your computer.', ok: 'Remove', danger: true })) return;
  try { await api('DELETE', `/api/recent/${r.id}`); } catch (e) { toast(e.message); }
  refresh();
}
async function resumeSession(r, btn) {
  btn.disabled = true; btn.textContent = 'Resuming…';
  try {
    const j = await api('POST', `/api/sessions/${r.id}/resume`);
    await refresh();
    openSession(j.id);
  } catch (e) { toast(e.message); btn.disabled = false; btn.textContent = 'Resume'; }
}
async function adopt(x) {
  const ok = await askUser({ title: `Adopt “${x.name}”?`, ok: 'Adopt',
    text: `Claude in its original terminal (pid ${x.pid}) is stopped, and the same conversation is resumed here. Any turn in progress is interrupted.` });
  if (!ok) return;
  try {
    const j = await api('POST', '/api/adopt', { pid: x.pid });
    await refresh();
    openSession(j.id);
  } catch (e) { toast(e.message); }
}

const dlg = $('dlg');
const openNew = () => { $('fErr').textContent = ''; closePicker(); dlg.showModal(); $('fName').focus(); };
$('new').onclick = openNew;
$('emptyNew').onclick = openNew;
$('fCancel').onclick = () => dlg.close();
$('newForm').onsubmit = async (e) => {
  e.preventDefault();
  if (typeof newTeamMode === 'function' && newTeamMode()) return newTeamSubmit(); // the Team side of this dialog
  $('fOk').disabled = true;
  try {
    const j = await api('POST', '/api/sessions', { name: $('fName').value, cwd: $('fCwd').value });
    dlg.close();
    $('fName').value = ''; $('fCwd').value = ''; closePicker();
    await refresh();
    openSession(j.id);
  } catch (err) { $('fErr').textContent = err.message; }
  finally { $('fOk').disabled = false; }
};
$('back').onclick = goHome;
$('back').title = `Back (${combo.label('Alt+ArrowLeft')})`;

// ---------- keyboard (TV-remote style) ----------
document.addEventListener('keydown', (e) => {
  if (dlg.open) return;
  const n = navItems().length;
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); goHome(); return; }
  if (combo.matches(e, prefs.get('prevKey'))) { // default Alt + 0; change it in Settings
    e.preventDefault();
    const back = visited.find((x) => x !== openId && state.sessions.some((s) => s.id === x));
    if (back) openSession(back);
    return;
  }
  if (e.altKey && /^[1-9]$/.test(e.key)) {
    const s = state.sessions[Number(e.key) - 1];
    if (s) { e.preventDefault(); openSession(s.id); }
    return;
  }
  if (openId || !n) return;
  const first = document.querySelector('#active .card');
  const cols = Math.max(1, Math.floor((first?.parentElement.clientWidth || 300) / (first?.offsetWidth || 300)));
  const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
  if (move) { e.preventDefault(); kbd = true; sel = Math.max(0, Math.min(n - 1, sel + move)); render(); }
  else if (e.key === 'Enter' && document.activeElement === document.body) { e.preventDefault(); navItems()[sel]?.click(); }
});

// ---------- project info drawer ----------
const infoDlg = $('info');
infoDlg.addEventListener('click', (e) => { if (e.target === infoDlg) infoDlg.close(); });

function kv(rows) {
  const dl = el('dl', 'kv');
  rows.filter(([, v]) => v != null && v !== '').forEach(([k, v, mono]) => {
    dl.append(el('dt', null, k), el('dd', mono ? 'mono' : null, String(v)));
  });
  return dl;
}
const fmtDate = (t) => (t ? new Date(t).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : null);

const TITLES = { time: 'Time spent', git: 'Git', project: 'Project', convo: 'This conversation', session: 'Session' };
let infoToken = 0;

// Opens instantly; each section fills in as its data arrives (git and big transcripts are slower).
function openInfo(id) {
  const s = state.sessions.find((x) => x.id === id);
  const token = ++infoToken;
  const inner = el('div', 'dr-in dr');
  const head = el('div', 'dr-head');
  const t = el('div', 't');
  t.append(el('h2', null, s?.name || 'Session'), el('div', 'p', s?.cwd || ''));
  const close = el('button', 'ghost icon'); close.innerHTML = SVG_X; close.title = 'Close';
  close.onclick = () => infoDlg.close();
  if (s) head.append(buddyEl(s, 34));
  head.append(t, close);
  inner.append(head);

  const sec = {};
  Object.keys(TITLES).forEach((k) => {
    sec[k] = el('section');
    sec[k].append(el('h3', null, TITLES[k]), el('div', 'skel'));
    inner.append(sec[k]);
  });
  infoDlg.replaceChildren(inner);
  if (!infoDlg.open) infoDlg.showModal();

  const fill = (k, ...nodes) => {
    if (token !== infoToken) return; // drawer was reopened for another session
    sec[k].replaceChildren(el('h3', null, TITLES[k]), ...nodes.filter(Boolean));
  };
  const fail = (k) => (e) => fill(k, el('p', 'note', `Could not load: ${e.message}`));
  const get = (part) => api('GET', `/api/sessions/${id}/info?part=${part}`);

  const metaP = get('meta');

  metaP.then((d) => {
    const p = d.project;
    const kids = [];
    const chips = el('div', 'chips');
    p.kinds.forEach((k) => chips.append(el('span', 'pill', k)));
    if (p.claudeMd) chips.append(el('span', 'pill ok', 'CLAUDE.md'));
    if (chips.children.length) kids.push(chips);
    kids.push(kv([['Name', p.name], ['README', p.readme], ['Scripts', p.scripts.join(', '), true]]));
    fill('project', ...kids);
    const ss = d.session;
    fill('session', kv([
      ['Model', [ss.model, ss.effort].filter(Boolean).join(' · ')],
      ['Cost so far', ss.cost == null ? null : `$${ss.cost.toFixed(2)}`],
      ['Claude Code', ss.version],
      ['Started', fmtDate(ss.startedAt)],
      ['Conversation id', ss.sessionId, true],
    ]));
  }).catch((e) => { fail('project')(e); fail('session')(e); });

  get('git').then(({ git: g }) => {
    if (!g) { fill('git', el('p', 'note', 'This folder is not a git repository.')); return; }
    const chips = el('div', 'chips');
    chips.append(el('span', 'pill', g.branch || 'detached'));
    if (g.ahead) chips.append(el('span', 'pill', `↑${g.ahead} ahead`));
    if (g.behind) chips.append(el('span', 'pill warn', `↓${g.behind} behind`));
    chips.append(el('span', g.changed || g.untracked ? 'pill warn' : 'pill ok',
      g.changed || g.untracked ? `${g.changed} changed · ${g.untracked} untracked` : 'clean'));
    const rows = el('ul', 'commits');
    g.recent.forEach((c) => {
      const li = el('li');
      li.append(el('span', 'h', c.hash), el('span', 's', c.subject), el('span', 'w', c.when));
      li.title = `${c.author} · ${c.subject}`;
      rows.append(li);
    });
    fill('git', chips, kv([['Remote', g.remote, true], ['Upstream', g.upstream, true], ['Commits', g.commits]]),
      g.recent.length ? el('div', 'note', 'Recent commits') : null, g.recent.length ? rows : null);
  }).catch(fail('git'));

  get('time').then(({ time: tm }) => {
    const tiles = el('div', 'tiles');
    [['This conversation', tm.conversationMs], ['Today', tm.todayMs], ['Whole project', tm.projectMs]].forEach(([label, ms]) => {
      const tile = el('div', 'tile'); tile.append(el('b', null, dur(ms)), el('span', null, label)); tiles.append(tile);
    });
    const since = tm.firstAt ? ` since ${fmtDate(tm.firstAt)}` : '';
    fill('time', tiles, el('p', 'note',
      `Active time only: gaps longer than ${tm.idleMinutes} min are not counted. ` +
      `Project = ${tm.conversations} conversation${tm.conversations === 1 ? '' : 's'} in this folder${since}` +
      `${tm.projectTodayMs ? `, ${dur(tm.projectTodayMs)} today` : ''}.`));
  }).catch(fail('time'));

  Promise.all([get('convo'), metaP]).then(([{ convo: c }, meta]) => {
    if (!c) { fill('convo', el('p', 'note', 'No conversation yet.')); return; }
    const max = c.tools[0]?.[1] || 1;
    const bars = el('div', 'toolbars');
    c.tools.forEach(([name, n]) => {
      const row = el('div', 'tb');
      const b = el('div', 'bar'); const i = el('i'); i.style.width = `${(n / max) * 100}%`; b.append(i);
      row.append(el('span', null, name), b, el('em', null, String(n)));
      bars.append(row);
    });
    const root = `${meta.root}/`;
    const files = el('ul', 'files');
    c.files.forEach(([f, n]) => {
      const li = el('li'); const span = el('span', 'f', `\u200E${f.startsWith(root) ? f.slice(root.length) : f}`);
      span.title = f; li.append(span, el('span', 'n', `×${n}`)); files.append(li);
    });
    fill('convo', kv([
      ['Messages', `${c.userMessages} from you · ${c.assistantMessages} from Claude`],
      ['Tool calls', c.toolCalls],
      ['Context', c.tokens == null ? null : `~${fmtTokens(c.tokens)} tokens`],
    ]), c.tools.length ? bars : null, c.files.length ? el('div', 'note', 'Most-edited files') : null, c.files.length ? files : null);
  }).catch(fail('convo'));
}
$('sInfo').innerHTML = SVG_I;
$('sInfo').onclick = () => openId && openInfo(openId);

// ---------- decoration ----------
$('logo').innerHTML = logoSVG(32);
// The bottom strip (#parade) is built and moved in features.js: its buddies bounce off the mouse.
$('emptyArt').append(runRow([FROST, '#ff9ad5', '#6ee7a0', '#a78bfa']));

refresh();
setInterval(refresh, 1500);

// ---------- folder picker (New session) ----------
const picker = { path: null, hidden: false, token: 0 };
function closePicker() { $('picker').classList.add('hidden'); }
async function pickerGo(p) {
  const box = $('picker'), token = ++picker.token;
  try {
    const j = await api('GET', `/api/fs?path=${encodeURIComponent(p || '')}&hidden=${picker.hidden ? 1 : 0}`);
    if (token !== picker.token) return;
    picker.path = j.path;
    const head = el('div', 'pk-head');
    const up = el('button', 'ghost', '↑ Up'); up.type = 'button'; up.disabled = !j.parent; up.onclick = () => pickerGo(j.parent);
    const home = el('button', 'ghost', 'Home'); home.type = 'button'; home.onclick = () => pickerGo(j.home);
    const crumb = el('div', 'pk-path', shortPath(j.path)); crumb.title = j.path;
    if (j.git) crumb.append(el('em', null, 'git'));
    const mk = el('button', 'ghost pk-new'); mk.type = 'button'; mk.id = 'pkNew'; mk.title = 'New folder'; mk.setAttribute('aria-label', 'New folder');
    mk.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2l2 2.3h8.8A1.5 1.5 0 0 1 21 9.8v8.7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/><path d="M12 11.2v5M9.5 13.7h5"/></svg>';
    head.append(up, home, crumb, mk);
    const list = el('div', 'pk-list');
    // a new folder: a name field at the top of the list; Enter makes it and opens it
    const form = el('div', 'pk-form hidden');
    const nm = el('input'); nm.id = 'pkName'; nm.maxLength = 200; nm.placeholder = 'New folder name'; nm.setAttribute('aria-label', 'New folder name');
    const ok = el('button', 'solid', 'Create'); ok.type = 'button'; ok.id = 'pkCreate';
    const no = el('button', 'ghost', 'Cancel'); no.type = 'button';
    const pkErr = el('div', 'pk-err hidden'); pkErr.id = 'pkErr';
    const hideForm = () => { form.classList.add('hidden'); pkErr.classList.add('hidden'); nm.value = ''; };
    const create = async () => {
      if (!nm.value.trim()) { pkErr.textContent = 'Give the folder a name.'; pkErr.classList.remove('hidden'); nm.focus(); return; }
      ok.disabled = true;
      try { const r = await api('POST', '/api/fs/folder', { path: j.path, name: nm.value }); pickerGo(r.path); }
      catch (e) { pkErr.textContent = e.message; pkErr.classList.remove('hidden'); nm.focus(); }
      finally { ok.disabled = false; }
    };
    ok.onclick = create; no.onclick = hideForm;
    nm.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); create(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hideForm(); } };
    form.append(nm, ok, no);
    mk.onclick = () => { form.classList.remove('hidden'); nm.focus(); };
    if (!j.dirs.length) list.append(el('div', 'pk-empty', 'No subfolders'));
    j.dirs.forEach((d) => {
      const b = el('button', 'pk-row', d); b.type = 'button';
      b.onclick = () => pickerGo(`${j.path.replace(/\/$/, '')}/${d}`);
      list.append(b);
    });
    if (j.truncated) list.append(el('div', 'pk-empty', 'Showing the first 600 folders'));
    const foot = el('div', 'pk-foot');
    const hid = el('label', 'pk-hid'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = picker.hidden;
    cb.onchange = () => { picker.hidden = cb.checked; pickerGo(j.path); };
    hid.append(cb, ' Show hidden');
    const use = el('button', 'solid', 'Use this folder'); use.type = 'button';
    use.onclick = () => {
      $('fCwd').value = j.path;
      if (!$('fName').value.trim()) $('fName').value = j.path.split('/').filter(Boolean).pop() || 'session';
      closePicker();
    };
    foot.append(hid, use);
    box.replaceChildren(head, form, pkErr, list, foot);
    box.classList.remove('hidden');
    $('fErr').textContent = '';
  } catch (e) { $('fErr').textContent = e.message; }
}
$('fBrowse').onclick = () => (!$('picker').classList.contains('hidden') ? closePicker() : pickerGo($('fCwd').value.trim() || ''));
