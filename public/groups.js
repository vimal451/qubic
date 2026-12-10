// Groups on the home screen. A group is one card; opened, its sessions slide out in a drawer under its
// row. Drop a card on another to group them, on a group to add it, or on the empty grid to take it out.
// Loaded after app.js (shares its globals: $, el, api, state, refresh, sessionCard, buddyEl…).
const grp = { colors: [], dragId: null };
const groupById = (id) => (state.groups || []).find((g) => g.id === id);
const membersOf = (g) => state.sessions.filter((s) => s.group?.id === g.id);
const STATUS_WORD = { waiting: 'needs you', working: 'working', idle: 'idle' };
async function loadGroupInfo() {
  try { const j = await api('GET', '/api/groups'); grp.colors = j.colors; } catch { /* later */ }
}
const setGroup = (id, body) => api('PATCH', `/api/groups/${id}`, body).then(refresh).catch((e) => toast(e.message));

function groupSummary(g, mine) {
  const needs = mine.filter((s) => s.status === 'waiting').length, working = mine.filter((s) => s.status === 'working').length;
  const bits = [];
  if (needs) bits.push(`${needs} need${needs === 1 ? 's' : ''} you`);
  if (working) bits.push(`${working} working`);
  if (!needs && !working) bits.push('all idle');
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
  const n = el('button', 'ghost', 'Notes'); n.type = 'button'; n.title = 'Shared notes and rules for this group'; n.onclick = () => openGroupNotes(g.id);
  const more = el('button', 'ghost icon', '⋯'); more.type = 'button'; more.title = 'Group options';
  more.onclick = (e) => { e.stopPropagation(); groupOptions(more, g); };
  acts.append(alone, n, more, fold); h.append(acts);
  p.append(h, ...mine.map((s) => sessionCard(s, state.sessions.indexOf(s))));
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
  bar.append(el('em', `gp-sum${sum.needs ? ' needs' : ''}`, sum.text));
  const acts = el('span', 'gp-acts');
  const n = el('button', 'ghost', 'Notes'); n.type = 'button'; n.onclick = () => openGroupNotes(g.id);
  const more = el('button', 'ghost icon', '⋯'); more.type = 'button'; more.title = 'Group options';
  more.onclick = (e) => { e.stopPropagation(); groupOptions(more, g); };
  acts.append(n, more); bar.append(acts);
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
    const b = menuItem(g.name, async () => { await api('POST', `/api/groups/${g.id}/members`, { session: s.id }); await refresh(); });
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

// The group's ⋯ menu: rename, colour, notes, close, ungroup.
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
  kids.push(menuItem('Notes and shared rules', () => openGroupNotes(g.id)));
  kids.push(menuItem('Close all its sessions', async () => { await api('POST', `/api/groups/${g.id}/close`); await refresh(); }));
  kids.push(menuItem('Ungroup (deletes its notes)', async () => { await api('DELETE', `/api/groups/${g.id}`); await refresh(); }, 'gm-bad'));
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
      else if (t.dataset.group) await api('POST', `/api/groups/${t.dataset.group}/members`, { session: sid });
      else {
        const other = state.sessions.find((x) => x.id === t.dataset.id);
        if (other?.group) await api('POST', `/api/groups/${other.group.id}/members`, { session: sid });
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
    const n = el('button', 'ghost', 'Notes'); n.onclick = () => openGroupNotes(g.id); acts.append(n);
    acts.append(iconBtn('Ungroup (its sessions stay under Recent; the group notes are deleted)', async () => {
      try { await api('DELETE', `/api/groups/${g.id}`); await refresh(); } catch (e) { toast(e.message); }
    }));
    const nm = el('div', 'n'); nm.append(el('i', 'g-dot'), g.name);
    const names = state.recent.filter((r) => g.members.includes(r.id)).map((r) => r.name);
    row.append(nm, el('div', 'p', `${g.members.length} session${g.members.length === 1 ? '' : 's'}`), el('div', 'when', names.join(', ')), acts);
    rows.push(row);
  }
  return { rows, hide };
}

// ---------- group notes ----------
const groupNotesDlg = (() => { const d = el('dialog', 'settings groupnotes'); d.id = 'groupNotes'; d.setAttribute('aria-label', 'Group notes'); document.body.append(d); d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); return d; })();
async function openGroupNotes(id) {
  const g = groupById(id);
  let j; try { j = await api('GET', `/api/groups/${id}/notes`); } catch (e) { toast(e.message); return; }
  const head = el('div', 'shead2');
  const x = el('button', 'sclose', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = () => groupNotesDlg.close();
  head.append(el('h2', null, `Group notes · ${g?.name || ''}`), x);
  const body = el('div', 'sbody');
  const box = el('textarea', 'st-note'); box.id = 'groupNotesText'; box.value = j.text; box.spellcheck = true;
  const msg = el('span', 'st-dim', 'Every session in the group reads these before a task and follows the shared rules.');
  box.oninput = () => { msg.textContent = 'Not saved yet.'; };
  body.append(box, el('p', 'st-dim tn-path', j.path));
  const menu = el('menu');
  const save = el('button', 'solid', 'Save'); save.type = 'button';
  save.onclick = async () => {
    save.disabled = true;
    try { await api('PUT', `/api/groups/${id}/notes`, { text: box.value }); msg.textContent = 'Saved.'; } catch (e) { msg.textContent = e.message; }
    finally { save.disabled = false; }
  };
  const done = el('button', 'ghost', 'Close'); done.type = 'button'; done.onclick = () => groupNotesDlg.close();
  menu.append(msg, done, save);
  groupNotesDlg.replaceChildren(head, body, menu);
  groupNotesDlg.showModal();
}

loadGroupInfo().then(() => { if (state.groups?.length) refresh(); });
