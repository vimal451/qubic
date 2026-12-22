// Groups and teams on the home screen. A group is one stacked card until you open it; drop a card on
// another to group them, on a group to add it, or on the empty grid to take it out. A team is a group
// with roles, a goal and shared notes (New → Team, or Make it a team… on a group).
// Loaded after app.js (shares its globals: $, el, api, state, refresh, sessionCard, buddyEl…).
const grp = { roles: [], colors: [], modes: [], mode: 'session', dragId: null };
// Teams is experimental: off (the default) there is no New → Team, Make it a team or team flow.
const teamsOn = () => !!state.experiments?.teams;
{
  const prev = window.onStateChange;
  window.onStateChange = function (a, b) { if (prev) prev.call(this, a, b); document.body.classList.toggle('teams-on', !!b?.experiments?.teams); };
}
const groupById = (id) => (state.groups || []).find((g) => g.id === id);
const membersOf = (g) => state.sessions.filter((s) => s.group?.id === g.id);
const roleShort = (id, g) => grp.roles.find((r) => r.id === id)?.short || g?.team?.custom?.[id]?.name || id;
// Ungrouping deletes the notes for good, so it asks first. Resolves true once done.
async function ungroup(g) {
  const ok = await askUser({ title: g.team ? `End the team “${g.name}”?` : `Ungroup “${g.name}”?`, ok: g.team ? 'End the team' : 'Ungroup', danger: true,
    text: `Its sessions stay as ordinary ones${g.team ? ' and the hand-offs stop' : ''}. The ${g.team ? 'team' : 'group'} notes are deleted and cannot be brought back.` });
  if (!ok) return;
  try { await api('DELETE', `/api/groups/${g.id}`); await refresh(); } catch (e) { toast(e.message); }
}
const newRoleId = () => `x-${Math.random().toString(36).slice(2, 10)}`;
const EDIT_WORD = { all: 'changes code', tests: 'tests only', ci: 'CI and build files', none: 'reports only' };
// The fields of a custom role: its name, whether it may change code, and what it does.
function customFields(cls) {
  const box = el('div', cls);
  const name = el('input', 'cr-name'); name.maxLength = 30; name.placeholder = 'Role name, e.g. Designer'; name.setAttribute('aria-label', 'Custom role name');
  const edits = el('select', 'cr-edits'); edits.setAttribute('aria-label', 'May it change code?');
  edits.append(new Option('Changes code', 'all'), new Option('Reports only', 'none'));
  const job = el('textarea', 'cr-job'); job.rows = 3; job.maxLength = 2000; job.placeholder = 'What this role does, e.g. Design the screens and check them against the requirements.';
  job.setAttribute('aria-label', 'What this role does');
  box.append(name, edits, job);
  box.read = () => ({ name: name.value.trim(), edits: edits.value, job: job.value.trim() });
  box.focusName = () => name.focus();
  return box;
}
const STATUS_WORD = { waiting: 'needs you', working: 'working', idle: 'idle' };
async function loadGroupInfo() {
  try { const j = await api('GET', '/api/groups'); grp.roles = j.roles; grp.colors = j.colors; grp.modes = j.modes || []; grp.models = j.models || []; } catch { /* later */ }
}
const setGroup = (id, body) => api('PATCH', `/api/groups/${id}`, body).then(refresh).catch((e) => toast(e.message));
const GOAL_NOTE = { waiting: 'sending the goal…', trust: 'the first role is asking to trust the folder', unsent: 'goal not sent yet' };

// A team's hand-offs, as its card shows them.
const RUN_WORD = { running: 'running', paused: 'paused', needs: 'needs you', done: 'finished', stopped: 'stopped' };
function runMark(g) {
  const r = g.team?.run;
  if (!r?.state || !RUN_WORD[r.state]) return null;
  const m = el('span', `g-run ${r.state}`, RUN_WORD[r.state]);
  m.title = `${r.text || ''}\nClick to open the team’s Flow.`.trim();
  m.setAttribute('role', 'button'); m.tabIndex = 0;
  m.onclick = (e) => { e.stopPropagation(); openTeamFlow(g.id); };
  m.onkeydown = (e) => { if (e.key === 'Enter') m.onclick(e); };
  return m;
}
function flowBtn(g, cls = 'ghost') {
  const b = el('button', cls, 'Flow'); b.type = 'button'; b.title = 'The team’s hand-offs: who works next, each role’s summary, Pause and the brakes';
  b.onclick = (e) => { e.stopPropagation(); openTeamFlow(g.id); };
  return b;
}
function groupSummary(g, mine) {
  const needs = mine.filter((s) => s.status === 'waiting').length + (g.team?.run?.state === 'needs' ? 1 : 0), working = mine.filter((s) => s.status === 'working').length;
  const bits = [];
  const run = g.team?.run;
  if (run?.text && ['running', 'paused', 'needs', 'done'].includes(run.state)) return { text: `${run.text}${run.open ? ` · ${run.open} open` : ''}`, needs };
  if (needs) bits.push(`${needs} need${needs === 1 ? 's' : ''} you`);
  if (working) bits.push(`${working} working`);
  if (!needs && !working) bits.push('all idle');
  if (g.team && GOAL_NOTE[g.team.goalState]) bits.push(GOAL_NOTE[g.team.goalState]);
  return { text: bits.join(' · '), needs };
}

// ---------- home: a group is one card; opened, its sessions slide out in a drawer under its row ----------
function groupCell(id) {
  const g = groupById(id);
  if (!g) return el('div');
  const mine = membersOf(g);
  const sum = groupSummary(g, mine);
  const c = el('div', `card gcard${sum.needs ? ' needs-you' : ''}${g.open ? ' is-open' : ''}`);
  c.tabIndex = 0; c.dataset.group = g.id; c.dataset.nav = '';
  c.style.setProperty('--gc', g.color);
  c.setAttribute('aria-expanded', String(!!g.open));
  c.title = `${g.name}: ${mine.map((s) => s.name).join(', ')}\nClick to ${g.open ? 'close' : 'open'} the group.`;
  const head = el('div', 'g-head');
  head.append(el('i', 'g-dot'), el('span', 'g-name', g.name), el('span', 'g-count', String(mine.length)));
  if (g.team) head.append(runMark(g) || el('span', 'g-team', 'team'));
  const more = el('button', 'ib g-more', '⋯'); more.type = 'button'; more.title = 'Group options';
  more.onclick = (e) => { e.stopPropagation(); groupOptions(more, g); };
  // its sessions, one line each, the ones that need you first
  const list = el('div', 'g-list');
  const shown = [...mine].sort((a, b) => (b.status === 'waiting') - (a.status === 'waiting')).slice(0, 6);
  for (const s of shown) {
    const r = el('div', `g-row ${s.status || 'idle'}`); r.title = `Open ${s.name}`;
    r.append(buddyEl(s, 20), el('span', 'g-rn', s.name), el('span', 'g-st', STATUS_WORD[s.status] || s.status || ''));
    r.onclick = (e) => { e.stopPropagation(); openSession(s.id); };
    list.append(r);
  }
  if (mine.length > shown.length) list.append(el('div', 'g-more-n', `+${mine.length - shown.length} more`));
  const later = g.team?.later || [];
  for (const lr of later.slice(0, Math.max(0, 6 - shown.length))) { // roles that have not started yet
    const r = el('div', 'g-row later'); r.title = `${lr.name} starts when the work first reaches it`;
    r.append(el('i', 'g-wait'), el('span', 'g-rn', lr.name), el('span', 'g-st', 'starts on its turn'));
    list.append(r);
  }
  const foot = el('div', 'g-foot');
  const alone = el('button', 'st-link g-alone', 'View alone'); alone.type = 'button'; alone.title = 'Show only this group\'s sessions';
  alone.onclick = (e) => { e.stopPropagation(); viewGroupAlone(g.id); };
  foot.append(el('span', `g-sum${sum.needs ? ' needs' : ''}`, sum.text), alone, el('span', 'g-open', g.open ? 'Close ▴' : 'Open ▾'));
  c.append(more, head, list, foot);
  c.onclick = () => toggleOpen(g, !g.open);
  c.onkeydown = (e) => { if (e.key === 'Enter') c.click(); };
  return c;
}

