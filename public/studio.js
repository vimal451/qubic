// Studio: reshape Qubic from inside Qubic. Each idea gets its own copy and a Claude chat; nothing here
// changes the Qubic you are using. Loaded last (shares app.js globals: $, el, api, refresh, openSession).
(() => {
  const dlg = $('studio');
  $('studioBtn').innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.2 2.2a3.3 3.3 0 0 0-3.9 4.4L2.2 10.7a1.4 1.4 0 0 0 2 2l4.1-4.1a3.3 3.3 0 0 0 4.4-3.9l-2 2-1.6-.4-.4-1.6z"/></svg>';

  let data = null, timer = null, lastKey = '', confirm = null;
  const openOut = new Set(); // ideas whose check output is unfolded
  let list, notice, noteBox, noteMsg;

  const CHAT = { closed: 'Chat closed', working: 'Claude is working', waiting: 'Claude needs you', idle: 'Chat ready' };
  const GOAL = {
    waiting: 'Starting the chat. Your idea is sent once Claude is ready.',
    trust: 'Claude asks whether to trust this new folder. Your idea is sent after you answer.',
    unsent: 'Your idea has not been sent to the chat yet.',
  };
  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const button = (cls, text, fn, title) => {
    const b = el('button', cls, text); b.type = 'button'; if (title) b.title = title;
    b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { toast(e.message); } finally { b.disabled = false; } };
    return b;
  };
  const section = (title, hint, ...kids) => {
    const s = el('section', 'sset'); const h = el('div', 'sset-h'); h.append(el('h3', null, title));
    if (hint) h.append(el('span', null, hint));
    s.append(h, ...kids); return s;
  };

  async function load() {
    try { data = await api('GET', '/api/studio'); } catch (e) { data = { available: false, why: e.message, builds: [] }; }
    draw();
  }
  async function goChat(id) {
    dlg.close();
    await refresh();
    openSession(id);
  }

  function shell() {
    const head = el('div', 'shead2');
    const x = el('button', 'sclose', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = () => dlg.close();
    head.append(el('h2', null, 'Studio'), x);
    const body = el('div', 'sbody');
    const intro = el('p', 'st-intro', 'Change Qubic itself. Each idea gets its own copy of Qubic and a Claude chat to design it with. Try it, check it, keep the parts you like. Nothing here changes the Qubic you are using now.');
    notice = el('div', 'st-notice hidden');

    const name = el('input'); name.id = 'stName'; name.placeholder = 'Bigger chat text'; name.maxLength = 40; name.autocomplete = 'off';
    const goal = el('textarea'); goal.id = 'stGoal'; goal.rows = 3; goal.placeholder = 'What would you like to be different? You can also just start talking in the chat.';
    const err = el('p', 'err');
    const create = el('button', 'solid', 'Create'); create.type = 'button'; create.id = 'stCreate';
    create.onclick = async () => {
      err.textContent = '';
      create.disabled = true; create.textContent = 'Making a copy…';
      try {
        const r = await api('POST', '/api/studio/builds', { name: name.value, goal: goal.value });
        name.value = ''; goal.value = '';
        await goChat(r.id);
      } catch (e) { err.textContent = e.message; } finally { create.disabled = false; create.textContent = 'Create'; }
    };
    const form = el('div', 'scard st-form');
    const l1 = el('label', null, 'Name'); l1.append(name);
    const l2 = el('label', null, 'Your idea'); l2.append(goal);
    const row = el('div', 'st-row'); row.append(err, create);
    form.append(l1, l2, row);

    list = el('div', 'st-list');
    noteBox = el('textarea', 'st-note'); noteBox.id = 'stNote'; noteBox.rows = 8; noteBox.spellcheck = true;
    noteMsg = el('span', 'st-dim');
    const saveNote = button('ghost', 'Save notebook', async () => {
      await api('PUT', '/api/studio/notebook', { text: noteBox.value }); noteMsg.textContent = 'Saved.';
    });
    noteBox.oninput = () => { noteMsg.textContent = 'Not saved yet.'; };
    const nrow = el('div', 'st-row'); nrow.append(noteMsg, saveNote);
    const note = el('div', 'scard st-form'); note.append(noteBox, nrow);

    body.append(intro, notice,
      section('New idea', 'a copy of Qubic and a chat that starts by planning', form),
      section('Your ideas', null, list),
      section('Notebook', 'who you are and what you decided; every Studio chat reads it', note));
    const menu = el('menu'); const done = el('button', 'solid', 'Done'); done.type = 'button'; done.onclick = () => dlg.close();
    menu.append(done);
    dlg.replaceChildren(head, body, menu);
  }

  function draw() {
    if (!data) return;
    const key = JSON.stringify([data, confirm, [...openOut]]);
    if (key === lastKey) return;
    lastKey = key;
    notice.classList.toggle('hidden', data.available && !data.dirty);
    notice.textContent = !data.available ? data.why
      : data.dirty ? `Qubic's folder has ${data.dirty} uncommitted change(s). New ideas start from the last commit (${data.head}), without them.` : '';
    notice.classList.toggle('bad', !data.available);
    $('stCreate').disabled = !data.available;
    if (!data.builds.length) { list.replaceChildren(el('div', 'scard st-empty', 'No ideas yet.')); return; }
    list.replaceChildren(...data.builds.map(idea));
    if (confirm) list.querySelector('.st-confirm')?.scrollIntoView({ block: 'nearest' });
  }

  function idea(b) {
    const card = el('div', 'scard st-idea'); card.dataset.slug = b.slug;
    const top = el('div', 'st-top');
    top.append(el('b', null, b.name), el('code', 'st-branch', b.branch), el('span', 'st-dim', ago(b.createdAt)));
    card.append(top);
    const bits = [CHAT[b.chat] || b.chat];
    if (b.changes != null) bits.push(`${b.changes} changed file${b.changes === 1 ? '' : 's'}`, `${b.commits} commit${b.commits === 1 ? '' : 's'}`);
    card.append(el('div', 'st-dim', bits.join(' · ')));
    if (!b.exists) card.append(el('div', 'st-warn', 'Its folder is gone. Delete the idea to clean up.'));
    if (GOAL[b.goalState]) {
      const g = el('div', 'st-warn', GOAL[b.goalState]);
      if (b.goalState === 'unsent' && b.chat !== 'closed') g.append(' ', button('st-link', 'Send it now', () => api('POST', `/api/studio/builds/${b.slug}/goal`).then(load)));
      if (b.goalState === 'trust') g.append(' ', button('st-link', 'Trust this folder', () => api('POST', `/api/studio/builds/${b.slug}/trust`).then(load), 'Answers "Yes, I trust this folder" (Enter alone would pick "No, exit")'));
      card.append(g);
    }

    const acts = el('div', 'st-actions');
    acts.append(button('solid', 'Open chat', async () => goChat((await api('POST', `/api/studio/builds/${b.slug}/open`)).id)));
    if (b.preview && b.preview.state !== 'failed') {
      const a = el('a', 'ghost st-a', 'Open preview ↗'); a.href = b.preview.url; a.target = '_blank'; a.rel = 'noopener';
      if (b.preview.state !== 'running') a.classList.add('off');
      acts.append(a, button('ghost', 'Stop preview', () => api('DELETE', `/api/studio/builds/${b.slug}/preview`).then(load)));
    } else {
      acts.append(button('ghost', 'Try it', () => api('POST', `/api/studio/builds/${b.slug}/preview`, { kind: 'sample' }).then(load), 'Run this copy with made-up sessions'));
      acts.append(button('ghost', 'Try with real Claude…', async () => { confirm = { slug: b.slug, kind: 'real' }; draw(); }));
    }
    const running = b.check?.state === 'running';
    acts.append(button('ghost', running ? 'Checking…' : 'Run check', () => api('POST', `/api/studio/builds/${b.slug}/check`).then(load)));
    if (running || data.checking) acts.lastChild.disabled = true;
    acts.append(button('ghost st-del', 'Delete…', async () => { confirm = { slug: b.slug, kind: 'delete' }; draw(); }));
    card.append(acts);

    if (b.preview) {
      const p = b.preview;
      const what = p.kind === 'real' ? 'real Claude' : 'sample data';
      card.append(el('div', p.state === 'failed' ? 'st-bad' : 'st-dim',
        p.state === 'running' ? `Preview with ${what} at ${p.url.replace('http://', '')}` : p.state === 'starting' ? `Starting the preview with ${what}…` : 'The preview did not start.'));
      if (p.error) card.append(el('pre', 'st-out', p.error));
    }
    if (b.check) {
      const c = b.check;
      const line = el('div', c.state === 'running' ? 'st-dim' : c.ok ? 'st-ok' : 'st-bad',
        c.state === 'running' ? 'Running npm run check…' : c.ok ? `Check passed in ${Math.round(c.ms / 1000)} s` : `Check failed${c.ms ? ` after ${Math.round(c.ms / 1000)} s` : ''}`);
      card.append(line);
      if (c.changedCheck) card.append(el('div', 'st-warn', 'This idea changed the check itself (tools/ or package.json), so a pass means less. Review those changes.'));
      if (c.output) {
        const det = el('details', 'st-det'); det.open = openOut.has(b.slug);
        det.ontoggle = () => { if (det.open) openOut.add(b.slug); else openOut.delete(b.slug); };
        det.append(el('summary', null, 'Output'), el('pre', 'st-out', c.output));
        card.append(det);
      }
    }
    if (confirm?.slug === b.slug) card.append(confirmBox(b));
    return card;
  }

  function confirmBox(b) {
    const box = el('div', 'st-confirm');
    const cancel = button('ghost', 'Cancel', async () => { confirm = null; draw(); });
    const row = el('div', 'st-row');
    if (confirm.kind === 'real') {
      box.append(el('p', null, 'Sessions you start in this preview run the real Claude Code with your login, in real folders. Its sessions list, data and tmux are separate from your everyday Qubic.'));
      row.append(cancel, button('solid', 'Start real preview', async () => {
        confirm = null; draw();
        await api('POST', `/api/studio/builds/${b.slug}/preview`, { kind: 'real', confirm: true }); await load();
      }));
    } else {
      const files = confirm.files?.length ? `\n${confirm.files.join('\n')}${confirm.dirty > confirm.files.length ? '\n…' : ''}` : '';
      box.append(el('p', null, confirm.dirty
        ? `${confirm.dirty} uncommitted file(s) in this copy will be lost:`
        : `Delete "${b.name}"? Its copy of Qubic and its chat are removed. If it has commits, the branch ${b.branch} is kept.`));
      if (files) box.append(el('pre', 'st-out', files.trim()));
      row.append(cancel, button('solid st-danger', confirm.dirty ? `Discard ${confirm.dirty} file(s) and delete` : 'Delete', async () => {
        // Not api(): a refusal carries the list of files that would be lost.
        const r = await fetch(`/api/studio/builds/${b.slug}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify(confirm.dirty ? { discard: confirm.dirty } : {}) });
        const j = await r.json().catch(() => ({}));
        if (r.status === 409 && j.dirty) { confirm = { slug: b.slug, kind: 'delete', dirty: j.dirty, files: j.files }; draw(); return; }
        if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
        confirm = null;
        toast(j.keptBranch ? `Deleted. Branch ${j.keptBranch} kept (${j.commits} commit${j.commits === 1 ? '' : 's'}).` : 'Deleted.');
        await load();
      }));
    }
    box.append(row);
    return box;
  }

  async function loadNote() {
    try { const n = await api('GET', '/api/studio/notebook'); noteBox.value = n.text; noteMsg.textContent = ''; } catch (e) { noteMsg.textContent = e.message; }
  }

  function open() {
    confirm = null; lastKey = ''; data = null;
    dlg.classList.add('settings', 'studio');
    shell();
    dlg.showModal();
    load(); loadNote();
    clearInterval(timer); timer = setInterval(load, 2000); // only while the dialog is open
  }
  dlg.addEventListener('close', () => { clearInterval(timer); timer = null; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  $('studioBtn').onclick = open;
})();
