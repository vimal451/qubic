// Claude accounts: which Claude login each chat runs on, switching a chat between logins, and managing the
// logins. Server side: server/accounts.js (routes under /api/claude-accounts). Loaded after groups.js.
(() => {
  // Everything but Settings → AI accounts stays hidden until there is a second account (body.accounts-multi),
  // so with only your own login Qubic looks and works as it always did.
  const q = {
    el, toast: (m) => toast(String(m).slice(0, 200)),
    state: () => state, openId: () => openId,
    fetch: (p, init) => fetch(`/api/claude-accounts${p.startsWith('/') ? p : `/${p}`}`, init),
    store: {
      get: (k) => { try { return JSON.parse(localStorage.getItem('qubic.accounts') || '{}')[k]; } catch { return undefined; } },
      set: (k, v) => { try { const o = JSON.parse(localStorage.getItem('qubic.accounts') || '{}'); o[k] = v; localStorage.setItem('qubic.accounts', JSON.stringify(o)); } catch { /* storage blocked */ } },
    },
    on(event, cb) {
      if (event !== 'state') return;
      const prev = window.onStateChange;
      window.onStateChange = function (a, b) {
        if (prev) prev.call(this, a, b);
        // A Gemini chat hides Claude's controls.
        document.body.dataset.agent = (b?.sessions || []).find((x) => x.id === openId)?.agent || 'claude';
        cb(b);
      };
    },
    addButton({ label, title, onClick }) {
      const b = el('button', 'ghost', label); b.type = 'button'; b.title = title; b.onclick = onClick;
      $('labBtn').before(b);
      return b;
    },
  };

  // Marks for the two tools (simplified drawings), used instead of their names.
  let logoN = 0;
  // The marks of the two tools (outlines from the Simple Icons set, CC0).
  const CLAUDE_PATH = 'm4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z';
  const GEMINI_PATH = 'M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81';
  const STACK = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 14 5.2 8 8.4 2 5.2z"/><path d="M2 8.2 8 11.4 14 8.2"/><path d="M2 11 8 14.2 14 11"/></svg>';
  const LOGO = {
    claude: () => `<svg class="lg lg-claude" width="14" height="14" viewBox="0 0 24 24" fill="#D97757" aria-label="Claude"><path d="${CLAUDE_PATH}"/></svg>`,
    gemini: () => { const g = `gm${++logoN}`; return `<svg class="lg lg-gemini" width="14" height="14" viewBox="0 0 24 24" aria-label="Gemini"><defs><linearGradient id="${g}" x1="4" y1="20" x2="20" y2="4" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4285F4"/><stop offset=".5" stop-color="#9B72CB"/><stop offset="1" stop-color="#D96570"/></linearGradient></defs><path fill="url(#${g})" d="${GEMINI_PATH}"/></svg>`; },
  };
  const logo = (kind) => (LOGO[kind === 'gemini' ? 'gemini' : 'claude'])();
  const kindOfName = (name) => list.find((a) => (a.name || null) === (name || null))?.kind || 'claude';
  let list = [], bySession = {}, current = null;
  let showAll = !!q.store.get('showAll');
  const call = async (method, p, body) => {
    const r = await q.fetch(p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { busy: !!j.busy });
    return j;
  };
  const label = (name) => list.find((a) => (a.name || null) === (name || null))?.label || name || 'Default';
  async function load() {
    try { const j = await call('GET', '/accounts'); list = j.accounts; bySession = j.sessions; current = j.current || null; } catch { /* keep the last */ }
    const multi = list.length >= 2;
    document.body.classList.toggle('accounts-multi', multi);
    if (!multi) { document.querySelectorAll('.acctmenu').forEach((m) => m.remove()); limOpen = false; showAll = false; }
    pill(); decorate(); bar();
  }
  const acctOf = (id) => bySession[id] || null;
  async function choose(name) {
    try { await call('POST', '/current', { account: name }); } catch (e) { q.toast(e.message); return; }
    current = name; pill(); decorate(); bar(); fillNew();
  }

  // The pill beside the model pill.
  const btn = q.el('button', 'modepill acctpill'); btn.type = 'button';
  const ic = q.el('i', 'acct-ic'); ic.innerHTML = logo('claude');
  const txt = q.el('span');
  btn.append(ic, txt);
  function pill() {
    const s = q.state().sessions.find((x) => x.id === q.openId());
    document.body.dataset.agent = s?.agent || 'claude'; // Gemini chats hide Claude-only controls
    if (!s) return;
    if (!btn.isConnected) $('modelBtn')?.after(btn);
    const a = bySession[s.id] || null;
    txt.textContent = label(a);
    const lg = logo(kindOfName(a)); if (ic.dataset.k !== lg.slice(0, 40) + kindOfName(a)) { ic.innerHTML = lg; ic.dataset.k = lg.slice(0, 40) + kindOfName(a); }
    btn.title = `Runs on the "${label(a)}" account${s.agent === 'gemini' ? ' (Gemini)' : ''}. Click to switch.`;
  }
  btn.onclick = () => manage(q.state().sessions.find((x) => x.id === q.openId()));
  let lastLoad = 0;
  q.on('state', () => { pill(); decorate(); if (Date.now() - lastLoad > 4000) { lastLoad = Date.now(); load(); } });
  q.on('open', () => load());

  function row(a, s, d) {
    const w = q.el('div', 'acctwrap'); w.dataset.acct = a.name || '';
    const r = q.el('div', 'acctrow');
    const av = q.el('div', `acctav${a.signedIn ? ' ok' : ''}`, (a.label || '?').trim().charAt(0).toUpperCase());
    const info = q.el('div', 'acctinfo');
    const nm = q.el('b', null, a.label); const tag = q.el('em', 'acctkindtag'); tag.innerHTML = logo(a.kind); tag.title = a.kind === 'gemini' ? 'Gemini' : 'Claude'; nm.append(tag);
    info.append(nm, q.el('span', 'acctsub',
      [a.signedIn ? (a.email || 'signed in') : 'not signed in yet', a.sessions ? `${a.sessions} running` : null].filter(Boolean).join(' · ')));
    const act = q.el('div', 'acctact');
    if (!s) {
      const use = q.el('button', (a.name || null) === current ? 'ghost' : 'solid', (a.name || null) === current ? 'Current' : 'Use for new chats'); use.type = 'button'; use.disabled = (a.name || null) === current;
      use.onclick = async () => { await choose(a.name); draw(s, d); };
      act.append(use);
    }
    if (s) {
      const here = (bySession[s.id] || null) === (a.name || null);
      const otherTool = (s.agent === 'gemini' ? 'gemini' : 'claude') !== (a.kind === 'gemini' ? 'gemini' : 'claude');
      const b = q.el('button', here || otherTool ? 'ghost' : 'solid', here ? 'In use' : otherTool ? 'Other tool' : 'Switch here'); b.type = 'button'; b.disabled = here || otherTool;
      if (otherTool) b.title = `A ${s.agent === 'gemini' ? 'Gemini' : 'Claude'} chat can only move to another ${s.agent === 'gemini' ? 'Gemini' : 'Claude'} account for now.`;
      b.onclick = () => doSwitch(s, a, d, false);
      act.append(b);
    }
    if (a.kind === 'gemini') {
      const kb = q.el('button', 'ghost', a.signedIn ? 'Change key' : 'Set key'); kb.type = 'button';
      kb.onclick = async () => {
        const v = prompt('Gemini API key (from Google AI Studio). It is kept in a private file on this computer.');
        if (!v || !v.trim()) return;
        try { await call('PUT', `/accounts/${encodeURIComponent(a.name)}`, { apiKey: v.trim() }); await load(); draw(s, d); }
        catch (e) { d.querySelector('.err').textContent = e.message; }
      };
      act.append(kb);
    }
    if (a.name && a.kind === 'gemini' && !a.signedIn) {
      const gs = q.el('button', 'solid', 'Sign in with Google'); gs.type = 'button';
      gs.onclick = async () => {
        try { const c = await call('POST', '/new', { account: a.name, name: `Sign in: ${a.label}`, cwd: '~' }); d.close(); await refresh(); openSession(c.id); q.toast('Sign in with Google in this chat, then close it.'); }
        catch (e) { d.querySelector('.err').textContent = e.message; }
      };
      act.append(gs);
    } else if (a.name && !a.signedIn) {
      const si = q.el('button', 'solid', 'Sign in'); si.type = 'button';
      si.title = 'Opens a chat on this account; Claude asks you to sign in there';
      si.onclick = () => signIn(a, w, d);
      act.append(si);
    }
    {
      const rn = q.el('button', 'ghost', 'Rename'); rn.type = 'button';
      rn.onclick = async () => {
        const v = prompt('Nickname for this account', a.label);
        if (!v || !v.trim()) return;
        try { await call('PUT', a.name ? `/accounts/${encodeURIComponent(a.name)}` : '/default', { label: v.trim() }); await load(); draw(s, d); }
        catch (e) { d.querySelector('.err').textContent = e.message; }
      };
      act.append(rn);
    }
    if (a.name) {
      const rm = q.el('button', 'ghost', 'Remove'); rm.type = 'button'; rm.disabled = a.sessions > 0;
      rm.title = a.sessions ? 'Chats are running on it' : 'Forget this login (its sign-in is deleted from this computer)';
      rm.onclick = async () => {
        if (!confirm(`Remove the "${a.label}" account from Qubic? Its sign-in is deleted from this computer; the account itself is not touched.`)) return;
        try { await call('DELETE', `/accounts/${encodeURIComponent(a.name)}`); await load(); draw(s, d); }
        catch (e) { d.querySelector('.err').textContent = e.message; }
      };
      act.append(rm);
    }
    r.append(av, info, act);
    w.append(r, q.el('div', 'acctsignin hidden'));
    return w;
  }

  // Sign in inside the card: open the page, sign in as that account; if a code is shown, paste it here.
  const timers = new Map();
  async function signIn(a, w, d, email) {
    const panel = w.querySelector('.acctsignin'), err = d.querySelector('.err'); err.textContent = '';
    try { await call('POST', `/accounts/${encodeURIComponent(a.name)}/login`, { email }); }
    catch (e) { err.textContent = e.message; return; }
    panel.classList.remove('hidden');
    panel.replaceChildren(q.el('span', 'acctsub', 'Starting sign-in…'));
    clearInterval(timers.get(a.name));
    const stop = () => { clearInterval(timers.get(a.name)); timers.delete(a.name); call('DELETE', `/accounts/${encodeURIComponent(a.name)}/login`).catch(() => {}); };
    let shown = false;
    const tick = async () => {
      if (!panel.isConnected) { stop(); return; }
      let st; try { st = await call('GET', `/accounts/${encodeURIComponent(a.name)}/login`); } catch { return; }
      if (st.status === 'done') { clearInterval(timers.get(a.name)); timers.delete(a.name); q.toast(`${a.label} is signed in.`); await load(); draw(d._s, d); return; }
      if (st.status === 'duplicate') { clearInterval(timers.get(a.name)); timers.delete(a.name); panel.replaceChildren(q.el('span', 'err', st.note)); await load(); return; }
      if (st.status === 'failed') { clearInterval(timers.get(a.name)); panel.replaceChildren(q.el('span', 'err', st.note || 'Sign-in did not finish.')); return; }
      if (!st.url || shown) return;
      shown = true;
      const open = q.el('button', 'solid', 'Open sign-in page'); open.type = 'button'; open.onclick = () => window.open(st.url, '_blank', 'noopener');
      const copy = q.el('button', 'ghost', 'Copy link'); copy.type = 'button';
      copy.onclick = async () => { try { await navigator.clipboard.writeText(st.url); copy.textContent = 'Copied'; } catch { prompt('Copy this link', st.url); } };
      const code = q.el('input'); code.placeholder = 'Code from the page, if it shows one'; code.autocomplete = 'off';
      const send = q.el('button', 'ghost', 'Submit code'); send.type = 'button';
      send.onclick = async () => { try { await call('POST', `/accounts/${encodeURIComponent(a.name)}/login/code`, { code: code.value }); code.value = ''; } catch (e) { err.textContent = e.message; } };
      const cancel = q.el('button', 'ghost', 'Cancel'); cancel.type = 'button'; cancel.onclick = () => { stop(); panel.classList.add('hidden'); };
      const l1 = q.el('div', 'acctlogrow'); l1.append(open, copy, cancel);
      const l2 = q.el('div', 'acctlogrow'); l2.append(code, send);
      panel.replaceChildren(q.el('span', 'acctsub', `Open the page and sign in as ${a.label}. It finishes here by itself; if the page shows a code instead, paste it below.`), l1, l2);
    };
    timers.set(a.name, setInterval(tick, 1500)); tick();
  }

  async function doSwitch(s, a, d, force) {
    const err = d.querySelector('.err'); err.textContent = '';
    try {
      const cross = s.agent === 'gemini';
      if (cross && !force && !confirm(`Move this chat to ${a.label}? Gemini cannot continue the same conversation, so it is handed a summary of the recent messages and carries on from there.`)) return;
      await call('POST', '/switch', { id: s.id, account: a.name, force });
      d.close(); await load(); await refresh();
      q.toast(cross ? `Handed over to ${a.label}.` : `Now on ${a.label}. The conversation continues.`);
    } catch (e) {
      err.textContent = e.message;
      if (e.busy && confirm(`${e.message}\n\nSwitch anyway? Claude is stopped and the conversation resumes on ${a.label}; anything it was doing is cut off.`)) doSwitch(s, a, d, true);
    }
  }

  function draw(s, d) {
    d._s = s;
    const body = q.el('div', 'acctbody');
    body.append(...list.map((a) => row(a, s, d)));
    const add = q.el('form', 'acctadd');
    const hint = q.el('span', 'acctsub');
    const warn = q.el('div', 'acctwarn');
    warn.append(q.el('b', null, 'Early access. '), document.createTextNode('Gemini support is experimental and may not work properly yet. There is no chat history, cost or usage limit for it, Gemini\'s approval questions may not be noticed, and a closed Gemini chat starts fresh when resumed.'));
    add.append(q.el('b', null, 'Add an account'), hint, warn);
    const line = q.el('div', 'acctaddrow');
    const name = q.el('input'); name.placeholder = 'Nickname, e.g. Anna'; name.maxLength = 40; name.autocomplete = 'off';
    const kind = { value: 'claude' };
    const kinds = q.el('div', 'acctkinds'); kinds.setAttribute('role', 'radiogroup');
    const kbtn = {};
    for (const [v, t] of [['claude', 'Claude'], ['gemini', 'Gemini']]) {
      const b = q.el('button', 'acctkindbtn'); b.type = 'button'; b.title = t; b.setAttribute('aria-label', t); b.setAttribute('role', 'radio');
      b.innerHTML = logo(v); kbtn[v] = b; kinds.append(b);
      b.onclick = () => { kind.value = v; sync(); };
    }
    const mail = q.el('input'); mail.placeholder = 'Email (optional, pre-fills the sign-in page)'; mail.type = 'email'; mail.autocomplete = 'off';
    const key = q.el('input'); key.placeholder = 'Gemini API key (leave empty to sign in with Google in a chat)'; key.type = 'password'; key.autocomplete = 'off';
    const go = q.el('button', 'solid', 'Add and sign in'); go.type = 'submit';
    const sync = () => {
      const g = kind.value === 'gemini';
      for (const v of Object.keys(kbtn)) { kbtn[v].classList.toggle('on', v === kind.value); kbtn[v].setAttribute('aria-checked', String(v === kind.value)); }
      mail.classList.toggle('hidden', g); key.classList.toggle('hidden', !g); warn.classList.toggle('hidden', !g);
      go.textContent = g ? 'Add' : 'Add and sign in';
      hint.textContent = g
        ? 'Paste an API key from Google AI Studio, or leave it empty and Qubic opens a chat where Gemini asks you to sign in with Google. The key stays on this computer in a private file.'
        : 'Give it a nickname. Qubic then shows a page to sign in with that Claude account.';
    };
    sync();
    line.append(kinds, name, go); add.append(line, mail, key);
    add.onsubmit = async (e) => {
      e.preventDefault();
      const err = d.querySelector('.err'); err.textContent = ''; go.disabled = true;
      try {
        const lab = name.value.trim();
        if (!lab) throw new Error('Give it a nickname first.');
        const slug = lab.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || `acct-${Date.now() % 10000}`;
        const gem = kind.value === 'gemini';
        const j = await call('POST', '/accounts', { name: slug, label: lab, kind: kind.value, apiKey: gem ? key.value.trim() : undefined });
        await load(); draw(d._s, d);
        const a = list.find((x) => x.name === j.name);
        const w = d.querySelector(`.acctwrap[data-acct="${j.name}"]`);
        if (gem && !key.value.trim()) { // Google sign-in happens in Gemini's own screen
          const c = await call('POST', '/new', { account: j.name, name: `Sign in: ${lab}`, cwd: '~' });
          d.close(); await refresh(); openSession(c.id); q.toast('Sign in with Google in this chat, then close it.');
        } else if (a && w && !gem) { w.scrollIntoView({ block: 'nearest' }); signIn(a, w, d, mail.value.trim()); }
        else q.toast(`${lab} added.`);
      } catch (e2) { err.textContent = e2.message; } finally { go.disabled = false; }
    };
    d.querySelector('.acctlist').replaceChildren(body, add);
  }

  async function manage(s) {
    let d = $('acctDlg');
    if (!d) {
      d = q.el('dialog', 'settings acctdlg'); d.id = 'acctDlg';
      d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
      document.body.append(d);
    }
    const x = q.el('button', 'sclose', '×'); x.type = 'button'; x.onclick = () => d.close();
    const head = q.el('div', 'shead2'); head.append(q.el('h2', null, s ? 'Account for this chat' : 'AI accounts'), x);
    const note = q.el('p', 'acctnote', s
      ? 'Switching closes Claude and resumes this same conversation on the other login. It needs Claude to be idle.'
      : 'Each account is a separate login (Claude or Gemini) kept on this computer.');
    const done = q.el('button', 'solid', 'Done'); done.type = 'button'; done.onclick = () => d.close();
    const menu = q.el('menu'); menu.append(done);
    const sb = q.el('div', 'sbody'); sb.append(note, q.el('div', 'acctlist'), q.el('p', 'err')); // scrolls when there are many accounts
    d.replaceChildren(head, sb, menu);
    d.showModal();
    await load();
    draw(s, d);
  }

  // ----- Top bar: the account new chats use, and the home screen shows. -----
  const top = q.addButton({ label: 'Account', title: 'Account', onClick: () => menu(top, (a) => { showAll = false; q.store.set('showAll', false); choose(a.name); }, true) });
  top.classList.add('acctbar');
  function bar() {
    renderLimits();
    const a = list.find((x) => (x.name || null) === current);
    top.replaceChildren(); const i = q.el('i', 'acct-ic'); i.innerHTML = showAll ? STACK : logo(a?.kind);
    top.append(i, q.el('span', null, showAll ? 'All accounts' : a ? a.label : 'Default'), q.el('span', 'acctcaret', '▾'));
    top.title = showAll
      ? `Showing the chats of every account. New chats use ${a ? a.label : 'Default'}.`
      : `${a ? a.label : 'Default'}${a?.email ? ` (${a.email})` : ''}: its chats are shown, and new chats use it.`;
  }
  const count = (name) => q.state().sessions.filter((s) => acctOf(s.id) === (name || null)).length;
  // A small menu of accounts under an element. onPick(account), or null to only list.
  function menu(anchor, onPick, withExtras) {
    document.querySelector('.acctmenu')?.remove();
    const m = q.el('div', 'acctmenu'); m.setAttribute('role', 'menu');
    if (withExtras) { // the top-bar menu: every account's chats at once, or one account
      const it = q.el('button', `acctitem${showAll ? ' on' : ''}`); it.type = 'button';
      const lgi = q.el('i', 'acct-ic'); lgi.innerHTML = STACK;
      const t = q.el('span', 'acctitxt'); t.append(q.el('b', null, 'All accounts'), q.el('small', null, `${q.state().sessions.length} open · new chats use ${label(current)}`));
      it.append(q.el('i', 'acctdot hidden-dot'), lgi, t);
      it.onclick = (e) => { e.stopPropagation(); m.remove(); showAll = true; q.store.set('showAll', true); decorate(); bar(); };
      m.append(it);
    }
    // A chat's own menu lists only accounts of its tool (Claude chats move between Claude accounts, Gemini between Gemini).
    const chatAgent = withExtras ? null : (q.state().sessions.find((x) => x.id === anchor.dataset.id)?.agent === 'gemini' ? 'gemini' : 'claude');
    for (const a of list) {
      if (chatAgent && (a.kind === 'gemini' ? 'gemini' : 'claude') !== chatAgent) continue;
      const it = q.el('button', `acctitem${(withExtras ? !showAll && (a.name || null) === current : (a.name || null) === acctOf(anchor.dataset.id)) ? ' on' : ''}`); it.type = 'button';
      const dot = q.el('i', `acctdot${a.signedIn ? ' ok' : ''}`); dot.title = a.signedIn ? 'Signed in' : 'Not signed in yet';
      const t = q.el('span', 'acctitxt'); t.append(q.el('b', null, a.label), q.el('small', null, [a.email, `${count(a.name)} open`].filter(Boolean).join(' · ')));
      const lgi = q.el('i', 'acct-ic'); lgi.innerHTML = logo(a.kind);
      it.append(dot, lgi, t);
      it.onclick = (e) => { e.stopPropagation(); m.remove(); onPick(a); };
      m.append(it);
    }
    if (withExtras) {
      const mg = q.el('button', 'acctitem acctmanage', 'Manage accounts…'); mg.type = 'button';
      mg.onclick = (e) => { e.stopPropagation(); m.remove(); manage(null); };
      m.append(mg);
    }
    document.body.append(m);
    const r = anchor.getBoundingClientRect();
    m.style.top = `${r.bottom + 6}px`; m.style.left = `${Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8))}px`;
    setTimeout(() => document.addEventListener('click', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('click', off); } }), 0);
  }

  // ----- Plan limits (bottom right): one account's own, or the average of all with a click to see each. -----
  let limOpen = false;
  const age = (at) => { const m = Math.round((Date.now() - at) / 60000); return m < 2 ? 'now' : m < 90 ? `${m}m ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
  const who = (a, e) => {
    const w = q.el('span', 'limwho'); const i = q.el('i', 'acct-ic'); i.innerHTML = logo(a.kind);
    w.append(i, q.el('b', null, a.label));
    if (e && Date.now() - e.at > 15 * 60000) w.append(q.el('small', null, `seen ${age(e.at)}`));
    return w;
  };
  // A small refresh button at the end of the box: reads the newest numbers now.
  const refreshBtn = () => {
    const b = q.el('button', 'ghost icon limrefresh'); b.type = 'button';
    b.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1"/><path d="M13.5 2.5v3h-3"/></svg>';
    b.title = 'Refresh usage. An account\'s numbers update while a chat on it is open.';
    b.setAttribute('aria-label', 'Refresh usage');
    b.onclick = async (ev) => { ev.stopPropagation(); b.classList.add('spin'); try { await load(); await refresh(); } finally { setTimeout(() => b.classList.remove('spin'), 500); } };
    return b;
  };
  function accountLimits() {
    if (list.length < 2 || !q.state().limitsBy) return false; // no per-account numbers from the server (an older one still running): the plain box
    const host = $('limits'), by = q.state().limitsBy || {};
    const entry = (a) => by[a.name || ''] || null;
    host.onclick = () => { prefs.set('limitShow', prefs.get('limitShow') === 'at' ? 'left' : 'at'); renderLimits(); }; // as without accounts
    host.classList.remove('lim-open');
    const inChat = q.state().sessions.find((x) => x.id === q.openId());
    if (inChat || !showAll) { // one account: its own session and weekly (inside a chat, that chat's account)
      const a = list.find((x) => (x.name || null) === (inChat ? bySession[inChat.id] || null : current)) || list[0];
      if (a.kind === 'gemini') { host.replaceChildren(q.el('span', 'limnote', 'Gemini shows no usage limits'), refreshBtn()); return true; }
      const e = entry(a);
      const stale = e && Date.now() - e.at > 15 * 60000 ? q.el('span', 'limnote', `seen ${age(e.at)}`) : null;
      host.replaceChildren(limitBox('Session', '5-hour window', e?.five), limitBox('Weekly', '7-day window', e?.seven), ...(stale ? [stale] : []), refreshBtn());
      return true;
    }
    const rows = list.filter((a) => a.kind !== 'gemini').map((a) => ({ a, e: entry(a) }));
    const seen = rows.filter((x) => x.e);
    const avg = (k) => {
      const v = seen.map((x) => x.e[k]?.used_percentage).filter((n) => n != null);
      if (!v.length) return undefined;
      return { used_percentage: v.reduce((s, n) => s + n, 0) / v.length, resets_at: seen.map((x) => x.e[k]?.resets_at).filter(Boolean).sort()[0] };
    };
    const note = `Average of ${seen.length} account${seen.length === 1 ? '' : 's'} with usage seen (of ${rows.length}). Resets: the soonest.`;
    const sess = limitBox('Session avg', `${note} Click to see each account.`, avg('five'));
    const wk = limitBox('Weekly avg', `${note} Click to see each account.`, avg('seven'));
    for (const box of [sess, wk]) { // either one opens the list of every account's Session and Weekly
      box.classList.add('lim-click');
      box.onclick = (ev) => { ev.stopPropagation(); limOpen = !limOpen; accountLimits(); };
      box.querySelector('.rst')?.addEventListener('click', (ev) => { ev.stopPropagation(); prefs.set('limitShow', prefs.get('limitShow') === 'at' ? 'left' : 'at'); renderLimits(); }); // the reset time still swaps between time left and clock time
    }
    host.replaceChildren(sess, wk, refreshBtn());
    if (limOpen) {
      host.classList.add('lim-open');
      const panel = q.el('div', 'limpanel'); panel.onclick = (ev) => ev.stopPropagation();
      panel.append(q.el('div', 'limhead', 'Each account'));
      for (const { a, e } of rows) {
        const r = q.el('div', 'limrow');
        r.append(who(a, e));
        if (e) r.append(limitBox('Session', '5-hour window', e.five), limitBox('Weekly', '7-day window', e.seven));
        else r.append(q.el('span', 'limnote', 'no usage seen yet'));
        panel.append(r);
      }
      host.append(panel);
    }
    return true;
  }
  window.accountLimits = accountLimits;
  window.openAccountsManager = () => manage(null); // Settings → AI accounts
  document.addEventListener('click', (ev) => { if (limOpen && !$('limits').contains(ev.target)) { limOpen = false; accountLimits(); } });

  // ----- Home screen: only the chosen account's chats (or all), a chip on each card. -----
  let raf = 0;
  function decorate() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const act = $('active'); if (!act) return;
      const mine = (id) => showAll || acctOf(id) === current;
      const groups = q.state().groups || [];
      obs.disconnect();
      for (const c of act.querySelectorAll('.card[data-id]')) {
        const grouped = !!c.closest('.gdrawer');
        c.classList.toggle('acct-off', !grouped && !mine(c.dataset.id));
        c.dataset.agent = q.state().sessions.find((x) => x.id === c.dataset.id)?.agent || 'claude';
        if (list.length < 2) { c.querySelector('.acctchip')?.remove(); continue; }
        let chip = c.querySelector('.acctchip');
        if (!chip) {
          chip = q.el('button', 'acctchip'); chip.type = 'button';
          chip.innerHTML = '<i></i><span></span>';
          chip.onclick = (e) => { e.stopPropagation(); chip.dataset.id = c.dataset.id; menu(chip, (a) => switchTo(c.dataset.id, a, false)); };
          (c.querySelector('.time') || c.querySelector('.foot') || c).append(chip);
        }
        chip.dataset.id = c.dataset.id;
        const kk = kindOfName(acctOf(c.dataset.id)); const ci = chip.querySelector('i'); if (ci.dataset.k !== kk) { ci.innerHTML = logo(kk); ci.dataset.k = kk; }
        const t = label(acctOf(c.dataset.id)); const sp = chip.querySelector('span'); if (sp.textContent !== t) sp.textContent = t;
        chip.title = `On the "${t}" account. Click to switch this chat to another account.`;
      }
      for (const g of act.querySelectorAll('.gcard[data-group]')) {
        const mem = groups.find((x) => x.id === g.dataset.group)?.members || [];
        const off = !showAll && mem.length && !mem.some((id) => acctOf(id) === current);
        g.classList.toggle('acct-off', !!off);
        act.querySelector(`.gdrawer[data-group="${g.dataset.group}"]`)?.classList.toggle('acct-off', !!off);
      }
      // Closed chats under Recent: which account each one ran on.
      for (const row of $('recent')?.querySelectorAll('.row[data-id] .when') || []) {
        const id = row.parentElement.dataset.id, a = acctOf(id), k = kindOfName(a), t = label(a);
        let tag = row.querySelector('.acctrecent');
        if (list.length < 2) { tag?.remove(); continue; }
        if (!tag) { tag = q.el('span', 'acctrecent'); tag.innerHTML = '<i></i><span></span>'; row.prepend(tag); }
        const ci = tag.querySelector('i'); if (ci.dataset.k !== k) { ci.innerHTML = logo(k); ci.dataset.k = k; }
        const sp = tag.querySelector('span'); if (sp.textContent !== t) sp.textContent = t;
        tag.title = `Ran on the "${t}" account`;
      }
      obs.observe(act, { childList: true, subtree: true });
      if ($('recent')) obs.observe($('recent'), { childList: true, subtree: true });
    });
  }
  const obs = new MutationObserver(() => decorate());
  const hook = () => { const a = $('active'); if (a) { obs.observe(a, { childList: true, subtree: true }); if ($('recent')) obs.observe($('recent'), { childList: true, subtree: true }); decorate(); } };
  hook();
  async function switchTo(id, a, force) {
    try {
      const cross = q.state().sessions.find((x) => x.id === id)?.agent === 'gemini';
      if (cross && !force && !confirm(`Move this chat to ${a.label}? Gemini cannot continue the same conversation, so it is handed a summary of the recent messages and carries on from there.`)) return;
      await call('POST', '/switch', { id, account: a.name, force });
      await load(); await refresh(); q.toast(cross ? `Handed over to ${a.label}.` : `Now on ${a.label}. The conversation continues.`);
    } catch (e) {
      if (e.busy && confirm(`${e.message}\n\nSwitch anyway? Claude is stopped and the conversation resumes on ${a.label}; anything it was doing is cut off.`)) switchTo(id, a, true);
      else q.toast(e.message);
    }
  }

  // New session: choose the account up front (only when there is more than one).
  const sel = q.el('select'); sel.id = 'fAccount';
  const selLabel = q.el('label', 'hidden acctselect', 'Account '); selLabel.append(sel);
  $('fCwd').closest('label').after(selLabel);
  async function fillNew() {
    await load();
    const keep = sel.value;
    sel.replaceChildren(...list.map((a) => { const o = q.el('option', null, a.label); o.value = a.name || ''; return o; }));
    sel.value = list.some((a) => (a.name || '') === keep) && keep !== '' ? keep : current || '';
    selLabel.classList.toggle('hidden', list.length < 2);
  }
  $('new').addEventListener('click', fillNew);
  $('emptyNew').addEventListener('click', fillNew);
  // In the capture phase, before Qubic's own submit: a non-default account starts the chat through this mod.
  $('dlg').addEventListener('submit', async (e) => {
    if (list.length < 2 || (typeof newTeamMode === 'function' && newTeamMode())) return;
    e.preventDefault(); e.stopImmediatePropagation();
    $('fOk').disabled = true;
    try {
      const j = await call('POST', '/new', { account: sel.value || null, name: $('fName').value, cwd: $('fCwd').value });
      $('dlg').close(); $('fName').value = ''; $('fCwd').value = '';
      await refresh(); openSession(j.id);
    } catch (err) { $('fErr').textContent = err.message; } finally { $('fOk').disabled = false; }
  }, true);
  load();
})();
