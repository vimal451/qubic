// Extra features, loaded after app.js (shares its globals: $, el, api, state, openId, tab, ...).

// ---------- toast ----------
let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  // A popover sits in the top layer, so the message also shows over an open dialog such as Lab.
  // Showing it again moves it above a dialog opened since.
  if (t.matches(':popover-open')) t.hidePopover();
  t.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (t.matches(':popover-open')) t.hidePopover(); }, 2200);
}

// ---------- syntax highlighting (small, dependency-free) ----------
const HL_KW = {
  clike: 'abstract|as|async|await|break|case|catch|class|const|continue|default|defer|do|else|enum|export|extends|false|final|finally|fn|for|from|fun|func|function|go|if|impl|implements|import|in|instanceof|interface|let|match|mod|mut|new|nil|null|of|override|package|private|protected|pub|public|range|return|self|static|struct|super|switch|this|throw|throws|trait|true|try|type|typeof|undefined|use|val|var|void|when|while|with|yield|int|long|string|boolean|bool|double|float|char|byte|object',
  hash: 'and|as|assert|async|await|break|case|class|continue|def|del|do|done|elif|else|esac|except|export|false|fi|finally|for|from|function|global|if|import|in|is|lambda|local|None|nonlocal|not|null|or|pass|raise|return|source|then|True|try|while|with|yield|true|echo',
  sql: 'select|from|where|and|or|not|insert|into|values|update|set|delete|create|table|alter|drop|index|join|left|right|inner|outer|on|group|by|order|having|limit|offset|as|distinct|union|null|is|in|like|between|exists|case|when|then|else|end|primary|key|foreign|references|default|constraint|unique|view|with',
  json: 'true|false|null',
};
const HL_LANG = {
  clike: 'js javascript ts typescript jsx tsx mjs cjs java kotlin kt go rust rs c cpp cc h hpp cs csharp swift php scala groovy gradle dart'.split(' '),
  hash: 'py python sh bash zsh shell console yaml yml toml ruby rb dockerfile makefile make properties ini conf env r perl'.split(' '),
  sql: ['sql', 'postgresql', 'mysql'],
  json: ['json', 'jsonc', 'json5'],
  xml: 'xml html svg vue xhtml'.split(' '),
  diff: ['diff', 'patch'],
};
const hlRegexCache = {};
function hlFamily(lang) { return Object.keys(HL_LANG).find((k) => HL_LANG[k].includes(lang)) || null; }
function hlRegex(fam) {
  if (hlRegexCache[fam]) return hlRegexCache[fam];
  const q = '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'';
  let src, flags = 'g';
  if (fam === 'clike') src = `(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)|(${q}|\`[^\`]*\`)|\\b(\\d[\\d._]*)\\b|\\b(${HL_KW.clike})\\b`;
  else if (fam === 'hash') src = `(#[^\\n]*)|(${q})|\\b(\\d[\\d._]*)\\b|\\b(${HL_KW.hash})\\b`;
  else if (fam === 'sql') { src = `(--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)|('(?:''|[^'])*'|"[^"]*")|\\b(\\d[\\d._]*)\\b|\\b(${HL_KW.sql})\\b`; flags = 'gi'; }
  else if (fam === 'json') src = `()(${q})|\\b(-?\\d[\\d.eE+-]*)\\b|\\b(${HL_KW.json})\\b`;
  else if (fam === 'xml') src = `(<!--[\\s\\S]*?-->)|(${q})|()()(<\\/?[A-Za-z][\\w:.-]*)|(\\/?>)`;
  hlRegexCache[fam] = new RegExp(src, flags);
  return hlRegexCache[fam];
}
const span = (cls, text) => el('span', cls, text);

function highlight(code, lang) {
  const frag = document.createDocumentFragment();
  const fam = hlFamily(lang || '');
  if (!fam) { frag.append(code); return frag; }
  if (fam === 'diff') {
    const lines = code.split('\n');
    lines.forEach((l, i) => {
      const cls = /^(\+\+\+|---)/.test(l) ? 't-p' : l[0] === '+' ? 't-add' : l[0] === '-' ? 't-del' : l.startsWith('@@') ? 't-hunk' : '';
      frag.append(cls ? span(cls, l) : l, i < lines.length - 1 ? '\n' : '');
    });
    return frag;
  }
  const re = new RegExp(hlRegex(fam).source, hlRegex(fam).flags);
  let last = 0, m;
  while ((m = re.exec(code))) {
    if (m[0] === '') { re.lastIndex++; continue; }
    if (m.index > last) frag.append(code.slice(last, m.index));
    let cls;
    if (fam === 'xml') cls = m[1] ? 't-c' : m[2] ? 't-s' : m[5] ? 't-tag' : 't-p';
    else if (m[1]) cls = 't-c';
    else if (m[2]) cls = fam === 'json' && /^\s*:/.test(code.slice(re.lastIndex, re.lastIndex + 8)) ? 't-prop' : 't-s';
    else cls = m[3] ? 't-n' : 't-k';
    frag.append(span(cls, m[0]));
    last = re.lastIndex;
  }
  if (last < code.length) frag.append(code.slice(last));
  return frag;
}

// ---------- settings dialog ----------
$('settingsBtn').innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M12.99 5.93 L13.32 7.07 L14.96 7.29 L14.96 8.71 L13.32 8.93 L12.99 10.07 L12.42 11.11 L13.43 12.42 L12.42 13.43 L11.11 12.42 L10.07 12.99 L8.93 13.32 L8.71 14.96 L7.29 14.96 L7.07 13.32 L5.93 12.99 L4.89 12.42 L3.58 13.43 L2.57 12.42 L3.58 11.11 L3.01 10.07 L2.68 8.93 L1.04 8.71 L1.04 7.29 L2.68 7.07 L3.01 5.93 L3.58 4.89 L2.57 3.58 L3.58 2.57 L4.89 3.58 L5.93 3.01 L7.07 2.68 L7.29 1.04 L8.71 1.04 L8.93 2.68 L10.07 3.01 L11.11 3.58 L12.42 2.57 L13.43 3.58 L12.42 4.89Z"/><circle cx="8" cy="8" r="2.1"/></svg>';
$('attachBtn').innerHTML = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 7.5l-5.2 5.2a3 3 0 0 1-4.2-4.2l5.4-5.4a2 2 0 0 1 2.8 2.8L6.9 11.3a1 1 0 0 1-1.4-1.4L10 5.4"/></svg>';