// The drawer of an open group: its heading and its sessions as full cards.
function groupDrawer(g) {
  const mine = membersOf(g), sum = groupSummary(g, mine);
  const p = el('div', 'gdrawer'); p.dataset.group = g.id; p.style.setProperty('--gc', g.color);
  const h = el('div', 'gp-head');
  const fold = el('button', 'ghost icon gp-fold'); fold.type = 'button'; fold.title = 'Close the group';
  fold.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10l4.5-4.5 4.5 4.5"/></svg>';
  fold.setAttribute('aria-label', 'Close the group');
  fold.onclick = () => toggleOpen(g, false);
  const name = el('span', 'g-name', g.name); name.title = 'Double-click to rename';
  name.ondblclick = () => renameGroup(name, g);
  h.append(el('i', 'g-dot'), name, el('em', `gp-sum${sum.needs ? ' needs' : ''}`, sum.text));
  const acts = el('span', 'gp-acts');
  const alone = el('button', 'ghost gp-alone', 'View alone'); alone.type = 'button'; alone.title = 'Show only this group\'s sessions';
  alone.onclick = () => viewGroupAlone(g.id);
  const n = el('button', 'ghost', 'Notes'); n.type = 'button'; n.title = 'Shared notes and rules for this group'; n.onclick = () => openTeamNotes(g.id);
  const more = el('button', 'ghost icon', '⋯'); more.type = 'button'; more.title = 'Group options';
  more.onclick = (e) => { e.stopPropagation(); groupOptions(more, g); };
  acts.append(alone, ...(g.team?.run?.flow ? [flowBtn(g)] : []), n, more, fold); h.append(acts);
  const rm = runMark(g); if (rm) name.after(rm);
  p.append(h, ...mine.map((s) => sessionCard(s, state.sessions.indexOf(s))));
  if (g.team?.later?.length) p.append(el('p', 'gp-later', `Start when the work first reaches them: ${g.team.later.map((x) => x.name).join(', ')}.`));
  if (g.team?.rewire) p.append(el('p', 'gp-later', 'Your team edits apply when the current run ends.'));
  return p;
}
// Called after the home grid is drawn: each open group's drawer goes after the last card of its row.
function placeDrawers() {
  const grid = $('activeGrid');
  if (!grid) return;
  for (const c of [...grid.querySelectorAll(':scope > .gcard.is-open')]) {
    const g = groupById(c.dataset.group); if (!g) continue;
    const row = [...grid.children].filter((x) => !x.classList.contains('gdrawer') && Math.abs(x.offsetTop - c.offsetTop) < 4);
    const d = groupDrawer(g);
    row[row.length - 1].after(d);
    const gr = grid.getBoundingClientRect(), cr = c.getBoundingClientRect();
    d.style.setProperty('--caret-x', `${cr.left - gr.left + cr.width / 2}px`);
  }
}
// Open or close a group: the drawer slides (unless motion is off). One drawer per row: opening a
// group closes the others in its card's row. The 2-second refresh waits while a drawer slides.
let drawerBusy = false;
const groupsBusy = () => drawerBusy;
function slideDrawer(d, opening) {
  if (!d || reduceMotion()) return Promise.resolve();
  const h = d.offsetHeight;
  d.style.overflow = 'hidden';
  const a = d.animate(opening ? [{ height: '0px', opacity: 0 }, { height: `${h}px`, opacity: 1 }] : [{ height: `${h}px`, opacity: 1 }, { height: '0px', opacity: 0 }],
    { duration: 300, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'forwards' });
  return a.finished.then(() => { a.cancel(); d.style.overflow = ''; });
}
async function toggleOpen(g0, open) {
  if (drawerBusy) return;
  drawerBusy = true;
  const g = groupById(g0.id) || g0; // the current copy: the 2-second refresh replaces them
  const saved = api('PATCH', `/api/groups/${g.id}`, { open }).catch((e) => toast(e.message));
  const drawer = (id) => document.querySelector(`.gdrawer[data-group="${id}"]`);
  try {
    if (open) {
      const card = document.querySelector(`.gcard[data-group="${g.id}"]`);
      const sameRow = (x) => { const o = document.querySelector(`.gcard[data-group="${x.id}"]`); return o && card && Math.abs(o.offsetTop - card.offsetTop) < 4; };
      for (const x of (state.groups || []).filter((x) => x.open && x.id !== g.id && sameRow(x))) {
        api('PATCH', `/api/groups/${x.id}`, { open: false }).catch(() => {});
        await slideDrawer(drawer(x.id), false);
        x.open = false;
      }
      g.open = true; renderActive(true);
      await slideDrawer(drawer(g.id), true);
    } else {
      await slideDrawer(drawer(g.id), false);
      g.open = false; renderActive(true);
    }
    await saved;
  } finally { drawerBusy = false; }
}
// Rows change with the window's width: place the drawers again.
let drawerResize = 0;
addEventListener('resize', () => { clearTimeout(drawerResize); drawerResize = setTimeout(() => { if (!drawerBusy && !openId) renderActive(); }, 120); });

function renameGroup(span, g) {
  const inp = el('input', 'rename-input'); inp.value = g.name; inp.maxLength = 30;
  span.replaceWith(inp); inp.focus(); inp.select();
  let done = false;
  const finish = async (ok) => {
    if (done) return; done = true;
    if (ok && inp.value.trim() && inp.value.trim() !== g.name) await setGroup(g.id, { name: inp.value });
    else refresh();
  };
  inp.onkeydown = (e) => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); };
  inp.onblur = () => finish(true);
}

// ---------- dock: a group is one tab; click it to show or hide its sessions' tabs ----------
// (in the tab bar only, as in a browser; separate from opening the group on the home screen)
const DOCK_KEY = 'qubic.dockGroups';
const dockOpenSet = () => { try { return new Set(JSON.parse(localStorage.getItem(DOCK_KEY) || '[]')); } catch { return new Set(); } };
const dockOpen = (id) => dockOpenSet().has(id);
function dockGroupChip(g) {
  const mine = membersOf(g);
  const open = dockOpen(g.id);
  const needs = mine.some((s) => s.status === 'waiting');
  const cur = !open && mine.find((s) => s.id === openId);
  const c = el('button', `chip gchip${open ? ' open' : ''}${cur ? ' active' : ''}${needs ? ' needs-you' : ''}`);
  c.style.setProperty('--gc', g.color);
  c.setAttribute('aria-expanded', String(open));
  c.append(el('span', null, cur ? `${g.name} · ${cur.name}` : g.name));
  if (!open) c.append(el('span', 'pct', String(mine.length)));
  c.title = `${g.name}: ${mine.map((s) => s.name).join(', ')}\n${open ? 'Click to hide its tabs' : 'Click to show its tabs'}`;
  c.onclick = () => {
    const set = dockOpenSet();
    if (set.has(g.id)) set.delete(g.id); else set.add(g.id);
    localStorage.setItem(DOCK_KEY, JSON.stringify([...set]));
    renderDock();
  };
  return c;
}

