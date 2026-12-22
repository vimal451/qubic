// Groups and teams checks for `npm run check`, in the sandbox with the fake claude, which records how
// each session was started (runs/<id>.args) and every line typed into it (runs/<id>.inbox).
// Groups: made by dropping a card on another (after naming it), one card until opened, shared notes
// and rules, changed by dragging. Teams: a group with roles (custom ones too), briefs, permission
// settings and a goal.
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './mock.mjs';

export async function checkGroups({ step, assert, mock, page, out, inspect, openHome, sizes, takeProblems, fail, ok }) {
  const call = async (method, url, body) => {
    const r = await fetch(mock.url + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const state = async () => (await call('GET', '/api/state')).body;
  const until = async (what, fn, ms = 20000) => {
    const end = Date.now() + ms;
    for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(250); }
  };
  const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const runs = path.join(mock.dir, 'runs');
  const args = (id) => read(path.join(runs, `${id}.args`)).split('\n');
  const after = (id, flag) => { const a = args(id); const i = a.indexOf(flag); return i < 0 ? null : a[i + 1]; };
  // The brief is one argument over several lines: everything after the flag.
  const brief = (id) => { const a = args(id); const i = a.indexOf('--append-system-prompt'); return i < 0 ? '' : a.slice(i + 1).join('\n'); };
  const inbox = (id) => read(path.join(runs, `${id}.inbox`));
  const groupOf = async (sid) => (await state()).groups.find((g) => g.members.includes(sid)) || null;
  const GOAL = 'A small todo app with sign-in.';
  const project = mock.world.playground;
  const live = async () => new Set((await state()).sessions.map((s) => s.id));
  // A drag and drop on the home screen, as the browser sends it.
  const drag = (from, to) => page.js(`(() => {
    const a = document.querySelector(${JSON.stringify(from)}), b = document.querySelector(${JSON.stringify(to)});
    if (!a || !b) return 'missing ' + (a ? ${JSON.stringify(to)} : ${JSON.stringify(from)});
    const dt = new DataTransfer(), ev = (t, el) => el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
    ev('dragstart', a); ev('dragover', b); ev('drop', b); ev('dragend', a);
    return '';
  })()`);
  const homeShows = (expr, what) => page.waitFor(expr, what);
  let team = null; // { id, sessions: [pm, dev, sec] }
  let pair = null; // a group of two made-up sessions

  // ---------- groups ----------
  await step('a group needs two known sessions; one is made from two', async () => {
    for (const [what, members] of [['one session', ['sdemo003']], ['an unknown session', ['sdemo003', 'sdemo999']]]) {
      assert((await call('POST', '/api/groups', { members })).status === 400, `a group of ${what} was made`);
    }
    const r = await call('POST', '/api/groups', { members: ['sdemo003', 'sdemo004'], name: 'Docs and app', color: '#8fb5a6' });
    assert(r.status === 200 && r.body.id, `create answered ${r.status} ${r.body.error || ''}`);
    const g = (await state()).groups.find((x) => x.id === r.body.id);
    assert(g && g.name === 'Docs and app' && !g.open && g.color === '#8fb5a6', `the new group is wrong: ${JSON.stringify(g)}`);
    const s = await state();
    assert(s.sessions.filter((x) => x.group?.id === g.id).length === 2, 'its sessions are not marked with the group');
    const firstGrouped = s.sessions.findIndex((x) => x.group);
    assert(s.sessions.slice(firstGrouped).every((x) => x.group), 'grouped sessions are not listed together after the others');
    pair = g.id;
    const notes = (await call('GET', `/api/groups/${pair}/notes`)).body;
    assert(/## Shared rules/.test(notes.text) && /## Notes/.test(notes.text), 'a plain group has no shared notes and rules');
    // running sessions are told about the notes and rules once they are idle
    for (const id of ['sdemo003', 'sdemo004']) await until(`${id} to be told about the group`, () => inbox(id).includes(notes.path));
    assert(/Shared rules/.test(inbox('sdemo004')) && inbox('sdemo004').split(notes.path).length === 2, 'the session was not told to follow the shared rules, or was told twice');
    assert((await call('PATCH', `/api/groups/${pair}`, { color: 'red' })).status === 400, 'an unknown colour was taken');
    assert((await call('PATCH', `/api/groups/${pair}`, { name: '  ' })).status === 400, 'an empty name was taken');
  });

  await step('a closed group is one card; clicking opens it in place; the dock has one tab for it', async () => {
    await openHome(page, mock.url);
    await homeShows(`document.querySelector('.gcard[data-group="${pair}"]')`, 'the group card');
    const seen = await page.js("[...document.querySelectorAll('#active .card[data-id]')].map((c) => c.dataset.id)");
    assert(!seen.includes('sdemo003') && !seen.includes('sdemo004'), 'a closed group\'s sessions are shown as cards');
    const tabs = await page.js("[...document.querySelectorAll('#dock .chip')].map((c) => c.textContent)");
    assert(tabs.filter((t) => /Docs and app/.test(t)).length === 1 && !tabs.some((t) => /docs-site|search-bug/.test(t)), `dock: ${tabs.join(' | ')}`);
    // opening: the card stays where it is, and its sessions open in a drawer under its row
    const where = `(() => { const r = document.querySelector('.gcard[data-group="${pair}"]').getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top); })()`;
    const before = await page.js(where);
    await page.js(`document.querySelector('.gcard[data-group="${pair}"]').click()`);
    await homeShows(`document.querySelectorAll('.gdrawer[data-group="${pair}"] .card[data-id]').length === 2`, 'the open group');
    assert(await page.js(where) === before, `the group card moved when it opened (${before} → ${await page.js(where)})`);
    assert(await page.js(`(() => {
      const c = document.querySelector('.gcard[data-group="${pair}"]'), d = document.querySelector('.gdrawer[data-group="${pair}"]');
      const row = [...document.querySelectorAll('#activeGrid > :not(.gdrawer)')].filter((x) => Math.abs(x.offsetTop - c.offsetTop) < 4);
      return d.previousElementSibling === row[row.length - 1] && d.offsetTop > c.offsetTop + c.offsetHeight - 2;
    })()`), 'the drawer is not right under the group card\'s row');
    assert((await state()).groups.find((x) => x.id === pair).open, 'opening is not remembered');
    const tabs2 = await page.js("[...document.querySelectorAll('#dock .chip')].map((c) => c.textContent)");
    assert(tabs2.filter((t) => /Docs and app/.test(t)).length === 1 && !tabs2.some((t) => /docs-site|search-bug/.test(t)), `opening the group on the home screen spread it out in the dock: ${tabs2.join(' | ')}`);
    // its tab shows and hides the group's own tabs, as in a browser, without touching the home screen
    await page.js("document.querySelector('#dock .gchip').click()");
    await homeShows("[...document.querySelectorAll('#dock .chip.ingroup')].map((c) => c.textContent).join() .match(/search-bug|docs-site/g)?.length === 2", 'the group\'s tabs in the dock');
    await page.js("document.querySelector('#dock .gchip').click()");
    await homeShows("!document.querySelector('#dock .chip.ingroup')", 'the group\'s tabs to hide');
    assert(await page.js(`!!document.querySelector('.gdrawer[data-group="${pair}"]')`), 'the dock tab changed the home screen');
    // one group alone: only its cards, then back to everything
    await page.js(`document.querySelector('.gdrawer[data-group="${pair}"] .gp-alone').click()`);
    await homeShows("document.getElementById('groupAloneBack')", 'the group alone');
    const alone = await page.js("[...document.querySelectorAll('#active .card[data-id]')].map((c) => c.dataset.id).sort().join()");
    assert(alone === 'sdemo003,sdemo004', `viewing the group alone shows ${alone}`);
    assert(await page.js("getComputedStyle(document.getElementById('recent')).display === 'none'"), 'Recent is shown while viewing a group alone');
    await page.js("document.getElementById('groupAloneBack').click()");
    await homeShows(`document.querySelector('.gdrawer[data-group="${pair}"]') && document.querySelector('#active .card[data-id="sdemo001"]')`, 'every session again');
    await page.js(`document.querySelector('.gdrawer[data-group="${pair}"] .gp-fold').click()`);
    await homeShows(`document.querySelector('.gcard[data-group="${pair}"]')`, 'the group closed again');
  });

  await step('drag a card onto a group to add it, out of it to take it out, onto another card to group them', async () => {
    // changing your mind: dragged over another card and dropped back where it was, it must not stay faded
    assert(!await page.js(`(async () => {
      const a = document.querySelector('.card[data-id="sdemo001"]'), b = document.querySelector('.card[data-id="sdemo002"]');
      const dt = new DataTransfer(), ev = (t, el) => el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
      ev('dragstart', a); await new Promise((r) => setTimeout(r, 120)); ev('dragover', b); ev('dragover', a); ev('dragend', a);
      return '';
    })()`), 'the drag did not run');
    await sleep(300);
    assert(!await page.js("!!document.querySelector('#active .dragged, #active .drop-hint') || document.body.classList.contains('dragging')"), 'a card stays faded after being dragged and put back');
    let miss = await drag('.card[data-id="sdemo001"]', `.gcard[data-group="${pair}"]`);
    assert(!miss, miss);
    await until('the card to join the group', async () => (await groupOf('sdemo001'))?.id === pair);
    const pairNotes = (await call('GET', `/api/groups/${pair}/notes`)).body.path;
    await until('the new member to be told about the group', () => inbox('sdemo001').includes(pairNotes));
    await homeShows(`!document.querySelector('#active .card[data-id="sdemo001"]') && document.querySelector('.gcard[data-group="${pair}"] .g-count').textContent === '3'`, 'the group card to count 3');
    await page.js(`document.querySelector('.gcard[data-group="${pair}"]').click()`);
    await homeShows(`document.querySelector('.gdrawer[data-group="${pair}"] .card[data-id="sdemo001"]')`, 'the card inside the open group');
    miss = await drag('.card[data-id="sdemo001"]', '#activeGrid');
    assert(!miss, miss);
    await until('the card to leave the group', async () => !(await groupOf('sdemo001')));
    await homeShows("document.querySelector('#activeGrid > .card[data-id=\"sdemo001\"]')", 'the card back outside the group');
    miss = await drag('.card[data-id="sdemo002"]', '.card[data-id="sdemo001"]');
    assert(!miss, miss);
    // a new group asks for its name first; no name, no group
    await homeShows("document.getElementById('groupName')?.open", 'the new group\'s name to be asked');
    await page.js("document.getElementById('groupNameOk').click()");
    assert(/name/i.test(await page.js("document.querySelector('#groupName .err').textContent")), 'a group without a name was allowed');
    assert(!(await groupOf('sdemo002')), 'the group was made before it had a name');
    await page.js("document.getElementById('groupNameText').value = 'Web'; document.getElementById('groupTell').checked = false; document.getElementById('groupNameOk').click()");
    const g2 = await until('a new group of the two', () => groupOf('sdemo002'));
    await sleep(2500);
    const webNotes = (await call('GET', `/api/groups/${g2.id}/notes`)).body.path;
    assert(!inbox('sdemo001').includes(webNotes), 'a session was told about a group when Tell was unticked');
    assert(g2.name === 'Web' && g2.members.includes('sdemo001') && g2.id !== pair && g2.color !== (await state()).groups.find((x) => x.id === pair).color, 'the new group is wrong or has the same colour');
    // one left in a plain group: the group goes
    assert((await call('DELETE', `/api/groups/${g2.id}/members/sdemo002`)).status === 200, 'leave failed');
    const s = await state();
    assert(!s.groups.some((x) => x.id === g2.id) && !s.sessions.find((x) => x.id === 'sdemo001').group, 'a group of one was kept');
    // the card's group button lists the groups to move to
    await homeShows("document.querySelector('#activeGrid > .card[data-id=\"sdemo001\"] .gb')", 'the card shown on its own again');
    await page.js("document.querySelector('.card[data-id=\"sdemo001\"] .gb').click()");
    await homeShows("document.querySelector('.gmenu')", 'the group menu');
    const items = await page.js("[...document.querySelectorAll('.gmenu .gm-item')].map((b) => b.textContent)");
    assert(items.includes('Docs and app'), `the group menu lacks the group: ${items.join(', ')}`);
    await page.js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  });

  // ---------- teams ----------
  await step('Teams is experimental: off by default, nothing of it shows and the API refuses; Settings turns it on', async () => {
    const s0 = await state();
    assert(s0.experiments?.teams === false, `Teams is not off by default: ${JSON.stringify(s0.experiments)}`);
    const r = await call('POST', '/api/teams', { name: 'Todo', cwd: project, goal: GOAL, roles: ['pm', 'dev'] });
    assert(r.status === 403 && /Settings → Experimental/.test(r.body.error), `a team was made with Teams off: ${r.status}`);
    assert((await call('POST', `/api/groups/${pair}/team`, { goal: GOAL, roles: { sdemo004: 'qa' } })).status === 403, 'Make it a team worked with Teams off');
    await openHome(page, mock.url);
    await page.js("document.getElementById('new').click()");
    await page.waitFor("document.getElementById('dlg').open", 'the New dialog');
    assert(await page.js("getComputedStyle(document.getElementById('fKind')).display === 'none'"), 'New offers a Team with Teams off');
    await page.js("document.getElementById('dlg').close()");
    await page.js(`groupOptions(document.querySelector('.gcard[data-group="${pair}"] .g-more') || document.body, groupById(${JSON.stringify(pair)}))`);
    await page.waitFor("document.querySelector('.gmenu')", 'the group options');
    assert(!await page.js("/Make it a team/.test(document.querySelector('.gmenu').textContent)"), 'the group menu offers Make it a team with Teams off');
    await page.js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    // on, from Settings
    await page.js("document.getElementById('settingsBtn').click()");
    await page.waitFor("[...document.querySelectorAll('#settings .sset h3')].some((h) => h.textContent === 'Experimental')", 'Settings → Experimental');
    await page.js("[...document.querySelectorAll('#settings .srow2')].find((r) => r.querySelector('b')?.textContent === 'Teams').querySelector('button').click()");
    await until('Teams to be on', async () => (await state()).experiments?.teams === true);
    await page.js("document.getElementById('settings').close()");
    await page.waitFor("document.body.classList.contains('teams-on')", 'the page to show Teams');
  });

  await step('a team needs a name, a goal, two roles and a real folder', async () => {
    const before = (await state()).groups.length;
    const base = { name: 'Todo', cwd: project, goal: GOAL, roles: ['dev', 'qa'] };
    for (const [what, body] of [['no name', { ...base, name: ' ' }], ['no goal', { ...base, goal: '' }], ['no role', { ...base, roles: ['boss'] }], ['one role', { ...base, roles: ['dev', 'boss'] }], ['a missing folder', { ...base, cwd: path.join(project, 'nope') }]]) {
      const r = await call('POST', '/api/teams', body);
      assert(r.status === 400, `${what} answered ${r.status}`);
    }
    assert((await state()).groups.length === before, 'a refused team was kept');
  });

  await step('a new team (hand-offs by you) is a group of one session per role, product manager first, each with its own brief, settings and mode', async () => {
    const r = await call('POST', '/api/teams', { name: 'Todo app', cwd: project, goal: GOAL, auto: false, roles: ['x-design', 'sec', 'dev', 'pm'], briefs: { dev: 'Build it with plain HTML and no framework.' },
      modes: { sec: 'plan', pm: 'bypassPermissions', 'x-design': 'auto' }, models: { dev: 'opus', sec: 'gpt-9' },
      custom: [{ id: 'x-design', name: 'Designer', edits: 'none', job: 'Design the screens and check them against the requirements.' }, { id: 'x-unused', name: 'Unused', job: 'Not picked.' }] });
    assert(r.status === 200 && r.body.sessions?.length === 1 && r.body.starting?.join() === 'dev,sec,x-design', `create answered ${r.status} ${r.body.error || ''} ${JSON.stringify(r.body)}`);
    // the first role starts alone; the others once it is ready (so a trust question is asked only once)
    team = { id: r.body.id, sessions: await until('every role to start', async () => { const g = (await state()).groups.find((x) => x.id === r.body.id); return g?.members.length === 4 && g.members; }, 60000) }; // one after another, each once Claude is up
    const [pm, dev, sec, design] = team.sessions;
    const s = await state();
    const g = s.groups.find((x) => x.id === team.id);
    assert(g?.team && g.members.join() === team.sessions.join(), 'the team is not a group of its roles');
    const names = s.sessions.filter((x) => x.group?.id === team.id).map((x) => `${x.name}/${x.group.short}`).join(', ');
    assert(names === 'PM · Todo app/PM, Dev · Todo app/Dev, Sec · Todo app/Sec, Designer · Todo app/Designer', `roles in order: ${names}`);
    assert(Object.keys(g.team.custom).join() === 'x-design', 'an unpicked custom role was kept');
    for (const id of team.sessions) await until(`${id} to start`, () => args(id).length > 2);
    const modes = team.sessions.map((id) => after(id, '--permission-mode')).join();
    const models = team.sessions.map((id) => after(id, '--model')).join();
    assert(models === ',opus,,', `models (PM, Dev, Sec, Designer): ${models}; only the Developer was given one, and an unknown model is not passed on`);
    assert(modes === 'default,acceptEdits,plan,auto', `modes (PM, Dev, Sec, Designer): ${modes}; the Developer should default to Auto-accept edits, a skip-permissions mode never be taken`);
    for (const id of team.sessions) assert(!args(id).some((a) => /dangerously|bypass/i.test(a)), `${id} started with a skip-permissions flag`);
    assert(/SIGNAL: <word>/.test(brief(dev)) && /BUG b3 \| file:line \| repro:/.test(brief(dev)), 'the brief does not explain the short hand-offs');
    assert(/You are the security reviewer/.test(brief(sec)), 'Security has no brief');
    assert(/plain HTML and no framework/.test(brief(dev)), 'the changed Developer brief was not used');
    assert(/You are the product manager/.test(brief(pm)), 'the product manager has no brief');
    assert(/You are the designer[\s\S]*Design the screens/.test(brief(design)), 'the custom role has no brief');
    assert(/teammates[^\n]*Developer, Security, Designer/.test(brief(pm)), `the first role was not told its teammates: ${brief(pm).split('\n')[2]}`);
    const settings = (id) => JSON.parse(read(after(id, '--settings')));
    const deny = settings(sec).permissions?.deny || [];
    assert(deny.join() === `Edit(/${project}/**)`, `Security's deny rules (one Edit rule covers every editing tool): ${JSON.stringify(deny)}`);
    assert(!settings(dev).permissions?.deny?.length, 'the Developer cannot edit the project');
    assert((settings(design).permissions?.deny || []).includes(`Edit(/${project}/**)`), 'a reports-only custom role can edit the project');
    assert(settings(sec).statusLine && settings(dev).statusLine, 'a role lost Qubic\'s status line');
  });

  await step('once every role is ready the product manager is sent the goal; the hand-offs are wired, ready to run; the notes are the team\'s ticket', async () => {
    const [pm, dev, sec] = team.sessions;
    await until('the goal to reach the product manager', () => inbox(pm).includes(GOAL));
    await sleep(2500);
    assert(inbox(pm).split('\n').filter((l) => l.includes(GOAL)).length === 1, 'the goal was sent more than once');
    assert(!inbox(dev).includes(GOAL) && !inbox(sec).includes(GOAL), 'another role was sent the goal');
    assert((await state()).groups.find((t) => t.id === team.id)?.team.goalState === 'sent', 'the team does not say the goal was sent');
    const fl = (await call('GET', `/api/flows/ft-${team.id}`)).body;
    const labels = (fl.nodes || []).filter((n) => n.type === 'prompt').map((n) => n.label).join(' → ');
    assert(labels === 'Product manager → Developer → Security → Designer → Product manager · review', `the team flow: ${labels}`);
    assert(fl.team?.group === team.id && fl.brakes?.usage === 80 && !fl.run.active, 'the team flow has no brakes, or runs although hand-offs are yours');
    // run it anyway (Flow → ▶): the product manager is given its turn
    assert((await call('POST', `/api/flows/ft-${team.id}/run`)).status === 200, 'the team flow did not run');
    await until('the product manager\'s turn', () => /SIGNAL: READY or BLOCKED/.test(inbox(pm)));
    const run = (await state()).groups.find((t) => t.id === team.id)?.team.run;
    assert(run?.flow === `ft-${team.id}` && ['running', 'needs'].includes(run.state), `the team card has no run state: ${JSON.stringify(run)}`);
    const notes = (await call('GET', `/api/groups/${team.id}/notes`)).body;
    assert(/## Requirements[\s\S]*## Status[\s\S]*## Bugs and changes[\s\S]*## History/.test(notes.text), 'the notes are not laid out as a ticket');
    assert(notes.text.includes(GOAL) && /## Shared rules[\s\S]*## Product manager[\s\S]*## Developer[\s\S]*## Security[\s\S]*## Designer/.test(notes.text), 'the notes lack the goal, the rules or a role\'s section');
    assert(!path.relative(project, notes.path).match(/^[^.]/) && fs.existsSync(notes.path), `notes are inside the project: ${notes.path}`);
    const st = JSON.parse(read(after(pm, '--settings')));
    assert(st.permissions?.additionalDirectories?.includes(path.dirname(notes.path)) && st.permissions?.allow?.includes(`Edit(/${path.dirname(notes.path)}/**)`), 'the notes folder is not open to the roles, or editing it asks');
    assert(!args(pm).includes(path.dirname(notes.path)), 'the notes folder is passed with --add-dir, which Claude asks about at every start');
    const put = await call('PUT', `/api/groups/${team.id}/notes`, { text: `${notes.text}\nChecked.\n` });
    assert(put.status === 200 && read(notes.path).includes('Checked.'), 'notes could not be saved');
  });

  await step('in a folder Claude asks to trust, only the first role starts; nothing is typed into the question; after one answer the rest start and the flow begins', async () => {
    const dir = path.join(project, 'fresh-team');
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, '.ask-trust'), '');
    const r = await call('POST', '/api/teams', { name: 'Fresh', cwd: dir, goal: GOAL, roles: ['pm', 'dev'], auto: false });
    assert(r.status === 200 && r.body.sessions.length === 1, `create answered ${r.status}`);
    const [pm] = r.body.sessions;
    await until('the trust question to show as needing you', async () => { const s = await state(); return s.sessions.find((x) => x.id === pm)?.status === 'waiting' && s.groups.find((g) => g.id === r.body.id)?.team.goalState === 'trust'; });
    await sleep(4000);
    assert(!inbox(pm).trim(), 'something was typed into the trust question');
    assert((await state()).groups.find((g) => g.id === r.body.id).members.length === 1, 'the other roles started before the folder was trusted');
    assert((await call('POST', `/api/sessions/${pm}/key`, { keys: ['down', 'enter'] })).status === 200, 'could not answer');
    await until('the developer to start', async () => (await state()).groups.find((g) => g.id === r.body.id)?.members.length === 2);
    await until('the goal to reach the product manager', () => inbox(pm).includes(GOAL));
    const dev = (await state()).groups.find((g) => g.id === r.body.id).members[1];
    await sleep(1500);
    assert(!/trust/i.test(read(path.join(runs, `${dev}.inbox`))) && (await state()).sessions.find((x) => x.id === dev)?.status !== 'waiting', 'the second role was asked to trust the folder again');
    assert((await call('DELETE', `/api/groups/${r.body.id}`)).status === 200, 'ungroup failed');
    for (const sid of [pm, dev]) await call('DELETE', `/api/sessions/${sid}`);
  });

  await step('with "start each role on its turn" only the first role starts; each other starts when the work first reaches it; with "close roles while they wait" only the role at work stays open', async () => {
    const r = await call('POST', '/api/teams', { name: 'Lazy', cwd: project, goal: GOAL, roles: ['pm', 'dev', 'qa'], onTurn: true, rest: true });
    assert(r.status === 200 && r.body.sessions.length === 1 && r.body.later?.join() === 'dev,qa' && !r.body.starting.length, `create answered ${r.status} ${JSON.stringify(r.body)}`);
    const [pm] = r.body.sessions, fid = `ft-${r.body.id}`;
    await until('the product manager\'s turn', () => /SIGNAL: READY or BLOCKED/.test(inbox(pm)));
    let g = (await state()).groups.find((x) => x.id === r.body.id);
    assert(g.members.length === 1 && g.team.later.map((x) => x.name).join() === 'Developer,QA' && g.team.rest, `roles still to start: ${JSON.stringify(g.team.later)}`);
    await openHome(page, mock.url);
    await page.waitFor(`document.querySelectorAll('.gcard[data-group="${r.body.id}"] .g-row.later').length === 2`, 'the roles still to start, on the card');
    // the Developer's turn (▶ on its block): it starts now, as the Developer; the product manager closes meanwhile
    assert((await call('POST', `/api/flows/${fid}/stop`)).status === 200, 'stop failed');
    const fl = (await call('GET', `/api/flows/${fid}`)).body;
    const node = (l) => fl.nodes.find((n) => n.label === l).id;
    assert((await call('POST', `/api/flows/${fid}/run`, { from: node('Developer') })).status === 200, 'run from the Developer failed');
    const dev = await until('the Developer to start', async () => (await state()).groups.find((x) => x.id === r.body.id)?.members[1], 60000);
    await until('the Developer\'s turn', () => /Your turn \(Developer\)/.test(inbox(dev)), 60000);
    assert(/You are the developer/.test(brief(dev)) && after(dev, '--permission-mode') === 'acceptEdits', 'the Developer started without its brief or mode');
    assert(!(await live()).has(pm), 'the product manager stayed open while the Developer worked');
    // back to the product manager: it reopens with its conversation, and the Developer closes
    assert((await call('POST', `/api/flows/${fid}/stop`)).status === 200, 'stop failed');
    fs.rmSync(path.join(runs, `${pm}.args`), { force: true });
    assert((await call('POST', `/api/flows/${fid}/run`, { from: node('Product manager') })).status === 200, 'run from the product manager failed');
    await until('the product manager to reopen', () => args(pm).length > 2, 60000);
    await until('the Developer to close', async () => !(await live()).has(dev));
    assert(/You are the product manager/.test(brief(pm)), 'the product manager came back without its brief');
    g = (await state()).groups.find((x) => x.id === r.body.id);
    assert(g.members.length === 2 && g.team.later.map((x) => x.name).join() === 'QA', `roles after the Developer started: ${JSON.stringify(g.team.later)}`);
    await call('POST', `/api/flows/${fid}/stop`);
    assert((await call('DELETE', `/api/groups/${r.body.id}`)).status === 200, 'ungroup failed');
    for (const sid of [pm, dev]) await call('DELETE', `/api/sessions/${sid}`);
  });

  await step('Claude accounts: a team\'s roles run on the account chosen when the team was made, a role started later joins it, and a Gemini account is never used for a role', async () => {
    const acc = (m, u, b) => call(m, `/api/claude-accounts${u}`, b);
    assert((await acc('POST', '/accounts', { name: 'work', label: 'Work' })).status === 200, 'adding an account failed');
    assert((await acc('POST', '/accounts', { name: 'gem', label: 'Gem', kind: 'gemini' })).status === 200, 'adding a Gemini account failed');
    const onAccount = async () => (await acc('GET', '/accounts')).body.sessions;
    assert((await acc('POST', '/current', { account: 'work' })).status === 200, 'choosing the account failed');
    const r = await call('POST', '/api/teams', { name: 'Acct', cwd: project, goal: GOAL, roles: ['pm', 'dev'], onTurn: true });
    assert(r.status === 200 && r.body.sessions.length === 1, `create answered ${r.status} ${JSON.stringify(r.body)}`);
    const [pm] = r.body.sessions, fid = `ft-${r.body.id}`;
    assert((await onAccount())[pm] === 'work', `the first role is on "${(await onAccount())[pm]}", not the chosen account`);
    // the account chosen changes; the role that starts later still joins the team's
    assert((await acc('POST', '/current', { account: null })).status === 200, 'choosing the default account failed');
    await until('the product manager\'s turn', () => /SIGNAL: READY or BLOCKED/.test(inbox(pm)));
    assert((await call('POST', `/api/flows/${fid}/stop`)).status === 200, 'stop failed');
    const fl = (await call('GET', `/api/flows/${fid}`)).body;
    assert((await call('POST', `/api/flows/${fid}/run`, { from: fl.nodes.find((n) => n.label === 'Developer').id })).status === 200, 'run from the Developer failed');
    const dev = await until('the Developer to start', async () => (await state()).groups.find((x) => x.id === r.body.id)?.members[1], 60000);
    assert((await onAccount())[dev] === 'work', `the role started later is on "${(await onAccount())[dev]}", not the team's account`);
    await call('POST', `/api/flows/${fid}/stop`);
    assert((await call('DELETE', `/api/groups/${r.body.id}`)).status === 200, 'ungroup failed');
    for (const sid of [pm, dev]) await call('DELETE', `/api/sessions/${sid}`);
    // a Gemini account chosen: chats may use it, a team's roles stay on Claude and its default login
    assert((await acc('POST', '/current', { account: 'gem' })).status === 200, 'choosing the Gemini account failed');
    const g = await call('POST', '/api/teams', { name: 'AcctG', cwd: project, goal: GOAL, roles: ['pm', 'dev'], onTurn: true });
    assert(g.status === 200, `create answered ${g.status}`);
    const [lead] = g.body.sessions;
    assert((await onAccount())[lead] === null && (await state()).sessions.find((x) => x.id === lead)?.agent !== 'gemini', 'a team role was put on the Gemini account');
    assert((await call('DELETE', `/api/groups/${g.body.id}`)).status === 200, 'ungroup failed');
    await call('DELETE', `/api/sessions/${lead}`);
    assert((await acc('POST', '/current', { account: null })).status === 200, 'choosing the default account failed');
    for (const n of ['work', 'gem']) assert((await acc('DELETE', `/accounts/${n}`)).status === 200, `removing ${n} failed`);
  });

  await step('the Team Architect suggests a team for the goal; a designed team hands off in its own order, its checks sending problems back to whoever fixes them', async () => {
    assert((await call('POST', '/api/teams/design', { goal: ' ' })).status === 400, 'a design without a goal');
    const d = await call('POST', '/api/teams/design', { goal: 'A video factory that animates the videos I describe.', max: 6 });
    assert(d.status === 200, `design answered ${d.status} ${d.body.error || ''}`);
    const a = read(path.join(mock.dir, 'architect.args')).split('\n');
    assert(a[0] === '-p' && a.includes('--json-schema') && a.includes('--no-session-persistence') && a[a.indexOf('--tools') + 1] === '' && /at most 6 roles/i.test(a.join('\n')) && a.join('\n').includes('A video factory'),
      `the Team Architect ran with: ${a.filter((x) => x.startsWith('--')).join(' ')}`);
    assert(!a.some((x) => /dangerously|bypass/i.test(x)), 'the Team Architect ran with a skip-permissions flag');
    const R = d.body.roles, by = (n) => R.find((x) => x.name === n);
    assert(R.map((x) => `${x.name}:${x.kind}`).join() === 'Producer:lead,Scriptwriter:make,Animator:make,Video Checker:check', `roles: ${R.map((x) => `${x.name}:${x.kind}`).join()}`);
    assert(by('Video Checker').back.join() === `${by('Scriptwriter').id},${by('Animator').id}`, 'who fixes what the check finds (an unknown name is dropped)');
    assert(d.body.review && d.body.reviewBack.join() === by('Animator').id && by('Animator').needs === 'ffmpeg' && by('Animator').mode === 'acceptEdits' && by('Producer').edits === 'none' && /upload it yourself/.test(d.body.note), `the rest of the design: ${JSON.stringify(d.body)}`);
    const r = await call('POST', '/api/teams', { name: 'Video', cwd: project, goal: 'A video factory', roles: R.map((x) => x.id),
      custom: R.map(({ id, name, edits, job }) => ({ id, name, edits, job })), modes: Object.fromEntries(R.map((x) => [x.id, x.mode])),
      pipeline: R.map((x) => ({ role: x.id, kind: x.kind, back: x.back })), review: true, reviewBack: d.body.reviewBack });
    assert(r.status === 200 && r.body.starting?.length === 3 && !r.body.later.length, `create answered ${r.status} ${JSON.stringify(r.body)}`);
    const [lead] = r.body.sessions, fid = `ft-${r.body.id}`;
    const all = await until('every role to start', async () => { const g = (await state()).groups.find((x) => x.id === r.body.id); return g?.members.length === 4 && [...g.members]; }, 60000);
    await until('the lead\'s turn', () => /You lead this team[\s\S]*SIGNAL: READY or BLOCKED/.test(inbox(lead)));
    const fl = (await call('GET', `/api/flows/${fid}`)).body;
    const labels = fl.nodes.filter((n) => n.type === 'prompt').map((n) => n.label).join(' → ');
    assert(labels === 'Producer → Scriptwriter → Animator → Video Checker → Scriptwriter · fix → Animator · fix → Producer · review → Animator · fix', `the designed flow: ${labels}`);
    assert(fl.nodes.find((n) => n.label === 'Video Checker · signal').cfg.options.join() === 'PASS,FIX_SCRIPTWRITER,FIX_ANIMATOR,BLOCKED', 'the check\'s signals');
    assert(/You are the producer/.test(brief(lead)) && /FIX f3 \| for:/.test(brief(lead)) && /"## Producer" section and "## Requirements"/.test(brief(lead)), 'the lead\'s brief');
    const notes = (await call('GET', `/api/groups/${r.body.id}/notes`)).body.text;
    assert(/The lead writes the plan/.test(notes) && /## Video Checker/.test(notes), 'the designed team\'s notes');
    await call('POST', `/api/flows/${fid}/stop`);
    assert((await call('DELETE', `/api/groups/${r.body.id}`)).status === 200, 'ungroup failed');
    for (const sid of all) await call('DELETE', `/api/sessions/${sid}`);
  });

  await step('Edit team: a renamed card renames its role and the flow; a session joining the team, or a new one, is wired in where you put it, when the current run ends', async () => {
    const r = await call('POST', '/api/teams', { name: 'Ed', cwd: project, goal: GOAL, roles: ['pm', 'dev', 'qa'] });
    assert(r.status === 200, `create answered ${r.status} ${JSON.stringify(r.body)}`);
    const gid = r.body.id, fid = `ft-${gid}`;
    const [pm, dev, qa] = await until('every role to start', async () => { const g = (await state()).groups.find((x) => x.id === gid); return g?.members.length === 3 && [...g.members]; }, 60000);
    let lu = (await call('GET', `/api/groups/${gid}/lineup`)).body;
    assert(lu.rows.map((x) => `${x.name}:${x.kind}:${x.back.join('+')}`).join() === 'Product manager:lead:,Developer:make:,QA:check:dev' && lu.review && lu.reviewBack.join() === 'dev', `lineup: ${JSON.stringify(lu.rows.map((x) => [x.name, x.kind, x.back]))}`);
    // your card renamed: the role takes the name, in the flow and in its brief
    assert((await call('PATCH', `/api/sessions/${dev}`, { name: 'Director' })).status === 200, 'rename failed');
    await until('the flow to use the new name', async () => (await call('GET', `/api/flows/${fid}`)).body.nodes?.some((n) => n.label === 'Director'));
    lu = (await call('GET', `/api/groups/${gid}/lineup`)).body;
    assert(lu.rows[1].name === 'Director' && (await state()).sessions.find((x) => x.id === dev).group.short === 'Director', 'the renamed role');
    // a session joins the team: it has no role until Edit team gives it one
    const made = await call('POST', '/api/sessions', { name: 'Scriptwriter', cwd: project });
    assert(made.status === 200, `new session answered ${made.status}`);
    const sw = made.body.id;
    assert((await call('POST', `/api/groups/${gid}/members`, { session: sw })).status === 200, 'join failed');
    lu = (await call('GET', `/api/groups/${gid}/lineup`)).body;
    assert(lu.unassigned.map((u) => u.session).join() === sw, 'the joined session is offered for a role');
    const run = await until('the run to be going', async () => (await call('GET', `/api/flows/${fid}`)).body.run?.active || null, 60000);
    assert(run, 'the team flow did not start');
    // in between: Scriptwriter (the joined session) after the lead, a new Editor checking at the end
    const rows = [
      { role: 'pm', name: 'Producer', kind: 'lead', job: lu.rows[0].job, session: pm },
      { role: 'x-scriptw', name: 'Scriptwriter', kind: 'make', edits: 'all', job: 'Write the script in script.md.', model: 'haiku', session: sw },
      { role: 'dev', name: 'Director', kind: 'make', job: lu.rows[1].job, session: dev },
      { role: 'qa', name: 'QA', kind: 'check', back: ['dev', 'x-scriptw'], job: lu.rows[2].job, session: qa },
      { role: 'x-editor', name: 'Editor', kind: 'check', edits: 'none', back: ['dev'], job: 'Check the cut against the script.', session: 'new' },
    ];
    assert((await call('POST', `/api/groups/${gid}/team/edit`, { goal: GOAL, rows: rows.slice(0, 1) })).status === 400, 'a one-role team was saved');
    // the notes grow: a long team's notes are over 10 KB and still save; a goal changed in Edit team reaches the notes
    const big = (await call('GET', `/api/groups/${gid}/notes`)).body.text + `\n## Decisions\n\n${'- a long entry. '.repeat(3000)}\n`;
    assert(big.length > 40000 && (await call('PUT', `/api/groups/${gid}/notes`, { text: big })).status === 200, 'notes over 10 KB were not saved');
    assert((await call('PUT', `/api/groups/${gid}/notes`, { text: 'x'.repeat(1.2e6) })).status !== 200, 'a 1.2 MB notes body was taken');
    assert((await call('PUT', `/api/groups/${gid}/notes`, { text: big.replace(/## Decisions[\s\S]*$/, '## Decisions\n\n') })).status === 200, 'notes were not put back');
    const NEW_GOAL = 'Make one short video.\n\n## Each run\nOne finished video per run.';
    const e = await call('POST', `/api/groups/${gid}/team/edit`, { goal: NEW_GOAL, rows, review: true, reviewBack: ['dev'] });
    assert(e.status === 200 && e.body.applied === false && e.body.starting.join() === 'Editor', `edit answered ${e.status} ${JSON.stringify(e.body)}`);
    const before = (await call('GET', `/api/flows/${fid}`)).body.nodes.filter((n) => n.type === 'prompt').map((n) => n.label).join(' → ');
    assert(!before.includes('Scriptwriter'), 'a running flow was rewired');
    const all = await until('the new role to start', async () => { const g = (await state()).groups.find((x) => x.id === gid); return g?.members.length === 5 && [...g.members]; }, 60000);
    await until('the joined session to be told its part', () => /Your part in the team changed[\s\S]*Scriptwriter/i.test(inbox(sw)));
    await until('the joined session to switch to its model', () => /^model=haiku$/m.test(inbox(sw)));
    assert(!/model=|\/model/.test(inbox(pm)), 'a role whose model did not change was switched');
    const s = await state(), card = (id) => s.sessions.find((x) => x.id === id);
    assert(card(pm).name === 'Producer' && card(sw).group.short === 'Scriptwriter', `cards: ${card(pm).name}, ${card(sw).group.short}`);
    // the run ends: the hand-offs follow the new order
    await call('POST', `/api/flows/${fid}/stop`);
    const labels = await until('the flow to be wired again', async () => { const l = (await call('GET', `/api/flows/${fid}`)).body.nodes.filter((n) => n.type === 'prompt').map((n) => n.label).join(' → '); return l.includes('Scriptwriter') && l; });
    assert(labels === 'Producer → Scriptwriter → Director → QA → Director · fix → Scriptwriter · fix → Editor → Director · fix → Producer · review → Director · fix', `the edited flow: ${labels}`);
    assert(!(await state()).groups.find((x) => x.id === gid).team.rewire, 'the edit is still waiting');
    const nt = (await call('GET', `/api/groups/${gid}/notes`)).body.text;
    assert(/## Goal\n\nMake one short video\.\n\n### Each run\nOne finished video per run\./.test(nt) && !nt.includes(GOAL) && /## Status/.test(nt) && /## History/.test(nt), 'the changed goal did not reach the notes, or split them');
    await sleep(3000); // the open page sees the run has ended and stops following it
    assert((await call('DELETE', `/api/groups/${gid}`)).status === 200, 'ungroup failed');
    for (const sid of all) await call('DELETE', `/api/sessions/${sid}`);
  });

  await step('a closed group is one row under Recent, and Resume group brings the roles back with their briefs', async () => {
    assert((await call('POST', `/api/groups/${team.id}/close`)).status === 200, 'close failed');
    const running = await live();
    assert(team.sessions.every((id) => !running.has(id)), 'a role is still running after Close');
    const s = await state();
    assert(team.sessions.every((id) => s.recent.some((r) => r.id === id && r.group?.id === team.id)), 'closed roles are not under Recent with their group');
    await openHome(page, mock.url);
    await homeShows("document.querySelector('.grouprow')", 'the closed group under Recent');
    const rows = await page.js("[...document.querySelectorAll('#recent .row')].map((r) => r.querySelector('.n').textContent)");
    assert(rows.filter((n) => /Todo app/.test(n)).length === 1, `the team is not one row under Recent: ${rows.join(', ')}`);
    for (const id of team.sessions) fs.rmSync(path.join(runs, `${id}.args`), { force: true });
    await page.js("[...document.querySelectorAll('.grouprow button')].find((b) => b.textContent === 'Resume group').click()");
    for (const id of team.sessions) await until(`${id} to start again`, () => args(id).length > 2);
    assert(/You are the security reviewer/.test(brief(team.sessions[2])), 'Security came back without its brief');
    assert(after(team.sessions[2], '--permission-mode') === 'plan' && after(team.sessions[1], '--permission-mode') === 'acceptEdits', 'a role came back in another mode');
    const r2 = await live();
    assert(team.sessions.every((id) => r2.has(id)), 'a role did not come back');
  });

  await step('Make it a team: running sessions are told their role now, and start with it next time', async () => {
    assert((await call('POST', `/api/groups/${pair}/team`, { goal: '', roles: { sdemo004: 'qa' } })).status === 400, 'a team without a goal was made');
    assert((await call('POST', `/api/groups/${pair}/team`, { goal: GOAL, roles: { sdemo004: 'boss' } })).status === 400, 'a team without a role was made');
    const r = await call('POST', `/api/groups/${pair}/team`, { goal: GOAL, roles: { sdemo004: 'qa', sdemo003: '' }, briefs: { qa: 'Test only the docs pages.' } });
    assert(r.status === 200, `make team answered ${r.status} ${r.body.error || ''}`);
    const fl = (await call('GET', `/api/flows/ft-${pair}`)).body;
    assert(fl.nodes?.filter((n) => n.type === 'prompt').map((n) => n.label).join() === 'QA' && !fl.run.active, 'Make it a team did not wire a flow, or started it');
    await until('the role to reach the running session', () => /You are the QA engineer/.test(inbox('sdemo004')));
    assert(!/You are the/.test(inbox('sdemo003')), 'a session with no role was given one');
    const s = await state();
    assert(s.sessions.find((x) => x.id === 'sdemo004').group.short === 'QA' && !s.sessions.find((x) => x.id === 'sdemo003').group.short, 'roles are not shown');
    assert((await call('POST', `/api/groups/${pair}/close`)).status === 200, 'close failed');
    fs.rmSync(path.join(runs, 'sdemo004.args'), { force: true });
    fs.rmSync(path.join(runs, 'sdemo003.args'), { force: true });
    assert((await call('POST', `/api/groups/${pair}/resume`)).status === 200, 'resume failed');
    await until('the QA session to start again', () => args('sdemo004').length > 2);
    assert(/You are the QA engineer/.test(brief('sdemo004')) && after('sdemo004', '--permission-mode') === 'default', 'the QA session came back without its brief or Manual mode');
    assert(/Test only the docs pages/.test(brief('sdemo004')), 'the brief changed in Make it a team was not used');
    // a session without a role still starts with the group's notes and rules, in its own mode
    await until('the session without a role to start again', () => args('sdemo003').length > 2);
    assert(/grouped as "Docs and app"[\s\S]*## Shared rules/.test(brief('sdemo003')) && after('sdemo003', '--permission-mode') === null, 'a session without a role did not get the group\'s notes, or was put in Manual mode');
  });

  // The screens: a closed group card and its menu, an open team with Notes, New team, Make it a team.
  for (const [w, h] of sizes) {
    const size = `${w}x${h}`;
    const problems = [];
    try {
      await page.resize(w, h);
      await call('PATCH', `/api/groups/${team.id}`, { open: true });
      await call('PATCH', `/api/groups/${pair}`, { open: false });
      await openHome(page, mock.url);
      await page.waitFor(`document.querySelector('.gcard[data-group="${pair}"]') && document.querySelector('.gdrawer[data-group="${team.id}"]')`, 'the groups');
      await page.js(`document.querySelector('.gcard[data-group="${pair}"]').scrollIntoView({ block: 'center' })`);
      // ⋯ shows on hover, when the card has focus, and always on touch screens; here by focusing the card
      await page.js(`document.querySelector('.gcard[data-group="${pair}"]').focus()`);
      await sleep(300); // it fades in
      if (!await page.js(`getComputedStyle(document.querySelector('.gcard[data-group="${pair}"] .g-more')).opacity > 0.9`)) problems.push('the group\'s ⋯ does not show when focused');
      problems.push(...await page.js(`(${inspect})(['.gcard[data-group="${pair}"] .g-name', '.gcard[data-group="${pair}"] .g-more', '.gcard[data-group="${pair}"] .g-row', '.gcard[data-group="${pair}"] .g-sum'], { vertical: true })`));
      // a folded group is as tall as the cards beside it; an open group's cards as wide as the others
      problems.push(...await page.js(`(() => {
        const out = [], g = document.querySelector('.gcard[data-group="${pair}"]').getBoundingClientRect();
        for (const c of document.querySelectorAll('#activeGrid > .card')) {
          const r = c.getBoundingClientRect();
          if (Math.abs(r.top - g.top) < 2 && Math.abs(r.height - g.height) > 1) out.push('a folded group is ' + Math.round(g.height) + 'px tall beside a ' + Math.round(r.height) + 'px card');
        }
        const loose = document.querySelector('#activeGrid > .card[data-id]'), inner = document.querySelector('.gdrawer .card[data-id]');
        if (loose && inner && Math.abs(loose.offsetWidth - inner.offsetWidth) > 1) out.push('cards in an open group are ' + inner.offsetWidth + 'px wide, others ' + loose.offsetWidth + 'px');
        return out;
      })()`));
      await page.js(`document.querySelector('.gcard[data-group="${pair}"] .g-more').click()`);
      await page.waitFor("document.querySelector('.gmenu .gm-name')", 'the group options');
      problems.push(...await page.js(`(${inspect})(['.gmenu .gm-name', '.gmenu .gm-sw', '.gmenu .gm-bad'], { vertical: true })`));
      await page.js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
      await page.js(`document.querySelector('.gdrawer[data-group="${team.id}"]').scrollIntoView({ block: 'start' })`);
      problems.push(...await page.js(`(${inspect})(['.gdrawer[data-group="${team.id}"] .gp-head .g-name', '.gdrawer[data-group="${team.id}"] .gp-acts button'], { vertical: true })`));
      await page.js("document.getElementById('new').click(); document.querySelector('#fKind button:nth-child(2)').click()");
      // no roles to start with: a suggestion, your own (+ Role), or the standard software roles
      await page.waitFor("!document.getElementById('fEmpty').classList.contains('hidden')", 'the empty role list');
      if (await page.js("document.querySelectorAll('#fRoles .nt-role').length") !== 0) problems.push('New team starts with roles picked');
      problems.push(...await page.js(`(${inspect})(['#fKind', '#fGoal', '#fDesign', '#fMax', '#fEmpty', '#fAddRole'], { vertical: true })`));
      await page.js("document.getElementById('fAddRole').click()");
      if (await page.js("document.querySelector('#fRoles .nt-d .nt-kind')?.value") !== 'lead' || !await page.js("document.getElementById('fEmpty').classList.contains('hidden')")) problems.push('+ Role on an empty team does not add a leading role');
      await page.js("document.querySelector('#fRoles .nt-d .nt-mv[aria-label=\"Remove this role\"]').click()");
      if (await page.js("document.getElementById('fEmpty').classList.contains('hidden')")) problems.push('removing the last role does not show the empty list again');
      await page.js("document.getElementById('fStd').scrollIntoView({ block: 'nearest' })");
      problems.push(...await page.js(`(${inspect})(['#fStd'], { vertical: true })`));
      await page.js("document.getElementById('fStd').click()");
      await page.waitFor("document.querySelectorAll('#fRoles .nt-role').length === 7", 'the roles');
      await page.js("document.getElementById('fGoal').scrollIntoView({ block: 'start' })");
      problems.push(...await page.js(`(${inspect})(['#fRoles .nt-role:first-child input', '#fRoles .nt-role:first-child .nt-mode'], { vertical: true })`));
      await page.js("document.getElementById('fAuto').scrollIntoView({ block: 'center' })");
      problems.push(...await page.js(`(${inspect})(['#fRoles .nt-role:last-child .st-link', '#fAuto', '#fOnTurn'], { vertical: true })`));
      const picked = await page.js("[...document.querySelectorAll('#fRoles .nt-role')].filter((r) => r.querySelector('input').checked).map((r) => r.dataset.role + ':' + r.querySelector('.nt-mode').value).join()");
      if (picked !== 'pm:default,dev:acceptEdits,qa:default') problems.push(`New team picks ${picked}, not PM, Developer (Auto-accept edits) and QA`);
      if (await page.js("[...document.querySelectorAll('#fRoles .nt-mode option')].some((o) => /bypass|skip/i.test(o.value + o.textContent))")) problems.push('a role can be set to skip permissions');
      if (await page.js("[...document.querySelector('#fRoles .nt-role .nt-mode').options].map((o) => o.textContent).join()") !== 'Manual,Auto-accept edits,Auto,Plan') problems.push('the role modes are not Manual, Auto-accept edits, Auto and Plan');
      if (await page.js("[...document.querySelector('#fRoles .nt-role .nt-model').options].map((o) => o.textContent).join()") !== 'Default model,Fable,Opus,Sonnet,Haiku') problems.push('the role models are not Default model, Fable, Opus, Sonnet and Haiku');
      await page.js("document.querySelector('#fRoles .nt-role:first-child .nt-model').scrollIntoView({ block: 'center' })");
      problems.push(...await page.js(`(${inspect})(['#fRoles .nt-role:first-child .nt-model'], { vertical: true })`));
      await page.js("document.getElementById('fAddRole').click(); document.querySelector('.nt-custom').scrollIntoView({ block: 'center' })");
      problems.push(...await page.js(`(${inspect})(['.nt-custom .cr-name', '.nt-custom .cr-edits', '.nt-custom .cr-job', '.nt-custom .st-link'], { vertical: true })`));
      await page.js("document.querySelector('.nt-custom .st-link').click()");
      // the Team Architect's suggestion, as editable rows
      await page.js("document.getElementById('fGoal').value = 'A video factory'; document.getElementById('fDesign').click()");
      await page.waitFor("document.querySelectorAll('#fRoles .nt-d').length === 4 && !document.getElementById('fDesign').disabled", 'the suggested team');
      await page.js("document.getElementById('fDesignNote').scrollIntoView({ block: 'start' })");
      problems.push(...await page.js(`(${inspect})(['#fDesignNote', '#fRoles .nt-d:first-child .nt-dname', '#fRoles .nt-d:first-child .nt-kind', '#fRoles .nt-d:first-child .nt-mv'], { vertical: true })`));
      await page.js("document.getElementById('fStd').scrollIntoView({ block: 'end' })");
      problems.push(...await page.js(`(${inspect})(['#fRoles .nt-d:last-child .nt-back select', '#fRoles .nt-d:last-child .nt-mv', '#fReview', '#fStd'], { vertical: true })`));
      const back = await page.js("[...document.querySelectorAll('#fRoles .nt-d:last-child .nt-back select')].map((x) => x.selectedOptions[0].textContent).join()");
      if (back !== 'Scriptwriter,Animator') problems.push(`the check sends back to ${back}`);
      // moved above the Animator, the check can no longer send work to it
      await page.js("document.querySelector('#fRoles .nt-d:last-child .nt-mv').click()");
      const opts = await page.js("[...document.querySelector('#fRoles .nt-d:nth-child(3) .nt-back select').options].map((o) => o.textContent).join()");
      if (opts !== '(nobody),Producer,Scriptwriter') problems.push(`moved up, the check offers ${opts}`);
      if (await page.js("document.getElementById('fOnTurn').checked || !document.getElementById('fRest').closest('label').classList.contains('hidden')")) problems.push('starting roles on their turn, or closing them, is on by default');
      await page.js("document.getElementById('fOnTurn').click()");
      if (!await page.js("/only the first starts now/i.test(document.querySelector('.nt-cost').textContent) && !document.getElementById('fRest').closest('label').classList.contains('hidden')")) problems.push('ticked, New team does not say the roles start on their turn, or offer closing them');
      await page.js("document.getElementById('fOnTurn').click()");
      await page.js("document.getElementById('fStd').click()");
      await page.waitFor("document.querySelectorAll('#fRoles .nt-role').length === 7 && !document.querySelector('#fRoles .nt-d')", 'the standard roles again');
      await page.js("document.getElementById('fOk').scrollIntoView({ block: 'nearest' })");
      problems.push(...await page.js(`(${inspect})(['#fOk'], { vertical: true })`));
      // the folder picker's New folder: a button, a name field, Enter makes the folder and opens it
      const mkDir = path.join(project, 'folder from picker');
      fs.rmSync(mkDir, { recursive: true, force: true });
      await page.js(`document.getElementById('fCwd').value = ${JSON.stringify(project)}; document.getElementById('fBrowse').scrollIntoView({ block: 'center' }); document.getElementById('fBrowse').click()`);
      await page.waitFor("document.getElementById('pkNew')", 'the folder picker');
      await page.js("document.getElementById('pkNew').scrollIntoView({ block: 'nearest' })");
      problems.push(...await page.js(`(${inspect})(['#pkNew'], { vertical: true })`));
      await page.js("document.getElementById('pkNew').click()");
      await page.waitFor("!document.querySelector('.pk-form').classList.contains('hidden')", 'the name field');
      problems.push(...await page.js(`(${inspect})(['#pkName', '#pkCreate'], { vertical: true })`));
      await page.js("document.getElementById('pkCreate').click()"); // no name yet
      if (await page.js("document.getElementById('pkErr').classList.contains('hidden')")) problems.push('Create with no name says nothing');
      await page.js("{ const i = document.getElementById('pkName'); i.value = 'folder from picker'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }");
      await page.waitFor(`document.querySelector('.pk-path')?.title === ${JSON.stringify(mkDir)}`, 'the new folder to open');
      if (!fs.existsSync(mkDir)) problems.push('the picker did not make the folder');
      await page.js("document.querySelector('#picker .pk-foot .solid').click()");
      if (await page.js("document.getElementById('fCwd').value") !== mkDir) problems.push('Use this folder did not take the new folder');
      fs.rmSync(mkDir, { recursive: true, force: true });
      await page.js("document.getElementById('fCwd').value = ''");
      await page.js("document.getElementById('dlg').close()");
      await page.waitFor("document.getElementById('fKind').querySelector('.on').textContent === 'Session'", 'the New dialog to go back to Session');
      await page.js(`[...document.querySelectorAll('.gdrawer[data-group="${team.id}"] .gp-acts button')].find((b) => b.textContent === 'Notes').click()`);
      await page.waitFor("document.getElementById('teamNotesText')", 'the team notes');
      problems.push(...await page.js(`(${inspect})(['#teamNotesText', '#teamNotes .solid'], { vertical: true })`));
      await page.js("document.getElementById('teamNotes').close()");
      await page.js(`openMakeTeam(groupById(${JSON.stringify(pair)}))`);
      await page.waitFor("document.getElementById('mtOk')", 'Make it a team');
      problems.push(...await page.js(`(${inspect})(['#mtGoal', '#makeTeam select', '#mtOk'], { vertical: true })`));
      // a role's brief can be read and changed here too
      await page.js("{ const s = document.querySelector('#makeTeam .mt-row:last-child select'); s.value = 'dev'; s.onchange(); document.querySelector('#makeTeam .mt-row:last-child .mt-blink').click() }");
      problems.push(...await page.js(`(${inspect})(['#makeTeam .mt-row:last-child .mt-blink', '#makeTeam .mt-row:last-child .mt-brief'], { vertical: true })`));
      if (!/Build what the requirements/.test(await page.js("document.querySelector('#makeTeam .mt-row:last-child .mt-brief').value"))) problems.push('Make it a team does not show the role\'s brief');
      await page.js("{ const s = document.querySelector('#makeTeam select'); s.value = '__new'; s.onchange() }");
      problems.push(...await page.js(`(${inspect})(['#makeTeam .mt-cf .cr-name', '#makeTeam .mt-cf .cr-job'], { vertical: true })`));
      await page.js("document.getElementById('makeTeam').close()");
      // Edit team: the roles in work order, each with who plays it, and + Role
      await page.js(`openEditTeam(groupById(${JSON.stringify(team.id)}))`);
      await page.waitFor("document.getElementById('etOk')", 'Edit team');
      const et = await page.js("[...document.querySelectorAll('#etRoles .nt-d')].map((r) => r.querySelector('.nt-dname').value + ':' + r.querySelector('.nt-kind').value + ':' + !r.querySelector('.nt-who').value.startsWith('new')).join()");
      if (et !== 'Product manager:lead:true,Developer:make:true,Security:check:true,Designer:check:true') problems.push(`Edit team rows: ${et}`);
      problems.push(...await page.js(`(${inspect})(['#etGoal', '#etRoles .nt-d:first-child .nt-dname', '#etRoles .nt-d:first-child .nt-kind', '#etRoles .nt-d:first-child .nt-mv', '#etRoles .nt-d:first-child .nt-who', '#etOk'], { vertical: true })`));
      await page.js("document.getElementById('etAdd').scrollIntoView({ block: 'nearest' })");
      problems.push(...await page.js(`(${inspect})(['#etAdd'], { vertical: true })`));
      await page.js("document.getElementById('etAdd').click()");
      if (await page.js("document.querySelectorAll('#etRoles .nt-d').length") !== 5) problems.push('+ Role in Edit team did not add a role');
      await page.js("document.getElementById('makeTeam').close()");
      if (!await page.js(`!!document.querySelector('.gdrawer[data-group="${team.id}"] .g-run')`)) problems.push('the open team does not show whether it is running');
      await page.js(`viewGroupAlone(${JSON.stringify(team.id)})`);
      await page.waitFor("document.getElementById('groupAloneBack')", 'a group alone');
      if (!await page.js("[...document.querySelectorAll('.galone-bar .gp-acts button')].some((b) => b.textContent === 'Flow')")) problems.push('a team viewed alone has no Flow button');
      problems.push(...await page.js(`(${inspect})(['#groupAloneBack', '.galone-bar .g-name', '.galone-bar .gp-acts button', '.galone .card .name'], { vertical: true })`));
      await page.js("viewGroupAlone(null)");
      await page.js("document.querySelector('#dock .gchip').scrollIntoView({ inline: 'start', block: 'nearest' }); document.querySelector('#dock .gchip').click()");
      problems.push(...await page.js(`(${inspect})(['#dock .gchip'], {})`));
      await page.js("document.querySelector('#dock .gchip').click()");
      await page.js("openNewGroup(['sdemo001', 'sdemo002'])");
      await page.waitFor("document.getElementById('groupNameOk')", 'the New group dialog');
      problems.push(...await page.js(`(${inspect})(['#groupNameText', '#groupName .gm-sw', '#groupTell', '#groupNameOk'], { vertical: true })`));
      await page.js("document.getElementById('groupName').close()");
    } catch (e) { problems.push(e.message.split('\n')[0]); }
    problems.push(...takeProblems());
    await page.screenshot(path.join(out, `${size}-groups.png`));
    for (const p of problems) fail(`${size} groups`, p);
    if (!problems.length) ok(`group card and menu, open team, New team, team notes and Make it a team at ${size}`);
  }

  await step('Flow on a team opens its hand-offs: each role, its signals, the repeat links back to the developer and the brakes', async () => {
    await call('PATCH', `/api/groups/${team.id}`, { open: true });
    await openHome(page, mock.url);
    await page.waitFor(`document.querySelector('.gdrawer[data-group="${team.id}"]')`, 'the open team');
    await page.js(`[...document.querySelectorAll('.gdrawer[data-group="${team.id}"] .gp-acts button')].find((b) => b.textContent === 'Flow').click()`);
    await page.waitFor("!document.getElementById('flowWrap').classList.contains('hidden') && document.querySelectorAll('#fWorld .fnode').length === 11", 'the team flow');
    const t = await page.js("({ scope: !document.getElementById('fScope').classList.contains('hidden'), insp: document.getElementById('fInsp').textContent, sig: document.querySelector('#fWorld .fnode.check .fb').textContent, loops: document.querySelectorAll('#fEdges .eloop').length, loopText: document.querySelector('#fEdges .eloop')?.textContent })");
    assert(t.scope, 'a role session has no Team / This session switch');
    assert(/Brakes/.test(t.insp) && /5-hour usage/.test(t.insp) && /same bug/.test(t.insp), 'the brakes are not shown');
    assert(/SIGNAL › READY · BLOCKED/.test(t.sig), `a signal block shows: ${t.sig}`);
    assert(t.loops === 3 && /\/25$/.test(t.loopText), `repeat links: ${t.loops} (${t.loopText})`);
    const problems = await page.js(`(${inspect})(['#fScope', '#fRun', '#fStat'], {})`);
    assert(!problems.length, problems.join('; '));
    await page.screenshot(path.join(out, 'team-flow.png'));
    await page.js("document.querySelector('#fScope [data-scope=session]').click()");
    await page.waitFor("document.querySelectorAll('#fWorld .fnode.check').length === 0", 'the session\'s own flow');
    await page.js("document.querySelector('#fScope [data-scope=team]').click()");
    await page.waitFor("document.querySelectorAll('#fWorld .fnode').length === 11", 'the team flow again');
    // a long reply in a block's output: the box is big enough to read, scrolls to its end, and stays where you put it while the flow refreshes
    await page.js(`(() => { window.__fetch = window.fetch; let tick = 0; const LONG = Array.from({ length: 160 }, (_, i) => 'line ' + (i + 1) + ': ' + 'the output of this role, a long sentence that wraps. '.repeat(2)).join('\\n');
      window.fetch = async (u, o) => { const r = await window.__fetch(u, o); if (!/\\/api\\/flows\\/ft-[^/?]+(\\?|$)/.test(String(u)) || (o && o.method && o.method !== 'GET')) return r; const j = await r.json(); if (j.same) return new Response(JSON.stringify(j), { headers: { 'content-type': 'application/json' } }); j.nodes.find((x) => x.type === 'prompt').st = { state: 'done', out: LONG }; j.rev = (j.rev || 0) + 1 + (++tick); return new Response(JSON.stringify(j), { headers: { 'content-type': 'application/json' } }); }; })()`);
    await page.js("document.querySelector('#fScope [data-scope=session]').click()");
    await page.waitFor("document.querySelectorAll('#fWorld .fnode.check').length === 0", 'the session\'s own flow');
    await page.js("document.querySelector('#fScope [data-scope=team]').click()");
    await page.waitFor("document.querySelectorAll('#fWorld .fnode').length === 11", 'the team flow with a long reply');
    await page.js("document.querySelector('#fWorld .fnode.prompt .fh').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 })); document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 10, clientY: 10 }))");
    await page.waitFor("document.querySelector('#fInsp .fout')?.textContent.includes('line 160')", 'the long output');
    const readable = await page.js("(() => { const o = document.querySelector('#fInsp .fout'); return { h: o.clientHeight, can: o.scrollHeight > o.clientHeight }; })()");
    assert(readable.h >= 120 && readable.can, `the output box is ${readable.h}px tall; it should be readable and scroll`);
    await page.js("{ const o = document.querySelector('#fInsp .fout'); o.scrollTop = o.scrollHeight; }");
    const at = await page.js("document.querySelector('#fInsp .fout').scrollTop");
    await sleep(4000); // a few refreshes of the flow
    const kept = await page.js("document.querySelector('#fInsp .fout').scrollTop");
    assert(at > 1000 && Math.abs(kept - at) < 30, `the output went from ${at} to ${kept} while the flow refreshed`);
    await page.js("window.fetch = window.__fetch; document.querySelector('#fScope [data-scope=session]').click()");
    await page.waitFor("document.querySelectorAll('#fWorld .fnode.check').length === 0", 'the session\'s own flow again');
    await page.js("document.querySelector('#fScope [data-scope=team]').click()");
    await page.waitFor("document.querySelectorAll('#fWorld .fnode').length === 11", 'the team flow again');
    // every role's block, and its Signal block, opens that role's chat (the open session's too)
    const opens = await page.js("[...document.querySelectorAll('#fWorld .fnode.prompt, #fWorld .fnode.check')].filter((d) => ![...d.querySelectorAll('.fbtn')].some((b) => b.textContent === 'Open')).map((d) => d.querySelector('.ft').textContent)");
    assert(!opens.length, `blocks without Open: ${opens.join(', ')}`);
    await page.js("[...document.querySelectorAll('#fWorld .fnode')].find((d) => d.querySelector('.ft').textContent === 'Developer').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))");
    await page.waitFor(`openId === ${JSON.stringify(team.sessions[1])} && tab === 'chat'`, 'the Developer\'s chat');
    // back to the dashboard and into other sessions: no stray "Flow not found", each shows its own flow
    page.takeProblems();
    await page.js(`openTeamFlow(${JSON.stringify(team.id)})`);
    await page.waitFor(`flowShown() === 'ft-${team.id}'`, 'the team flow');
    await page.js("document.getElementById('back').click()");
    await sleep(2500); // a state refresh or two
    await page.js("openSession('sdemo001'); setTab('flow')");
    await page.waitFor("flowShown() === 'fs-sdemo001'", 'the first session\'s flow');
    await page.js("openSession('sdemo002'); setTab('flow')");
    await page.waitFor("flowShown() === 'fs-sdemo002'", 'the second session\'s flow');
    await page.js("openSession('sdemo001')"); // its Flow tab is remembered
    await page.waitFor("tab === 'flow' && flowShown() === 'fs-sdemo001'", 'the first session\'s flow again, not the last one');
    const stray = page.takeProblems();
    assert(!stray.length, `going back from a team flow: ${stray.join('; ')}`);
    await page.js("setTab('chat')");
    await page.js('showHome()');
  });

  await step('turning Teams off hides the team flow and refuses to run it; the team stays a group', async () => {
    assert((await call('PUT', '/api/experiments', { teams: false })).body.teams === false, 'Teams did not turn off');
    const s = await state();
    const g = s.groups.find((x) => x.id === team.id);
    assert(g && g.team && g.team.run === null, 'the team card still shows its hand-offs');
    assert((await call('GET', `/api/flows/ft-${team.id}`)).status === 404 && (await call('POST', `/api/flows/ft-${team.id}/run`)).status === 404, 'the team flow can still be opened or run');
    await openHome(page, mock.url);
    await page.waitFor(`document.querySelector('.gdrawer[data-group="${team.id}"]')`, 'the open team');
    assert(!await page.js(`[...document.querySelectorAll('.gdrawer[data-group="${team.id}"] button')].some((b) => b.textContent === 'Flow')`), 'the Flow button shows with Teams off');
    assert((await call('PUT', '/api/experiments', { teams: true })).body.teams === true, 'Teams did not turn back on');
  });

  await step('ungrouping a team leaves ordinary sessions and deletes its notes', async () => {
    const notes = (await call('GET', `/api/groups/${team.id}/notes`)).body.path;
    const pairNotes = (await call('GET', `/api/groups/${pair}/notes`)).body.path;
    assert((await call('DELETE', `/api/groups/${team.id}`)).status === 200, 'ungroup failed');
    assert((await call('GET', `/api/flows/ft-${team.id}`)).status === 404, 'the team flow outlived the team');
    assert((await call('DELETE', `/api/groups/${pair}`)).status === 200, 'ungroup failed');
    const s = await state();
    assert(!s.groups.length, 'a group is still listed');
    assert([...team.sessions, 'sdemo004'].every((id) => !s.sessions.find((x) => x.id === id)?.group), 'sessions still show a group');
    assert(!fs.existsSync(notes) && !fs.existsSync(pairNotes), 'group notes were kept');
    for (const id of team.sessions) fs.rmSync(path.join(runs, `${id}.args`), { force: true });
    await call('POST', `/api/sessions/${team.sessions[1]}/resume`).catch(() => {});
    await call('POST', `/api/sessions/${team.sessions[1]}/close`).catch(() => {});
    for (const id of team.sessions) { await call('POST', `/api/sessions/${id}/close`); await call('DELETE', `/api/recent/${id}`); }
  });
}