function segControl(options, current, onPick) {
  const seg = el('div', 'seg');
  options.forEach(([val, label]) => {
    const b = el('button', current === val ? 'on' : '', label); b.type = 'button';
    b.onclick = () => { seg.querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(val); };
    seg.append(b);
  });
  return seg;
}
function settingRow(title, hint, control) {
  const r = el('div', 'srow2');
  // a name for screen readers: the row's title
  for (const c of [control, ...control.querySelectorAll('select, [role=switch]')]) if (c.matches?.('select, [role=switch]') && !c.getAttribute('aria-label')) c.setAttribute('aria-label', title);
  const t = el('div', 'stext'); t.append(el('b', null, title), el('span', null, hint));
  r.append(t, control);
  return r;
}
function toggle(on, onChange) {
  const b = el('button', `switch${on ? ' on' : ''}`); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(on));
  b.append(el('i'));
  b.onclick = async () => {
    const next = !b.classList.contains('on');
    const ok = await onChange(next);
    const state2 = ok === false ? !next : next;
    b.classList.toggle('on', state2); b.setAttribute('aria-checked', String(state2));
  };
  return b;
}
function soundPicker(kind, key) {
  const w = el('div', 'row-end');
  const sel = el('select', 'snd');
  const cur = Object.keys(SOUNDS[kind]).includes(prefs.get(key)) ? prefs.get(key) : Object.keys(SOUNDS[kind])[0];
  Object.entries(SOUNDS[kind]).forEach(([id, v]) => { const o = el('option', null, v.label); o.value = id; o.selected = id === cur; sel.append(o); });
  sel.onchange = () => { prefs.set(key, sel.value); playChime(kind); };
  const test = el('button', 'ghost', 'Test'); test.type = 'button'; test.onclick = () => playChime(kind);
  w.append(sel, test);
  return w;
}
// A button that records the next key combination you press. Esc cancels. The combination is checked for
// clashes with Qubic's own shortcuts; while Settings is open, pressing the saved one confirms it reaches Qubic.
function shortcutPicker() {
  const w = el('div', 'keyrow');
  const btn = el('button', 'keybtn'); btn.type = 'button';
  const note = el('div', 'keynote');
  const reset = el('button', 'gn-link', 'Reset'); reset.type = 'button';
  const show = () => { btn.textContent = combo.label(prefs.get('prevKey')); reset.style.display = prefs.get('prevKey') === 'Alt+Digit0' ? 'none' : ''; };
  let capturing = false;
  const stop = () => { capturing = false; btn.classList.remove('rec'); document.removeEventListener('keydown', onKey, true); show(); };
  function onKey(e) {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (e.key === 'Escape') { note.textContent = ''; return stop(); }
    if (combo.isModifier(e)) return; // wait for the real key
    const c = combo.fromEvent(e), why = combo.problem(c);
    if (why) { note.textContent = why; note.className = 'keynote bad'; return; }
    prefs.set('prevKey', c);
    note.textContent = `Saved. Press ${combo.label(c)} now to check it works on your keyboard.`; note.className = 'keynote';
    stop();
  }
  btn.onclick = () => {
    if (capturing) return stop();
    capturing = true; btn.classList.add('rec'); btn.textContent = 'Press the keys… (Esc to cancel)'; note.textContent = '';
    document.addEventListener('keydown', onKey, true);
  };
  reset.onclick = () => { prefs.set('prevKey', 'Alt+Digit0'); note.textContent = `Back to ${combo.label('Alt+Digit0')}.`; note.className = 'keynote'; show(); };
  // Test: with Settings open, pressing the saved combination only confirms it, instead of switching chats.
  const test = (e) => {
    if (capturing || !$('settings').open || !combo.matches(e, prefs.get('prevKey'))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    note.textContent = `✓ ${combo.label(prefs.get('prevKey'))} reaches Qubic. It will flip to your previous chat.`; note.className = 'keynote ok';
  };
  document.addEventListener('keydown', test, true);
  $('settings').addEventListener('close', () => { stop(); document.removeEventListener('keydown', test, true); }, { once: true });
  show();
  const row = el('div', 'keyctl'); row.append(btn, reset);
  w.append(row, note);
  return w;
}
function settingSection(title, hint, ...rows) {
  const sec = el('section', 'sset');
  const h = el('div', 'sset-h'); h.append(el('h3', null, title));
  if (hint) h.append(el('span', null, hint));
  const card = el('div', 'scard'); card.append(...rows);
  sec.append(h, card);
  return sec;
}
function openSettings() {
  const d = $('settings');
  const notifSupported = 'Notification' in window;
  const notifNote = !notifSupported ? 'Not supported by this browser'
    : Notification.permission === 'denied' ? 'Blocked: allow notifications for this site in the browser settings'
      : 'Also alert when Qubic is in the background';
  const head = el('div', 'shead2');
  const x = el('button', 'sclose', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = () => d.close();
  head.append(el('h2', null, 'Settings'), x);
  const body = el('div', 'sbody');
  body.append(
    settingSection('Appearance', null,
      settingRow('Theme', 'Dark, light, or follow your system', segControl([['dark', 'Dark'], ['light', 'Light'], ['system', 'System']], prefs.get('theme'), (v) => prefs.set('theme', v))),
      settingRow('Animations', 'Characters, zoom and motion effects (reloads the page)', segControl([['on', 'On'], ['off', 'Off']], prefs.animOn() ? 'on' : 'off', (v) => { prefs.set('anim', v === 'on'); setTimeout(() => location.reload(), 120); })),
      settingRow('While Claude works', 'A ring around the message box, or a line above it with fixed or random words', segControl([['ring', 'Ring'], ['text', 'Text line'], ['words', 'Random wording']], prefs.get('workStyle'), (v) => { prefs.set('workStyle', v); render(); })),
    ),
    settingSection('Sessions', null,
      settingRow('Default view', 'Where a session opens the first time. After that it reopens where you left it', segControl([['chat', 'Chat'], ['term', 'Terminal']], prefs.get('defaultView'), (v) => { prefs.set('defaultView', v); })),
      settingRow('Previous chat shortcut', 'Flip between this chat and the one before it. Press it again to come back', shortcutPicker()),
      settingRow('Select to copy', 'In the chat, text you select with the mouse is copied at once, as in a terminal', toggle(!!prefs.get('selectCopy'), (on) => { prefs.set('selectCopy', on); return true; })),
      settingRow('Lab reminders', 'Now and then, ask whether you would like to change something in Qubic', segControl([['sometimes', 'Sometimes'], ['off', 'Off']], prefs.get('labNudge'), (v) => prefs.set('labNudge', v))),
      settingRow('Show task progress', 'On cards, tabs and the chat header, show how many of Claude\'s own tasks are done instead of the context window. Chats with no task list keep showing context', toggle(!!prefs.get('taskProgress'), (on) => { prefs.set('taskProgress', on); lastKey = ''; render(); if (typeof openId !== 'undefined' && openId && typeof renderStage === 'function') renderStage(); })),
      settingRow('Compact button on cards', 'On every card, or only above 70% context', segControl([['always', 'Always'], ['over70', 'Above 70%']], prefs.get('compactCards'), (v) => { prefs.set('compactCards', v); lastKey = ''; render(); })),
    ),
    settingSection('Alerts', 'When a session finishes or needs you',
      settingRow('Highlight the session', 'Mark its card and tab, and show a pop-up with an Open button', toggle(prefs.get('alerts'), (on) => { prefs.set('alerts', on); if (!on) { unseen.clear(); [...alertEls.keys()].forEach(dismissAlert); } lastKey = ''; render(); return true; })),
      settingRow('Desktop notifications', notifNote, toggle(prefs.get('notify') && notifSupported && Notification.permission === 'granted', async (on) => {
        if (!on) { prefs.set('notify', false); return true; }
        if (!notifSupported) return false;
        const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (perm !== 'granted') { toast('Notifications are blocked for this site'); return false; }
        prefs.set('notify', true); notify('Qubic', 'Notifications are on.', null); return true;
      })),
      settingRow('Sound', 'Play a sound for these alerts', toggle(prefs.get('sound'), (on) => { prefs.set('sound', on); if (on) playChime('done'); return true; })),
      settingRow('Work finished', 'Soft and rising', soundPicker('done', 'soundDone')),
      settingRow('Action required', 'Sharper and repeating, so you can tell it apart', soundPicker('needs', 'soundNeeds')),
    ),
    settingSection('Experimental', 'New features to try. They may change, and can be turned off again',
      settingRow('Teams', 'Groups whose sessions each have a role (product manager, developer, QA…) and hand work to each other. Adds Team to New, and Make it a team to a group', toggle(!!state.experiments?.teams, async (on) => {
        try { await api('PUT', '/api/experiments', { teams: on }); await refresh(); toast(on ? 'Teams is on: New → Team, or ⋯ → Make it a team on a group.' : 'Teams is off. Existing teams stay as groups; their hand-offs stop.'); return true; } catch (e) { toast(e.message); return false; }
      })),
    ),
    settingSection('AI accounts', 'Run chats on more than one Claude login, or on Gemini (early access)',
      settingRow('Accounts', 'Add a login, see who is signed in, rename or remove one. Once you have a second account, an account menu appears in the top bar and on each card', (() => { const b = el('button', 'ghost', 'Manage…'); b.type = 'button'; b.onclick = () => { d.close(); if (typeof openAccountsManager === 'function') openAccountsManager(); }; return b; })()),
    ),
    settingSection('Voice', null,
      settingRow('Hold Space to talk', 'In the chat, hold Space to dictate and release to stop; a quick tap types a space', toggle(prefs.get('pttSpace'), (on) => { prefs.set('pttSpace', on); return true; })),
      settingRow('Send when I stop talking', 'After dictating, send the message automatically', toggle(prefs.get('voiceSend'), (on) => { prefs.set('voiceSend', on); return true; })),
      settingRow('Read replies aloud', 'Claude\'s new replies are spoken (code blocks are skipped)', toggle(prefs.get('speak'), (on) => { prefs.set('speak', on); if (!on) speechSynthesis?.cancel(); return true; })),
    ),
  );
  const menu = el('menu'); const close = el('button', 'solid', 'Done'); close.type = 'button'; close.onclick = () => d.close();
  menu.append(close);
  d.replaceChildren(head, body, menu);
  d.classList.add('settings');
  d.showModal();
  body.scrollTop = 0;
}
$('settingsBtn').onclick = openSettings;
$('settings').addEventListener('click', (e) => { if (e.target === $('settings')) $('settings').close(); });

// ---------- notifications, sound and title badge ----------
let audioCtx = null;
// Sound presets: [frequency Hz, start s, length s]. "done" sounds are soft and rising;
// "needs" sounds are sharper and repeat, so you can tell them apart without looking.
const SOUNDS = {
  done: {
    chime: { label: 'Chime (rising)', type: 'triangle', gain: 0.16, notes: [[523, 0, .22], [784, .13, .3]] },
    bell: { label: 'Soft bell', type: 'sine', gain: 0.2, notes: [[880, 0, .9], [1760, 0, .5]] },
    arpeggio: { label: 'Success arpeggio', type: 'sine', gain: 0.15, notes: [[523, 0, .2], [659, .09, .2], [784, .18, .2], [1047, .27, .4]] },
    clink: { label: 'Ice clink', type: 'sine', gain: 0.14, notes: [[2093, 0, .09], [2637, .07, .2], [3136, .19, .28]] },
  },
  needs: {
    alert: { label: 'Alert (urgent)', type: 'square', gain: 0.09, notes: [[740, 0, .12], [740, .17, .12], [988, .34, .2], [740, .7, .12], [740, .87, .12], [988, 1.04, .2]] },
    siren: { label: 'Two-tone siren', type: 'sawtooth', gain: 0.07, notes: [[660, 0, .22], [880, .24, .22], [660, .56, .22], [880, .8, .22]] },
    knock: { label: 'Triple knock', type: 'triangle', gain: 0.3, notes: [[150, 0, .12], [150, .2, .12], [150, .4, .12], [150, .85, .12], [150, 1.05, .12], [150, 1.25, .12]] },
    melt: { label: 'Melting drips', type: 'triangle', gain: 0.22, notes: [[1175, 0, .1], [880, .12, .1], [659, .24, .16], [1175, .62, .1], [880, .74, .1], [659, .86, .16]] },
  },
};
const soundFor = (kind) => {
  const group = SOUNDS[kind === 'needs' ? 'needs' : 'done'];
  return group[prefs.get(kind === 'needs' ? 'soundNeeds' : 'soundDone')] || Object.values(group)[0];
};
function playChime(kind) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const snd = soundFor(kind);
    snd.notes.forEach(([f, at, len]) => {
      const t0 = audioCtx.currentTime + at;
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = snd.type; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(snd.gain, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0); o.stop(t0 + len + 0.03);
    });
  } catch { /* audio unavailable */ }
}
function notify(title, body, id) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !prefs.get('notify')) return;
  try {
    const n = new Notification(title, { body, tag: id || 'qubic', icon: '/favicon.svg', silent: true });
    n.onclick = () => { window.focus(); if (id) openSession(id); n.close(); };
  } catch { /* ignore */ }
}

// ---------- "which session?": unseen markers and in-app pop-ups ----------
const unseen = new Map();   // session id -> { at }: finished while you were away, not looked at yet
const unseenDone = (id) => unseen.has(id);
function clearUnseen(id, rerender = true) {
  const had = unseen.delete(id);
  dismissAlert(id);
  if (had && rerender) { lastKey = ''; render(); }
}
const alertEls = new Map(); // session id -> element
function alertHost() {
  let h = $('alerts');
  if (!h) { h = el('div', 'alerts'); h.id = 'alerts'; h.setAttribute('aria-live', 'polite'); document.body.append(h); }
  return h;
}
function dismissAlert(id) {
  const a = alertEls.get(id);
  if (!a) return;
  clearTimeout(a._t); a.remove(); alertEls.delete(id);
}
function showAlert(s, kind) {
  dismissAlert(s.id);
  const host = alertHost();
  const a = el('div', `alert-toast ${kind}`);
  const msg = el('div', 'at-msg');
  msg.append(el('b', null, s.name), el('span', null, kind === 'needs' ? 'needs you' : 'finished'));
  const open = el('button', 'solid', 'Open'); open.type = 'button';
  open.onclick = () => { dismissAlert(s.id); openSession(s.id); };
  const x = el('button', 'at-x', '×'); x.type = 'button'; x.title = 'Dismiss'; x.setAttribute('aria-label', 'Dismiss');
  x.onclick = () => dismissAlert(s.id);
  a.append(buddyEl(s, 22), msg, open, x);
  const ttl = kind === 'needs' ? 20000 : 10000;
  const arm = () => { clearTimeout(a._t); a._t = setTimeout(() => dismissAlert(s.id), ttl); };
  a.onmouseenter = () => clearTimeout(a._t); a.onmouseleave = arm; arm();
  host.prepend(a); alertEls.set(s.id, a);
  [...host.children].slice(4).forEach((old) => { for (const [id, e] of alertEls) if (e === old) dismissAlert(id); }); // at most 4 at once
}

const lastStatus = new Map();
const workStart = new Map();
const doneTimers = new Map();
const needTimers = new Map();
let seeded = false;