// ---------- one group alone on the home screen ----------
const ALONE_KEY = 'qubic.groupAlone';
function viewGroupAlone(id) {
  if (id) sessionStorage.setItem(ALONE_KEY, id); else sessionStorage.removeItem(ALONE_KEY);
  if (openId && id) goHome();
  render(); $('home').scrollTop = 0; // the home screen scrolls, not the window
}
// The home screen's content while a group is viewed alone, or null.
function groupAlone() {
  const id = sessionStorage.getItem(ALONE_KEY);
  const g = id && groupById(id);
  if (!g) { if (id && state.groups) sessionStorage.removeItem(ALONE_KEY); return null; }
  const mine = membersOf(g);
  const sum = groupSummary(g, mine);
  const bar = el('div', 'galone-bar'); bar.style.setProperty('--gc', g.color);
  const back = el('button', 'ghost galone-back', '← All sessions'); back.type = 'button'; back.id = 'groupAloneBack';
  back.onclick = () => viewGroupAlone(null);
  const name = el('span', 'g-name', g.name);
  bar.append(back, el('i', 'g-dot'), name, el('span', 'g-count', String(mine.length)));
  if (g.team) bar.append(runMark(g) || el('span', 'g-team', 'Team'));
  bar.append(el('em', `gp-sum${sum.needs ? ' needs' : ''}`, sum.text));
  const acts = el('span', 'gp-acts');
  const n = el('button', 'ghost', 'Notes'); n.type = 'button'; n.onclick = () => openTeamNotes(g.id);
  const more = el('button', 'ghost icon', '⋯'); more.type = 'button'; more.title = 'Group options';
  more.onclick = (e) => { e.stopPropagation(); groupOptions(more, g); };
  acts.append(...(g.team?.run?.flow ? [flowBtn(g)] : []), n, more); bar.append(acts);
  const grid = el('div', 'grid galone'); grid.style.setProperty('--gc', g.color);
  grid.append(...mine.map((s) => sessionCard(s, state.sessions.indexOf(s))));
  if (!mine.length) grid.append(el('p', 'st-dim', 'Every session in this group is closed. Resume the group under Recent on the main view.'));
  return [bar, grid];
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !openId && !floatMenu && !document.querySelector('dialog[open]') && sessionStorage.getItem(ALONE_KEY)) viewGroupAlone(null);
});

