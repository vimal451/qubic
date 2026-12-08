// Lab: reshape Qubic from inside Qubic. Each idea gets its own copy and a Claude chat; nothing here
// changes the Qubic you are using. Loaded last (shares app.js globals: $, el, api, refresh, openSession).
const MADE_BY = 'Proudly made with AI, to work with AI';
(() => {
  const dlg = $('lab');
  $('labBtn').innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5.6 1.6h4.8M6.6 1.6v4.3L2.8 12.5a1.2 1.2 0 0 0 1 1.9h8.4a1.2 1.2 0 0 0 1-1.9L9.4 5.9V1.6"/><path d="M4.5 9.6h7"/></svg>';

  let data = null, ver = null, mods = null, timer = null, lastKey = '', confirm = null, waiting = null;
  const openOut = new Set(); // ideas whose check output is unfolded
  const kept = {}; // slug -> message after Keep it
  let sh = null; // the share form being filled in (kept out of the redraw key so typing is not lost)
  let list, notice, noteBox, noteMsg, verBox, modBox;

  const CHAT = { closed: 'Chat closed', working: 'Claude is working', waiting: 'Claude needs you', idle: 'Chat ready' };
  const GOAL = {
    waiting: 'Starting the chat. Your idea is sent once Claude is ready.',
    trust: 'Claude asks whether to trust this new folder. Your idea is sent after you answer.',
    unsent: 'Your idea has not been sent to the chat yet.',
  };
  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  // While a button works it is dimmed with a spinning ring (as the index button does). busy: the label
  // while it works, for buttons that wait on the network or a restart. Those stay busy for at least a
  // moment, so a quick answer still shows, and through Lab's redraws every 2 s (the redrawn button
  // starts busy too), so a long update does not look like nothing is happening.
  const working = new Set(); // busy labels of buttons still working
  const BUSY_MIN_MS = 600;
  const setBusy = (b, on, text, busy) => { b.disabled = on; b.classList.toggle('busy', on); if (busy) b.textContent = on ? busy : text; };
  const button = (cls, text, fn, title, busy) => {
    const b = el('button', cls, text); b.type = 'button'; if (title) b.title = title;
    if (busy) { b.dataset.busy = busy; if (working.has(busy)) setBusy(b, true, text, busy); }
    b.onclick = async () => {
      const t0 = Date.now();
      setBusy(b, true, text, busy); if (busy) working.add(busy);
      try {
        await fn();
        if (busy) await new Promise((r) => setTimeout(r, BUSY_MIN_MS - (Date.now() - t0)));
      } catch (e) { toast(e.message); } finally {
        working.delete(busy);
        setBusy(b, false, text, busy);
        // a redraw while it worked made a new copy of this button: settle that one too
        if (busy) dlg.querySelectorAll(`button.busy[data-busy="${busy}"]`).forEach((x) => setBusy(x, false, text, busy));
      }
    };
    return b;
  };
  const section = (title, hint, ...kids) => {
    const s = el('section', 'sset'); const h = el('div', 'sset-h'); h.append(el('h3', null, title));
    if (hint) h.append(el('span', null, hint));
    s.append(h, ...kids); return s;
  };

  async function load() {
    if (waiting) return;
    try { data = await api('GET', '/api/lab'); } catch (e) { data = { available: false, why: e.message, builds: [] }; }
    [ver, mods] = await Promise.all([
      data.available ? api('GET', '/api/lab/version').catch((e) => ({ error: e.message })) : null,
      api('GET', '/api/mods').catch((e) => ({ error: e.message, mods: [] })),
    ]);
    draw();
  }
  const redraw = () => { lastKey = ''; draw(); };

  // Qubic restarts on another version: wait for the guard to report, then reload the page.
  // done: said after the reload, once Qubic confirms the new version started.
  function waitRestart(what, done) {
    const t0 = Date.now();
    sessionStorage.setItem('qubic.restarted', done);
    waiting = what; redraw();
    const tick = async () => {
      try {
        const v = await api('GET', '/api/lab/version');
        if (v.guard && v.guard.state !== 'switching' && v.guard.at >= t0 - 1000) { location.reload(); return; }
      } catch { /* restarting */ }
      // A version with other packages installs them before it starts: allow a few minutes.
      if (Date.now() - t0 > 300000) { waiting = null; sessionStorage.removeItem('qubic.restarted'); toast('Qubic is taking too long to restart. Reload the page.'); redraw(); return; }
      setTimeout(tick, 1000);
    };
    setTimeout(tick, 1500);
  }
  async function createIdea(text) {
    const r = await api('POST', '/api/lab/builds', { prompt: text });
    await goChat(r.id);
  }
  async function goChat(id) {
    dlg.close();
    await refresh();
    openSession(id);
  }

  function shell() {
    const head = el('div', 'shead2');
    const x = el('button', 'sclose', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = () => dlg.close();
    head.append(el('h2', null, 'Lab'), x);
    const body = el('div', 'sbody');
    const intro = el('p', 'st-intro', 'Change Qubic itself. Each idea gets its own copy of Qubic and a Claude chat to design it with. Try it, check it, keep the parts you like. Nothing here changes the Qubic you are using now.');
    notice = el('div', 'st-notice hidden');

    const prompt = el('textarea'); prompt.id = 'stPrompt'; prompt.rows = 3;
    prompt.placeholder = 'For example: make the chat text bigger, or add a button that runs my tests.';
    const err = el('p', 'err');
    const create = el('button', 'solid', 'Start'); create.type = 'button'; create.id = 'stCreate';
    create.onclick = async () => {
      err.textContent = '';
      if (!prompt.value.trim()) { err.textContent = 'Say what you would like to change.'; prompt.focus(); return; }
      create.disabled = true; create.textContent = 'Making a copy…';
      try { await createIdea(prompt.value); prompt.value = ''; }
      catch (e) { err.textContent = e.message; } finally { create.disabled = false; create.textContent = 'Start'; }
    };
    prompt.onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); create.click(); } };
    const form = el('div', 'scard st-form');
    const fromRecipe = el('button', 'st-link', 'Start from a recipe…'); fromRecipe.type = 'button';
    const row = el('div', 'st-row'); row.append(fromRecipe, err, create);
    const rbox = el('div', 'st-row hidden'); rbox.id = 'stRecipeRow';
    const rpath = el('input'); rpath.id = 'stRecipe'; rpath.placeholder = 'Folder of a recipe someone shared, e.g. ~/Downloads/bigger-chat-text';
    const rgo = button('ghost', 'Start', async () => {
      if (!rpath.value.trim()) { rpath.focus(); return; }
      const r = await api('POST', '/api/lab/recipes/import', { path: rpath.value }); rpath.value = ''; await goChat(r.id);
    });
    rbox.append(rpath, rgo);
    fromRecipe.onclick = () => { rbox.classList.toggle('hidden'); rpath.focus(); };
    form.append(prompt, row, rbox);
    verBox = el('div', 'st-verbox');
    modBox = el('div', 'st-list');

    list = el('div', 'st-list');
    noteBox = el('textarea', 'st-note'); noteBox.id = 'stNote'; noteBox.rows = 8; noteBox.spellcheck = true;
    noteMsg = el('span', 'st-dim');
    const saveNote = button('ghost', 'Save notebook', async () => {
      await api('PUT', '/api/lab/notebook', { text: noteBox.value }); noteMsg.textContent = 'Saved.';
    });
    noteBox.oninput = () => { noteMsg.textContent = 'Not saved yet.'; };
    const nrow = el('div', 'st-row'); nrow.append(noteMsg, saveNote);
    const note = el('div', 'scard st-form'); note.append(noteBox, nrow);

    body.append(intro, notice,
      section('What would you like to change?', 'one sentence is enough; Claude plans it with you first', form),
      section('Your ideas', null, list),
      section('Your Qubic', 'the version you run; you can always go back', verBox),
      section('Mods', 'small additions that survive updates', modBox),
      section('Notebook', 'who you are and what you decided; every Lab chat reads it', note));
    const menu = el('menu'); const done = el('button', 'solid', 'Done'); done.type = 'button'; done.onclick = () => dlg.close();
    menu.append(el('span', 'madeby', MADE_BY), done);
    dlg.replaceChildren(head, body, menu);
  }

  function draw() {
    if (!data) return;
    const key = JSON.stringify([data, ver, mods, confirm, [...openOut], kept, waiting]);
    if (key === lastKey) return;
    lastKey = key;
    drawVersion(); drawMods();
    if (confirm) verBox.querySelector('.st-confirm')?.scrollIntoView({ block: 'nearest' }); // Update…, Use my version…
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
      if (b.goalState === 'unsent' && b.chat !== 'closed') g.append(' ', button('st-link', 'Send it now', () => api('POST', `/api/lab/builds/${b.slug}/goal`).then(load)));
      if (b.goalState === 'trust') g.append(' ', button('st-link', 'Trust this folder', () => api('POST', `/api/lab/builds/${b.slug}/trust`).then(load), 'Answers "Yes, I trust this folder" (Enter alone would pick "No, exit")'));
      card.append(g);
    }

    const acts = el('div', 'st-actions');
    acts.append(button('solid', 'Open chat', async () => goChat((await api('POST', `/api/lab/builds/${b.slug}/open`)).id)));
    if (b.preview && b.preview.state !== 'failed') {
      const a = el('a', 'ghost st-a', 'Open preview ↗'); a.href = b.preview.url; a.target = '_blank'; a.rel = 'noopener';
      if (b.preview.state !== 'running') a.classList.add('off');
      acts.append(a, button('ghost', 'Stop preview', () => api('DELETE', `/api/lab/builds/${b.slug}/preview`).then(load)));
    } else {
      acts.append(button('ghost', 'Try it', () => api('POST', `/api/lab/builds/${b.slug}/preview`, { kind: 'sample' }).then(load), 'Run this copy with made-up sessions'));
      acts.append(button('ghost', 'Try with real Claude…', async () => { confirm = { slug: b.slug, kind: 'real' }; draw(); }));
    }
    const running = b.check?.state === 'running';
    acts.append(button('ghost', running ? 'Checking…' : 'Run check', () => api('POST', `/api/lab/builds/${b.slug}/check`).then(load)));
    if (running || data.checking) acts.lastChild.disabled = true;
    if (b.commits > 0 && b.onlyMods?.length) {
      acts.append(button('ghost', 'Install as mod', async () => {
        for (const name of b.onlyMods) await api('POST', `/api/lab/builds/${b.slug}/install-mod`, { name });
        kept[b.slug] = `Installed as mod: ${b.onlyMods.join(', ')}. Approve it under Mods to turn it on.`; await load();
      }, 'This idea only adds a mod. Installed mods survive updates; you approve it before it runs'));
    }
    if (b.commits > 0) {
      acts.append(button('ghost', 'Keep it', async () => {
        kept[b.slug] = 'Combining it with your version and checking it…'; redraw();
        try {
          const r = await api('POST', `/api/lab/builds/${b.slug}/keep`);
          kept[b.slug] = `Kept in your version (${r.commit}). Use "Use my version" below to run it.`;
        } catch (e) { kept[b.slug] = `Not kept: ${e.message}`; throw e; } finally { await load(); }
      }, 'Add this idea\'s commits to your own version of Qubic (checked first)'));
      acts.append(button('ghost', 'Share…', () => openShare(b.slug)));
    }
    acts.append(button('ghost st-del', 'Delete…', async () => { confirm = { slug: b.slug, kind: 'delete' }; draw(); }));
    card.append(acts);
    if (kept[b.slug]) card.append(el('div', kept[b.slug].startsWith('Not') ? 'st-bad' : 'st-ok', kept[b.slug]));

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
    if (confirm?.slug === b.slug) card.append(confirm.kind === 'share' ? shareBox() : confirmBox(b));
    return card;
  }

  // ---------- Your Qubic ----------
  const LABEL = { stock: 'stock Qubic', mine: 'your version' };
  function drawVersion() {
    const box = el('div', 'scard st-form'); box.id = 'stVersion';
    if (!data.available) { box.append(el('div', 'st-dim', 'Not available here.')); verBox.replaceChildren(box); return; }
    if (!ver) { box.append(el('div', 'st-dim', 'Loading…')); verBox.replaceChildren(box); return; }
    if (ver.error) { box.append(el('div', 'st-bad', ver.error)); verBox.replaceChildren(box); return; }
    if (waiting) { box.append(el('div', 'st-warn', `${waiting} Qubic restarts; this page reloads by itself. Your sessions keep running.`)); verBox.replaceChildren(box); return; }
    const r = ver.running;
    box.append(el('div', null, `Running ${LABEL[r.label] || r.label} (${r.commit})${r.safe ? ', without mods' : ''}.`));
    if (r.label === 'mine') box.append(el('div', 'st-dim', 'While your version runs, Qubic\'s folder is on it rather than on a branch. Change Qubic through Lab ideas, or go back to stock before editing its code by hand.'));
    box.append(el('div', 'st-dim', ver.mine ? `Your version: ${ver.mine.ahead} commit${ver.mine.ahead === 1 ? '' : 's'} on top of stock (${ver.stock.branch}).` : 'You have no version of your own yet. Keep an idea to start one.'));
    const g = ver.guard;
    if (g?.state === 'failed') {
      box.append(el('div', 'st-bad', g.tried ? `"${LABEL[g.tried] || g.tried}" did not start, so Qubic went back.` : 'The last switch did not work.'));
      if (g.reason) { const det = el('details', 'st-det'); det.append(el('summary', null, 'Why'), el('pre', 'st-out', g.reason)); box.append(det); }
    }
    if (ver.packages?.length) box.append(el('div', 'st-warn', `Qubic's packages are out of date (${ver.packages.slice(0, 3).join(', ')}${ver.packages.length > 3 ? ', …' : ''}). Run npm install in Qubic's folder, then qubic restart.`));
    if (ver.data?.newer) box.append(el('div', 'st-warn', `The data folder was written by a newer Qubic (format ${ver.data.stored}; this one reads ${ver.data.format}). Some things may look wrong. Backups are below.`));
    if (ver.upstream) {
      const u = ver.upstream;
      box.append(el('div', 'st-dim', u.behind ? `${u.behind} update${u.behind === 1 ? '' : 's'} from ${u.ref}.` : `Up to date with ${u.ref}${u.fetchedAt ? ` (looked ${ago(u.fetchedAt)})` : ''}.`));
    }
    const acts = el('div', 'st-actions');
    const sw = (to) => async () => { confirm = { kind: 'switch', to }; redraw(); };
    if (ver.mine && r.label !== 'mine') acts.append(button('solid', 'Use my version…', sw('mine')));
    if (r.label !== 'stock') acts.append(button('ghost', 'Back to stock…', sw('stock')));
    acts.append(button('ghost', r.safe ? 'Restart with mods' : 'Restart without mods', async () => {
      await api('POST', '/api/lab/version/restart', { safe: !r.safe }); waitRestart(r.safe ? 'Turning mods back on.' : 'Turning mods off.', r.safe ? 'Restarted with mods.' : 'Restarted without mods.');
    }));
    if (ver.upstream) acts.append(button('ghost', 'Look for updates', async () => {
      ver = await api('POST', '/api/lab/version/fetch'); redraw();
      const n = ver.upstream?.behind;
      toast(n ? `${n} update${n === 1 ? '' : 's'} found.` : 'Qubic is up to date.');
    }, 'Asks where Qubic came from for new commits (needs the network)', 'Looking…'));
    if (ver.upstream?.behind) acts.append(button('ghost', 'Update…', async () => { confirm = { kind: 'update' }; redraw(); }));
    if (ver.mine) acts.append(button('ghost', 'Share my version…', () => openShare('mine')));
    box.append(acts);
    if (confirm?.kind === 'switch' || confirm?.kind === 'update' || confirm?.kind === 'restore') box.append(versionConfirm());
    if (confirm?.mine) box.append(shareBox());
    const det = el('details', 'st-det');
    det.append(el('summary', null, 'If Qubic will not open'),
      el('p', 'st-dim', 'In a terminal, run this. It goes back to stock Qubic without mods, whatever state Qubic is in:'),
      el('pre', 'st-out', `qubic rescue\n# or\n${ver.rescue}`));
    if (ver.backups?.length) {
      det.append(el('p', 'st-dim', 'Your data is saved before every switch. Put back:'));
      for (const name of ver.backups) {
        const row = el('div', 'st-row'); row.append(el('code', null, name), button('st-link', 'Restore…', async () => { confirm = { kind: 'restore', backup: name }; redraw(); }));
        det.append(row);
      }
    }
    box.append(det);
    verBox.replaceChildren(box);
  }

  function versionConfirm() {
    const box = el('div', 'st-confirm');
    const cancel = button('ghost', 'Cancel', async () => { confirm = null; redraw(); });
    const row = el('div', 'st-row');
    if (confirm.kind === 'switch') {
      box.append(el('p', null, `Qubic restarts on ${LABEL[confirm.to]}. Your sessions keep running. Your data is saved first, and if this version does not start within 30 seconds, Qubic goes back by itself.`));
      row.append(cancel, button('solid', confirm.to === 'mine' ? 'Use my version' : 'Back to stock', async () => {
        const to = confirm.to; confirm = null;
        await api('POST', '/api/lab/version/switch', { to }); waitRestart(`Switching to ${LABEL[to]}.`, `Now running ${LABEL[to]}.`);
      }));
    } else if (confirm.kind === 'update') {
      box.append(el('p', null, `Take ${ver.upstream.behind} update(s) from ${ver.upstream.ref}.${ver.mine ? ' They are combined with your version and checked first; if that fails, nothing changes.' : ''} Then Qubic restarts. If the update needs other packages, they are installed first (this needs the internet and can take a minute).`));
      row.append(cancel, button('solid', 'Update', async () => {
        const r = await api('POST', '/api/lab/version/update');
        confirm = null;
        if (r.switching) waitRestart('Updating.', 'Updated. Qubic is running the new version.'); else { toast(r.updated ? 'Updated.' : r.why); await load(); }
      }, null, 'Updating…'));
    } else {
      box.append(el('p', null, `Put back the data saved at ${confirm.backup}? Your current data is saved first. Qubic restarts.`));
      row.append(cancel, button('solid', 'Restore', async () => {
        const backup = confirm.backup; confirm = null;
        await api('POST', '/api/lab/version/restore', { backup }); waitRestart('Restoring your data.', 'Your data is back.');
      }));
    }
    box.append(row);
    return box;
  }

  // ---------- Mods ----------
  function drawMods() {
    const kids = [];
    if (mods?.safe) kids.push(el('div', 'st-notice', 'Safe mode: no mods are loaded. "Restart with mods" under Your Qubic turns them back on.'));
    const list2 = mods?.mods || [];
    if (!list2.length) kids.push(el('div', 'scard st-empty', `No mods. Ask a Lab chat to make one, or put a mod folder in ${mods?.dir || '~/.qubic/mods'}.`));
    for (const m of list2) {
      const card = el('div', 'scard st-idea st-mod'); card.dataset.mod = m.name;
      const top = el('div', 'st-top');
      top.append(el('b', null, m.title), el('span', 'st-dim', `${m.version ? `v${m.version} · ` : ''}${m.source === 'user' ? 'installed' : 'in Qubic\'s code'} · ${m.parts.join(', ') || 'no parts'}`));
      card.append(top);
      if (m.description) card.append(el('div', 'st-dim', m.description));
      const state = m.problems.length ? ['st-bad', m.problems.join(' ')]
        : m.error ? ['st-bad', `Failed to load: ${m.error}`]
        : m.changed ? ['st-warn', 'Its files changed since you approved them, so it is off until you approve again.']
        : !m.approved ? ['st-warn', 'Not approved yet, so it does not run.']
        : !m.enabled ? ['st-dim', 'Turned off.']
        : mods.safe ? ['st-dim', 'Approved; not loaded in safe mode.']
        : ['st-ok', `On${qubicMods.errors.get(m.name) ? `, but it had an error in this page: ${qubicMods.errors.get(m.name)}` : ''}.`];
      card.append(el('div', state[0], state[1]));
      const acts = el('div', 'st-actions');
      if (m.source === 'user' && !m.approved && !m.problems.length) acts.append(button('solid', 'Review and approve…', async () => { confirm = { kind: 'mod', name: m.name }; redraw(); }));
      if (m.approved && !m.problems.length) acts.append(button('ghost', m.enabled ? 'Turn off' : 'Turn on', async () => {
        await api('POST', `/api/mods/${m.name}/enable`, { on: !m.enabled, source: m.source }); toast('Reload the page to see the change.'); await load();
      }));
      if (m.source === 'user') acts.append(button('ghost st-del', 'Remove…', async () => { confirm = { kind: 'mod-remove', name: m.name }; redraw(); }));
      card.append(acts);
      if (confirm?.name === m.name && (confirm.kind === 'mod' || confirm.kind === 'mod-remove')) card.append(modConfirm(m));
      kids.push(card);
    }
    modBox.replaceChildren(...kids);
  }

  function modConfirm(m) {
    const box = el('div', 'st-confirm');
    const cancel = button('ghost', 'Cancel', async () => { confirm = null; redraw(); });
    const row = el('div', 'st-row');
    if (confirm.kind === 'mod') {
      box.append(el('p', null, `Approve "${m.title}" from ${m.dir}? Only these files are approved; if any of them changes, Qubic asks again.`));
      box.append(el('pre', 'st-out', m.files.join('\n')));
      if (m.parts.includes('server')) box.append(el('p', 'st-warn', 'It has a server part (server.js). That runs inside Qubic\'s server with your permissions: it can read your files and start programs. Approve only code you have read or trust.'));
      if (m.parts.includes('client')) box.append(el('p', 'st-dim', 'Its page part (client.js) can see and change everything on this page.'));
      row.append(cancel, button('solid', 'Approve and turn on', async () => {
        await api('POST', `/api/mods/${m.name}/approve`, { hash: m.hash }); confirm = null;
        toast('Approved. Reload the page to load it.'); await load();
      }));
    } else {
      box.append(el('p', null, `Remove "${m.title}"? Its folder ${m.dir} is deleted.`));
      row.append(cancel, button('solid st-danger', 'Remove', async () => {
        await api('DELETE', `/api/mods/${m.name}`); confirm = null; toast('Removed. Reload the page to unload it.'); await load();
      }));
    }
    box.append(row);
    return box;
  }

  // ---------- Share ----------
  async function openShare(ref) {
    const r = await api('GET', `/api/lab/share/${ref}`);
    const origin = r.remotes.find((x) => x.name === 'origin');
    sh = { ref, info: r, title: r.description.title, body: r.description.body, remote: (origin || r.remotes[0])?.name || '', branch: r.suggestedBranch, reviewed: false, secretsOk: false, access: {}, fork: '', result: null, recipe: null };
    confirm = ref === 'mine' ? { kind: 'share', mine: true } : { slug: ref, kind: 'share' };
    redraw();
    document.querySelector('.st-share')?.scrollIntoView({ block: 'nearest' });
  }

  function shareBox() {
    const r = sh.info;
    const box = el('div', 'st-confirm st-share');
    box.append(el('p', null, `${r.commits} commit${r.commits === 1 ? '' : 's'} on ${r.branch}, compared with ${r.base}.`));
    if (r.uncommitted) box.append(el('p', 'st-warn', `${r.uncommitted} uncommitted file(s) are not included. Ask the chat to commit them first.`));
    const det = el('details', 'st-det'); det.append(el('summary', null, 'The changes'), el('pre', 'st-out', `${r.stat}\n\n${r.diff}`));
    box.append(det);
    const check = (label, k, cls) => {
      const l = el('label', `st-check ${cls || ''}`); const c = el('input'); c.type = 'checkbox'; c.checked = sh[k];
      c.onchange = () => { sh[k] = c.checked; }; l.append(c, ` ${label}`); return l;
    };
    box.append(check('I have read the changes', 'reviewed'));
    if (r.findings.length) {
      box.append(el('p', 'st-bad', `The scan found ${r.findings.length} possible secret(s) or personal detail(s):`));
      box.append(el('pre', 'st-out', r.findings.map((f) => `${f.file}:${f.line}  ${f.kind}  ${f.text}`).join('\n')));
      box.append(check('These are safe to share', 'secretsOk'));
    } else box.append(el('p', 'st-ok', 'The scan found no secrets or personal paths.'));

    if (sh.ref !== 'mine') {
      const rrow = el('div', 'st-row');
      rrow.append(el('span', 'st-dim', sh.recipe ? `Recipe saved in ${sh.recipe}` : 'A recipe shares the idea, not the code: anyone can rebuild it in their own Qubic.'),
        button('ghost', 'Make a recipe', async () => { const x = await api('POST', `/api/lab/builds/${sh.ref}/recipe`); sh.recipe = x.dir; redraw(); }));
      box.append(rrow);
    }

    const field = (label, k, multi) => {
      const f = el(multi ? 'textarea' : 'input'); f.value = sh[k]; if (multi) f.rows = 6; f.oninput = () => { sh[k] = f.value; };
      const w = el('label', 'st-field'); w.append(el('span', 'st-dim', label), f); return w;
    };
    box.append(field('Title', 'title'), field('Description', 'body', true));
    const where = el('div', 'st-row');
    const sel = el('select'); sel.id = 'stRemote';
    for (const x of r.remotes) { const o = el('option', null, `${x.name}  ${x.url}`); o.value = x.name; o.selected = x.name === sh.remote; sel.append(o); }
    sel.onchange = () => { sh.remote = sel.value; redraw(); };
    where.append(el('span', 'st-dim', 'Send to'), sel, button('ghost', 'Can I push there?', async () => {
      sh.access[sh.remote] = await api('POST', '/api/lab/share/access', { remote: sh.remote }); redraw();
    }));
    if (r.remotes.length) box.append(where);
    const acc = sh.access[sh.remote];
    if (acc) box.append(el('p', acc.canPush ? 'st-ok' : 'st-warn', acc.canPush ? `You can push to ${sh.remote}.` : `You cannot push to ${sh.remote}${acc.why ? ` (${acc.why})` : ''}. Use a fork of your own.`));
    if (!r.remotes.length || (acc && !acc.canPush)) {
      const frow = el('div', 'st-row'); const fi = el('input'); fi.placeholder = 'Address of your fork, e.g. https://github.com/you/qubic.git'; fi.value = sh.fork;
      fi.oninput = () => { sh.fork = fi.value; };
      if (r.forkPage) { const a = el('a', 'st-link', 'Make a fork ↗'); a.href = r.forkPage; a.target = '_blank'; a.rel = 'noopener'; frow.append(a); }
      frow.append(fi, button('ghost', 'Add', async () => {
        const x = await api('POST', '/api/lab/share/remote', { url: sh.fork }); sh.remote = x.name;
        sh.info = await api('GET', `/api/lab/share/${sh.ref}`); redraw();
      }));
      box.append(frow);
    }
    box.append(field('Branch name there', 'branch'));
    const err = el('p', 'err');
    const row = el('div', 'st-row');
    row.append(err, button('ghost', 'Close', async () => { confirm = null; sh = null; redraw(); }), button('solid', 'Push', async () => {
      err.textContent = '';
      if (!sh.reviewed) { err.textContent = 'Read the changes first.'; return; }
      if (r.findings.length && !sh.secretsOk) { err.textContent = 'Confirm the scan findings are safe, or remove them.'; return; }
      const x = await api('POST', '/api/lab/share/push', { ref: sh.ref, remote: sh.remote, branch: sh.branch, reviewed: true, secretsOk: sh.secretsOk, title: sh.title });
      sh.result = x; redraw();
      if (x.prUrl) { try { await navigator.clipboard.writeText(sh.body); } catch { /* clipboard blocked */ } }
    }, 'Sends these commits to the chosen place. Never forced.'));
    box.append(row);
    if (sh.result) {
      const done = el('div', 'st-ok', `Pushed to ${sh.result.remote} as ${sh.result.branch}. `);
      if (sh.result.prUrl) {
        const a = el('a', 'st-link', 'Open the pull request page ↗'); a.href = sh.result.prUrl; a.target = '_blank'; a.rel = 'noopener'; a.id = 'stPr';
        done.append(a, el('span', 'st-dim', ' (the description is on your clipboard)'));
      }
      box.append(done);
    }
    return box;
  }

  function confirmBox(b) {
    const box = el('div', 'st-confirm');
    const cancel = button('ghost', 'Cancel', async () => { confirm = null; draw(); });
    const row = el('div', 'st-row');
    if (confirm.kind === 'real') {
      box.append(el('p', null, 'Sessions you start in this preview run the real Claude Code with your login, in real folders. Its sessions list, data and tmux are separate from your everyday Qubic.'));
      row.append(cancel, button('solid', 'Start real preview', async () => {
        confirm = null; draw();
        await api('POST', `/api/lab/builds/${b.slug}/preview`, { kind: 'real', confirm: true }); await load();
      }));
    } else {
      const files = confirm.files?.length ? `\n${confirm.files.join('\n')}${confirm.dirty > confirm.files.length ? '\n…' : ''}` : '';
      box.append(el('p', null, confirm.dirty
        ? `${confirm.dirty} uncommitted file(s) in this copy will be lost:`
        : `Delete "${b.name}"? Its copy of Qubic and its chat are removed. If it has commits, the branch ${b.branch} is kept.`));
      if (files) box.append(el('pre', 'st-out', files.trim()));
      row.append(cancel, button('solid st-danger', confirm.dirty ? `Discard ${confirm.dirty} file(s) and delete` : 'Delete', async () => {
        // Not api(): a refusal carries the list of files that would be lost.
        const r = await fetch(`/api/lab/builds/${b.slug}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify(confirm.dirty ? { discard: confirm.dirty } : {}) });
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
    try { const n = await api('GET', '/api/lab/notebook'); noteBox.value = n.text; noteMsg.textContent = ''; } catch (e) { noteMsg.textContent = e.message; }
  }

  function open() {
    confirm = null; lastKey = ''; data = null; sh = null;
    dlg.classList.add('settings', 'lab');
    shell();
    dlg.showModal();
    load(); loadNote();
    clearInterval(timer); timer = setInterval(load, 2000); // only while the dialog is open
  }
  dlg.addEventListener('close', () => { clearInterval(timer); timer = null; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  $('labBtn').onclick = open;

  // ---------- now and then, ask whether something should change ----------
  const ASKS = [
    'Is there anything you would change about Qubic?',
    'What is one thing in Qubic that slows you down?',
    'If Qubic could do one more thing for you, what would it be?',
    'Anything here you never use, or wish worked differently?',
    'What would make Qubic feel more like yours?',
    'Is something on this screen bothering you? Qubic can change it.',
    'What did you last wish Qubic could do?',
    'Want a different look, layout or shortcut? Just say it.',
    'What would you add to Qubic if it took one sentence?',
    'Did anything get in your way today? Tell Qubic and it can change itself.',
  ];
  const NUDGE_GAP = 2 * 86400000; // at most once every two days
  const onHome = () => $('stage').classList.contains('hidden'); // the session view covers home while open
  async function nudge(force = false) {
    if ($('nudge')) return;
    if (!force) {
      if (prefs.get('labNudge') === 'off' || Date.now() - (prefs.get('nudgeAt') || 0) < NUDGE_GAP || Math.random() < 0.5) return;
      if (document.querySelector('dialog[open]') || !onHome()) { setTimeout(() => nudge(), 60000); return; }
    }
    let s; try { s = await api('GET', '/api/lab'); } catch { return; }
    if (!s.available) return;
    let i = Math.floor(Math.random() * ASKS.length);
    if (i === prefs.get('nudgeLast')) i = (i + 1) % ASKS.length;
    prefs.set('nudgeAt', Date.now()); prefs.set('nudgeLast', i);

    const card = el('div', 'nudge'); card.id = 'nudge'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Qubic Lab');
    const head = el('div', 'nudge-h'); const ic = el('span', 'nudge-ic'); ic.innerHTML = $('labBtn').innerHTML;
    head.append(ic, el('span', null, 'Qubic Lab'));
    const box = el('textarea'); box.rows = 2; box.placeholder = 'Type it here…';
    const err = el('p', 'err');
    // It belongs to the home screen: hidden while a session is open, back when you return.
    const follow = new MutationObserver(() => card.classList.toggle('hidden', !onHome()));
    follow.observe($('stage'), { attributes: true, attributeFilter: ['class'] });
    const close = () => { follow.disconnect(); card.remove(); };
    const go = el('button', 'solid', 'Change it'); go.type = 'button';
    go.onclick = async () => {
      if (!box.value.trim()) { box.focus(); return; }
      go.disabled = true; go.textContent = 'Making a copy…';
      try { await createIdea(box.value); close(); } catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = 'Change it'; }
    };
    box.onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); go.click(); } else if (e.key === 'Escape') close(); };
    const later = el('button', 'ghost', 'Not now'); later.type = 'button'; later.onclick = close;
    const stop = el('button', 'st-link', 'Stop asking'); stop.type = 'button';
    stop.onclick = () => { prefs.set('labNudge', 'off'); close(); toast('Turned off. Settings → Lab reminders turns it back on.'); };
    const row = el('div', 'st-row'); row.append(stop, later, go);
    card.append(head, el('p', 'nudge-q', ASKS[i]), box, el('p', 'nudge-sub', 'Claude makes it in a separate copy. Nothing changes until you choose.'), err, row);
    document.body.append(card);
  }
  window.labNudge = () => nudge(true); // used by npm run check

  // After a Lab restart reloads the page: say how it went (it may have gone back by itself).
  const restarted = sessionStorage.getItem('qubic.restarted');
  if (restarted) {
    sessionStorage.removeItem('qubic.restarted');
    api('GET', '/api/lab/version').then((v) => {
      toast(v.guard?.state === 'failed' ? 'The new version did not start, so Qubic went back. Lab → Your Qubic says why.' : restarted);
    }).catch(() => {});
  }
  setTimeout(() => nudge(), 6000 + Math.random() * 20000);
})();