function alertFor(s, kind) {
  const watching = document.hasFocus() && !document.hidden && openId === s.id;
  if (watching) return;
  if (prefs.get('alerts')) {
    if (kind === 'done') { unseen.set(s.id, { at: Date.now() }); lastKey = ''; render(); } // keeps showing until you look
    showAlert(s, kind);
  }
  if (prefs.get('sound')) playChime(kind);
  if (!document.hasFocus() || document.hidden) {
    if (kind === 'needs') {
      const first = (s.prompt || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join(' ').slice(0, 140);
      notify(`${s.name} needs you`, first || 'Claude is waiting for your answer.', s.id);
    } else notify(`${s.name} finished`, 'Claude is done and waiting for your next message.', s.id);
  }
}

function onStateChange(_prev, next) {
  syncPending(next);
  const waiting = next.sessions.filter((s) => s.status === 'waiting').length;
  const copy = next.instance && !next.instance.isDefault ? ` · ${next.instance.name}` : '';
  document.title = `${waiting ? `(${waiting}) ` : ''}Qubic${copy}`;
  const ids = new Set(next.sessions.map((s) => s.id));
  for (const s of next.sessions) {
    const was = lastStatus.get(s.id);
    lastStatus.set(s.id, s.status);
    if (s.status === 'working') { unseen.delete(s.id); dismissAlert(s.id); } // a new turn started: the old "finished" mark is stale
    if (s.status === 'working' && !workStart.has(s.id)) workStart.set(s.id, Date.now());
    if (!seeded || was === undefined) continue;
    if (s.status === 'working') { clearTimeout(doneTimers.get(s.id)); doneTimers.delete(s.id); }
    if (s.status === 'waiting' && was !== 'waiting') {
      clearTimeout(doneTimers.get(s.id));
      // Only alert if it is still waiting a moment later: a screen redraw can look like a question for one poll.
      clearTimeout(needTimers.get(s.id));
      needTimers.set(s.id, setTimeout(() => {
        needTimers.delete(s.id);
        const cur = state.sessions.find((x) => x.id === s.id);
        if (cur && cur.status === 'waiting') alertFor(cur, 'needs');
      }, 2200));
    }
    if (s.status !== 'waiting' && needTimers.has(s.id)) { clearTimeout(needTimers.get(s.id)); needTimers.delete(s.id); }
    if (was === 'working' && s.status !== 'working' && s.status !== 'waiting' && !doneTimers.has(s.id)) {
      const ranFor = Date.now() - (workStart.get(s.id) || Date.now());
      // wait a few seconds so a brief pause between tool calls doesn't count as "finished"
      if (ranFor > 8000) {
        doneTimers.set(s.id, setTimeout(() => {
          doneTimers.delete(s.id);
          const cur = state.sessions.find((x) => x.id === s.id);
          if (cur && cur.status !== 'working' && cur.status !== 'waiting') alertFor(cur, 'done');
        }, 6000));
      }
    }
    if (s.status !== 'working') workStart.delete(s.id);
  }
  for (const id of [...lastStatus.keys()]) if (!ids.has(id)) { lastStatus.delete(id); workStart.delete(id); unseen.delete(id); dismissAlert(id); }
  seeded = true;
}

// ---------- Changes (git diff) tab ----------
const diffState = { id: null, files: [], sel: null, timer: 0, token: 0 };
const STATUS_LABEL = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', U: 'conflict', T: 'type changed' };

function diffTabLabel(n) { $('tabDiff').textContent = n ? `Changes · ${n}` : 'Changes'; }

async function loadDiff(openFirst = false) {
  const id = openId;
  if (!id) return;
  if (diffState.id !== id) Object.assign(diffState, { id, files: [], sel: null });
  const token = ++diffState.token;
  try {
    const j = await api('GET', `/api/sessions/${id}/diff`);
    if (token !== diffState.token || id !== openId) return;
    diffState.files = j.files || [];
    diffTabLabel(diffState.files.length);
    if (!j.repo) { renderDiffEmpty('This folder is not a git repository.'); return; }
    if (!diffState.files.some((f) => f.path === diffState.sel)) diffState.sel = null;
    if (!diffState.sel && diffState.files.length) diffState.sel = diffState.files[0].path;
    renderDiffList();
    if (!diffState.files.length) { renderDiffEmpty('No changes. The working tree matches the last commit.'); return; }
    if (tab === 'diff') showDiff(diffState.sel, openFirst);
  } catch (e) { renderDiffEmpty(e.message); }
}
function renderDiffEmpty(msg) {
  $('diffList').replaceChildren();
  $('diffView').replaceChildren(el('div', 'diff-empty', msg));
}
function renderDiffList() {
  const list = $('diffList');
  const total = diffState.files.reduce((a, f) => [a[0] + f.add, a[1] + f.del], [0, 0]);
  const head = el('div', 'dl-head');
  head.append(el('span', null, `${diffState.files.length} changed file${diffState.files.length === 1 ? '' : 's'}`));
  const sum = el('span', 'dl-sum'); sum.append(el('b', 'add', `+${total[0]}`), el('b', 'del', `−${total[1]}`));
  head.append(sum);
  const rows = diffState.files.map((f) => {
    const slash = f.path.lastIndexOf('/');
    const b = el('button', `dl-row${f.path === diffState.sel ? ' on' : ''}`);
    b.title = f.path;
    b.append(el('i', `st st-${f.status}`, f.status), el('span', 'nm', f.path.slice(slash + 1)),
      el('span', 'dir', slash > 0 ? `\u200E${f.path.slice(0, slash)}` : ''));
    const st = el('span', 'cnt');
    if (f.binary) st.append(el('em', null, 'bin')); else st.append(el('b', 'add', `+${f.add}`), el('b', 'del', `−${f.del}`));
    b.append(st);
    b.onclick = () => { diffState.sel = f.path; renderDiffList(); showDiff(f.path, true); };
    return b;
  });
  list.replaceChildren(head, ...rows);
}
async function showDiff(file, force) {
  const view = $('diffView');
  if (!file) return;
  const id = openId;
  if (!force && view.dataset.file === file && view.dataset.sess === id) { /* keep scroll, but refresh content */ }
  const token = ++diffState.token;
  try {
    const j = await api('GET', `/api/sessions/${id}/diff?file=${encodeURIComponent(file)}`);
    if (token !== diffState.token || id !== openId || tab !== 'diff') return;
    const sig = `${j.diff.length}:${j.diff.slice(0, 80)}:${j.diff.slice(-80)}`;
    if (view.dataset.sig === sig && view.dataset.file === file) return; // unchanged: don't disturb scrolling
    const keep = view.dataset.file === file ? view.scrollTop : 0;
    view.dataset.file = file; view.dataset.sess = id; view.dataset.sig = sig;
    view.replaceChildren(renderDiff(file, j));
    view.scrollTop = keep;
  } catch (e) { view.replaceChildren(el('div', 'diff-empty', e.message)); }
}
function renderDiff(file, j) {
  const wrap = el('div', 'dv');
  const head = el('div', 'dv-head');
  head.append(el('b', null, file), el('span', `badge st-${j.file.status}`, STATUS_LABEL[j.file.status] || 'changed'));
  const cp = el('button', 'ghost', 'Copy path'); cp.type = 'button'; cp.onclick = async () => toast((await copyText(file)) ? 'Path copied' : 'Could not copy');
  head.append(cp);
  wrap.append(head);
  if (j.note || !j.diff) { wrap.append(el('div', 'diff-empty', j.note || 'No textual changes.')); return wrap; }
  const table = el('div', 'dt');
  let o = 0, n = 0;
  const frag = document.createDocumentFragment();
  const lines = j.diff.split('\n');
  let started = false;
  for (const l of lines) {
    if (!started) { // skip the "diff --git / index / ---/+++" preamble
      if (!l.startsWith('@@')) continue;
      started = true;
    }
    let cls = 'ctx', oldN = '', newN = '', text = l;
    if (l.startsWith('@@')) {
      const m = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
      if (m) { o = +m[1]; n = +m[2]; }
      cls = 'hunk'; text = l;
    } else if (l.startsWith('+')) { cls = 'add'; newN = n++; text = l.slice(1); }
    else if (l.startsWith('-')) { cls = 'del'; oldN = o++; text = l.slice(1); }
    else if (l.startsWith('\\')) { cls = 'note'; }
    else { oldN = o++; newN = n++; text = l.slice(1); }
    const row = el('div', `dfr ${cls}`);
    row.append(el('span', 'ln', String(oldN)), el('span', 'ln', String(newN)), el('span', 'tx', text === '' && cls === 'ctx' ? ' ' : text));
    frag.append(row);
  }
  table.append(frag);
  wrap.append(table);
  if (j.truncated) wrap.append(el('div', 'diff-empty', 'Diff truncated (file is large).'));
  return wrap;
}
// keep the list and the tab badge fresh
let diffTick = 0;
setInterval(() => { // every 6 s while looking at Changes, about every 24 s just to keep the tab badge fresh
  diffTick++;
  if (!openId || document.hidden) return;
  if (tab === 'diff' || (diffTick % 4 === 0 && document.hasFocus())) loadDiff(false);
}, 6000);

// ---------- attachments (paste / drop / button) ----------
const attached = []; // { path, name }
function renderAttached() {
  const box = $('attached');
  box.classList.toggle('hidden', !attached.length);
  box.replaceChildren(...attached.map((a, i) => {
    const chip = el('span', 'attach-chip');
    chip.append(`📎 ${a.name}`);
    const x = el('button', 'x', '×'); x.type = 'button'; x.title = 'Remove';
    x.onclick = () => { attached.splice(i, 1); renderAttached(); };
    chip.append(x);
    return chip;
  }));
}
async function uploadFile(file) {
  if (!openId) return;
  const name = file.name && file.name.includes('.') ? file.name : `pasted-${Date.now()}.${(file.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`;
  if (file.size > 15 * 1024 * 1024) { toast(`${name} is larger than 15 MB`); return; }
  toast(`Uploading ${name}…`);
  try {
    const r = await fetch(`/api/sessions/${openId}/upload?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Upload failed (${r.status})`);
    attached.push({ path: j.path, name: j.name });
    renderAttached();
    toast('Attached');
  } catch (e) { toast(e.message); }
}
$('attachBtn').onclick = () => $('attachInput').click();
$('attachInput').onchange = (e) => { [...e.target.files].forEach(uploadFile); e.target.value = ''; };
input.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  files.forEach(uploadFile);
});
const composerEl = $('composer');
['dragenter', 'dragover'].forEach((t) => composerEl.addEventListener(t, (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); composerEl.classList.add('drop'); } }));
['dragleave', 'drop'].forEach((t) => composerEl.addEventListener(t, () => composerEl.classList.remove('drop')));
composerEl.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); [...e.dataTransfer.files].forEach(uploadFile); } });

// Attachments ride along as @path mentions at the end of the message.
composerEl.addEventListener('submit', (e) => {
  if (!attached.length) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const text = input.value.trim();
  if (!text && !attached.length) return;
  const full = [text || 'Please look at the attached file(s).', ...attached.map((a) => `@${a.path}`)].join('\n');
  input.value = ''; autosize();
  attached.length = 0; renderAttached();
  sendMessage(full);
}, true);

// ---------- autocomplete: /commands and @files ----------
const ac = { items: [], sel: 0, kind: null, start: 0, end: 0, timer: 0, token: 0, slash: null, slashFor: null };
function acClose() { ac.items = []; $('ac').classList.add('hidden'); }
function acRender() {
  const box = $('ac');
  if (!ac.items.length) { acClose(); return; }
  box.replaceChildren(...ac.items.map((it, i) => {
    const r = el('div', `ac-row${i === ac.sel ? ' on' : ''}`);
    r.setAttribute('role', 'option');
    r.append(el('span', 'l', it.label));
    if (it.desc) r.append(el('span', 'd', it.desc));
    if (it.kind && it.kind !== 'file') r.append(el('em', null, it.kind));
    r.onmousedown = (e) => { e.preventDefault(); acPick(i); };
    return r;
  }));
  box.classList.remove('hidden');
  box.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
}
function acPick(i) {
  const it = ac.items[i];
  if (!it) return;
  input.setRangeText(it.insert, ac.start, ac.end, 'end');
  acClose(); autosize(); input.focus();
}
function acToken() {
  const pos = input.selectionStart, before = input.value.slice(0, pos);
  const slash = before.match(/^\/([\w:.-]*)$/);
  if (slash) return { kind: 'slash', q: slash[1], start: 0, end: pos };
  const at = before.match(/(?:^|\s)@([^\s@]*)$/);
  if (at) return { kind: 'file', q: at[1], start: pos - at[1].length - 1, end: pos };
  return null;
}
function acUpdate() {
  const t = acToken();
  if (!t || !openId || tab !== 'chat') { acClose(); return; }
  Object.assign(ac, { kind: t.kind, start: t.start, end: t.end });
  clearTimeout(ac.timer);
  const id = openId, token = ++ac.token;
  ac.timer = setTimeout(async () => {
    try {
      const j = await api('GET', `/api/sessions/${id}/complete?kind=${t.kind}&q=${encodeURIComponent(t.q)}`);
      if (token !== ac.token || id !== openId) return;
      ac.items = j.items || []; ac.sel = 0; acRender();
    } catch { acClose(); }
  }, t.kind === 'slash' ? 60 : 120);
}
input.addEventListener('input', acUpdate);
input.addEventListener('click', acUpdate);
input.addEventListener('blur', () => setTimeout(acClose, 120));
input.addEventListener('keydown', (e) => {
  if (!ac.items.length || $('ac').classList.contains('hidden')) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); ac.sel = (ac.sel + 1) % ac.items.length; acRender(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); ac.sel = (ac.sel - 1 + ac.items.length) % ac.items.length; acRender(); }
  else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) { e.preventDefault(); e.stopImmediatePropagation(); acPick(ac.sel); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); acClose(); }
}, true);

// ---------- Ctrl+C interrupts a working session ----------
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c')) return;
  if (!openId || tab === 'term') return; // the terminal handles Ctrl+C itself
  if (String(getSelection()).length) return; // copying selected text
  const ta = document.activeElement;
  if (ta && ta.tagName === 'TEXTAREA' && ta.selectionStart !== ta.selectionEnd) return;
  const cur = currentSession();
  if (!cur || cur.status !== 'working') return;
  e.preventDefault();
  interruptClaude();
}, true);

// ---------- voice: dictation and read-aloud ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const mic = { rec: null, on: false, base: '', final: '', sendAfter: false };
const micBtn = $('micBtn');
const MIC_SVG = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2"/></svg>';
if (SR) { micBtn.classList.remove('hidden'); micBtn.innerHTML = MIC_SVG; }

function micStop() { try { mic.rec?.stop(); } catch { /* already stopped */ } }
function micStart() {
  if (!SR || mic.on || !openId) return;
  speechSynthesis?.cancel(); // don't transcribe Claude's own voice
  const rec = new SR();
  rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || 'en-US';
  mic.base = input.value && !/\s$/.test(input.value) ? `${input.value} ` : input.value;
  mic.final = ''; mic.sendAfter = true;
  rec.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) mic.final += r[0].transcript; else interim += r[0].transcript;
    }
    input.value = mic.base + mic.final + interim; autosize();
  };
  rec.onerror = (ev) => {
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') toast('Microphone is blocked. Allow it for this site in the browser settings.');
    else if (ev.error === 'network') toast('Speech service is unreachable (Chrome sends dictation audio to Google). Check your connection.');
    else if (ev.error === 'audio-capture') toast('No microphone found.');
    else if (ev.error === 'no-speech') mic.sendAfter = false;
  };
  rec.onend = () => {
    mic.on = false; micBtn.classList.remove('on'); input.placeholder = 'Message Claude…';
    const said = mic.final.trim();
    if (said && prefs.get('voiceSend') && mic.sendAfter !== false) { input.value = (mic.base + mic.final).trim(); $('composer').requestSubmit(); }
  };
  try { rec.start(); } catch { return; }
  mic.rec = rec; mic.on = true; micBtn.classList.add('on'); input.placeholder = 'Listening…';
}
micBtn.onclick = () => (mic.on ? micStop() : micStart());
// stop dictating when the message is sent by hand, or when leaving the session
$('composer').addEventListener('submit', () => { if (mic.on) { mic.sendAfter = false; micStop(); } speechSynthesis?.cancel(); }, true);
function voiceStop() { if (mic.on) { mic.sendAfter = false; try { mic.rec?.abort(); } catch { micStop(); } mic.on = false; micBtn.classList.remove('on'); input.placeholder = 'Message Claude…'; } try { speechSynthesis.cancel(); } catch { /* none */ } }
document.addEventListener('visibilitychange', () => { if (document.hidden && mic.on) micStop(); });