// ---------- a small menu next to a button ----------
let floatMenu = null;
function closeFloat() { floatMenu?.remove(); floatMenu = null; }
document.addEventListener('mousedown', (e) => { if (floatMenu && !floatMenu.contains(e.target)) closeFloat(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && floatMenu) closeFloat(); });
function showFloat(anchor, kids) {
  closeFloat();
  const m = el('div', 'gmenu'); m.setAttribute('role', 'menu');
  m.append(...kids);
  document.body.append(m);
  const r = anchor.getBoundingClientRect(), W = document.documentElement.clientWidth;
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = `${Math.max(8, Math.min(W - w - 8, r.right - w))}px`;
  m.style.top = `${r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  floatMenu = m;
  return m;
}
const menuItem = (text, fn, cls) => { const b = el('button', `gm-item${cls ? ` ${cls}` : ''}`, text); b.type = 'button'; b.onclick = async () => { closeFloat(); try { await fn(); } catch (e) { toast(e.message); } }; return b; };

// A new group: ask for its name (and colour) first.
const nameDlg = (() => { const d = el('dialog', 'settings newgroup'); d.id = 'groupName'; d.setAttribute('aria-label', 'New group'); document.body.append(d); d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); return d; })();
function openNewGroup(members) {
  const ss = members.map((id) => state.sessions.find((s) => s.id === id)).filter(Boolean);
  const head = el('div', 'shead2');
  const x = el('button', 'sclose', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = () => nameDlg.close();
  head.append(el('h2', null, 'New group'), x);
  const body = el('div', 'sbody');
  const nameL = el('label', 'mt-l', 'Name');
  const name = el('input', 'gm-name'); name.id = 'groupNameText'; name.maxLength = 30; name.placeholder = 'For example: Payments';
  nameL.append(name);
  let color = grp.colors.find((c) => !(state.groups || []).some((g) => g.color === c)) || grp.colors[0];
  const colors = el('div', 'gm-colors');
  const drawColors = () => colors.replaceChildren(...grp.colors.map((c) => {
    const b = el('button', `gm-sw${c === color ? ' on' : ''}`); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', `Colour ${c}`);
    b.onclick = () => { color = c; drawColors(); };
    return b;
  }));
  drawColors();
  const tellL = el('label', 'ng-tell');
  const tell = el('input'); tell.type = 'checkbox'; tell.checked = true; tell.id = 'groupTell';
  tellL.append(tell, ' Tell these sessions about the group\'s shared notes and rules');
  const err = el('p', 'err');
  body.append(el('p', 'st-dim', ss.map((s) => s.name).join(' + ')), nameL, colors, tellL,
    el('p', 'st-dim', 'Each session in a group reads the group\'s notes and follows its shared rules. Running sessions are sent a short message about them when they are idle; the rest get it when they start.'), err);
  const menu = el('menu');
  const cancel = el('button', 'ghost', 'Cancel'); cancel.type = 'button'; cancel.onclick = () => nameDlg.close();
  const ok = el('button', 'solid', 'Make group'); ok.type = 'button'; ok.id = 'groupNameOk';
  const go = async () => {
    if (!name.value.trim()) { err.textContent = 'Give the group a name.'; name.focus(); return; }
    ok.disabled = true;
    try {
      await api('POST', '/api/groups', { members, name: name.value, color, tell: tell.checked });
      nameDlg.close(); await refresh();
      toast('Grouped. Click the group to open it; Notes has its shared rules.');
    } catch (e) { err.textContent = e.message; } finally { ok.disabled = false; }
  };
  ok.onclick = go;
  name.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
  menu.append(cancel, ok);
  nameDlg.replaceChildren(head, body, menu);
  nameDlg.showModal();
  name.focus();
}

// The card's group button: add to a group, start one, or leave.
function groupMenuFor(anchor, s) {
  const others = (state.groups || []).filter((g) => g.id !== s.group?.id);
  const kids = [el('div', 'gm-h', s.group ? `In ${groupById(s.group.id)?.name || 'a group'}` : 'Add to a group')];
  for (const g of others) {
    const b = menuItem(g.name, async () => { await joinGroup(g.id, s.id); await refresh(); });
    b.prepend(Object.assign(el('i', 'g-dot'), { style: `--gc:${g.color}` }));
    kids.push(b);
  }
  const loose = state.sessions.filter((x) => x.id !== s.id && !x.group);
  if (!s.group && loose.length) {
    kids.push(el('div', 'gm-h', 'New group with'));
    for (const x of loose.slice(0, 8)) kids.push(menuItem(x.name, () => openNewGroup([x.id, s.id])));
  }
  if (s.group) kids.push(menuItem('Remove from group', async () => { await api('DELETE', `/api/groups/${s.group.id}/members/${s.id}`); await refresh(); }));
  if (kids.length === 1) kids.push(el('div', 'gm-note', 'Start another session first, or drag this card onto another.'));
  kids.push(el('div', 'gm-note', 'Tip: drag a card onto another card to group them.'));
  showFloat(anchor, kids);
}

// The group's ⋯ menu: rename, colour, team, close, ungroup.
function groupOptions(anchor, g) {
  const name = el('input', 'gm-name'); name.value = g.name; name.maxLength = 30; name.setAttribute('aria-label', 'Group name');
  name.onkeydown = (e) => { if (e.key === 'Enter') { const v = name.value; closeFloat(); if (v.trim() && v.trim() !== g.name) setGroup(g.id, { name: v }); } };
  const colors = el('div', 'gm-colors');
  for (const c of grp.colors) {
    const b = el('button', `gm-sw${c === g.color ? ' on' : ''}`); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', `Colour ${c}`);
    b.onclick = () => { closeFloat(); setGroup(g.id, { color: c }); };
    colors.append(b);
  }
  const kids = [name, colors];
  kids.push(menuItem(g.open ? 'Close the group' : 'Open the group', () => toggleOpen(g, !g.open)));
  if (sessionStorage.getItem(ALONE_KEY) !== g.id) kids.push(menuItem('View this group alone', () => viewGroupAlone(g.id)));
  kids.push(menuItem(g.team ? 'Team notes and rules' : 'Notes and shared rules', () => openTeamNotes(g.id)));
  if (teamsOn()) kids.push(menuItem(g.team ? 'Edit team…' : 'Make it a team…', () => (g.team ? openEditTeam(g) : openMakeTeam(g))));
  kids.push(menuItem('Close all its sessions', async () => { await api('POST', `/api/groups/${g.id}/close`); await refresh(); }));
  kids.push(menuItem(g.team ? 'Ungroup (ends the team, deletes its notes)' : 'Ungroup (deletes its notes)', () => ungroup(g), 'gm-bad'));
  showFloat(anchor, kids);
  name.focus({ preventScroll: true }); name.select();
}

// ---------- drag and drop ----------
(() => {
  const host = $('active');
  const targetOf = (e) => {
    const t = e.target.closest('#active [data-group], #active .card[data-id]');
    if (t && t.dataset.id === grp.dragId) return null;
    return t || (e.target.closest('#activeGrid') ? $('activeGrid') : null);
  };
  let hint = null;
  const mark = (t) => { if (hint === t) return; hint?.classList.remove('drop-hint'); hint = t; t?.classList.add('drop-hint'); };
  // Undo the drag look on the page itself: a drop back where it started changes nothing, so no redraw clears it.
  const endDrag = () => {
    mark(null); grp.dragId = null;
    document.body.classList.remove('dragging');
    host.querySelectorAll('.dragged').forEach((c) => c.classList.remove('dragged'));
  };
  host.addEventListener('dragstart', (e) => {
    const c = e.target.closest?.('.card[data-id]');
    if (!c) return;
    grp.dragId = c.dataset.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', c.dataset.id);
    requestAnimationFrame(() => { if (grp.dragId !== c.dataset.id) return; document.body.classList.add('dragging'); c.classList.add('dragged'); });
  });
  host.addEventListener('dragover', (e) => {
    if (!grp.dragId) return;
    const t = targetOf(e);
    if (!t) { mark(null); return; }
    const s = state.sessions.find((x) => x.id === grp.dragId);
    // the empty grid only means something for a card that is in a group (take it out)
    if (t.id === 'activeGrid' && !s?.group) { mark(null); return; }
    if (t.dataset.group && t.dataset.group === s?.group?.id) { mark(null); return; }
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    mark(t);
  });
  host.addEventListener('drop', async (e) => {
    const t = hint; const sid = grp.dragId;
    mark(null);
    if (!t || !sid) return;
    e.preventDefault();
    const s = state.sessions.find((x) => x.id === sid);
    try {
      if (t.id === 'activeGrid') await api('DELETE', `/api/groups/${s.group.id}/members/${sid}`);
      else if (t.dataset.group) await joinGroup(t.dataset.group, sid);
      else {
        const other = state.sessions.find((x) => x.id === t.dataset.id);
        if (other?.group) await joinGroup(other.group.id, sid);
        else openNewGroup([other.id, sid]);
      }
    } catch (err) { toast(err.message); }
    endDrag();
    refresh();
  });
  host.addEventListener('dragend', () => {
    endDrag();
    refresh();
  });
})();

// ---------- Recent: a group whose sessions are all closed is one row ----------
function closedGroupRows() {
  const live = new Set(state.sessions.map((s) => s.id));
  const rows = [], hide = new Set();
  for (const g of state.groups || []) {
    if (!g.members.length || g.members.some((sid) => live.has(sid))) continue;
    g.members.forEach((sid) => hide.add(sid));
    const row = el('div', 'row grouprow'); row.style.setProperty('--gc', g.color);
    const acts = el('div', 'acts');
    const resume = el('button', 'ghost', 'Resume group');
    resume.onclick = async () => {
      resume.disabled = true; resume.textContent = 'Starting…';
      try { await api('POST', `/api/groups/${g.id}/resume`); await refresh(); } catch (e) { toast(e.message); resume.disabled = false; resume.textContent = 'Resume group'; }
    };
    acts.append(resume);
    const n = el('button', 'ghost', 'Notes'); n.onclick = () => openTeamNotes(g.id); acts.append(n);
    acts.append(iconBtn('Ungroup (its sessions stay under Recent; the group notes are deleted)', () => ungroup(g)));
    const nm = el('div', 'n'); nm.append(el('i', 'g-dot'), `${g.name}${g.team ? ' · team' : ''}`);
    const names = state.recent.filter((r) => g.members.includes(r.id)).map((r) => (g.team?.roles[r.id] ? roleShort(g.team.roles[r.id], g) : r.name));
    row.append(nm, el('div', 'p', `${g.members.length} session${g.members.length === 1 ? '' : 's'}`), el('div', 'when', names.join(', ')), acts);
    rows.push(row);
  }
  return { rows, hide };
}

// Which Claude model a role uses (Default model: your Claude Code default).
function modelSelect(value, label = 'Which Claude model this role uses') {
  const m = el('select', 'nt-mode nt-model'); m.setAttribute('aria-label', label); m.title = label;
  for (const [v, t] of grp.models || []) m.append(new Option(t, v));
  m.value = value || '';
  return m;
}
// ---------- a team's roles in work order: New → Team (designed) and Edit team ----------
// Each row: name, Leads / Makes / Checks, may it change files, how it asks, ↑ ↓ ✕, what it does, who
// fixes what a check finds. With `players`, also which session plays the role (or a new one).
const KIND_WORD = [['lead', 'Leads'], ['make', 'Makes'], ['check', 'Checks']];
function roleList({ list, rev, revCb, revBack, showRev = () => true, onChange = () => {}, players = null }) {
  const rowsD = () => [...list.querySelectorAll('.nt-d')];
  const kindOf = (row) => row.querySelector('.nt-kind').value;
  function backSelects(holder, choices, chosen, label) {
    holder.replaceChildren();
    if (label) holder.append(el('span', 'nt-bl', label));
    for (let i = 0; i < 2; i++) {
      const sel = el('select', 'nt-mode'); sel.setAttribute('aria-label', `${label || 'Fixes go to'}, choice ${i + 1}`);
      sel.append(new Option(i ? '(no second)' : '(nobody)', ''));
      for (const c of choices) sel.append(new Option(c.name || 'unnamed role', c.id));
      sel.value = choices.some((c) => c.id === chosen[i]) ? chosen[i] : '';
      holder.append(sel);
    }
  }
  const picked = (holder, fallback) => (holder.querySelector('select') ? [...holder.querySelectorAll('select')].map((x) => x.value) : fallback || []);
  // Number the roles, keep "Leads" for the first, offer each check only the roles before it, and
  // each session to one role only.
  function refresh() {
    const rows = rowsD();
    rows.forEach((row, i) => {
      row.querySelector('.nt-num').textContent = `${i + 1}`;
      const k = row.querySelector('.nt-kind');
      k.options[0].disabled = i > 0;
      if (i > 0 && k.value === 'lead') k.value = 'make';
      const holder = row.querySelector('.nt-back');
      const cur = picked(holder, row.wantBack);
      if (kindOf(row) !== 'check') { holder.replaceChildren(); holder.classList.add('hidden'); return; }
      holder.classList.remove('hidden');
      const earlier = rows.slice(0, i).filter((x) => kindOf(x) !== 'check').map((x) => ({ id: x.dataset.role, name: x.querySelector('.nt-dname').value.trim() }));
      backSelects(holder, earlier, cur, 'Sends problems back to');
    });
    if (players) {
      const taken = new Set(rows.map((r) => r.querySelector('.nt-who')?.value).filter((v) => v && v !== 'new'));
      for (const r of rows) for (const o of r.querySelector('.nt-who').options) o.disabled = o.value !== 'new' && o.value !== r.querySelector('.nt-who').value && taken.has(o.value);
    }
    const makers = rows.filter((x) => kindOf(x) === 'make').map((x) => ({ id: x.dataset.role, name: x.querySelector('.nt-dname').value.trim() }));
    backSelects(revBack, makers, picked(revBack, rev.wantBack));
    rev.classList.toggle('hidden', !showRev() || !rows[0] || kindOf(rows[0]) !== 'lead');
    onChange();
  }
  function row(d = {}) {
    const r = el('div', 'nt-role nt-d'); r.dataset.role = d.id || newRoleId(); r.dataset.custom = '1';
    const name = el('input', 'nt-dname'); name.maxLength = 30; name.value = d.name || ''; name.placeholder = 'Role name'; name.setAttribute('aria-label', 'Role name');
    const kind = el('select', 'nt-mode nt-kind'); kind.setAttribute('aria-label', 'What this role does in the flow');
    kind.title = 'Leads: plans the work first. Makes: produces something. Checks: reviews earlier work and sends problems back.';
    for (const [v, t] of KIND_WORD) kind.append(new Option(t, v));
    kind.value = d.kind || 'make';
    const edits = el('select', 'nt-mode nt-dedits'); edits.setAttribute('aria-label', 'May it change files?');
    edits.append(new Option('Changes files', 'all'), new Option('Reports only', 'none'));
    edits.value = d.edits === 'none' ? 'none' : 'all';
    const mode = el('select', 'nt-mode'); mode.setAttribute('aria-label', 'How it asks before acting'); mode.title = 'How this role asks before acting';
    for (const [v, t] of grp.modes) mode.append(new Option(t, v));
    mode.value = d.mode || 'default';
    const model = modelSelect(d.model);
    const btn = (t, title, fn) => { const b = el('button', 'ghost nt-mv', t); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.onclick = fn; return b; };
    const mvs = el('span', 'nt-mvs');
    mvs.append(
      btn('↑', 'Move up', () => { const p = r.previousElementSibling; if (p) p.before(r); refresh(); }),
      btn('↓', 'Move down', () => { const n = r.nextElementSibling; if (n) n.after(r); refresh(); }),
      btn('✕', 'Remove this role', () => { r.remove(); refresh(); }),
    );
    const job = el('textarea', 'nt-brief nt-djob'); job.rows = 2; job.maxLength = 2000; job.value = d.job || '';
    job.placeholder = 'What this role makes or checks, and where it saves its work'; job.setAttribute('aria-label', 'What this role does');
    const back = el('div', 'nt-back hidden');
    const needs = el('div', `nt-needs${d.needs ? '' : ' hidden'}`, d.needs ? `Needs: ${d.needs}` : '');
    r.wantBack = d.back || [];
    kind.onchange = refresh; name.oninput = refresh;
    r.append(el('span', 'nt-num'), name, kind, edits, mode, model, mvs);
    let who = null;
    if (players) {
      who = el('select', 'nt-mode nt-who'); who.setAttribute('aria-label', 'Played by');
      who.title = 'Which session plays this role: one in the group, or a new one started when you save';
      who.append(new Option('Played by: a new session', 'new'), ...players.map((p) => new Option(`Played by: ${p.name}`, p.session)));
      who.value = players.some((p) => p.session === d.session) ? d.session : 'new';
      who.onchange = refresh;
      r.append(who);
    }
    r.append(job, back, needs);
    r.read = () => ({ id: r.dataset.role, role: r.dataset.role, name: name.value.trim(), edits: edits.value, job: job.value.trim(), kind: kind.value, mode: mode.value, model: model.value, back: picked(back).filter(Boolean), session: who?.value });
    return r;
  }
  return { rows: rowsD, refresh, row, picked };
}

// ---------- the New dialog: Session | Team ----------
(() => {
  const form = $('newForm');
  const kind = el('div', 'seg nk'); kind.id = 'fKind'; kind.setAttribute('role', 'tablist');
  const one = el('button', 'on', 'Session'), team = el('button', null, 'Team');
  for (const b of [one, team]) { b.type = 'button'; b.setAttribute('role', 'tab'); }
  kind.append(one, team);
  form.querySelector('h2').after(kind);

  const box = el('div', 'nt hidden'); box.id = 'fTeam';
  const goalL = el('label', null, 'What should the team do?');
  const goal = el('textarea'); goal.id = 'fGoal'; goal.rows = 3; goal.maxLength = 4000;
  goal.placeholder = 'For example: a small todo app with sign-in and reminders. Or: a video factory that animates the videos I describe.';
  goalL.append(goal);
  // The Team Architect: suggests the roles for the goal, what each does and who checks whom.
  const arch = el('div', 'nt-arch');
  const design = el('button', 'ghost', 'Design the team'); design.type = 'button'; design.id = 'fDesign';
  design.title = 'The Team Architect reads your goal and suggests the roles, what each one does and who checks whose work. You can change all of it before starting.';
  const maxSel = el('select', 'nt-mode'); maxSel.id = 'fMax'; maxSel.setAttribute('aria-label', 'The most roles to suggest');
  for (let i = 3; i <= 12; i++) maxSel.append(new Option(`up to ${i} roles`, String(i)));
  maxSel.value = '6';
  const archMsg = el('span', 'nt-archmsg'); archMsg.id = 'fArchMsg';
  arch.append(design, maxSel, archMsg);
  const note = el('p', 'nt-note hidden'); note.id = 'fDesignNote';
  const std = el('button', 'st-link nt-std hidden', 'Use the standard software roles (product manager, developer, QA…)'); std.type = 'button'; std.id = 'fStd';
  // a new team starts with no roles: the Team Architect suggests them, or you add your own
  const empty = el('p', 'nt-empty hidden', 'No roles yet. Say what the team should do and press Design the team for a suggestion, or add roles yourself with + Role.'); empty.id = 'fEmpty';
  std.onclick = () => drawRoles();
  let designed = false;
  const list = el('div', 'nt-roles'); list.id = 'fRoles';
  // A designed team's final review: the lead checks the finished work, and who fixes what it finds.
  const rev = el('div', 'nt-rev hidden'); rev.id = 'fRev';
  const revCb = el('input'); revCb.type = 'checkbox'; revCb.id = 'fReview';
  const revL = el('label', null, 'The lead reviews the finished work. Fixes go to:'); revL.htmlFor = 'fReview';
  const revBack = el('span', 'nt-back');
  rev.append(revCb, revL, revBack);
  const roles = roleList({ list, rev, revCb, revBack, showRev: () => designed, onChange: () => { empty.classList.toggle('hidden', !designed || rowsD().length > 0); showCost(); } });
  const rowsD = roles.rows, refreshDesign = roles.refresh, designRow = roles.row, picked = roles.picked;
  function showDesign(dz) {
    designed = true;
    list.classList.add('designed');
    rev.wantBack = dz.reviewBack || [];
    revBack.replaceChildren();
    list.replaceChildren(...dz.roles.map(designRow));
    revCb.checked = !!dz.review;
    note.textContent = dz.note || ''; note.classList.toggle('hidden', !dz.note);
    std.classList.remove('hidden');
    addCustom.textContent = '+ Role';
    refreshDesign();
  }
  design.onclick = async () => {
    if (!goal.value.trim()) { $('fErr').textContent = 'Say what the team should do first.'; goal.focus(); return; }
    design.disabled = true; $('fErr').textContent = '';
    archMsg.textContent = 'The Team Architect is designing your team (usually 15 to 60 seconds)…';
    try {
      showDesign(await api('POST', '/api/teams/design', { goal: goal.value, max: Number(maxSel.value) }));
      archMsg.textContent = 'Here is the suggested team. Change anything you like.';
    } catch (e) { archMsg.textContent = ''; $('fErr').textContent = e.message; }
    finally { design.disabled = false; }
  };
  const addCustom = el('button', 'st-link nt-add', '+ Custom role'); addCustom.type = 'button'; addCustom.id = 'fAddRole';
  addCustom.onclick = () => {
    if (designed) { const first = !rowsD().length; const row = designRow({ kind: first ? 'lead' : 'make' }); if (first) revCb.checked = true; list.append(row); refreshDesign(); row.querySelector('.nt-dname').focus(); return; }
    const row = el('div', 'nt-role nt-custom'); row.dataset.role = newRoleId(); row.dataset.custom = '1';
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = true; cb.onchange = showCost; cb.setAttribute('aria-label', 'Include this role');
    const f = customFields('nt-cf');
    const rm = el('button', 'st-link', 'Remove'); rm.type = 'button'; rm.onclick = () => { row.remove(); showCost(); };
    const mode = el('select', 'nt-mode'); mode.setAttribute('aria-label', 'Custom role: how it asks before acting');
    for (const [v, t] of grp.modes) mode.append(new Option(t, v));
    row.append(cb, el('span', 'nt-name', 'Custom role'), el('span'), mode, modelSelect('', 'Custom role: which Claude model it uses'), rm, f);
    row.read = f.read;
    list.append(row); showCost(); f.focusName();
  };
  const cost = el('p', 'nt-cost');
  const autoL = el('label', 'nt-auto'); const auto = el('input'); auto.type = 'checkbox'; auto.checked = true; auto.id = 'fAuto';
  autoL.append(auto, el('span', 'nt-autot'));
  const turnL = el('label', 'nt-auto'); const onTurn = el('input'); onTurn.type = 'checkbox'; onTurn.id = 'fOnTurn';
  turnL.append(onTurn, ' Start each role only when the work first reaches it. Lighter for big teams, but a role’s card shows in the group only once it has started.');
  onTurn.onchange = () => showCost();
  const restL = el('label', 'nt-auto'); const rest = el('input'); rest.type = 'checkbox'; rest.id = 'fRest';
  restL.append(rest, ' Close roles while they wait: only the role at work stays open, and each reopens with its conversation when work comes back. Lighter for big teams.');
  auto.onchange = () => showCost();
  box.append(goalL, arch, note, el('div', 'nt-h', 'Roles'), list, empty, rev, addCustom, std, autoL, turnL, restL, cost);
  $('fErr').before(box);

  const count = () => (designed ? rowsD().length : list.querySelectorAll('input[type=checkbox]:checked').length);
  const showCost = () => {
    const n = count();
    autoL.querySelector('.nt-autot').textContent = designed
      ? ' Hand off automatically, in this order: the checks send problems back to whoever fixes them, until done or a brake stops it'
      : ' Hand off automatically: product manager → developer → the checking roles → review, until done or a brake stops it';
    turnL.classList.toggle('hidden', !auto.checked);
    restL.classList.toggle('hidden', !auto.checked || !onTurn.checked);
    cost.textContent = n < 2 ? 'A team needs at least two roles.'
      : auto.checked && onTurn.checked ? `${n} Claude sessions in this folder, grouped. Only the first starts now; each of the others starts when the work first reaches it. Each one uses your Claude limits while it works; the team stops at 80% of your 5-hour usage (change it in the team’s Flow).`
        : `Starts ${n} Claude sessions in this folder, grouped, one after the other. Each one uses your Claude limits while it works${auto.checked ? '; the team stops at 80% of your 5-hour usage (change it in the team’s Flow)' : ''}.`;
  };
  function drawRoles() {
    designed = false;
    list.classList.remove('designed');
    rev.classList.add('hidden'); note.classList.add('hidden'); std.classList.add('hidden'); empty.classList.add('hidden');
    addCustom.textContent = '+ Custom role'; archMsg.textContent = '';
    list.replaceChildren(...grp.roles.map((r) => {
      const row = el('div', 'nt-role'); row.dataset.role = r.id;
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = r.on; cb.id = `fRole-${r.id}`; cb.onchange = showCost;
      const name = el('label', 'nt-name', r.name); name.htmlFor = cb.id;
      const edit = el('button', 'st-link', 'Brief'); edit.type = 'button'; edit.title = 'See or change what this role is told';
      const job = el('textarea', 'nt-brief hidden'); job.rows = 3; job.value = r.job; job.maxLength = 2000;
      edit.onclick = () => { job.classList.toggle('hidden'); if (!job.classList.contains('hidden')) job.focus(); };
      const mode = el('select', 'nt-mode'); mode.setAttribute('aria-label', `${r.name}: how it asks before acting`); mode.title = 'How this role asks before acting';
      for (const [v, t] of grp.modes) mode.append(new Option(t, v));
      mode.value = r.mode || 'default';
      row.append(cb, name, el('span', 'nt-edits', EDIT_WORD[r.edits] || ''), mode, modelSelect('', `${r.name}: which Claude model it uses`), edit, job);
      return row;
    }));
    showCost();
  }
  function setMode(m) {
    grp.mode = m;
    one.classList.toggle('on', m === 'session'); team.classList.toggle('on', m === 'team');
    box.classList.toggle('hidden', m !== 'team');
    $('dlg').classList.toggle('teamdlg', m === 'team');
    form.querySelector('h2').textContent = m === 'team' ? 'New team' : 'New session';
    form.querySelector('label').firstChild.textContent = m === 'team' ? 'Team name ' : 'Name ';
    $('fName').placeholder = m === 'team' ? 'Todo app' : 'Test suite';
    $('fName').maxLength = m === 'team' ? 30 : 40;
    $('fOk').textContent = m === 'team' ? 'Start team' : 'Start';
    $('fErr').textContent = '';
    if (m === 'team' && !list.children.length) (grp.roles.length ? Promise.resolve() : loadGroupInfo()).then(() => showDesign({ roles: [] }));
  }
  one.onclick = () => setMode('session');
  team.onclick = () => setMode('team');
  $('dlg').addEventListener('close', () => setMode('session'));

  window.newTeamMode = () => grp.mode === 'team';
  window.newTeamSubmit = async () => {
    if (designed) return submitDesigned();
    const rows = [...list.querySelectorAll('.nt-role')];
    const roles = rows.filter((r) => r.querySelector('input').checked).map((r) => r.dataset.role);
    const briefs = Object.fromEntries(rows.filter((r) => !r.dataset.custom).map((r) => [r.dataset.role, r.querySelector('textarea').value]));
    const custom = rows.filter((r) => r.dataset.custom && roles.includes(r.dataset.role)).map((r) => ({ id: r.dataset.role, ...r.read() }));
    const modes = Object.fromEntries(rows.filter((r) => r.querySelector('.nt-mode')).map((r) => [r.dataset.role, r.querySelector('.nt-mode').value]));
    const models = Object.fromEntries(rows.filter((r) => r.querySelector('.nt-model')?.value).map((r) => [r.dataset.role, r.querySelector('.nt-model').value]));
    if (roles.length < 2) { $('fErr').textContent = 'A team needs at least two roles.'; return; }
    if (custom.some((c) => !c.name || !c.job)) { $('fErr').textContent = 'Give each custom role a name and say what it does.'; return; }
    $('fOk').disabled = true;
    try {
      await startTeam({ name: $('fName').value, cwd: $('fCwd').value, goal: goal.value, roles, briefs, custom, modes, models, ...startOpts() });
    } catch (err) { $('fErr').textContent = err.message; }
    finally { $('fOk').disabled = false; }
  };
  const startOpts = () => ({ auto: auto.checked, onTurn: auto.checked && onTurn.checked, rest: auto.checked && onTurn.checked && rest.checked });
  async function startTeam(body) {
    await api('POST', '/api/teams', body);
    $('dlg').close();
    $('fName').value = ''; $('fCwd').value = ''; goal.value = ''; closePicker();
    list.replaceChildren(); designed = false; // fresh roles and briefs next time
    await refresh();
    toast(body.onTurn ? 'Team started with its first role. If Claude asks whether to trust the folder, answer it there; each other role starts when the work reaches it.'
      : 'Team started. If Claude asks whether to trust the folder, answer it in the first role; the other roles start after that.');
  }
  async function submitDesigned() {
    const rows = rowsD().map((x) => x.read());
    if (rows.length < 2) { $('fErr').textContent = 'A team needs at least two roles.'; return; }
    if (rows.some((x) => !x.name || !x.job)) { $('fErr').textContent = 'Give each role a name and say what it does.'; return; }
    $('fOk').disabled = true;
    try {
      await startTeam({
        name: $('fName').value, cwd: $('fCwd').value, goal: goal.value, ...startOpts(),
        roles: rows.map((x) => x.id), custom: rows.map(({ id, name, edits, job }) => ({ id, name, edits, job })),
        modes: Object.fromEntries(rows.map((x) => [x.id, x.mode])), models: Object.fromEntries(rows.filter((x) => x.model).map((x) => [x.id, x.model])),
        pipeline: rows.map((x) => ({ role: x.id, kind: x.kind, back: x.back })),
        review: revCb.checked && !rev.classList.contains('hidden'), reviewBack: picked(revBack).filter(Boolean),
      });
    } catch (err) { $('fErr').textContent = err.message; }
    finally { $('fOk').disabled = false; }
  }
})();

// ---------- Make it a team: a goal and a role per session ----------
const teamDlg = (() => { const d = el('dialog', 'settings maketeam'); d.id = 'makeTeam'; d.setAttribute('aria-label', 'Make it a team'); document.body.append(d); d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); return d; })();
// ---------- Edit team: rename, reorder, add or remove roles, and who plays each ----------
// A session joining a team (dropped on it, or Move to group) opens this with it, to give it a role.
async function joinGroup(gid, sid) {
  await api('POST', `/api/groups/${gid}/members`, { session: sid });
  const g = state.groups?.find((x) => x.id === gid);
  if (g?.team && teamsOn()) { await refresh(); const g2 = state.groups.find((x) => x.id === gid); if (g2?.team) openEditTeam(g2, sid); }
}
async function openEditTeam(g, adding = null) {
  if (!grp.roles.length) await loadGroupInfo();
  let lu;
  try { lu = await api('GET', `/api/groups/${g.id}/lineup`); } catch (e) { toast(e.message); return; }
  const head = el('div', 'shead2');
  const x = el('button', 'sclose', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = () => teamDlg.close();
  head.append(el('h2', null, `Edit team · ${g.name}`), x);
  const body = el('div', 'sbody nt');
  const goalL = el('label', 'mt-l', 'What should the team work on?');
  const goal = el('textarea', 'mt-goal'); goal.id = 'etGoal'; goal.rows = 3; goal.maxLength = 4000; goal.value = lu.goal || ''; goalL.append(goal);
  const list = el('div', 'nt-roles designed'); list.id = 'etRoles';
  const rev = el('div', 'nt-rev'); const revCb = el('input'); revCb.type = 'checkbox'; revCb.id = 'etReview';
  const revL = el('label', null, 'The lead reviews the finished work. Fixes go to:'); revL.htmlFor = 'etReview';
  const revBack = el('span', 'nt-back'); rev.append(revCb, revL, revBack);
  rev.wantBack = lu.reviewBack || []; revCb.checked = !!lu.review;
  const players = [...lu.rows.filter((r) => r.session).map((r) => ({ session: r.session, name: r.card || r.name })), ...lu.unassigned];
  const roles = roleList({ list, rev, revCb, revBack, players });
  list.append(...lu.rows.map((r) => roles.row({ id: r.role, ...r })));
  // a session that just joined, or ones without a role: offered as a new role each
  const loose = lu.unassigned.filter((u) => !adding || u.session === adding);
  for (const u of loose) list.append(roles.row({ name: u.name.split(' · ')[0].slice(0, 30), kind: 'make', session: u.session }));
  roles.refresh();
  const add = el('button', 'st-link nt-add', '+ Role'); add.type = 'button'; add.id = 'etAdd';
  add.onclick = () => { const row = roles.row({ kind: 'make' }); list.append(row); roles.refresh(); row.querySelector('.nt-dname').focus(); };
  const note = el('p', 'st-dim', lu.running
    ? 'The team is running: your changes are saved now and the hand-offs are wired again when this run ends.'
    : 'Saving wires the hand-offs again in this order. Each role keeps its history; a renamed role’s card takes the new name; a role played by a new session starts it now.');
  const err = el('p', 'err');
  body.append(goalL, el('div', 'nt-h', 'Roles, in work order'), list, rev, add, note, err);
  const menu = el('menu');
  const cancel = el('button', 'ghost', 'Cancel'); cancel.type = 'button'; cancel.onclick = () => teamDlg.close();
  const ok = el('button', 'solid', 'Save team'); ok.type = 'button'; ok.id = 'etOk';
  ok.onclick = async () => {
    const rows = roles.rows().map((r) => r.read());
    if (rows.length < 2) { err.textContent = 'A team needs at least two roles.'; return; }
    if (rows.some((r) => !r.name || !r.job)) { err.textContent = 'Give each role a name and say what it does.'; return; }
    ok.disabled = true; err.textContent = '';
    try {
      const res = await api('POST', `/api/groups/${g.id}/team/edit`, { goal: goal.value, rows, review: revCb.checked && !rev.classList.contains('hidden'), reviewBack: roles.picked(revBack).filter(Boolean) });
      teamDlg.close(); await refresh();
      toast(`Team saved.${res.applied ? ' The hand-offs follow the new order.' : ' The hand-offs change when the current run ends.'}${res.starting.length ? ` Starting: ${res.starting.join(', ')}.` : ''}`);
    } catch (e) { err.textContent = e.message; }
    finally { ok.disabled = false; }
  };
  menu.append(cancel, ok);
  teamDlg.replaceChildren(head, body, menu);
  teamDlg.classList.add('editteam');
  teamDlg.showModal();
  (adding ? list.lastElementChild?.querySelector('.nt-dname') : goal)?.focus();
}

async function openMakeTeam(g) {
  teamDlg.classList.remove('editteam');
  if (!grp.roles.length) await loadGroupInfo();
  const head = el('div', 'shead2');
  const x = el('button', 'sclose', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = () => teamDlg.close();
  head.append(el('h2', null, `${g.team ? 'Team roles' : 'Make it a team'} · ${g.name}`), x);
  const body = el('div', 'sbody');
  const goalL = el('label', 'mt-l', 'What should the team work on?');
  const goal = el('textarea', 'mt-goal'); goal.id = 'mtGoal'; goal.rows = 3; goal.value = g.team?.goal || ''; goalL.append(goal);
  const rows = el('div', 'mt-rows');
  const all = state.sessions.filter((s) => s.group?.id === g.id);
  const closed = g.members.filter((sid) => !all.some((s) => s.id === sid)).map((sid) => ({ id: sid, name: state.recent.find((r) => r.id === sid)?.name || sid, closed: true }));
  for (const s of [...all, ...closed]) {
    const row = el('div', 'mt-row'); row.dataset.id = s.id;
    const sel2 = el('select'); sel2.setAttribute('aria-label', `Role for ${s.name}`);
    sel2.append(new Option('No role', ''), ...grp.roles.map((r) => new Option(r.name, r.id)),
      ...Object.values(g.team?.custom || {}).map((r) => new Option(r.name, r.id)), new Option('Custom role…', '__new'));
    sel2.value = g.team?.roles[s.id] || '';
    row.append(el('span', 'mt-name', s.name), sel2);
    if (s.closed) row.append(el('span', 'st-dim', 'closed'));
    const f = customFields('mt-cf hidden');
    // a built-in role's brief, to see or change (one per role, shared by the sessions that have it)
    const bl = el('button', 'st-link mt-blink hidden', 'Brief'); bl.type = 'button'; bl.title = 'See or change what this role is told';
    const bt = el('textarea', 'mt-brief hidden'); bt.rows = 3; bt.maxLength = 2000; bt.setAttribute('aria-label', `Brief for ${s.name}`);
    const jobOf = (id) => g.team?.briefs?.[id] || grp.roles.find((r) => r.id === id)?.job || '';
    bl.onclick = () => { bt.classList.toggle('hidden'); if (!bt.classList.contains('hidden')) bt.focus(); };
    row.append(bl, f, bt); row.read = f.read; row.dataset.cid = newRoleId();
    row.brief = () => (grp.roles.some((r) => r.id === sel2.value) && !bt.classList.contains('hidden') ? [sel2.value, bt.value] : null);
    const sync = () => {
      const builtIn = grp.roles.some((r) => r.id === sel2.value);
      bl.classList.toggle('hidden', !builtIn);
      if (!builtIn) bt.classList.add('hidden');
      bt.value = jobOf(sel2.value);
      f.classList.toggle('hidden', sel2.value !== '__new');
      if (sel2.value === '__new') f.focusName();
    };
    sel2.onchange = sync;
    bl.classList.toggle('hidden', !grp.roles.some((r) => r.id === sel2.value)); bt.value = jobOf(sel2.value);
    rows.append(row);
  }
  const err = el('p', 'err');
  body.append(goalL, el('div', 'nt-h', 'Roles'), rows,
    el('p', 'st-dim', 'Running sessions are told their role now. Their full brief and permission settings apply from their next start (Close the group, then Resume group). Shared team notes are created.'), err);
  const menu = el('menu');
  const cancel = el('button', 'ghost', 'Cancel'); cancel.type = 'button'; cancel.onclick = () => teamDlg.close();
  const ok = el('button', 'solid', g.team ? 'Save roles' : 'Make it a team'); ok.type = 'button'; ok.id = 'mtOk';
  ok.onclick = async () => {
    const all2 = [...rows.querySelectorAll('.mt-row')];
    const isNew = (r) => r.querySelector('select').value === '__new';
    const roles = Object.fromEntries(all2.map((r) => [r.dataset.id, isNew(r) ? r.dataset.cid : r.querySelector('select').value]));
    const custom = all2.filter(isNew).map((r) => ({ id: r.dataset.cid, ...r.read() }));
    if (custom.some((c) => !c.name || !c.job)) { err.textContent = 'Give each custom role a name and say what it does.'; return; }
    // briefs: what the dialog shows for each role (an opened Brief wins over the saved one)
    const briefs = { ...(g.team?.briefs || {}) };
    for (const r of all2) { const b = r.brief(); if (b) briefs[b[0]] = b[1]; }
    ok.disabled = true; err.textContent = '';
    try { await api('POST', `/api/groups/${g.id}/team`, { goal: goal.value, roles, custom, briefs }); teamDlg.close(); await refresh(); toast('The group is a team. Its sessions are being told their roles.'); }
    catch (e) { err.textContent = e.message; }
    finally { ok.disabled = false; }
  };
  menu.append(cancel, ok);
  teamDlg.replaceChildren(head, body, menu);
  teamDlg.showModal();
  goal.focus();
}

// ---------- team notes ----------
const teamNotesDlg = (() => { const d = el('dialog', 'settings teamnotes'); d.id = 'teamNotes'; d.setAttribute('aria-label', 'Team notes'); document.body.append(d); d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); return d; })();
async function openTeamNotes(id) {
  const g = groupById(id);
  let j; try { j = await api('GET', `/api/groups/${id}/notes`); } catch (e) { toast(e.message); return; }
  const head = el('div', 'shead2');
  const x = el('button', 'sclose', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = () => teamNotesDlg.close();
  head.append(el('h2', null, `${g?.team ? 'Team' : 'Group'} notes · ${g?.name || ''}`), x);
  const body = el('div', 'sbody');
  const box = el('textarea', 'st-note'); box.id = 'teamNotesText'; box.value = j.text; box.spellcheck = true;
  const msg = el('span', 'st-dim', g?.team ? 'Every role reads these before a task, follows the shared rules and writes in its own section.' : 'Every session in the group reads these before a task and follows the shared rules.');
  box.oninput = () => { msg.textContent = 'Not saved yet.'; };
  body.append(box, el('p', 'st-dim tn-path', j.path));
  const menu = el('menu');
  const save = el('button', 'solid', 'Save'); save.type = 'button';
  save.onclick = async () => {
    save.disabled = true;
    try { await api('PUT', `/api/groups/${id}/notes`, { text: box.value }); msg.textContent = 'Saved.'; } catch (e) { msg.textContent = e.message; }
    finally { save.disabled = false; }
  };
  const done = el('button', 'ghost', 'Close'); done.type = 'button'; done.onclick = () => teamNotesDlg.close();
  menu.append(msg, done, save);
  teamNotesDlg.replaceChildren(head, body, menu);
  teamNotesDlg.showModal();
}

loadGroupInfo().then(() => { if (state.groups?.length) refresh(); });
