// Using Qubic as a person does: slips (a second click on the pencil), Claude's own panels and questions, and
// what happens to your work. Each step is a bug that was found by hand. Runs on its own sandbox, which it changes freely.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startMock, sleep } from './mock.mjs';
import { openedIn } from '../server/background.js';

export async function checkUse({ step, assert, page, out, openHome, cleanups }) {
  const mock = await startMock({ isDefault: true });
  cleanups.push(mock.stop);
  const call = async (method, url, body) => {
    const r = await fetch(mock.url + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const state = async () => (await call('GET', '/api/state')).body;
  const session = async (id) => (await state()).sessions.find((s) => s.id === id);
  const inbox = (id) => { try { return fs.readFileSync(path.join(mock.dir, 'runs', `${id}.inbox`), 'utf8'); } catch { return ''; } };
  const until = async (what, fn, ms = 10000) => {
    for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(150); }
  };
  const esc = "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))";
  const clean = () => { const p = page.takeProblems(); assert(!p.length, p.join('; ')); };
  const answer = (yes) => page.js(`document.querySelector('dialog.askdlg[open] menu ${yes ? '.solid' : '.ghost'}').click()`);

  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true }); // so fields get focus and blur, as in a window you use
  await page.resize(1366, 768);
  await openHome(page, mock.url);
  await page.waitFor("document.querySelectorAll('#active .card').length === 4", 'the cards');

  await step('a panel Claude opens (/status) is shown in the chat with a Close button, and the next message is not lost in it', async () => {
    await page.js("openSession('sdemo004')");
    assert((await call('POST', '/api/sessions/sdemo004/send', { text: '/status' })).status === 200, '/status was not sent');
    const s = await until('the panel to be noticed', async () => { const x = await session('sdemo004'); return x.panel && x; });
    assert(s.status === 'waiting' && /Version:/.test(s.prompt) && !/▔|Done\./.test(s.prompt), `status ${s.status}, shown: ${s.prompt}`);
    await page.waitFor("/Claude opened a panel[\\s\\S]*Version:[\\s\\S]*Close \\(Esc\\)/.test(document.getElementById('attn').textContent)", 'the panel in the chat');
    await page.screenshot(path.join(out, 'panel.png'));
    // typed in the chat box: no question about declining, the panel closes and Claude gets the message
    await page.js("input.value = 'BANANA please'; $('composer').requestSubmit()");
    await until('the message to reach Claude', () => /^BANANA please$/m.test(inbox('sdemo004')));
    assert(!(await page.js("!!document.querySelector('dialog.askdlg')")), 'it asked to decline a panel');
    await until('the panel to be gone', async () => !(await session('sdemo004')).panel);
    // and with the button
    await call('POST', '/api/sessions/sdemo004/send', { text: '/status' });
    await page.waitFor("[...document.querySelectorAll('#attn:not(.hidden) button')].some((b) => b.textContent === 'Close (Esc)')", 'the Close button');
    await page.js("[...document.querySelectorAll('#attn button')].find((b) => b.textContent === 'Close (Esc)').click()");
    await until('the button to close the panel', async () => !(await session('sdemo004')).panel);
    clean();
  });

  await step('changing the model answers Claude\'s "Switch model?" and does not leave the chat waiting', async () => {
    await until('the chat to be idle', async () => (await session('sdemo004')).status === 'idle');
    const r = await call('POST', '/api/sessions/sdemo004/model', { model: 'haiku' });
    assert(r.status === 200, `model answered ${r.status} ${r.body.error || ''}`);
    await until('the switch', () => /^model=haiku$/m.test(inbox('sdemo004')));
    await sleep(1800);
    assert((await session('sdemo004')).status !== 'waiting', 'the chat is left waiting for an answer');
    assert((await call('POST', '/api/sessions/sdemo002/model', { model: 'haiku' })).status === 409, 'a chat with a question open was driven');
  });

  await step('a second click on the rename pencil closes the field: the page keeps updating (card, chat header, Recent)', async () => {
    const twice = (sel) => page.js(`(async () => { const b = () => document.querySelector(${JSON.stringify(sel)}); b().click(); document.activeElement.blur(); b().click(); })()`);
    const alive = async (where) => {
      await page.waitFor("!renaming && !document.querySelector('.rename-input')", `renaming to end (${where})`, 4000);
      const name = `named-${where}`;
      await call('PATCH', '/api/sessions/sdemo003', { name });
      await page.waitFor(`state.sessions.some((s) => s.name === '${name}') && (openId || document.querySelector('.card[data-id="sdemo003"] .name')?.textContent === '${name}')`, `the page to update after ${where}`);
    };
    await twice('#sRename'); await alive('header');
    await page.js('goHome()');
    await page.waitFor("document.querySelector('.card[data-id=\"sdemo001\"] .rb')", 'home');
    await twice('.card[data-id="sdemo001"] .rb'); await alive('card');
    await twice('#recent button[title="Rename"]'); await alive('recent');
    // and it still renames
    await page.js("document.querySelector('.card[data-id=\"sdemo001\"] .rb').click(); document.querySelector('.rename-input').value = 'sign-in'; document.querySelector('.rename-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))");
    await until('the new name', async () => (await session('sdemo001')).name === 'sign-in');
    clean();
  });

  await step('a team of 12 roles with long descriptions is accepted; far too much text is refused in words; a long role name is whole on its card', async () => {
    await call('PUT', '/api/experiments', { teams: true });
    const custom = Array.from({ length: 12 }, (_, i) => ({ id: `x-role${i}`, name: i ? `Role ${i}` : 'Video Checker', edits: 'none', job: 'Describe the work. '.repeat(105) }));
    const body = { name: 'Big', goal: 'Make it.', cwd: '~/nope', custom, roles: custom.map((c) => c.id), auto: false };
    const r = await call('POST', '/api/teams', body);
    assert(r.status === 400 && /Folder not found/.test(r.body.error), `a big team answered ${r.status} ${r.body.error || ''}`);
    const big = await call('POST', '/api/teams', { ...body, goal: 'x'.repeat(1.2e6) });
    assert(big.status === 413 && /too long/i.test(big.body.error || ''), `a 1.2 MB team answered ${big.status} ${big.body.error || ''}`);
    const made = await call('POST', '/api/teams', { ...body, cwd: mock.world.playground, custom: custom.slice(0, 2), roles: ['x-role0', 'x-role1'] });
    assert(made.status === 200, `a small team answered ${made.status} ${made.body.error || ''}`);
    assert((await session(made.body.sessions[0])).name === 'Video Checker · Big', `the card is called ${(await session(made.body.sessions[0])).name}`);
  });

  await step('a chat with nothing said yet moves to another account and stays open', async () => {
    assert((await call('POST', '/api/claude-accounts/accounts', { name: 'work', label: 'Work' })).status === 200, 'the account was not added');
    const { id } = (await call('POST', '/api/sessions', { name: 'fresh', cwd: mock.world.playground })).body;
    await until('it to be idle', async () => (await session(id)).status === 'idle');
    const r = await call('POST', '/api/claude-accounts/switch', { id, account: 'work' });
    assert(r.status === 200 && r.body.fresh, `switch answered ${r.status} ${r.body.error || ''}`);
    assert((await session(id))?.name === 'fresh', 'the chat was closed');
    const env = await until('it to start there', () => { try { const e = fs.readFileSync(path.join(mock.dir, 'runs', `${id}.env`), 'utf8'); return /accounts\/work/.test(e) && e; } catch { return ''; } });
    assert(env && !/--resume/.test(fs.readFileSync(path.join(mock.dir, 'runs', `${id}.args`), 'utf8')), 'it tried to resume a conversation that is not there');
    // one with a conversation still continues it
    const c = await call('POST', '/api/claude-accounts/switch', { id: 'sdemo001', account: 'work', force: true });
    assert(c.status === 200 && !c.body.fresh, `switching a real conversation answered ${c.status} ${JSON.stringify(c.body)}`);
    await until('it to resume', () => { try { return /--resume/.test(fs.readFileSync(path.join(mock.dir, 'runs', 'sdemo001.args'), 'utf8')); } catch { return false; } });
  });

  await step('Ungroup and Remove from Recent ask first, in Qubic\'s own dialog', async () => {
    const g = (await call('POST', '/api/groups', { name: 'Pair', members: ['sdemo003', 'sdemo004'] })).body;
    const gid = g.id || (await state()).groups.find((x) => x.name === 'Pair')?.id;
    assert(gid, `no group: ${JSON.stringify(g)}`);
    await openHome(page, mock.url);
    await page.waitFor(`(state.groups || []).some((x) => x.id === '${gid}')`, 'the group');
    await page.js(`void ungroup(groupById('${gid}'))`);
    await page.waitFor("/notes are deleted/.test(document.querySelector('dialog.askdlg[open]')?.textContent || '')", 'the question');
    await page.screenshot(path.join(out, 'ask.png'));
    await answer(false);
    await sleep(300);
    assert((await state()).groups.some((x) => x.id === gid), 'Cancel ungrouped it');
    await page.js(`void ungroup(groupById('${gid}'))`); await answer(true);
    await until('it to be ungrouped', async () => !(await state()).groups.some((x) => x.id === gid));
    const n = (await state()).recent.length;
    await page.js("document.querySelector('#recent button[title=\"Remove from list\"]').click()"); await answer(false);
    await sleep(300);
    assert((await state()).recent.length === n, 'Cancel removed it');
    await page.js("document.querySelector('#recent button[title=\"Remove from list\"]').click()"); await answer(true);
    await until('it to be removed', async () => (await state()).recent.length === n - 1);
    const src = ['app', 'features', 'flows', 'groups', 'accounts', 'lab', 'indexview'].filter((f) => /(^|[^\w.])(confirm|alert|prompt)\(/m.test(fs.readFileSync(new URL(`../public/${f}.js`, import.meta.url), 'utf8')));
    assert(!src.length, `the browser's own pop-ups are used in ${src.join(', ')}`);
    clean();
  });

  await step('Esc closes each menu under the message box; every switch in Settings has a name; the last chat\'s hand-off card goes when you switch', async () => {
    await page.js("openSession('sdemo003')");
    await page.waitFor("!document.getElementById('modelBtn').disabled && !document.getElementById('modeBtn').disabled", 'the chat box');
    for (const [btn, menu] of [['modeBtn', 'modeMenu'], ['saverBtn', 'saverMenu'], ['modelBtn', 'modelMenu'], ['gnBtn', 'gnMenu'], ['sendMore', 'relayMenu']]) {
      await page.js(`document.getElementById('${btn}').click()`);
      await page.waitFor(`!document.getElementById('${menu}').classList.contains('hidden')`, `${menu} to open`);
      await page.js(esc);
      assert(await page.js(`document.getElementById('${menu}').classList.contains('hidden') && document.activeElement.id === '${btn}'`), `Esc did not close ${menu}, or lost the keyboard's place`);
    }
    const left = await page.js("rl.list = [{ id: 'r1', from: 'sdemo003', to: 'sdemo004', toName: 'x', mode: 'hand', text: 'hi', status: 'done', reply: '' }]; relayDraw(); const was = !relayStrip.classList.contains('hidden'); openSession('sdemo004'); [was, relayStrip.classList.contains('hidden')].join()");
    assert(left === 'true,true', `card shown in its chat, gone in the next: ${left}`);
    await page.js("document.getElementById('settingsBtn').click()");
    const bare = await page.js("[...document.querySelectorAll('#settings [role=switch], #settings select')].filter((e) => !e.getAttribute('aria-label')).length");
    assert(bare === 0, `${bare} controls in Settings have no name`);
    await page.js("document.getElementById('settings').close()");
    clean();
  });

  await step('Flow: new blocks do not cover each other, Run hides while it runs, every kind of step counts, and a Decision shows its options in full', async () => {
    await page.js("document.getElementById('tabFlow').click()");
    await page.waitFor("document.querySelector('#fAdd button') && window.flowShown() === 'fs-sdemo004'", 'the flow to load');
    for (const t of ['Shell', 'Check', 'Alert', 'Wait', 'Decision', 'Shell', 'Shell']) await page.js(`[...document.querySelectorAll('#fAdd button')].find((b) => b.textContent === '+ ${t}').click()`);
    const over = await page.js("(() => { const r = [...document.querySelectorAll('#fWorld .fnode')].map((e) => e.getBoundingClientRect()); let n = 0; r.forEach((a, i) => r.slice(i + 1).forEach((b) => { if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) n++; })); return n + '/' + r.length; })()");
    assert(/^0\/(7|8|9|10|11)$/.test(over), `blocks on top of each other: ${over}`);
    const node = (id, type, cfg, x) => ({ id, type, label: '', x, y: 40, cfg });
    const fid = 'fs-sdemo004';
    await page.js('goHome()'); await sleep(900); // the page's own save is done
    const nodes = [node('n1', 'shell', { cmd: 'echo HELLO', cwd: '', timeoutMin: 1 }, 40), node('n2', 'check', { mode: 'contains', value: 'HELLO', options: [] }, 300), node('n3', 'decision', { text: '', options: ['Publish it now', 'Publish it later'] }, 560), node('n4', 'alert', { title: 'never', text: '' }, 820)];
    const edges = [{ id: 'e1', from: 'n1', to: 'n2', port: 'ok' }, { id: 'e2', from: 'n2', to: 'n3', port: 'ok' }, { id: 'e3', from: 'n2', to: 'n4', port: 'fail' }];
    const saved = await call('PUT', `/api/flows/${fid}`, { nodes, edges });
    assert(saved.status === 200 && saved.body.nodes.length === 4, `the flow was not saved: ${saved.status} ${JSON.stringify(saved.body).slice(0, 200)}`);
    assert((await call('POST', `/api/flows/${fid}/run`, {})).status === 200, 'it did not run');
    await page.js("openSession('sdemo004')");
    await page.waitFor("document.querySelectorAll('#fWorld .fnode.decision.s-needs .fbtn').length >= 2 && /steps/.test(document.getElementById('fProg').textContent)", 'the decision');
    const labels = await page.js("[...document.querySelectorAll('#fWorld .fnode.decision .fbtn')].filter((b) => b.scrollWidth <= b.clientWidth + 1).map((b) => b.textContent).join('|')");
    assert(/Publish it now\|Publish it later/.test(labels), `the choices read: ${labels}`);
    await page.screenshot(path.join(out, 'flow-decision.png'));
    assert(await page.js("!document.getElementById('fRun').getClientRects().length && !!document.getElementById('fStop').getClientRects().length"), 'Run shows while it runs');
    assert(/2 of 3 steps/.test(await page.js("document.getElementById('fProg').textContent")), `while it waits: ${await page.js("document.getElementById('fProg').textContent")}`);
    await page.js("[...document.querySelectorAll('#fWorld .fnode.decision .fbtn')].find((b) => b.textContent === 'Publish it later').click()");
    await page.waitFor("/100%.*3 of 3 steps/.test(document.getElementById('fProg').textContent) && document.getElementById('fRun').getClientRects().length", 'the flow to end at 3 of 3, with Run back');
    clean();
  });

  await step('a new file in Changes counts its lines; the role buttons in New team look like the others', async () => {
    const d = (await call('GET', '/api/sessions/sdemo001/diff')).body, f = d.files.find((x) => /validate\.js$/.test(x.path));
    assert(f?.add === 1 && f.del === 0, `a new one-line file: ${JSON.stringify(f)}`);
    await page.js("goHome(); document.getElementById('new').click(); [...document.querySelectorAll('#dlg button')].find((b) => b.textContent === 'Team').click()");
    await page.waitFor("[...document.querySelectorAll('#dlg button')].some((b) => b.textContent === '+ Role')", 'the New team form');
    await page.js("[...document.querySelectorAll('#dlg button')].find((b) => b.textContent === '+ Role').click()");
    await page.waitFor("document.querySelector('#dlg .nt-mv')", 'a role row');
    const look = await page.js("(() => { const c = getComputedStyle(document.querySelector('#dlg .nt-mv')); return c.backgroundColor + ' ' + c.borderRadius; })()");
    assert(look === 'rgba(0, 0, 0, 0) 9px', `the ↑ ↓ ✕ buttons: ${look}`);
    await page.screenshot(path.join(out, 'team-buttons.png'));
    clean();
  });
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await step('Select to copy: text selected with the mouse in the chat is copied (drag, double-click), a click or the message box copies nothing, and Settings turns it off', async () => {
    await page.js("document.querySelectorAll('dialog[open]').forEach((d) => d.close())"); // the step before leaves New team open
    await page.js("openSession('sdemo004'); document.getElementById('tabChat').click()");
    await page.waitFor("[...document.querySelectorAll('#msgs *')].some((e) => !e.children.length && e.textContent.trim() === 'Fixed.')", 'the chat');
    await page.js("window.__clip = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { __clip.push(t); } } }); true");
    const box = (expr) => page.js(`(async () => { const e = ${expr}; e.scrollIntoView({ block: 'center', behavior: 'instant' }); await new Promise((r) => setTimeout(r, 300)); const g = document.createRange(); g.selectNodeContents(e); const r = g.getBoundingClientRect(); return { l: r.left, r: r.right, y: r.top + r.height / 2, b: r.bottom }; })()`);
    const mouse = (type, x, y, o = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...o });
    const drag = async (a, b) => { await mouse('mousePressed', a.x, a.y); for (let i = 1; i <= 5; i++) await mouse('mouseMoved', a.x + ((b.x - a.x) * i) / 5, a.y + ((b.y - a.y) * i) / 5, { buttons: 1 }); await mouse('mouseReleased', b.x, b.y); await sleep(150); };
    const taken = () => page.js('__clip.splice(0)');
    const code = await box("document.querySelector('#msgs .code code')");
    await drag({ x: code.l + 1, y: code.y }, { x: code.r + 6, y: code.y });
    const one = await taken();
    assert(one.length === 1 && /^const user = await findUser\(.*;$/.test(one[0].trim()), `dragging over the code copied ${JSON.stringify(one)}`);
    assert(await page.js("!getSelection().isCollapsed && document.getElementById('toast').textContent === 'Copied'"), 'the selection went, or nothing said it was copied');
    await mouse('mousePressed', code.l + 12, code.y); await mouse('mouseReleased', code.l + 12, code.y); await sleep(150);
    assert(!(await taken()).length, 'a plain click copied');
    for (const clickCount of [1, 2]) { await mouse('mousePressed', code.l + 12, code.y, { clickCount }); await mouse('mouseReleased', code.l + 12, code.y, { clickCount }); }
    await sleep(150);
    assert((await taken()).join() === 'const', 'a double-click did not copy the word');
    // over the code block's label and Copy button: they are not part of the text
    const first = await box("[...document.querySelectorAll('#msgs *')].find((e) => !e.children.length && e.textContent.trim() === 'Fixed.')");
    await drag({ x: first.l + 1, y: first.y }, { x: code.r + 6, y: code.y });
    const all = (await taken()).join();
    assert(/^Fixed\./.test(all) && /findUser/.test(all) && !/Copy/.test(all), `across a code block it copied ${JSON.stringify(all)}`);
    await page.js("input.value = 'some words here'; input.focus()");
    const b = await page.js("(() => { const r = input.getBoundingClientRect(); return { x: r.left, y: r.top + 12 }; })()");
    await drag({ x: b.x + 4, y: b.y }, { x: b.x + 90, y: b.y });
    assert(!(await taken()).length, 'selecting in the message box copied');
    await page.js("input.value = ''; autosize()");
    // off in Settings
    const flip = "document.getElementById('settingsBtn').click(); document.querySelector('#settings [aria-label=\"Select to copy\"]').click(); document.getElementById('settings').close(); prefs.get('selectCopy')";
    assert((await page.js(flip)) === false, 'it is not on by default, or the switch does nothing');
    await drag({ x: code.l + 1, y: code.y }, { x: code.r + 6, y: code.y });
    assert(!(await taken()).length, 'off: it still copied');
    assert((await page.js(flip)) === true, 'it does not turn on again');
    clean();
  });

  await step('a terminal connected to a conversation in the background (/resume) shows that one: chat, status, Fork and Resume; back on its own, its own', async () => {
    const line = (o) => `${JSON.stringify(o)}\n`;
    const opened = line({ type: 'system', subtype: 'local_command', content: '<local-command-stdout>Opening "Fix "it"", running in the background (abcd1234)</local-command-stdout>' });
    const said = line({ type: 'user', message: { role: 'user', content: 'hi' } });
    assert(openedIn(said + opened + line({ type: 'continued-in' })) === 'abcd1234', 'the opened conversation was not found');
    assert(openedIn(opened + said) === null, 'a conversation left again still counts');
    assert(openedIn(line({ type: 'user', message: { role: 'user', content: JSON.parse(opened).content } })) === null, 'a message that quotes the line counts');
    await page.js('goHome()');
    const bgId = 'abcd1234-1111-4222-8333-444455556666', cfg = path.join(mock.home, '.claude');
    const { sessionId: ownId, cwd } = JSON.parse(fs.readFileSync(path.join(mock.data, 'sessions.json'), 'utf8')).sdemo003;
    const dir = path.join(cfg, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
    const pid = Number(mock.tmux('display', '-p', '-t', 'sdemo003', '#{pane_pid}').trim()), record = path.join(cfg, 'sessions', `${pid}.json`);
    const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
    put(path.join(dir, `${bgId}.jsonl`), ['user', 'assistant'].map((type, i) => line({ type, uuid: `bg${i}`, sessionId: bgId, cwd, timestamp: new Date().toISOString(), message: { role: type, content: [{ type: 'text', text: i ? 'PAPAYA from the background' : 'Say papaya' }] } })).join(''));
    put(path.join(cfg, 'jobs', 'abcd1234', 'state.json'), JSON.stringify({ sessionId: bgId }));
    // Claude reports a background conversation's status without a Qubic session id
    execFileSync('bash', [new URL('../bin/dash-statusline.sh', import.meta.url).pathname], { env: { PATH: process.env.PATH, HOME: mock.home }, input: JSON.stringify({ session_id: bgId, model: { display_name: 'Opus 5.6' }, cost: { total_cost_usd: 7.25 }, context_window: { used_percentage: 44, context_window_size: 200000 } }) });
    fs.appendFileSync(path.join(dir, `${ownId}.jsonl`), opened);
    put(record, JSON.stringify({ pid, sessionId: ownId, tmux: 'sdemo003:@0.%0', parkedJobId: 'ffff0000' }));
    const msgs = async () => (await call('GET', '/api/sessions/sdemo003/messages')).body;
    const m = await msgs();
    assert(m.sessionId === bgId && m.entries.some((e) => /PAPAYA/.test(e.text)), `the chat reads ${m.sessionId}: ${JSON.stringify(m.entries).slice(0, 200)}`);
    const s = await session('sdemo003');
    assert(s.contextPct === 44 && s.cost === 7.25 && s.model === 'Opus 5.6', `the card shows ${s.contextPct}%, $${s.cost}, ${s.model}`);
    await page.js("openSession('sdemo003'); document.getElementById('tabChat').click()");
    await page.waitFor("/PAPAYA from the background/.test(document.getElementById('msgs').textContent)", 'the background conversation in the chat');
    // back on its own conversation: the open chat follows
    put(record, JSON.stringify({ pid, sessionId: ownId, tmux: 'sdemo003:@0.%0' }));
    assert((await msgs()).sessionId === ownId, 'it did not go back to its own conversation');
    await page.waitFor("!/PAPAYA/.test(document.getElementById('msgs').textContent) && /capital letters/.test(document.getElementById('msgs').textContent)", 'its own conversation in the chat');
    put(record, JSON.stringify({ pid, sessionId: ownId, tmux: 'sdemo003:@0.%0', parkedJobId: 'ffff0000' }));
    const args = (id) => { try { return fs.readFileSync(path.join(mock.dir, 'runs', `${id}.args`), 'utf8').split('\n'); } catch { return []; } };
    const fork = (await call('POST', '/api/sessions/sdemo003/fork')).body.id;
    await until('the fork to start', () => args(fork).length > 2);
    assert(args(fork)[args(fork).indexOf('--resume') + 1] === bgId, 'Fork copied the empty conversation');
    await call('DELETE', '/api/sessions/sdemo003');
    assert((await call('POST', '/api/sessions/sdemo003/resume')).status === 200, 'it did not resume');
    await until('it to start again', () => args('sdemo003').includes('--resume'));
    assert(args('sdemo003')[args('sdemo003').indexOf('--resume') + 1] === bgId, 'Resume opened the empty conversation');
    assert((await msgs()).sessionId === bgId, 'after Resume the chat shows another conversation');
    clean();
  });

  await page.goto('about:blank'); // nothing asks the sandbox for its state once it is gone
  await sleep(300);
  page.takeProblems();
  mock.stop();
}