// Push-to-talk: hold the Space bar in the chat to dictate, release to stop. What you say goes after
// the text already in the box. A quick tap types a space as usual: in the box it is held back until
// the key comes up (or the next key goes down), since only then do we know it was a tap.
const ptt = { timer: 0, held: false, active: false, space: false };
const PTT_DELAY = 350;
function pttEligible(e) {
  if (!SR || !prefs.get('pttSpace') || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing) return false;
  if (!openId || tab !== 'chat' || document.querySelector('dialog[open]')) return false;
  const a = document.activeElement;
  if (a === input) return $('ac').classList.contains('hidden');
  return !a || a === document.body; // focus is nowhere in particular (not on a button, link or other field)
}
// The space a tap would have typed, where the cursor is (replacing a selection), kept in undo.
function pttTypeSpace() {
  if (!ptt.space) return;
  ptt.space = false;
  if (document.activeElement !== input) return;
  if (!document.execCommand('insertText', false, ' ')) {
    input.setRangeText(' ', input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
function pttEnd() {
  clearTimeout(ptt.timer);
  const was = ptt.active;
  ptt.held = false; ptt.active = false;
  if (was) { ptt.space = false; if (mic.on) micStop(); } else pttTypeSpace();
}
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space') {
    // typing on fast: the next key went down before Space came up, so it was a tap
    if (ptt.held && !ptt.active) { clearTimeout(ptt.timer); ptt.held = false; pttTypeSpace(); }
    return;
  }
  if (ptt.held) { e.preventDefault(); return; }       // auto-repeat while the key is held down
  if (e.repeat || !pttEligible(e)) return;
  e.preventDefault();                                  // the space waits: tap or hold?
  ptt.held = true;
  ptt.space = document.activeElement === input && input.value !== '';
  ptt.timer = setTimeout(() => {
    ptt.active = true; ptt.space = false;
    input.focus({ preventScroll: true });
    if (!mic.on) micStart();
    if (mic.on) input.placeholder = 'Listening… release Space to stop';
  }, PTT_DELAY);
}, true);
document.addEventListener('keyup', (e) => { if (e.code === 'Space' && ptt.held) { e.preventDefault(); pttEnd(); } }, true);
addEventListener('blur', () => { if (ptt.held) pttEnd(); });

function speakReply(text) {
  if (!prefs.get('speak') || !('speechSynthesis' in window) || mic.on) return;
  const clean = text.replace(/```[\s\S]*?```/g, ' code block. ').replace(/`([^`]+)`/g, '$1').replace(/https?:\/\/\S+/g, 'link')
    .replace(/[*_#>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500);
  if (!clean) return;
  const u = new SpeechSynthesisUtterance(clean);
  u.rate = 1.05;
  speechSynthesis.speak(u);
}

// ---------- permission mode switcher (Manual / Auto-accept / Plan / Auto) ----------
const modeBtn = $('modeBtn'), modeMenu = $('modeMenu');
let modeBusy = false;
function renderMode(s) {
  const m = MODES[s.mode] || MODES.default;
  modeBtn.replaceChildren(el('i', `md md-${s.mode || 'default'}`), el('span', null, m.label));
  modeBtn.title = `${m.hint}. Click to change (Shift+Tab cycles).`;
  modeBtn.disabled = modeBusy || s.status === 'waiting';
  if (s.status === 'waiting') modeBtn.title = 'Answer Claude\'s question first';
}
function closeModeMenu() { modeMenu.classList.add('hidden'); }
function modeRows(s, onPick) {
  const order = ['default', 'accept', 'plan', 'auto'];
  if (s.mode === 'bypass') order.push('bypass');
  return order.map((k) => {
    const b = el('button', `mm-row${k === s.mode ? ' on' : ''}`); b.type = 'button'; b.setAttribute('role', 'menuitemradio');
    const t = el('span', 'mm-t'); t.append(el('b', null, MODES[k].label), el('em', null, MODES[k].hint));
    b.append(el('i', `md md-${k}`), t);
    if (k === s.mode) b.append(el('span', 'mm-check', '✓'));
    b.onclick = () => onPick(k);
    return b;
  });
}
function openModeMenu() {
  const s = currentSession(); if (!s) return;
  modeMenu.replaceChildren(...modeRows(s, (k) => { closeModeMenu(); setMode(k); }));
  modeMenu.classList.remove('hidden');
}
modeBtn.onclick = (e) => { e.stopPropagation(); modeMenu.classList.contains('hidden') ? openModeMenu() : closeModeMenu(); };
document.addEventListener('click', (e) => { if (!modeMenu.contains(e.target)) closeModeMenu(); });

// Claude Code only offers "cycle to the next mode" (Shift+Tab), so press it until the target shows up.
async function setMode(target, id = openId) {
  if (!id || modeBusy) return;
  const cur = () => state.sessions.find((x) => x.id === id)?.mode;
  const start = cur();
  if (start === target) return;
  modeBusy = true; modeBtn.disabled = true;
  try {
    for (let i = 0; i < 6 && cur() !== target; i++) {
      const before = cur();
      await api('POST', `/api/sessions/${id}/key`, { key: 'shift-tab' });
      let changed = false; // wait until the screen actually shows a different mode before pressing again
      for (let t = 0; t < 14 && !changed; t++) {
        await new Promise((r) => setTimeout(r, 250));
        await refresh();
        changed = cur() !== before;
      }
      if (!changed) break;                      // the key had no effect
      if (cur() !== target && cur() === start) break; // went all the way round without finding it
    }
    if (cur() !== target) toast(`${MODES[target].label} isn't available in this session`);
    else toast(`Mode: ${MODES[target].label}`);
  } catch (e) { toast(e.message); }
  modeBusy = false;
  const s = currentSession(); if (s) renderMode(s);
}
// Same menu from a card: floats above the page so the card's edges can't clip it.
let cardMenu = null;
function closeCardMenu() { cardMenu?.remove(); cardMenu = null; }
function cardModeMenu(anchor, s) {
  const wasOpen = cardMenu && cardMenu.dataset.for === s.id;
  closeCardMenu();
  if (wasOpen) return;
  const m = el('div', 'modemenu floating'); m.dataset.for = s.id; m.setAttribute('role', 'menu');
  m.append(...modeRows(s, (k) => {
    closeCardMenu();
    if (k === s.mode) return;
    toast(`Switching ${s.name} to ${MODES[k].label}…`);
    setMode(k, s.id);
  }));
  document.body.append(m);
  const r = anchor.getBoundingClientRect(), w = 330;
  m.style.width = `${w}px`;
  const base = anchor.closest('.card')?.getBoundingClientRect().left ?? r.right - w; // line up with the card
  m.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, base))}px`;
  const h = m.offsetHeight;
  m.style.top = `${r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  cardMenu = m;
}
document.addEventListener('click', (e) => { if (cardMenu && !cardMenu.contains(e.target)) closeCardMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCardMenu(); });
addEventListener('resize', closeCardMenu);
document.addEventListener('scroll', closeCardMenu, true);

// Shift+Tab in the chat box cycles the mode, like in the terminal
input.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault();
    const s = currentSession();
    if (s && s.status !== 'waiting' && !modeBusy) {
      api('POST', `/api/sessions/${s.id}/key`, { key: 'shift-tab' }).then(() => setTimeout(refresh, 500)).catch((er) => toast(er.message));
    }
  }
});

// ---------- review what Claude is asking to do (edit diff / command) before you accept ----------
const pendingCache = new Map(); // session id -> { prompt, data, busy, tries }
const pendingOf = (id) => pendingCache.get(id)?.data || null;

async function syncPending(next) {
  const waiting = new Set();
  for (const s of next.sessions) {
    if (s.status !== 'waiting') continue;
    waiting.add(s.id);
    const c = pendingCache.get(s.id);
    if (c && (c.busy || (c.prompt === s.prompt && (c.data || c.tries >= 4)))) continue;
    const rec = { prompt: s.prompt, data: c && c.prompt === s.prompt ? c.data : null, busy: true, tries: (c && c.prompt === s.prompt ? c.tries : 0) + 1 };
    pendingCache.set(s.id, rec);
    try {
      const j = await api('GET', `/api/sessions/${s.id}/pending`);
      rec.data = j.pending || null;
    } catch { /* keep the raw terminal text */ }
    rec.busy = false;
    if (rec.data && pendingCache.get(s.id) === rec) { lastKey = ''; render(); } // redraw with the diff
  }
  for (const id of [...pendingCache.keys()]) if (!waiting.has(id)) pendingCache.delete(id);
}

function countChips(p) {
  const c = el('span', 'dv-cnt');
  c.append(el('b', 'add', `+${p.add}`), el('b', 'del', `−${p.del}`));
  return c;
}
// Full view: used in the chat's "waiting for you" card.
function pendingView(p, rawPrompt) {
  const box = el('div', 'pv');
  if (p.kind === 'edit') {
    const wrap = el('div', 'pv-diff');
    const dv = renderDiff(p.file, { file: { status: p.status }, diff: p.diff, note: p.diff ? null : p.note });
    const head = dv.querySelector('.dv-head');
    head?.insertBefore(countChips(p), head.querySelector('button'));
    const verb = { create: 'Create this file', overwrite: 'Overwrite this file' }[p.verb] || 'Make this edit';
    wrap.append(el('div', 'pv-title', `${verb}?`), dv);
    if (p.note && p.diff) wrap.append(el('div', 'pv-note', p.note));
    box.append(wrap);
  } else if (p.kind === 'command') {
    box.append(el('div', 'pv-title', 'Run this command?'));
    if (p.description) box.append(el('div', 'pv-note', p.description));
    box.append(el('pre', 'pv-cmd', p.command));
  } else {
    box.append(el('div', 'pv-title', `Use ${p.name}?`), el('pre', 'pv-cmd', p.input));
  }
  if (rawPrompt) {
    const d = el('details', 'pv-raw');
    d.append(el('summary', null, 'Terminal view'), el('pre', null, rawPrompt));
    box.append(d);
  }
  return box;
}
// Compact preview for the home card.
function pendingMini(p) {
  const box = el('div', 'pv-mini');
  if (p.kind === 'edit') {
    const head = el('div', 'pm-head');
    head.append(el('span', 'pm-verb', ({ create: 'Create', overwrite: 'Overwrite' }[p.verb] || 'Edit')), el('span', 'pm-file', `\u200E${p.file}`), countChips(p));
    head.title = p.file;
    const body = el('div', 'pm-lines');
    p.diff.split('\n').filter((l) => !l.startsWith('@@')).slice(0, 40).forEach((l) => {
      const cls = l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : 'ctx';
      body.append(el('div', `pm-l ${cls}`, l.slice(1) || ' '));
    });
    box.append(head, body);
  } else if (p.kind === 'command') {
    box.append(el('div', 'pm-head', 'Run command'), el('pre', 'pm-cmd', p.command));
  } else {
    box.append(el('div', 'pm-head', `Use ${p.name}`), el('pre', 'pm-cmd', p.input));
  }
  return box;
}

// ---------- Compact: summarize the conversation to free up context (/compact) ----------
const COMPACT_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.5v4M5.8 3.8L8 6l2.2-2.2M8 14.5v-4M5.8 12.2L8 10l2.2 2.2M2.5 8h11"/></svg>';
const COMPACT_AT = 70;

function compactButton(s, small) {
  const pct = s.contextPct;
  if (small && prefs.get('compactCards') === 'over70' && !(pct != null && pct >= COMPACT_AT)) return null;
  const busy = (s.status === 'working' && !s.background) || s.status === 'waiting';
  const hot = pct != null && pct >= COMPACT_AT;
  const b = el('button', `compact-btn${small ? ' small' : ''}${hot ? ' hot' : ''}`); b.type = 'button';
  b.innerHTML = COMPACT_ICON + (small ? '' : '<span>Compact conversation</span>');
  b.disabled = busy;
  b.title = busy ? 'Available when Claude is idle' : hot ? `Context is ${Math.round(pct)}% full: summarize it to free up space` : 'Summarize the conversation to free up context (/compact)';
  b.onclick = (e) => { e.stopPropagation(); confirmCompact(s); };
  return b;
}
function confirmCompact(s) {
  let d = $('compactDlg');
  if (!d) { d = el('dialog'); d.id = 'compactDlg'; document.body.append(d); }
  const focus = el('input'); focus.placeholder = 'e.g. keep the login fix work'; focus.maxLength = 200; focus.autocomplete = 'off';
  const label = el('label'); label.append('Focus (optional) ', focus);
  const err = el('p', 'err');
  const cancel = el('button', 'ghost', 'Cancel'); cancel.type = 'button'; cancel.onclick = () => d.close();
  const ok = el('button', 'solid', 'Compact'); ok.type = 'submit';
  const menu = el('menu'); menu.append(cancel, ok);
  const form = el('form'); form.method = 'dialog';
  const pct = s.contextPct == null ? '' : ` (${Math.round(s.contextPct)}% context used)`;
  form.append(el('h2', null, 'Compact this conversation?'),
    el('p', 'cmp-note', `Claude will summarize “${s.name}”${pct} to free up context. Some detail from earlier in the conversation is lost, and it takes a few seconds.`),
    label, err, menu);
  form.onsubmit = async (e) => {
    e.preventDefault();
    ok.disabled = true;
    const text = `/compact${focus.value.trim() ? ` ${focus.value.trim()}` : ''}`;
    try { await api('POST', `/api/sessions/${s.id}/send`, { text }); d.close(); toast(`Compacting “${s.name}”…`); setTimeout(refresh, 4000); }
    catch (er) { err.textContent = er.message; ok.disabled = false; }
  };
  d.replaceChildren(form);
  d.showModal(); focus.focus();
}


// ---------- token saver (shorter replies) ----------
const SAVER_LEVELS = [
  ['off', 'Off', 'Normal replies'],
  ['lite', 'Lite', 'No filler or recaps; full sentences'],
  ['full', 'Full', 'Terse: fragments, short words'],
  ['ultra', 'Ultra', 'Shortest: abbreviations and arrows'],
];
const saverBtn = $('saverBtn'), saverMenu = $('saverMenu');
let saverBusy = false;
function renderSaver(s) {
  const lv = s.saver || 'off';
  const ic = el('i', 'sv-ic'); ic.innerHTML = '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M9.2 1 3 9.2h4L6.3 15 13 6.6H8.9z"/></svg>';
  saverBtn.replaceChildren(ic, el('span', null, `Saver ${lv}`));
  saverBtn.classList.toggle('on', lv !== 'off');
  const blocked = (s.status === 'working' && !s.background) || s.status === 'waiting';
  saverBtn.disabled = saverBusy || blocked;
  saverBtn.title = blocked ? 'Available when Claude is idle'
    : 'Token saver: asks Claude for shorter replies. It only shortens replies, not context or tool output.';
}
function closeSaverMenu() { saverMenu.classList.add('hidden'); }
saverBtn.onclick = (e) => {
  e.stopPropagation();
  if (!saverMenu.classList.contains('hidden')) return closeSaverMenu();
  closeModeMenu();
  const s = currentSession(); if (!s) return;
  saverMenu.replaceChildren(...SAVER_LEVELS.map(([k, label, hint]) => {
    const b = el('button', `mm-row${k === (s.saver || 'off') ? ' on' : ''}`); b.type = 'button'; b.setAttribute('role', 'menuitemradio');
    const t = el('span', 'mm-t'); t.append(el('b', null, label), el('em', null, hint));
    b.append(el('i', `md md-${k === 'off' ? 'default' : 'auto'}`), t);
    if (k === (s.saver || 'off')) b.append(el('span', 'mm-check', '✓'));
    b.onclick = () => { closeSaverMenu(); setSaver(k); };
    return b;
  }));
  saverMenu.style.left = `${saverBtn.offsetLeft}px`;
  saverMenu.classList.remove('hidden');
};
document.addEventListener('click', (e) => { if (!saverMenu.contains(e.target)) closeSaverMenu(); });
modeBtn.addEventListener('click', closeSaverMenu);
async function setSaver(level) {
  const s = currentSession(); if (!s) return; // picking the current level again re-sends it
  saverBusy = true; renderSaver(s);
  try {
    await api('POST', `/api/sessions/${s.id}/saver`, { level });
    s.saver = level;
    toast(level === 'off' ? 'Token saver off' : `Token saver: ${level}. Claude will keep replies short.`);
    setTimeout(refresh, 600);
  } catch (e) { toast(e.message); }
  saverBusy = false;
  const cur = currentSession(); if (cur) renderSaver(cur);
}


// ---------- background work: shells and agents still running while Claude looks idle ----------
const bgStrip = $('bgStrip');
const bgv = { id: null, at: 0, busy: false, tasks: [], open: true };
const bgAgo = (ms) => { const t = Math.max(0, Math.round((Date.now() - ms) / 1000)); return t < 60 ? `${t}s ago` : `${Math.round(t / 60)}m ago`; };
function renderBg(s) {
  if (!s.bg || tab !== 'chat') { bgStrip.classList.add('hidden'); bgv.id = null; return; }
  if (bgv.id !== s.id) { bgv.id = s.id; bgv.tasks = []; bgv.at = 0; }
  bgStrip.classList.remove('hidden');
  const head = el('button', 'bg-head'); head.type = 'button';
  head.append(el('i', 'bg-dot'), el('b', null, 'Running in the background'),
    el('span', 'bg-sum', [s.bg.text, s.bg.agents.length ? `${s.bg.agents.length} agent${s.bg.agents.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')),
    el('span', 'bg-tg', bgv.open ? 'Hide' : 'Show'));
  head.onclick = () => { bgv.open = !bgv.open; renderBg(currentSession() || s); };
  const kids = [head];
  if (bgv.open) {
    s.bg.agents.forEach((a) => kids.push(el('div', 'bg-agent', `◯ ${a.name}${a.desc ? ` — ${a.desc}` : ''}`)));
    const shown = bgv.tasks.filter((t) => t.kind !== 'shell' || t.lines.length);
    (shown.length ? shown : bgv.tasks.slice(0, 1)).forEach((t) => {
      const box = el('div', 'bg-task');
      if (t.kind === 'agent') {
        box.append(el('div', 'bg-t', `Agent step · ${bgAgo(t.updatedAt)}`), el('div', 'bg-step', t.step || 'Working…'));
      } else {
        box.append(el('div', 'bg-t', `Shell output · updated ${bgAgo(t.updatedAt)}`));
        const pre = el('pre', 'bg-out', t.lines.length ? t.lines.join('\n') : '(no output yet)');
        box.append(pre); setTimeout(() => { pre.scrollTop = pre.scrollHeight; }, 0);
      }
      kids.push(box);
    });
  }
  const keep = bgStrip.querySelector('.bg-out')?.scrollTop;
  bgStrip.replaceChildren(...kids);
  if (keep != null) { const p = bgStrip.querySelector('.bg-out'); if (p && p.scrollHeight - keep < 400) p.scrollTop = p.scrollHeight; }
  if (bgv.open && Date.now() - bgv.at > 2500 && !bgv.busy) loadBg(s.id);
}
async function loadBg(id) {
  bgv.busy = true; bgv.at = Date.now();
  try {
    const j = await api('GET', `/api/sessions/${id}/background`);
    if (bgv.id === id) bgv.tasks = j.tasks || [];
  } catch { /* the strip just keeps its last content */ }
  bgv.busy = false;
  const cur = currentSession(); if (cur && cur.id === id) renderBg(cur);
}


// ---------- model + effort (one menu; applies to this session only) ----------
const MODEL_OPTS = [
  ['default', 'Default', 'Claude Code\'s recommended model'],
  ['opus', 'Opus', 'Complex work and everyday tasks'],
  ['sonnet', 'Sonnet', 'Most efficient for simpler tasks'],
  ['fable', 'Fable', 'Toughest challenges (uses extra usage credits)'],
  ['haiku', 'Haiku', 'Fastest for quick answers'],
];
const EFFORT_OPTS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'xHigh'], ['max', 'Max']];
// One small icon and colour per model: Opus a gem, Sonnet a quill, Haiku three short lines, Fable an open book.
const SVG_HEAD = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">';
const MODEL_ICON = {
  default: ['#9aa0b4', '<circle cx="8" cy="8" r="5.2"/><circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none"/>'],
  opus: ['#b794ff', '<path d="M3.2 6 5.4 3h5.2L12.8 6 8 13.2 3.2 6z"/><path d="M3.2 6h9.6M6.3 6 8 3l1.7 3M6.3 6 8 13.2 9.7 6" opacity=".75"/>'],
  sonnet: ['#6cb6ff', '<path d="M13 3C8.2 3 5.4 5.8 4.8 10.3L3.6 13l2.7-1.2C10.8 11.2 13 8.4 13 3z"/><path d="M3.6 13 9.2 7.4"/>'],
  fable: ['#ff9d5c', '<path d="M8 4.2C6.7 3.2 4.7 3 2.5 3.3v8.4c2.2-.3 4.2-.1 5.5.9 1.3-1 3.3-1.2 5.5-.9V3.3C11.3 3 9.3 3.2 8 4.2zM8 4.2v8.4"/>'],
  haiku: ['#5fe08f', '<path d="M3.5 4.5h4M3.5 8h9M3.5 11.5h6"/>'],
};
function modelIcon(k) {
  const [color, body] = MODEL_ICON[k] || MODEL_ICON.default;
  const i = el('i', 'mi'); i.style.color = color; i.innerHTML = SVG_HEAD + body + '</svg>';
  return i;
}
const modelBtn = $('modelBtn'), modelMenu = $('modelMenu');
let modelBusy = false;
const modelKey = (name) => { const n = String(name || '').toLowerCase(); return ['opus', 'sonnet', 'fable', 'haiku'].find((k) => n.includes(k)) || 'default'; };
function renderModel(s) {
  const blocked = (s.status === 'working' && !s.background) || s.status === 'waiting';
  const mi = modelIcon(modelKey(s.model));
  modelBtn.replaceChildren(mi, el('span', null, [s.model, s.effort].filter(Boolean).join(' · ') || 'Model'));
  modelBtn.disabled = modelBusy || blocked;
  modelBtn.title = blocked ? 'Available when Claude is idle' : 'Change model and effort for this session only';
}
function closeModelMenu() { modelMenu.classList.add('hidden'); modelBtn.classList.remove('open'); }
modelBtn.onclick = (e) => {
  e.stopPropagation();
  if (!modelMenu.classList.contains('hidden')) return closeModelMenu();
  closeModeMenu(); closeSaverMenu();
  const s = currentSession(); if (!s) return;
  let m = modelKey(s.model), ef = EFFORT_OPTS.some(([k]) => k === s.effort) ? s.effort : 'medium';
  const seg = (opts, cur, pick, icons) => {
    const w = el('div', 'mm-seg');
    opts.forEach(([k, label]) => {
      const b = el('button', k === cur ? 'on' : null); b.type = 'button';
      if (icons) { b.classList.add('mic'); b.append(modelIcon(k)); }
      b.append(el('span', null, label));
      b.onclick = (ev) => { ev.stopPropagation(); pick(k); draw(); };
      w.append(b);
    });
    return w;
  };
  const draw = () => {
    const hint = MODEL_OPTS.find(([k]) => k === m)[2];
    const go = el('button', 'solid', 'Apply'); go.type = 'button';
    go.onclick = (ev) => { ev.stopPropagation(); closeModelMenu(); setModel(m, ef); };
    const foot = el('div', 'mm-foot'); foot.append(el('span', null, 'This session only'), go);
    modelMenu.replaceChildren(
      el('div', 'mm-h', 'Model'), seg(MODEL_OPTS, m, (k) => { m = k; }, true), el('div', 'mm-hint', hint),
      el('div', 'mm-h', 'Effort'), seg(EFFORT_OPTS, ef, (k) => { ef = k; }),
      ...(s.contextPct && m !== modelKey(s.model) ? [el('div', 'mm-hint', 'Another model reads this conversation again: the next reply is slower and uses more of your limit.')] : []),
      foot);
  };
  draw();
  modelMenu.style.left = `${modelBtn.offsetLeft}px`;
  modelMenu.classList.remove('hidden'); modelBtn.classList.add('open');
};
document.addEventListener('click', (e) => { if (!modelMenu.contains(e.target)) closeModelMenu(); });
modeBtn.addEventListener('click', closeModelMenu);
saverBtn.addEventListener('click', closeModelMenu);
async function setModel(model, effort) {
  const s = currentSession(); if (!s) return;
  modelBusy = true; renderModel(s);
  try {
    toast('Switching model…');
    await api('POST', `/api/sessions/${s.id}/model`, { model, effort });
    toast(`“${s.name}” now uses ${MODEL_OPTS.find(([k]) => k === model)[1]}${effort ? `, ${EFFORT_OPTS.find(([k]) => k === effort)[1]} effort` : ''}`);
    setTimeout(refresh, 800);
  } catch (e) { toast(e.message); }
  modelBusy = false;
  const cur = currentSession(); if (cur) renderModel(cur);
}


// ---------- code index (Qubic's own; Claude queries it from the shell) ----------
const gnBtn = $('gnBtn'), gnMenu = $('gnMenu');
const gn = { id: null, st: null, at: 0, timer: null, building: false };
const GN_ASKS = [
  ['Explain how a feature works', 'Use the code index to explain how  works. Trace the flow through the files.'],
  ['What breaks if I change…', 'Use the code index impact command: what could break if I change ?'],
  ['Where is this used', 'Use the code index to show where  is defined and used.'],
  ['Map the architecture', 'Use the code index map to give me an overview of this codebase: main areas and how they connect.'],
];
function gnAgo(iso) {
  const m = Math.max(0, (Date.now() - new Date(iso).getTime()) / 60000);
  return m < 60 ? `${Math.round(m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}
function gnLabel(st) {
  if (!st) return ['', 'Index'];
  if (st.running) return ['run', 'Indexing…'];
  if (!st.indexed) return ['none', 'Not indexed'];
  return [st.stale ? 'stale' : 'ok', st.stale ? 'Out of date' : 'Indexed'];
}
async function gnBuild() {
  gn.building = true;
  try { await api('POST', `/api/sessions/${gn.id}/index/build`, {}); } catch (e) { gn.building = false; toast(e.message); }
  gnLoad(true);
}
// After the user's own "Index", tell the running session about it once it's idle (new sessions get it in the system prompt).
async function gnTeach(id) {
  for (let i = 0; i < 12; i++) {
    try { await api('POST', `/api/sessions/${id}/index/use`, {}); toast('Indexed. Claude will use it when it helps.'); gnLoad(true); return; }
    catch (e) { if (!/idle/i.test(e.message)) return; await new Promise((r) => setTimeout(r, 2500)); }
  }
}
function renderGn() {
  const st = gn.st, [cls, text] = gnLabel(st);
  gnBtn.classList.toggle('busy', !!st?.running);
  const ic = el('i', `gn-ic ${cls}`);
  ic.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M3 4.2h10M3 4.2l5 8.3M13 4.2l-5 8.3" opacity=".7"/><circle cx="3" cy="4.2" r="2.1" fill="currentColor" stroke="none"/><circle cx="13" cy="4.2" r="2.1" fill="currentColor" stroke="none"/><circle cx="8" cy="12.5" r="2.1" fill="currentColor" stroke="none"/></svg>';
  gnBtn.replaceChildren(ic, el('span', null, `Code index · ${text}`));
  gnBtn.title = `Code index: ${text}. Index this project so Claude can look things up instead of searching.`;
}
async function gnLoad(force) {
  const s = currentSession(); if (!s) return;
  if (!force && gn.id === s.id && Date.now() - gn.at < 30000) return;
  if (gn.id !== s.id) { gn.st = null; renderGn(); }
  gn.id = s.id; gn.at = Date.now();
  try { gn.st = await api('GET', `/api/sessions/${s.id}/index`); } catch { gn.st = null; }
  renderGn();
  if (gn.building && gn.st && !gn.st.running) {
    gn.building = false;
    if (gn.st.indexed && !gn.st.told) gnTeach(s.id);
    else if (gn.st.error) toast(`Indexing failed: ${gn.st.error}`);
  }
  if (!gnMenu.classList.contains('hidden')) gnDraw();
  clearTimeout(gn.timer);
  if (gn.st?.running) gn.timer = setTimeout(() => gnLoad(true), 1500);
}
function closeGnMenu() { gnMenu.classList.add('hidden'); gnBtn.classList.remove('open'); }
function gnDraw() {
  const st = gn.st, [cls, text] = gnLabel(st);
  const GN_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M3 4.2h10M3 4.2l5 8.3M13 4.2l-5 8.3" opacity=".7"/><circle cx="3" cy="4.2" r="2.1" fill="currentColor" stroke="none"/><circle cx="13" cy="4.2" r="2.1" fill="currentColor" stroke="none"/><circle cx="8" cy="12.5" r="2.1" fill="currentColor" stroke="none"/></svg>';
  const ic = el('i', `gn-ic ${cls}`); ic.innerHTML = GN_SVG;
  const head = el('div', 'gn-top'); head.append(ic, el('b', null, 'Code index'), el('span', `gn-chip ${cls}`, text));
  const info = el('div', 'gn-sub');
  if (!st) info.textContent = 'Checking…';
  else if (st.running) info.textContent = 'Reading the project and mapping its files and symbols.';
  else if (st.error) info.textContent = `Last run failed: ${st.error}`;
  else if (st.indexed) info.textContent = `${st.stats.files.toLocaleString()} files · ${st.stats.symbols.toLocaleString()} symbols · ${gnAgo(st.indexedAt)}${st.stale ? ' · new commits since' : ''}`;
  else info.textContent = 'Maps your files, symbols and imports so Claude can look things up instead of searching. Saved outside your project.';
  const kids = [head, info];
  const row = el('div', 'gn-actions');
  const go = el('button', st?.indexed && !st.stale ? 'ghost' : 'solid', st?.indexed ? (st.stale ? 'Update index' : 'Re-index') : 'Index project'); go.type = 'button';
  go.disabled = !st || st.running;
  go.onclick = (ev) => { ev.stopPropagation(); go.disabled = true; gnBuild(); };
  row.append(go);
  if (st?.indexed) {
    const map = el('button', 'ghost', 'Open map'); map.type = 'button';
    map.onclick = (ev) => { ev.stopPropagation(); closeGnMenu(); setTab('idx'); };
    row.append(map);
  }
  kids.push(row);
  if (st?.indexed) {
    const cl = el('div', 'gn-claude');
    if (st.told) {
      cl.append(el('span', 'gn-yes', '✓ Claude knows about the index'));
      const again = el('button', 'gn-link', 'Remind'); again.type = 'button'; again.title = 'Send the instructions again';
      again.onclick = (ev) => { ev.stopPropagation(); gnTell(again); };
      cl.append(again);
    } else {
      cl.append(el('span', null, 'Claude doesn\'t know about it yet'));
      const tell = el('button', 'gn-link strong', 'Tell Claude'); tell.type = 'button';
      tell.onclick = (ev) => { ev.stopPropagation(); gnTell(tell); };
      cl.append(tell);
    }
    kids.push(cl);
    kids.push(el('div', 'mm-h gn-h', 'Ask with the index'));
    const chips = el('div', 'gn-asks');
    GN_ASKS.forEach(([label, text]) => {
      const b = el('button', 'gn-ask', label); b.type = 'button';
      b.onclick = (ev) => {
        ev.stopPropagation(); closeGnMenu();
        const box = $('input'); box.value = text; box.dispatchEvent(new Event('input'));
        box.focus(); const at = text.indexOf('  ') >= 0 ? text.indexOf('  ') + 1 : text.indexOf('?') >= 0 ? text.indexOf('?') : text.length - 1;
        box.setSelectionRange(at, at);
      };
      chips.append(b);
    });
    kids.push(chips);
  }
  if (st?.indexed && !st.running) {
    const foot = el('div', 'gn-foot');
    const rm = el('button', 'gn-rm', 'Remove index'); rm.type = 'button';
    rm.title = 'Deletes the saved map of this project. Your files are not touched.';
    rm.onclick = async (ev) => {
      ev.stopPropagation(); rm.disabled = true;
      try { await api('DELETE', `/api/sessions/${gn.id}/index`); toast('Index removed'); } catch (e) { toast(e.message); }
      gnLoad(true);
    };
    foot.append(rm); kids.push(foot);
  }
  gnMenu.replaceChildren(...kids);
}
async function gnTell(btn) {
  btn.disabled = true;
  try { await api('POST', `/api/sessions/${gn.id}/index/use`, {}); toast('Claude now knows about the index'); closeGnMenu(); gnLoad(true); }
  catch (e) { toast(e.message); btn.disabled = false; }
}
gnBtn.onclick = (e) => {
  e.stopPropagation();
  if (!gnMenu.classList.contains('hidden')) return closeGnMenu();
  closeModeMenu(); closeSaverMenu(); closeModelMenu();
  gnDraw();
  gnMenu.style.left = `${gnBtn.offsetLeft}px`;
  gnMenu.classList.remove('hidden'); gnBtn.classList.add('open');
  gnLoad(true);
};
document.addEventListener('click', (e) => { if (!gnMenu.contains(e.target)) closeGnMenu(); });
modeBtn.addEventListener('click', closeGnMenu);
saverBtn.addEventListener('click', closeGnMenu);
modelBtn.addEventListener('click', closeGnMenu);


// ---------- chat to chat: send a message into another chat, optionally bring the reply back ----------
const relayMenu = $('relayMenu'), sendMore = $('sendMore'), relayStrip = $('relayStrip');
const rl = { list: [], to: null, mode: 'ask', short: false, text: null, key: '', attach: false, last: '' };
function closeRelayMenu() { relayMenu.classList.add('hidden'); }
function openRelayMenu(text) {
  rl.text = typeof text === 'string' ? text : null; // a forwarded message; otherwise the message box
  const me = openId; if (!me) return;
  rl.attach = false; rl.last = ''; rl.lastState = 'loading';
  const others = state.sessions.filter((x) => x.id !== me);
  if (!others.some((x) => x.id === rl.to)) rl.to = null;
  closeModeMenu(); closeSaverMenu(); closeModelMenu(); closeGnMenu();
  const draw = () => {
    const msg = (rl.text ?? input.value).trim();
    const kids = [el('div', 'rl-title', 'Send to another chat')];
    if (!others.length) kids.push(el('div', 'rl-empty', 'There is no other chat running. Start one with New.'));
    else {
      const list = el('div', 'rl-list');
      others.forEach((x) => {
        const b = el('button', `rl-row${rl.to === x.id ? ' on' : ''}`); b.type = 'button';
        b.disabled = x.status === 'waiting';
        b.title = x.status === 'waiting' ? 'This chat is waiting for an answer from you' : shortPath(x.cwd || '');
        const note = x.status === 'waiting' ? 'needs you' : x.status === 'working' ? 'busy, sends when free' : '';
        b.append(el('i', `rl-dot ${x.status}`), el('span', 'rl-name', x.name), el('span', 'rl-sub', note || (x.cwd || '').split('/').pop()));
        b.onclick = (ev) => { ev.stopPropagation(); rl.to = x.id; draw(); };
        list.append(b);
      });
      kids.push(list);
      const seg = el('div', 'mm-seg rl-opts');
      [['ask', 'Ask & bring back reply'], ['hand', 'Hand off']].forEach(([k, label]) => {
        const b = el('button', rl.mode === k ? 'on' : null, label); b.type = 'button';
        b.title = k === 'ask' ? 'Wait for its answer and show it here as a card' : 'Send it and carry on; you are told when that chat finishes';
        b.onclick = (ev) => { ev.stopPropagation(); rl.mode = k; draw(); };
        seg.append(b);
      });
      const chk = el('label', 'rl-check'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = rl.short;
      cb.onchange = () => { rl.short = cb.checked; };
      chk.append(cb, document.createTextNode('Ask for a short answer'));
      chk.onclick = (ev) => ev.stopPropagation();
      const kidsChk = [chk];
      {
        const ac = el('label', 'rl-check'); const ab = el('input'); ab.type = 'checkbox';
        ab.disabled = !rl.last; ab.checked = rl.attach && !!rl.last;
        ab.onchange = () => { rl.attach = ab.checked; draw(); };
        const note = rl.lastState === 'loading' ? 'checking…' : rl.last ? `${rl.last.length.toLocaleString()} characters` : 'none yet';
        ac.append(ab, document.createTextNode(`Attach this chat's last reply (${note})`));
        ac.onclick = (ev) => ev.stopPropagation();
        if (!rl.last) ac.style.opacity = '.55';
        kidsChk.unshift(ac);
      }
      // No preview: what you type is in the message box. Only say what is being sent when it is not visible there.
      const hint = rl.text != null ? `Sending the message you chose: "${msg.replace(/\s+/g, ' ').slice(0, 60)}${msg.length > 60 ? '…' : ''}"`
        : !msg && !(rl.attach && rl.last) ? 'Type a message first, or attach the last reply.' : '';
      const prevWrap = el('div', 'rl-hint', hint); if (!hint) prevWrap.style.display = 'none';
      const send = el('button', 'solid', 'Send'); send.type = 'button'; send.disabled = !rl.to || !(msg || (rl.attach && rl.last));
      send.onclick = (ev) => { ev.stopPropagation(); relaySend(msg); };
      const cancel = el('button', 'ghost', 'Cancel'); cancel.type = 'button'; cancel.onclick = (ev) => { ev.stopPropagation(); closeRelayMenu(); };
      const foot = el('div', 'rl-foot'); foot.append(cancel, send);
      kids.push(seg, ...kidsChk, prevWrap, foot);
    }
    relayMenu.replaceChildren(...kids);
  };
  draw();
  relayMenu.classList.remove('hidden');
  api('GET', `/api/sessions/${me}/relay/last`).then((j) => { if (!relayMenu.classList.contains('hidden') && openId === me) { rl.last = (j.text || '').trim(); rl.lastState = 'done'; draw(); } }).catch(() => { rl.lastState = 'done'; if (!relayMenu.classList.contains('hidden')) draw(); });
}
sendMore.onclick = (e) => { e.stopPropagation(); relayMenu.classList.contains('hidden') ? openRelayMenu() : closeRelayMenu(); };
document.addEventListener('click', (e) => { if (!relayMenu.contains(e.target) && !relayMenu.classList.contains('hidden')) closeRelayMenu(); });
[modeBtn, saverBtn, modelBtn, gnBtn].forEach((b) => b.addEventListener('click', closeRelayMenu));

// Select to copy (Settings): text selected with the mouse in the chat goes to the clipboard when the button is
// let go, as in a terminal. The message box is left alone: selecting there is for editing.
const selText = () => { const s = getSelection(); return s && !s.isCollapsed ? s.toString() : ''; };
let selFrom = null; // where the mouse went down in the chat: what was selected before
document.addEventListener('mousedown', (e) => {
  const t = e.target;
  selFrom = e.button === 0 && prefs.get('selectCopy') && t.closest?.('.chatcol') && !t.closest('#composer, button, input, textarea, select, a') ? { before: selText(), x: e.clientX, y: e.clientY } : null;
}, true);
document.addEventListener('mouseup', (e) => {
  const from = selFrom; selFrom = null;
  if (!from) return;
  const click = e.detail < 2 && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 4; // not a drag or a double-click
  setTimeout(async () => { // the browser settles a click on an old selection (it clears) after this event
    const s = getSelection(), text = selText();
    if (!text.trim() || (click && text === from.before)) return;
    if (!document.querySelector('.chatcol').contains(s.anchorNode)) return;
    const keep = [...Array(s.rangeCount)].map((_, i) => s.getRangeAt(i).cloneRange());
    const ok = await copyText(text);
    if (!selText()) { s.removeAllRanges(); keep.forEach((r) => s.addRange(r)); } // the older way of copying drops the selection
    toast(ok ? 'Copied' : 'Could not copy');
  });
}, true);

// Esc closes whichever menu under the message box is open, and gives the keyboard back to its button.
const BOX_MENUS = [[modeMenu, modeBtn, closeModeMenu], [saverMenu, saverBtn, closeSaverMenu], [modelMenu, modelBtn, closeModelMenu], [gnMenu, gnBtn, closeGnMenu], [relayMenu, sendMore, closeRelayMenu]];
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  const open = BOX_MENUS.filter(([m]) => !m.classList.contains('hidden'));
  if (!open.length) return;
  e.preventDefault(); e.stopPropagation();
  open.forEach(([, , close]) => close());
  open[0][1].focus();
}, true);

async function relaySend(msg) {
  const to = rl.to; if (!to || !(msg || (rl.attach && rl.last)) || !openId) return;
  try {
    await api('POST', `/api/sessions/${openId}/relay`, { to, text: msg, mode: rl.mode, short: rl.short, attachLast: rl.attach });
    closeRelayMenu();
    if (rl.text == null) { input.value = ''; autosize(); saveDraft(openId); }
    toast(`Sent to ${state.sessions.find((x) => x.id === to)?.name || 'the other chat'}`);
    relayLoad();
  } catch (e) { toast(e.message); }
}

// Another chat opened: its own cards load; the previous chat's go at once.
function relayReset() { rl.list = []; relayDraw(); setTimeout(relayLoad); }
async function relayLoad() {
  if (!openId || tab !== 'chat') return;
  const id = openId;
  try { const j = await api('GET', `/api/sessions/${id}/relays`); if (id === openId) { rl.list = j.relays; relayDraw(); } } catch { /* transient */ }
}
function relayDraw() {
  const list = rl.list;
  const key = JSON.stringify(list.map((r) => [r.id, r.status, r.needs, r.reply?.length, r.error]));
  if (!list.length) { relayStrip.classList.add('hidden'); rl.key = ''; return; }
  relayStrip.classList.remove('hidden');
  if (key === rl.key) return; // nothing changed: keep any expanded card as it is
  rl.key = key;
  relayStrip.replaceChildren(...list.map(relayCard));
}
const relayDismiss = async (r) => { try { await api('DELETE', `/api/relays/${r.id}`); } catch { /* gone */ } rl.list = rl.list.filter((x) => x.id !== r.id); rl.key = ''; relayDraw(); };
function relayCard(r) {
  const card = el('div', 'rl-card');
  const active = ['queued', 'sending', 'waiting'].includes(r.status);
  const head = el('div', 'rl-head');
  const x = el('button', 'rl-x', '×'); x.type = 'button'; x.title = active ? 'Cancel and remove' : 'Dismiss'; x.onclick = () => relayDismiss(r);
  const open = (label) => { const b = el('button', 'ghost', label); b.type = 'button'; b.onclick = () => openSession(r.to); return b; };
  const acts = el('div', 'rl-acts');
  if (active) {
    head.append(el('i', 'rl-spin'), el('span', null, r.status === 'queued' ? 'Waiting for ' : 'Asked '), el('b', null, r.toName), el('span', null, r.status === 'queued' ? ' to be free…' : r.mode === 'hand' ? ' · handed off, working…' : ' · waiting for its reply…'), x);
    card.append(head, el('div', 'rl-q', (r.attached ? '📎 + ' : '') + r.text.replace(/\s+/g, ' ')));
    if (r.needs) card.append(el('div', 'rl-note', `${r.toName} is asking you something.`));
    const c = el('button', 'ghost', 'Cancel'); c.type = 'button'; c.onclick = async () => { try { await api('POST', `/api/relays/${r.id}/cancel`); } catch { /* ignore */ } relayLoad(); };
    acts.append(c, open('Open chat')); card.append(acts);
  } else if (r.status === 'done') {
    const reply = (r.reply || '').trim();
    if (r.mode === 'hand') {
      head.append(el('span', null, '↗ Handed off to '), el('b', null, r.toName), el('span', null, ' · finished'), x);
      card.append(head, el('div', 'rl-q', r.text.replace(/\s+/g, ' ')));
      if (reply) { const sh = el('button', 'ghost', 'Show reply'); sh.type = 'button'; sh.onclick = () => { const p = el('div', 'rl-reply open', reply); sh.replaceWith(p); }; acts.append(sh); }
      acts.append(open('Open chat')); card.append(acts);
    } else {
      head.append(el('span', null, '↙ Reply from '), el('b', null, r.toName), x);
      const body = el('div', 'rl-reply', reply || 'It finished without a text reply. Open the chat to see what it did.');
      card.append(head, body);
      if (reply) {
        const more = el('button', 'ghost', 'Show full'); more.type = 'button';
        more.onclick = () => { body.classList.toggle('open'); more.textContent = body.classList.contains('open') ? 'Show less' : 'Show full'; };
        const ins = el('button', 'ghost', 'Insert into message'); ins.type = 'button';
        ins.onclick = () => { const t = `Reply from chat "${r.toName}":\n\n${reply}`; input.value = input.value.trim() ? `${input.value.trim()}\n\n${t}` : t; autosize(); saveDraft(openId); input.focus(); toast('Inserted. Edit it, then send.'); };
        const go = el('button', 'solid', 'Send to Claude'); go.type = 'button';
        go.onclick = () => { sendMessage(`Reply from chat "${r.toName}":\n\n${reply}`); relayDismiss(r); };
        if (reply.length > 200 || reply.split('\n').length > 3) acts.append(more);
        acts.append(ins, go);
      }
      acts.append(open('Open chat')); card.append(acts);
    }
  } else {
    head.append(el('span', null, r.status === 'cancelled' ? 'Cancelled · ' : r.status === 'lost' ? 'Lost track of ' : 'Could not send to '), el('b', null, r.toName), x);
    card.append(head);
    if (r.error) card.append(el('div', 'rl-err', r.error));
    if (r.status === 'lost') acts.append(open('Open chat'));
    if (acts.childNodes.length) card.append(acts);
  }
  return card;
}
setInterval(() => { if (document.hidden) return; relayLoad(); }, 1500);


// ---------- collapsible details panel (chat screen) ----------
function applySide() {
  const open = prefs.get('sideOpen') !== false;
  $('chat').classList.toggle('side-collapsed', !open);
  const b = $('sideToggle');
  b.setAttribute('aria-expanded', String(open));
  b.title = open ? 'Hide the details panel' : 'Show the details panel';
  b.setAttribute('aria-label', b.title);
}
$('sideToggle').onclick = () => { prefs.set('sideOpen', prefs.get('sideOpen') === false); applySide(); };
applySide();

// ---------- the logo: a hidden stress buster ----------
// Clicking the logo tickles it (it giggles), then it cracks, and the 8th quick click shatters it into ice
// shards and frost dust; it then grows back and can be broken again. A 2-second pause calms it down. Sounds
// follow the Sound setting. With animations off (or reduced motion asked for) it only changes face.
const LOGO_BURST = 8, LOGO_CALM = 2000;
const LOGO_CRACKS = ['M50 18l-4 12 6 8-5 10', 'M86 44l-11 5-6 10 4 8', 'M14 62l11-3 7 6 9-2M50 86l3-10-6-7'];
const logoFx = { n: 0, busy: false, calm: 0 };
let iceNoiseBuf = null;
function iceAudio() {
  if (!prefs.get('sound')) return null;
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}
// A tone that can slide in pitch, and a burst of filtered noise (the crack and the crash).
function iceTone(ctx, { f, f2 = f, at = 0, len = 0.12, gain = 0.1, type = 'sine' }) {
  const t0 = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t0); o.frequency.exponentialRampToValueAtTime(f2, t0 + len);
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
  o.connect(g).connect(ctx.destination); o.start(t0); o.stop(t0 + len + 0.03);
}
function iceNoise(ctx, { at = 0, len = 0.08, gain = 0.2, from = 3000, to = from, q = 1, kind = 'bandpass' }) {
  if (!iceNoiseBuf) {
    iceNoiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = iceNoiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t0 = ctx.currentTime + at, s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = iceNoiseBuf; fl.type = kind; fl.Q.value = q;
  fl.frequency.setValueAtTime(from, t0); fl.frequency.exponentialRampToValueAtTime(to, t0 + len);
  g.gain.setValueAtTime(gain, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
  s.connect(fl).connect(g).connect(ctx.destination); s.start(t0); s.stop(t0 + len + 0.02);
}
function logoSound(kind, n = 0) {
  const ctx = iceAudio();
  if (!ctx) return;
  if (kind === 'poke') {
    const f = 520 * 1.1 ** n; // a bubbly pop that climbs with each click
    iceTone(ctx, { f: f * 1.7, f2: f, len: 0.1, gain: 0.13 });
    if (n < 5) iceTone(ctx, { f: f * 2.2, f2: f * 1.6, at: 0.07, len: 0.08, gain: 0.07 }); // "hee"
    else iceNoise(ctx, { len: 0.06 + n * 0.01, gain: 0.1 + n * 0.03, from: 4500, to: 2500, q: 0.8, kind: 'highpass' }); // the ice creaks
  } else if (kind === 'burst') {
    iceTone(ctx, { f: 160, f2: 45, len: 0.3, gain: 0.35 }); // thump
    iceNoise(ctx, { len: 0.7, gain: 0.45, from: 6000, to: 600, q: 0.7 }); // the crash, getting duller
    for (let i = 0; i < 9; i++) iceTone(ctx, { f: 1800 + Math.random() * 2800, at: 0.05 + Math.random() * 0.7, len: 0.12 + Math.random() * 0.15, gain: 0.05 }); // shards landing
  } else if (kind === 'grow') {
    iceTone(ctx, { f: 300, f2: 1200, len: 0.55, gain: 0.07, type: 'triangle' });
    iceTone(ctx, { f: 1568, at: 0.5, len: 0.25, gain: 0.09 });
    iceTone(ctx, { f: 2093, at: 0.6, len: 0.4, gain: 0.08 });
  }
}
function logoFace(mood) {
  const l = $('logo');
  l.querySelector('.buddy')?.remove();
  l.insertAdjacentHTML('afterbegin', mood === 'normal' ? logoSVG(32) : buddySVG(FROST, mood, 32, { cls: 'logo', bare: true }));
}
function logoCracks(k) {
  const l = $('logo');
  l.querySelector('.lg-cracks')?.remove();
  if (k) l.insertAdjacentHTML('beforeend', `<svg class="lg-cracks" width="32" height="32" viewBox="0 2 100 96" aria-hidden="true">${LOGO_CRACKS.slice(0, k).map((d) => `<path d="${d}"/>`).join('')}</svg>`);
}
function logoCalm() {
  const l = $('logo');
  logoFx.n = 0; delete l.dataset.level;
  l.classList.remove('lg-wiggle');
  logoFace('normal'); logoCracks(0);
}
function logoBurst() {
  const l = $('logo');
  logoFx.busy = true; logoFx.n = 0; l.dataset.level = LOGO_BURST;
  logoSound('burst');
  const r = l.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const put = (e, x, y, css) => { e.style.cssText = `left:${x}px;top:${y}px;${css}`; return e; };
  // A fixed layer that clips, so flying pieces never make the page scroll.
  const fx = el('div', 'lg-fx');
  fx.append(put(el('i', 'lg-ring'), cx, cy, ''));
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rnd(-0.3, 0.3), d = rnd(30, 75), sz = rnd(6, 13);
    fx.append(put(el('i', 'lg-shard'), cx - sz / 2, cy - sz / 2, `--s:${sz}px;--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d + rnd(10, 30)}px;--r:${rnd(-400, 400)}deg;--t:${rnd(0.7, 1.1)}s;` +
      `clip-path:polygon(${rnd(0, 40)}% 0,100% ${rnd(20, 70)}%,${rnd(10, 60)}% 100%,0 ${rnd(30, 80)}%)`));
  }
  for (let i = 0; i < 22; i++) {
    fx.append(put(el('i', 'lg-dust'), cx + rnd(-12, 12), cy + rnd(-12, 12), `--dx:${rnd(-50, 50)}px;--dy:${rnd(20, 70)}px;--t:${rnd(1.1, 1.8)}s;--d:${rnd(0.1, 0.5)}s`));
  }
  document.body.append(fx);
  l.classList.remove('lg-wiggle');
  logoCracks(0);
  l.classList.add('lg-burst');
  setTimeout(() => fx.remove(), 2400);
  setTimeout(() => {
    logoFace('normal'); delete l.dataset.level;
    l.classList.remove('lg-burst'); l.classList.add('lg-regrow');
    logoSound('grow');
  }, 1500);
  setTimeout(() => { l.classList.remove('lg-regrow'); logoFx.busy = false; }, 2300);
}
$('logo').addEventListener('click', () => {
  if (logoFx.busy) return; // no clicks while it shatters and grows back
  const l = $('logo');
  clearTimeout(logoFx.calm);
  if (!prefs.animOn() || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    logoSound('poke', 0); logoFace('giggle');
    logoFx.calm = setTimeout(() => logoFace('normal'), 700);
    return;
  }
  const n = ++logoFx.n;
  if (n >= LOGO_BURST) { logoBurst(); return; }
  logoSound('poke', n);
  logoFace(n < 5 ? 'giggle' : 'scared');
  logoCracks(Math.max(0, n - 4));
  l.dataset.level = n;
  l.style.setProperty('--amp', 6 + n * 2.5);
  l.classList.remove('lg-wiggle'); void l.offsetWidth; l.classList.add('lg-wiggle');
  logoFx.calm = setTimeout(logoCalm, LOGO_CALM);
});

// ---------- the bottom strip: buddies that bounce off the mouse ----------
// Two groups of four run left to right and loop round. Normally the browser runs them as a CSS animation
// (pbRun), which stays smooth while the page is busy. When the mouse comes over the strip, the script takes
// them over from exactly where they are: the pointer is a wall, the first buddy to reach it bumps and turns
// back, then bumps the one behind it, and so on; the ones running away come round and hit it from the other
// side. A second after the mouse leaves, the backward runners hop and turn forward, and once all run forward
// the browser takes them back, again from where they are. With reduced motion they stand still; with
// animations off the strip is hidden (CSS).
const PB = { size: 18, gap: 28, edge: 40, band: 8, calm: 1000, fade: 0.14 };
const parade = { list: [], mode: 'css', ptr: null, wall: null, leftAt: 0, last: 0, rect: null };
const paradeStill = matchMedia('(prefers-reduced-motion: reduce)');
const paradeRing = () => { const W = innerWidth; return { W, L: W + 2 * PB.edge, speed: (W + 300) / 26 }; };
// The same fade at the ends as the pbRun keyframes, for when the script moves them.
const paradeFade = (x, L) => 0.5 * Math.max(0, Math.min(1, (x + PB.edge) / L / PB.fade, (1 - (x + PB.edge) / L) / PB.fade));
function paradeBuild() {
  const { W, L } = paradeRing();
  const groups = [AUTO_COLORS, ['#6ee7a0', FROST, '#a78bfa', '#f5f5f5']];
  parade.list = groups.flatMap((colors, g) => colors.map((c, i) => {
    const e = el('span', 'pb'), face = el('span', 'pb-face');
    face.innerHTML = buddySVG(c, 'normal', PB.size);
    e.append(face); e.dataset.dir = 1;
    return { e, face, dir: 1, x: ((W * 0.3 + g * L / 2 - i * PB.gap) % L + L) % L - PB.edge };
  }));
  $('parade').replaceChildren(...parade.list.map((b) => b.e));
  paradeHandBack();
}
// The browser runs them: each starts its loop at its own place, by a negative delay.
function paradeHandBack() {
  const { W, L, speed } = paradeRing(), dur = L / speed;
  parade.mode = paradeStill.matches ? 'still' : 'css';
  parade.list.forEach((b, i) => {
    b.dir = 1; b.e.dataset.dir = 1; b.face.style.setProperty('--f', 1);
    if (parade.mode === 'still') { // side by side in the middle
      b.e.classList.remove('css-run');
      b.e.style.transform = `translateX(${W / 2 - 4 * PB.gap + i * PB.gap}px)`; b.e.style.opacity = 0.5;
      return;
    }
    b.e.style.setProperty('--dur', `${dur.toFixed(3)}s`);
    b.e.style.setProperty('--delay', `${(-((b.x + PB.edge) / L) * dur).toFixed(3)}s`);
    b.e.style.transform = ''; b.e.style.opacity = '';
    b.e.classList.add('css-run');
  });
}
// The script takes over: read where the browser has each one now, then stop the animation.
function paradeTakeOver() {
  for (const b of parade.list) {
    b.x = new DOMMatrixReadOnly(getComputedStyle(b.e).transform).m41;
    b.e.classList.remove('css-run');
  }
  parade.mode = 'js'; parade.last = 0;
  paradeDraw(paradeRing().L);
  requestAnimationFrame(paradeStep);
}
function paradeDraw(L) {
  for (const b of parade.list) {
    b.e.style.transform = `translateX(${b.x.toFixed(1)}px)`;
    b.e.style.opacity = paradeFade(b.x, L).toFixed(3);
    if (b.e.dataset.dir !== String(b.dir)) { b.e.dataset.dir = b.dir; b.face.style.setProperty('--f', b.dir); }
  }
}
// A bump squashes it, turning forward is a small hop. Run as a one-off animation, so nothing is re-measured.
function paradeBump(b, kind) {
  const f = b.dir, rest = { transform: `scaleX(${f})` };
  b.face.animate(kind === 'bonk' ? [rest, { transform: `scaleX(${0.7 * f}) scaleY(1.15)`, offset: 0.3 }, rest] : [rest, { transform: `scaleX(${f}) translateY(-3px)`, offset: 0.4 }, rest],
    { duration: kind === 'bonk' ? 260 : 300, easing: 'ease-out' });
}
// The strip's place on screen, measured once and again only after a resize.
function paradeRect() {
  if (parade.rect) return parade.rect;
  const r = $('parade').getBoundingClientRect();
  if (r.height) parade.rect = r; // a hidden strip measures as nothing: measure again next time
  return r;
}
const paradeNear = (p) => { const r = paradeRect(); return !!p && p.y >= r.top - PB.band && p.y <= r.bottom + PB.band; };
const paradeShown = () => $('parade').getClientRects().length > 0;
function paradeStep(now) {
  if (parade.mode !== 'js') return;
  if (!paradeShown()) { paradeHandBack(); return; } // a session was opened: nothing to watch
  requestAnimationFrame(paradeStep);
  const dt = Math.min(0.05, (now - (parade.last || now)) / 1000);
  parade.last = now;
  if (!dt || document.body.classList.contains('zooming')) return;
  const { W, L, speed } = paradeRing(), s = PB.size;
  const wall = paradeNear(parade.ptr) ? parade.ptr.x : null;
  if (wall == null && parade.wall != null) parade.leftAt = now;
  parade.wall = wall;
  for (const b of parade.list) {
    b.x += b.dir * speed * dt;
    if (b.x >= W + PB.edge) b.x -= L; else if (b.x < -PB.edge) b.x += L;
    if (wall != null) {
      const c = b.x + s / 2;
      if (b.dir > 0 && c < wall && b.x + s > wall) { b.x = wall - s; b.dir = -1; paradeBump(b, 'bonk'); }
      else if (b.dir < 0 && c > wall && b.x < wall) { b.x = wall; b.dir = 1; paradeBump(b, 'bonk'); }
    } else if (b.dir < 0 && now - parade.leftAt > PB.calm && Math.random() < dt * 5) { b.dir = 1; paradeBump(b, 'hop'); }
  }
  // Buddy against buddy: never overlap, and two running into each other both turn back.
  for (const a of parade.list) {
    for (const b of parade.list) {
      if (a === b) continue;
      const d = ((b.x - a.x) % L + L) % L; // how far b is ahead of a, going right
      if (d >= s) continue;
      const push = (s - d) / 2;
      a.x -= push; b.x += push;
      if (a.dir > 0 && b.dir < 0) { a.dir = -1; b.dir = 1; paradeBump(a, 'bonk'); paradeBump(b, 'bonk'); }
    }
  }
  // A push from a neighbour never moves a buddy through the pointer.
  if (wall != null) for (const b of parade.list) { if (b.x + s / 2 < wall) b.x = Math.min(b.x, wall - s); else b.x = Math.max(b.x, wall); }
  paradeDraw(L);
  if (wall == null && parade.list.every((b) => b.dir === 1)) paradeHandBack(); // all forward again: back to the browser
}
addEventListener('pointermove', (e) => {
  parade.ptr = e.pointerType === 'touch' ? null : { x: e.clientX, y: e.clientY };
  if (parade.mode === 'css' && paradeNear(parade.ptr) && paradeShown()) paradeTakeOver();
}, { passive: true });
addEventListener('pointerout', (e) => { if (!e.relatedTarget) parade.ptr = null; });
addEventListener('blur', () => { parade.ptr = null; });
addEventListener('resize', () => {
  parade.rect = null;
  const { W } = paradeRing();
  if (parade.mode === 'js') { for (const b of parade.list) b.x = Math.min(b.x, W + PB.edge - 1); return; }
  if (parade.mode === 'css' && paradeShown()) for (const b of parade.list) b.x = new DOMMatrixReadOnly(getComputedStyle(b.e).transform).m41;
  paradeHandBack(); // the loop is longer or shorter now
});
paradeStill.addEventListener?.('change', () => paradeHandBack());
paradeBuild();
