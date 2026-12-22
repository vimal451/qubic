// `npm run check`: is this copy of Qubic working? Three stages: syntax, a throwaway server, and real
// screens in a headless browser at five window sizes. Everything runs in the sandbox from mock.mjs.
//   --keep   keep screenshots and the server log even when everything passes
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { ROOT, startMock, sleep } from './mock.mjs';
import { launch } from './chrome.mjs';
import { checkLab } from './check-lab.mjs';
import { checkKeep } from './check-keep.mjs';
import { checkGroups } from './check-groups.mjs';
import { checkUse } from './check-use.mjs';
import { checkTeamFlow } from './check-teamflow.mjs';
import { sameFileClashes } from '../server/samefile.js';
import { parseSuggestion } from '../server/suggest.js';
import { newTasks, taskLine, progressOf } from '../server/progress.js';

const SIZES = [[1920, 1080], [1366, 768], [1024, 768], [820, 900], [420, 800]];
const keep = process.argv.includes('--keep');
const onlyArg = process.argv.find((a) => a.startsWith('--only=')); // --only=screens,lab,groups,handoffs: just those stages
const only = onlyArg ? new Set(onlyArg.slice(7).split(',').map((x) => x.trim()).filter(Boolean)) : null;
const want = (n) => !only || only.has(n);
const quick = process.argv.includes('--quick'); // syntax and a throwaway server only (used when keeping an idea)
const failures = [];
const fail = (where, what) => { failures.push(`${where}: ${what}`); console.log(`  FAIL ${where}: ${what}`); };
fail.count = () => failures.length;
const ok = (what) => console.log(`  ok   ${what}`);
const assert = (cond, what) => { if (!cond) throw new Error(what); };
const rel = (f) => path.relative(ROOT, f);
const list = (dir, re) => { try { return fs.readdirSync(path.join(ROOT, dir)).filter((f) => re.test(f)).map((f) => path.join(ROOT, dir, f)); } catch { return []; } };
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const pageScripts = () => [...read('public/index.html').matchAll(/<script src="\/([^"]+)"/g)].map((m) => m[1]).filter((s) => !s.startsWith('vendor/'));

// ---------- 1. syntax ----------
function checkSyntax() {
  console.log('1. Syntax');
  const before = failures.length;
  const lastLines = (r) => (r.stderr || String(r.error || '')).trim().split('\n').slice(0, 6).join('\n       ');
  const modules = [...list('server', /\.js$/), ...list('bin', /\.js$/), ...list('tools', /\.mjs$/)];
  for (const f of modules) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) fail(rel(f), lastLines(r));
  }
  // The browser files are classic scripts sharing one global scope, so compile them that way:
  // each on its own, then all together in page order to catch a name declared twice.
  const compile = (code, name) => {
    try { new vm.Script(code, { filename: name }); return true; }
    catch (e) { fail(name, `${e.message}\n       ${String(e.stack).split('\n').slice(0, 3).join('\n       ')}`); return false; }
  };
  const scripts = pageScripts();
  const alone = list('public', /\.js$/).map((f) => compile(fs.readFileSync(f, 'utf8'), rel(f))).every(Boolean);
  if (alone) compile(scripts.map((s) => read(`public/${s}`)).join('\n;\n'), `public/ scripts together (${scripts.join(', ')})`);
  const shell = [...list('bin', /\.sh$/), path.join(ROOT, 'bin/qubic')];
  for (const f of shell) {
    const r = spawnSync('bash', ['-n', f], { encoding: 'utf8' });
    if (r.status !== 0) fail(rel(f), lastLines(r));
  }
  for (const f of ['package.json', 'public/manifest.webmanifest']) {
    try { JSON.parse(read(f)); } catch (e) { fail(f, e.message); }
  }
  for (const f of list('public', /\.css$/)) {
    const css = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, ' '));
    let depth = 0, line = 1, bad = css.includes('/*') ? 'a comment is never closed' : null;
    for (const ch of css) {
      if (ch === '\n') line++;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth < 0) { bad = `unexpected "}" at line ${line}`; break; }
    }
    if (!bad && depth) bad = `${depth} "{" never closed`;
    if (bad) fail(rel(f), bad);
  }
  if (failures.length === before) ok(`${modules.length} modules, ${scripts.length} page scripts, shell, JSON, CSS`);
}

// ---------- 2. throwaway server ----------
const statusFor = (port, headers) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: '/api/state', headers }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
});
async function api(mock, method, url, body) {
  const r = await fetch(mock.url + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const timings = []; // [seconds, step name]: the slowest are listed at the end
async function step(name, fn) {
  const t0 = Date.now();
  try { await fn(); ok(name); } catch (e) { fail(name, e.message); }
  timings.push([(Date.now() - t0) / 1000, name]);
}
async function checkServer(mock, daily) {
  console.log('2. Throwaway server');
  const state = async (m = mock) => (await api(m, 'GET', '/api/state')).body;
  // macOS: node-pty 1.1.0 ships its prebuilt spawn-helper without the execute bit, and every terminal
  // then fails ("posix_spawnp failed"). Take the bit away, then expect npm install's postinstall step
  // and a server start to each put it back, and a terminal to open.
  await step('node-pty\'s spawn-helper is made executable after npm install and when the server starts', async () => {
    const dir = path.join(ROOT, 'node_modules', 'node-pty');
    const helpers = [
      ...(fs.existsSync(path.join(dir, 'prebuilds')) ? fs.readdirSync(path.join(dir, 'prebuilds')).map((p) => path.join(dir, 'prebuilds', p, 'spawn-helper')) : []),
      path.join(dir, 'build', 'Release', 'spawn-helper'),
    ].filter((f) => fs.existsSync(f));
    if (!helpers.length) return; // none in this install (nothing to make executable)
    const modes = new Map(helpers.map((f) => [f, fs.statSync(f).mode & 0o777]));
    const runnable = () => helpers.every((f) => (fs.statSync(f).mode & 0o111) === 0o111);
    const strip = () => { for (const f of helpers) fs.chmodSync(f, 0o644); };
    let extra = null;
    try {
      strip();
      const npm = spawnSync('npm', ['run', '--silent', 'postinstall'], { cwd: ROOT, encoding: 'utf8' });
      assert(runnable(), `after npm install's postinstall step a spawn-helper is not executable (npm said: ${(npm.stderr || npm.stdout || '').trim().split('\n')[0]})`);
      strip();
      extra = await startMock({ name: 'spawn-helper' });
      assert(runnable(), 'after the server started a spawn-helper is still not executable');
      const pty = (await import('node-pty')).default;
      const out = await new Promise((resolve, reject) => {
        let buf = '';
        const t = pty.spawn('/bin/echo', ['pty-ok'], {});
        t.onData((d) => { buf += d; });
        t.onExit(() => resolve(buf));
        setTimeout(() => reject(new Error('the terminal did not finish')), 5000);
      });
      assert(/pty-ok/.test(out), `a terminal did not run: ${JSON.stringify(out)}`);
    } finally {
      await extra?.stop();
      if (!runnable()) for (const [f, m] of modes) fs.chmodSync(f, m); // leave the install as it was found
    }
  });
  await step('state describes this as a second copy', async () => {
    const i = (await state()).instance;
    assert(i, '/api/state has no "instance"');
    assert(i.isDefault === false && i.isolated === true, `expected a separate copy, got ${JSON.stringify(i)}`);
    assert(i.socket === mock.socket && i.port === mock.port && i.home === mock.data, `wrong socket, port or data folder: ${JSON.stringify(i)}`);
  });
  await step('the made-up sessions are listed', async () => {
    const s = await state();
    const names = s.sessions.map((x) => x.name).sort().join(', ');
    assert(names === 'docs-site, login-form, search-bug, unit-tests', `sessions: ${names || 'none'}`);
    assert(s.recent.length === 2, `expected 2 recent, got ${s.recent.length}`);
  });
  await step('a second copy sees no Claude from elsewhere and cannot adopt one', async () => {
    assert((await state()).external.length === 0, 'external sessions are listed in a second copy');
    const r = await api(mock, 'POST', '/api/adopt', { pid: 4242 });
    assert(r.status === 404, `adopt answered ${r.status}`);
  });
  await step('an everyday copy is not marked, and does list Claude from elsewhere', async () => {
    const s = await state(daily);
    assert(s.instance?.isDefault === true, `instance: ${JSON.stringify(s.instance)}`);
    if (process.platform === 'darwin') assert(s.external.length === 1, `expected 1 external, got ${s.external.length}`);
  });
  await step('a custom socket with the real data folder is refused', async () => {
    const env = { ...mock.env, QUBIC_HOME: path.join(mock.home, '.qubic'), QUBIC_PORT: '0' };
    const r = spawnSync(process.execPath, [path.join(ROOT, 'server/index.js')], { env, encoding: 'utf8', timeout: 8000 });
    assert(r.status === 1 && /QUBIC_HOME/.test(r.stderr), `server did not refuse (exit ${r.status})`);
  });
  await step('page files are served', async () => {
    for (const u of ['/', '/style.css', '/vendor/xterm/lib/xterm.js', ...pageScripts().map((s) => `/${s}`)]) {
      const r = await fetch(mock.url + u);
      assert(r.ok, `${u} answered ${r.status}`);
    }
  });
  await step('a foreign Host or Origin is refused', async () => {
    assert(await statusFor(mock.port, { host: 'evil.example' }) === 403, 'foreign Host accepted');
    assert(await statusFor(mock.port, { origin: 'http://evil.example' }) === 403, 'foreign Origin accepted');
  });
  await step('same-file heads-up: two open sessions on a file one of them changed, both warned', async () => {
    const s = (await state()).sessions, by = (n) => s.find((x) => x.name === n);
    const show = (n) => JSON.stringify(by(n)?.sameFile);
    assert(by('login-form')?.sameFile?.[0]?.file === 'src/auth.js' && by('login-form').sameFile[0].with[0]?.name === 'unit-tests', `login-form: ${show('login-form')}`);
    assert(by('unit-tests')?.sameFile?.[0]?.with[0]?.name === 'login-form', `unit-tests: ${show('unit-tests')}`);
    assert(!by('search-bug')?.sameFile?.length && !by('docs-site')?.sameFile?.length, 'a session on other files is warned');
  });
  await step('task progress: the sandbox session with a task list reports it, the others report none', async () => {
    const s = (await state()).sessions, by = (n) => s.find((x) => x.name === n);
    const p = by('search-bug')?.progress;
    assert(p && p.done === 1 && p.total === 3 && p.current === 'Finding where the search drops them', `search-bug: ${JSON.stringify(p)}`);
    assert(p.items.map((i) => i.status).join() === 'completed,in_progress,pending', `items: ${JSON.stringify(p.items)}`);
    for (const n of ['login-form', 'unit-tests', 'docs-site']) assert(by(n)?.progress == null, `${n} reports ${JSON.stringify(by(n)?.progress)}`);
  });
  await step('task progress rules: create, update, delete, the old todo list, a failed create, and a new request after a finished list', () => {
    const t = newTasks();
    const use = (...blocks) => taskLine(t, { type: 'assistant', message: { content: blocks } }, false);
    const made = (id, n) => taskLine(t, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: `Task #${n} created successfully: x` }] } }, false);
    assert(progressOf(t) === null, 'an empty list reports progress');
    use({ type: 'tool_use', id: 'a', name: 'TaskCreate', input: { subject: 'One' } });
    assert(progressOf(t) === null, 'a task counted before its result came back');
    made('a', 1);
    use({ type: 'tool_use', id: 'b', name: 'TaskCreate', input: { subject: 'Two', activeForm: 'Doing two' } });
    made('b', 2);
    taskLine(t, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'zz', content: 'unrelated' }] } }, false);
    use({ type: 'tool_use', id: 'c', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } }, { type: 'tool_use', id: 'd', name: 'TaskUpdate', input: { taskId: '2', status: 'in_progress' } });
    let p = progressOf(t);
    assert(p.done === 1 && p.total === 2 && p.current === 'Doing two', `after updates: ${JSON.stringify(p)}`);
    use({ type: 'tool_use', id: 'e', name: 'TaskUpdate', input: { taskId: '2', status: 'deleted' } });
    p = progressOf(t);
    assert(p.done === 1 && p.total === 1 && p.current === null, `after a delete: ${JSON.stringify(p)}`);
    taskLine(t, { type: 'user', message: { content: 'Now something else' } }, true);
    assert(progressOf(t) === null, 'a new request after a finished list kept the old list');
    use({ type: 'tool_use', id: 'f', name: 'TodoWrite', input: { todos: [{ content: 'A', status: 'completed', activeForm: 'Doing A' }, { content: 'B', status: 'in_progress', activeForm: 'Doing B' }, { content: 'C', status: 'pending', activeForm: 'Doing C' }] } });
    p = progressOf(t);
    assert(p.done === 1 && p.total === 3 && p.current === 'Doing B', `todo list: ${JSON.stringify(p)}`);
    taskLine(t, { type: 'user', message: { content: 'carry on' } }, true);
    assert(progressOf(t)?.total === 3, 'a request in the middle of an unfinished list cleared it');
  });
  await step('same-file heads-up rules: reads alone, old edits and other folders do not warn', () => {
    const now = 1e12, min = 60000, f = '/p/app/src/a.js';
    const run = (a, b) => sameFileClashes([{ id: 'A', name: 'a', cwd: '/p/app', touched: a }, { id: 'B', name: 'b', cwd: '/p/app', touched: b }], now);
    const warned = (r) => Object.keys(r).sort().join(',');
    assert(warned(run({ [f]: { read: 0, edit: now - 5 * min } }, { [f]: { read: now - min, edit: 0 } })) === 'A,B', 'an edit and a read of one file did not warn both');
    assert(warned(run({ [f]: { read: 0, edit: now - 5 * min } }, { [f]: { read: 0, edit: now - min } })) === 'A,B', 'two edits of one file did not warn');
    assert(warned(run({ [f]: { read: now - 2 * min, edit: 0 } }, { [f]: { read: now - min, edit: 0 } })) === '', 'two reads warned');
    assert(warned(run({ [f]: { read: 0, edit: now - 25 * min } }, { [f]: { read: now - min, edit: 0 } })) === '', 'an edit 25 minutes ago warned');
    assert(warned(run({ [f]: { read: 0, edit: now - min } }, { '/p/app-worktree/src/a.js': { read: now - min, edit: 0 } })) === '', 'the same name in another folder warned');
    assert(run({ [f]: { read: 0, edit: now - min } }, { [f]: { read: now, edit: 0 } }).A[0].file === 'src/a.js', 'the file is not shown relative to the project');
    // a team's shared notes are written by every role on purpose: ignored, while other files still warn
    const notes = '/h/.qubic/groups/g1/notes.md', skip = (p) => p.startsWith('/h/.qubic/groups/') && p.endsWith('/notes.md');
    const both = { [notes]: { read: now, edit: now - min }, [f]: { read: 0, edit: now - min } };
    const r = sameFileClashes([{ id: 'A', name: 'a', cwd: '/p/app', touched: both }, { id: 'B', name: 'b', cwd: '/p/app', touched: both }], now, undefined, skip);
    assert(r.A.length === 1 && r.A[0].path === f && r.B.length === 1, `the team notes still warn: ${JSON.stringify(r)}`);
  });
  await step('New folder in the folder picker: made one level down, opened by name; slashes, .., empty names, existing names and files are refused', async () => {
    const base = mock.world.playground, dir = path.join(base, 'brand new');
    fs.rmSync(dir, { recursive: true, force: true });
    const ok = await api(mock, 'POST', '/api/fs/folder', { path: base, name: '  brand new ' });
    assert(ok.status === 200 && ok.body.path === dir && fs.statSync(dir).isDirectory(), `made: ${ok.status} ${JSON.stringify(ok.body)}`);
    const list = await api(mock, 'GET', `/api/fs?path=${encodeURIComponent(base)}`);
    assert(list.body.dirs.includes('brand new'), 'the new folder is not listed');
    for (const name of ['', '   ', '.', '..', 'a/b', '../x', 'a\\b', 'x'.repeat(201)]) {
      const r = await api(mock, 'POST', '/api/fs/folder', { path: base, name });
      assert(r.status === 400, `name ${JSON.stringify(name.slice(0, 12))} answered ${r.status}`);
    }
    assert(!fs.existsSync(path.join(path.dirname(base), 'x')), 'a name with .. went up a level');
    assert((await api(mock, 'POST', '/api/fs/folder', { path: base, name: 'brand new' })).status === 409, 'an existing folder was taken again');
    const file = path.join(base, 'a-file.txt'); fs.writeFileSync(file, 'x');
    assert((await api(mock, 'POST', '/api/fs/folder', { path: file, name: 'in-a-file' })).status === 400, 'a folder was made inside a file');
    assert((await api(mock, 'POST', '/api/fs/folder', { path: path.join(base, 'nope'), name: 'x' })).status === 400, 'a folder was made in a folder that is not there');
    assert((await api(mock, 'POST', '/api/fs/folder', { path: '', name: 'x' })).status === 400, 'a folder was made with no place');
    fs.rmSync(file); fs.rmdirSync(dir);
  });
  await step('a session can be started and closed', async () => {
    const made = await api(mock, 'POST', '/api/sessions', { name: 'scratch', cwd: mock.world.playground });
    assert(made.status === 200 && made.body.id, `start answered ${made.status} ${made.body.error || ''}`);
    assert((await state()).sessions.some((s) => s.id === made.body.id), 'new session is not listed');
    const gone = await api(mock, 'DELETE', `/api/sessions/${made.body.id}`);
    assert(gone.status === 200, `close answered ${gone.status}`);
    assert(!(await state()).sessions.some((s) => s.id === made.body.id), 'closed session is still listed');
  });
}

// ---------- 3. screens ----------
// Runs in the page. Each selector must be on screen, inside the window sideways, and not covered.
function inspect(selectors, { vertical }) {
  const out = [];
  const W = document.documentElement.clientWidth, H = window.innerHeight;
  for (const sel of selectors) {
    const e = document.querySelector(sel);
    if (!e) { out.push(`${sel} is missing`); continue; }
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (!r.width || !r.height || cs.visibility === 'hidden' || cs.opacity === '0') { out.push(`${sel} is not visible`); continue; }
    if (r.left < -1 || r.right > W + 1) { out.push(`${sel} sticks out sideways (${Math.round(r.left)} to ${Math.round(r.right)} in a ${W}px window)`); continue; }
    if (vertical && (r.top < -1 || r.bottom > H + 1)) { out.push(`${sel} is outside the window (${Math.round(r.top)} to ${Math.round(r.bottom)} of ${H}px)`); continue; }
    const x = Math.min(W - 1, r.left + r.width / 2), y = Math.max(0, Math.min(H - 1, r.top + Math.min(r.height / 2, 20)));
    const hit = document.elementFromPoint(x, y);
    if (hit && !e.contains(hit) && !hit.contains(e)) out.push(`${sel} is covered by ${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}`);
  }
  // Any control that runs off the side, unless it sits in a strip that is meant to scroll (or on the Flow canvas, which pans).
  const scrolls = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX) || p.classList.contains('fcanvas')) return true; return false; };
  for (const e of document.querySelectorAll('button, input, textarea, select, .card')) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') continue;
    if ((r.right > W + 1 || r.left < -1) && !scrolls(e)) { out.push(`${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : `.${String(e.className).split(' ')[0]}`} runs off the side`); break; }
  }
  if (document.documentElement.scrollWidth > W + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} > ${W})`);
  return out;
}

const click = (sel) => `document.querySelector(${JSON.stringify(sel)}).click()`;
const shown = (sel) => `document.querySelector(${JSON.stringify(sel)})?.getClientRects().length`;
const SCREENS = [
  { name: 'home', ready: "document.querySelectorAll('#active .card').length === 4", see: ['#brand', '#instance', '#new', '#settingsBtn', '#active .card', '#active .card .samefile'] },
  { name: 'chat', go: "[...document.querySelectorAll('#active .card')].find((c) => c.querySelector('.name')?.textContent === 'login-form').click()", ready: `${shown('#composer')} && document.querySelector('#msgs .msg')`, see: ['#back', '#sName', '#tabChat', '#input', '#send'], vertical: true },
  { name: 'changes', go: click('#tabDiff'), ready: `${shown('#diffWrap')} && document.querySelector('#diffList').children.length`, see: ['#tabDiff', '#diffList'] },
  { name: 'flow', go: click('#tabFlow'), ready: shown('#fRun'), see: ['#tabFlow', '#fRun', '#fCanvas'] },
  { name: 'index', go: click('#tabIdx'), ready: shown('#idxWrap'), see: ['#tabIdx', '#idxWrap'] },
  { name: 'terminal', go: click('#tabTerm'), ready: `${shown('#term .xterm')} && document.querySelector('#term .xterm-rows')?.textContent.trim()`, see: ['#tabTerm', '#term .xterm'] },
  { name: 'settings', go: `${click('#back')}; ${click('#settingsBtn')}`, ready: "document.querySelector('#settings').open", see: ['#settings'], after: "document.querySelector('#settings').close()" },
  { name: 'new session', go: click('#new'), ready: "document.querySelector('#dlg').open", see: ['#dlg', '#fName', '#fCwd', '#fOk'], vertical: true, after: "document.querySelector('#dlg').close()" },
  { name: 'question', go: "[...document.querySelectorAll('#active .card')].find((c) => c.querySelector('.name')?.textContent === 'unit-tests').click()", ready: `${shown('#attn')} && document.querySelector('#attn .btns button')`, see: ['#attn .btns', '#sameFile .st-link'], after: click('#back') },
];

// Any control or text block that sticks out sideways (canvases, terminals and the scrolling dock excepted).
function overflow() {
  return [...document.querySelectorAll('button, input, textarea, select, .card, h2, h3, p')].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width && (r.right > innerWidth + 1 || r.left < -1) && !e.closest('.hidden, #dock, #fWorld, #idxCanvas, .xterm') && getComputedStyle(e).visibility !== 'hidden';
  }).slice(0, 3).map((e) => `${e.tagName.toLowerCase()} "${e.textContent.trim().slice(0, 30)}" sticks out sideways (${Math.round(e.getBoundingClientRect().left)} to ${Math.round(e.getBoundingClientRect().right)} in ${innerWidth}px)`)
    // A row of choice buttons squeezed narrower than its buttons hides the last ones (Settings → Default view once lost "Terminal").
    .concat([...document.querySelectorAll('.seg')].filter((s) => s.getClientRects().length && s.scrollWidth > s.clientWidth + 1 && !s.closest('.hidden'))
      .slice(0, 3).map((s) => `choice buttons "${s.textContent.trim().slice(0, 30)}" are cut off (${s.scrollWidth}px of buttons in ${s.clientWidth}px)`));
}

async function openHome(page, url) {
  await page.goto(url);
  await page.waitFor(`location.origin === ${JSON.stringify(url)} && document.readyState === 'complete'`, 'the page to load');
  // Start from a clean browser each time: Qubic remembers the last tab of every session.
  await page.js("localStorage.clear(); localStorage.setItem('qubic.prefs', JSON.stringify({ sound: false, alerts: false, anim: false, labNudge: 'off' }))");
  await page.js('window.__old = true');
  await page.reload();
  await page.waitFor("!window.__old && document.readyState === 'complete'", 'the page to reload');
}

async function checkScreens(page, mock, daily, out) {
  console.log('3. Screens');
  for (const [w, h] of SIZES) {
    const size = `${w}x${h}`;
    const before = failures.length;
    await page.resize(w, h);
    await openHome(page, mock.url);
    for (const s of SCREENS) {
      const problems = [];
      try {
        if (s.go) await page.js(s.go);
        await page.waitFor(s.ready, `the ${s.name} screen`);
        await sleep(450);
        problems.push(...await page.js(`(${inspect})(${JSON.stringify(s.see)}, ${JSON.stringify({ vertical: !!s.vertical })})`));
        problems.push(...await page.js(`(${overflow})()`));
      } catch (e) { problems.push(e.message.split('\n')[0]); }
      problems.push(...page.takeProblems());
      const shot = path.join(out, `${size}-${s.name.replace(' ', '-')}.png`);
      await page.screenshot(shot);
      for (const p of problems) fail(`${size} ${s.name}`, p);
      if (s.after) await page.js(s.after).catch(() => {});
    }
    if (failures.length === before) ok(`${size}: ${SCREENS.map((s) => s.name).join(', ')}`);
  }
  await step('no badge on an everyday copy', async () => {
    await page.resize(1366, 768);
    await openHome(page, daily.url);
    await page.waitFor("document.querySelectorAll('#active .card').length === 4", 'the home screen');
    await page.screenshot(path.join(out, 'everyday-home.png'));
    assert(await page.js("!document.querySelector('#instance').getClientRects().length && document.title.endsWith('Qubic')"), 'the badge or a copy name is showing');
    const p = page.takeProblems();
    assert(!p.length, p.join('; '));
  });
  await step('the terminal connects again by itself when its connection drops (as after the computer sleeps)', async () => {
    await page.resize(1366, 768);
    await openHome(page, mock.url);
    await page.waitFor("document.querySelectorAll('#active .card').length === 4", 'the home screen');
    await page.js("[...document.querySelectorAll('#active .card')].find((c) => c.querySelector('.name')?.textContent === 'login-form').click()");
    await page.waitFor("document.getElementById('tabTerm')?.getClientRects().length", 'the session');
    await page.js("document.getElementById('tabTerm').click()");
    await page.waitFor("ws?.readyState === 1 && document.querySelector('#term .xterm-rows')?.textContent.trim()", 'the terminal');
    // every row fits in the box: none half cut off at the bottom or the side
    for (const [w, h] of [[1366, 768], [1920, 1080], [1280, 701], [420, 800]]) {
      await page.resize(w, h);
      await sleep(400);
      const fits = await page.js(`(() => {
        const box = document.getElementById('term').getBoundingClientRect(), scr = document.querySelector('#term .xterm-screen').getBoundingClientRect();
        return scr.bottom <= box.bottom + 0.5 && scr.right <= box.right + 0.5 ? '' : 'screen ' + Math.round(scr.bottom) + '/' + Math.round(scr.right) + ' box ' + Math.round(box.bottom) + '/' + Math.round(box.right);
      })()`);
      assert(!fits, `at ${w}x${h} the terminal is taller or wider than its box, so the last row is cut off (${fits})`);
    }
    await page.resize(1366, 768);
    // drop the connection the way sleep does: the page did not ask for it
    await page.js("window.oldSock = ws; ws.close()");
    await page.waitFor("ws !== window.oldSock && ws?.readyState === 1 && document.querySelector('#term .xterm-rows')?.textContent.trim()", 'the terminal to connect again by itself', 8000);
    const text = await page.js("document.querySelector('#term .xterm-rows').textContent");
    assert(!/disconnected|press Back/.test(text), `the terminal still asks to press Back: ${text.slice(-120)}`);
    await page.js("document.getElementById('back').click()");
  });
  await step('replies show > quotes as a quote block (lists inside too) and --- as a divider', async () => {
    await openHome(page, mock.url);
    const got = await page.js(`(() => {
      const d = document.createElement('div');
      d.append(md(['Title: hello', '', '> Hi, I am here.', '>', '> A short reply helps:', '> - macOS or Linux?', '> - How many?', '', 'In the README:', '', '> Say hello in Discussions.', '', '---', '', 'After the line. A - dash and 3 > 2 stay as text.'].join('\\n')));
      const q = d.querySelectorAll(':scope > blockquote');
      return JSON.stringify({
        quotes: q.length, list: q[0]?.querySelectorAll('li').length, hr: d.querySelectorAll(':scope > hr').length,
        literal: [...d.querySelectorAll('p, li')].some((e) => /^\s*>/.test(e.textContent)),
        last: d.lastElementChild?.textContent,
      });
    })()`);
    const r = JSON.parse(got);
    assert(r.quotes === 2 && r.list === 2 && r.hr === 1 && !r.literal, `quotes and dividers render wrong: ${got}`);
    assert(r.last === 'After the line. A - dash and 3 > 2 stay as text.', `ordinary text changed: ${r.last}`);
  });
  await step('Space in the chat: a tap types a space, also when typing fast; a hold dictates, also with text in the box', async () => {
    await openHome(page, mock.url);
    await page.waitFor("document.querySelectorAll('#active .card').length === 4", 'the home screen');
    await page.js("[...document.querySelectorAll('#active .card')].find((c) => c.querySelector('.name')?.textContent === 'login-form').click()");
    await page.waitFor("document.getElementById('composer')?.getClientRects().length", 'the chat');
    // the browser's speech recognition is not used here: count the starts instead
    assert(await page.js('!!SR'), 'this browser has no speech recognition, so hold-Space cannot be checked');
    await page.js("window.starts = 0; micStart = () => { window.starts++; mic.on = true; }; micStop = () => { mic.on = false; }");
    const key = (type, code, k) => page.js(`document.activeElement.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', key: '${k}', bubbles: true, cancelable: true }))`);
    const box = () => page.js("document.getElementById('input').value");
    await page.js("const i = document.getElementById('input'); i.focus(); i.value = 'hello'; i.setSelectionRange(5, 5)");
    await key('keydown', 'Space', ' '); await sleep(80); await key('keyup', 'Space', ' ');
    assert(await box() === 'hello ', `a tap after text gave ${JSON.stringify(await box())}`);
    // the next key goes down before Space comes up
    await page.js("document.getElementById('input').value = 'hello'");
    await key('keydown', 'Space', ' '); await key('keydown', 'KeyB', 'b');
    assert(await box() === 'hello ', `typing fast lost the space: ${JSON.stringify(await box())}`);
    await key('keyup', 'KeyB', 'b'); await key('keyup', 'Space', ' ');
    assert(await box() === 'hello ', `the space was typed twice: ${JSON.stringify(await box())}`);
    // held with text in the box: dictation starts and no space is typed
    await page.js("document.getElementById('input').value = 'hello'");
    await key('keydown', 'Space', ' '); await sleep(600);
    assert(await page.js('window.starts') === 1, 'holding Space with text in the box did not start dictation');
    await key('keyup', 'Space', ' ');
    assert(await box() === 'hello' && !(await page.js('mic.on')), `after the hold: box ${JSON.stringify(await box())}, still listening ${await page.js('mic.on')}`);
    // an empty box: a tap does nothing, a hold dictates
    await page.js("document.getElementById('input').value = ''");
    await key('keydown', 'Space', ' '); await sleep(80); await key('keyup', 'Space', ' ');
    assert(await box() === '' && await page.js('window.starts') === 1, 'a tap in the empty box typed or dictated');
    await key('keydown', 'Space', ' '); await sleep(600); await key('keyup', 'Space', ' ');
    assert(await page.js('window.starts') === 2, 'holding Space in the empty box did not dictate');
    await page.js("document.getElementById('back').click()");
  });
  await step('Show task progress: off keeps the context meter; on shows done of all, the bar and the task now on the card, tab and chat header; chats with no list keep context; the Flow shows the whole and the running one', async () => {
    await page.resize(1366, 768);
    await openHome(page, mock.url);
    const text = (sel) => page.js(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);
    const card = (id) => `.card[data-id="${id}"]`;
    await page.waitFor(`document.querySelector('${card('sdemo003')} .ctx b')`, 'the cards');
    assert((await text(`${card('sdemo003')} .ctx b`)) === '1/3', `by default the card shows "${await text(`${card('sdemo003')} .ctx b`)}", not 1/3 tasks`);
    await page.js("prefs.set('taskProgress', false); lastKey = ''; render()");
    assert(/%$/.test(await text(`${card('sdemo003')} .ctx b`)), `off: the card shows "${await text(`${card('sdemo003')} .ctx b`)}", not the context`);
    assert(await page.js(`!document.querySelector('${card('sdemo003')} .ptask')`), 'off: the current task is shown');
    await page.js("prefs.set('taskProgress', true); lastKey = ''; render()");
    assert((await text(`${card('sdemo003')} .ctx b`)) === '1/3' && (await text(`${card('sdemo003')} .ctx span`)) === 'tasks', 'on: the card does not show 1/3 tasks');
    assert((await text(`${card('sdemo003')} .ptask`)) === 'Finding where the search drops them', 'on: the card does not show the task now');
    assert(/%$/.test(await text(`${card('sdemo001')} .ctx b`)) && (await text(`${card('sdemo001')} .ctx span`)) === 'context', 'on: a chat with no list lost its context');
    const eaten = await page.js(`document.querySelectorAll('${card('sdemo003')} .track .pd.eaten').length`);
    assert(eaten >= 5 && eaten <= 7, `on: the bar is ${eaten} of 18 dots for a third`); // 33% of 18 dots
    await page.screenshot(path.join(out, 'task-progress-cards.png'));
    assert(await page.js("[...document.querySelectorAll('.chip')].some((c) => /1 of 3 tasks done \\(33%\\)/.test(c.title))"), 'on: the tab does not say 1 of 3 tasks');
    await page.js("openSession('sdemo003')");
    await page.waitFor("/tasks 1\\/3/.test(document.getElementById('sMeta')?.textContent || '')", 'the chat header to show the tasks');
    // the Flow: a prompt block aimed at this session, running, shows the whole and the running one
    await api(mock, 'PUT', '/api/flows/fs-sdemo003', { nodes: [{ id: 'p1', type: 'prompt', x: 40, y: 40, label: 'Fixer', cfg: { session: 'sdemo003', text: 'go' } }], edges: [] });
    await page.js(click('#tabFlow'));
    await page.waitFor("document.querySelector('#fWorld .fnode')", 'the flow block');
    await page.waitFor("document.querySelector('#fProg:not(.hidden)')", 'the progress strip', 15000);
    const strip = await page.js("document.querySelector('#fProg').textContent");
    await page.screenshot(path.join(out, 'flow-progress.png'));
    // the checklist: one card per agent with its tasks, done / on now / waiting
    const cl = JSON.parse(await page.js(`JSON.stringify([...document.querySelectorAll('#fProg .fcl-a')].map((a) => ({ head: a.querySelector('.fcl-h').textContent, marks: [...a.querySelectorAll('li')].map((l) => l.className + ':' + l.textContent) })))`));
    assert(cl.length === 1 && /1\/3/.test(cl[0].head) && cl[0].marks.length === 3, `checklist cards: ${JSON.stringify(cl)}`);
    assert(cl[0].marks.map((m) => m.split(':')[0]).join() === 'completed,in_progress,pending' && /Find where the search drops them/.test(cl[0].marks[1]), `checklist items: ${JSON.stringify(cl[0].marks)}`);
    await page.js("document.querySelector('#fProg .fcl-toggle').click()");
    assert(await page.js("!document.querySelector('#fProg .fcl') && !!document.querySelector('#fProg .fcl-toggle')"), 'the checklist did not fold away');
    await page.js("document.querySelector('#fProg .fcl-toggle').click()");
    assert(await page.js("!!document.querySelector('#fProg .fcl .fcl-a')"), 'the checklist did not come back');
    // several agents: the one working is marked, one with no list says so, and the same data does not redraw (a scrolled list stays put)
    const many = await page.js(`(() => {
      const items = [{ text: 'Write the page', status: 'completed' }, { text: 'Add the tests', status: 'in_progress' }, { text: 'Update the docs', status: 'pending' }];
      const agents = [{ id: 'a', label: 'Developer', now: true, p: { done: 1, total: 3, current: 'Add the tests', items } }, { id: 'b', label: 'QA', now: false, p: null }, { id: 'c', label: 'Reviewer', now: false, p: { done: 3, total: 3, current: null, items: items.map((i) => ({ ...i, status: 'completed' })) } }];
      flowDrawProg([{ label: 'Team', pct: 67, text: '4 of 6 tasks' }], agents);
      const first = document.querySelector('#fProg .fcl-a'), again = (flowDrawProg([{ label: 'Team', pct: 67, text: '4 of 6 tasks' }], agents), document.querySelector('#fProg .fcl-a'));
      return { cards: [...document.querySelectorAll('#fProg .fcl-a')].map((a) => a.className + '|' + a.querySelector('.fcl-h').textContent), same: first === again };
    })()`);
    assert(many.cards.length === 3 && /now/.test(many.cards[0]) && /Developer1\/3 · working/.test(many.cards[0]) && /QAno checklist yet/.test(many.cards[1]) && /Reviewer3\/3/.test(many.cards[2]), `several agents: ${JSON.stringify(many.cards)}`);
    assert(many.same, 'the same data redrew the checklist');
    assert(/Flow.*33%.*1 of 3 tasks/.test(strip.replace(/\s+/g, ' ')), `the strip says "${strip}"`);
    // the rows: a team counts the steps it always goes through (not its optional fix-and-retry ones) and shows 100% once finished;
    // a plain flow counts its sessions' tasks; the block running now has its own bar; nothing with no steps
    const rows = JSON.parse(await page.js(`JSON.stringify((() => {
      const P = { a: { done: 2, total: 4, current: 'Writing the page' }, b: { done: 1, total: 6, current: null } };
      const sid = (n) => n.s, name = (id) => 'Session ' + id, node = (s, state, label) => ({ type: 'prompt', s, label, st: { state } });
      const run = { active: true }, prog = (id) => P[id];
      // a team shaped like a real one: Producer, then a check whose first output goes on and whose others go to an optional fix
      const team = (state, runState, st) => {
        const n = (id, type, label, stt, cfg) => ({ id, type, label, s: id, st: { state: stt }, cfg: cfg || {} });
        const sig = { mode: 'signal', options: ['OK', 'FIX'] };
        return {
          team: { state }, run: runState,
          nodes: [n('p1', 'prompt', 'Producer', st[0]), n('s1', 'check', 'Producer signal', st[0], sig), n('p2', 'prompt', 'Developer', st[1]), n('s2', 'check', 'Developer signal', st[1], sig), n('f1', 'prompt', 'Developer fix', st[2]), n('s3', 'check', 'Fix signal', st[2], sig), n('end', 'alert', 'Team finished', st[3])],
          edges: [{ from: 'p1', to: 's1', port: 'ok' }, { from: 's1', to: 'p2', port: 'c0' }, { from: 'p2', to: 's2', port: 'ok' }, { from: 's2', to: 'end', port: 'c0' }, { from: 's2', to: 'f1', port: 'c1' }, { from: 'f1', to: 's3', port: 'ok' }, { from: 's3', to: 'p2', port: 'c0', loop: true }],
        };
      };
      return [
        flowProgRows({ team: { state: null }, run, nodes: [node('a', 'running', 'Developer'), node('b', 'pending', 'QA')], edges: [] }, prog, sid, name),
        flowProgRows({ team: false, run, nodes: [node('c', 'done'), node('d', 'running'), node('e', 'pending')] }, prog, sid, name),
        flowProgRows({ team: false, run: {}, nodes: [] }, prog, sid, name),
        flowProgRows(team('done', { endedAt: 1 }, ['done', 'done', 'skipped', 'done']), () => null, sid, name),
        flowProgRows(team(null, { active: true }, ['done', 'running', 'pending', 'pending']), () => null, sid, name),
        flowProgRows(team(null, { endedAt: 1 }, ['done', 'done', 'done', 'pending']), () => null, sid, name),
      ];
    })())`));
    assert(rows[0].length === 2 && rows[0][0].label === 'Team' && rows[0][0].pct === 0 && /0 of 2 steps · 3 of 10 tasks/.test(rows[0][0].text), `team row: ${JSON.stringify(rows[0])}`);
    assert(rows[0][1].label === 'Developer' && rows[0][1].pct === 50 && /Writing the page/.test(rows[0][1].text) && rows[0][1].now, `running row: ${JSON.stringify(rows[0][1])}`);
    assert(rows[1].length === 1 && rows[1][0].label === 'Run' && rows[1][0].pct === 33 && rows[1][0].text === '1 of 3 steps', `no task lists: ${JSON.stringify(rows[1])}`);
    assert(rows[2].length === 0, 'an empty flow shows a row');
    assert(rows[3].length === 1 && rows[3][0].pct === 100 && /Finished/.test(rows[3][0].text), `a finished team whose optional fix never ran: ${JSON.stringify(rows[3])}`);
    assert(rows[4][0].pct === 50 && rows[4][0].text === '1 of 2 steps', `a team at its second step (the optional fix is not counted): ${JSON.stringify(rows[4])}`);
    assert(rows[5][0].pct === 100 && rows[5][0].text === '2 of 2 steps', `both required steps done, the optional fix done too: ${JSON.stringify(rows[5])}`);
    await page.js("prefs.set('taskProgress', false); lastKey = ''; render()");
    await page.js("document.getElementById('tabChat').click()");
    await page.waitFor("/context \\d+%/.test(document.getElementById('sMeta')?.textContent || '')", 'the context back in the chat header when it is turned off');
    const pr = page.takeProblems();
    assert(!pr.length, pr.join('; '));
  });
  await step('a click on the usage box swaps time left and reset time for both, the tooltip says only the other, and it is remembered', async () => {
    await openHome(page, mock.url);
    await page.waitFor("document.querySelectorAll('#limits .lim .rst').length === 2", 'the usage box');
    const read = () => page.js(`JSON.stringify([...document.querySelectorAll('#limits .lim')].map((b) => [b.querySelector('.rst').textContent, b.title]))`).then(JSON.parse);
    const want = (at) => page.js(`JSON.stringify([state.limits.five, state.limits.seven].map((d) => ${at} ? ['↻ ' + resetAt(d.resets_at), 'Resets in ' + resetIn(d.resets_at)] : ['↻ ' + resetIn(d.resets_at), 'Resets ' + resetAt(d.resets_at)]))`).then(JSON.parse);
    const same = async (at, when) => {
      const r = await read(), w = await want(at);
      r.forEach(([text, title], i) => {
        assert(text === w[i][0], `${when}: shows "${text}", expected "${w[i][0]}"`);
        assert(title === w[i][1], `${when}: tooltip "${title}", expected "${w[i][1]}"`);
      });
      assert(!at || /^↻ \D/.test(r[1][0]), `${when}: the weekly reset, days away, shows no day: "${r[1][0]}"`);
    };
    await same(false, 'at first');
    // the refresh button at the end of the box re-reads the numbers and does not swap the time display
    assert(await page.js("document.querySelectorAll('#limits .limrefresh').length === 1"), 'the usage box has no refresh button');
    await page.js(click('#limits .limrefresh'));
    await sleep(700);
    await same(false, 'after Refresh');
    await page.js(click('#limits .lim'));
    await same(true, 'after one click');
    await page.js('window.__old = true'); await page.reload();
    await page.waitFor("!window.__old && document.querySelectorAll('#limits .lim .rst').length === 2", 'the page to reload');
    await same(true, 'after a reload');
    await page.js(click('#limits .lim + .lim'));
    await same(false, 'after a second click');
    const p = page.takeProblems();
    assert(!p.length, p.join('; '));
  });
  await step('the logo giggles, cracks, shatters on the 8th click and grows back; a pause calms it; with animations off it never breaks', async () => {
    await openHome(page, mock.url);
    await page.waitFor("document.querySelector('#logo .buddy')", 'the logo');
    await page.js("prefs.set('anim', true); prefs.set('sound', true)"); // the sound code runs too, so a mistake in it shows as a page error
    const look = () => page.js(`JSON.stringify({ level: document.querySelector('#logo').dataset.level || 0, faces: document.querySelectorAll('#logo .buddy').length,
      giggle: !!document.querySelector('#logo .buddy ellipse[fill="#ff8fb8"]'), scared: !!document.querySelector('#logo .buddy circle[r="7.5"]'),
      cracks: document.querySelectorAll('#logo .lg-cracks path').length, burst: document.querySelector('#logo').classList.contains('lg-burst'),
      shards: document.querySelectorAll('.lg-fx .lg-shard').length, normal: !!document.querySelector('#logo .buddy.b-float') && !document.querySelector('#logo .buddy ellipse[fill="#ff8fb8"]') })`).then(JSON.parse);
    const clickLogo = (n) => page.js(`for (let i = 0; i < ${n}; i++) document.querySelector('#logo').click()`);
    let l = await look();
    assert(l.normal && l.faces === 1 && !l.cracks, `at first: ${JSON.stringify(l)}`);
    await clickLogo(1); l = await look();
    assert(l.level === '1' && l.giggle && !l.cracks, `after 1 click: ${JSON.stringify(l)}`);
    await clickLogo(4); l = await look();
    assert(l.level === '5' && l.scared && l.cracks === 1, `after 5 clicks: ${JSON.stringify(l)}`);
    await clickLogo(2); l = await look();
    assert(l.level === '7' && l.cracks === 3 && !l.shards, `after 7 clicks: ${JSON.stringify(l)}`);
    await clickLogo(1); l = await look();
    assert(l.burst && l.shards === 16 && !l.cracks, `after 8 clicks: ${JSON.stringify(l)}`);
    await clickLogo(3); l = await look();
    assert(l.burst && l.shards === 16, `clicks while it shatters start something: ${JSON.stringify(l)}`);
    const wide = await page.js('document.documentElement.scrollWidth - document.documentElement.clientWidth');
    assert(wide <= 1, `the flying pieces make the page scroll sideways by ${wide}px`);
    await page.waitFor("!document.querySelector('.lg-fx') && !logoFx.busy && !document.querySelector('#logo').className", 'the logo to grow back');
    l = await look();
    assert(l.normal && l.faces === 1 && !l.cracks && l.level === 0, `after growing back: ${JSON.stringify(l)}`);
    await clickLogo(3); await sleep(2300); l = await look();
    assert(l.normal && !l.cracks && l.level === 0, `2 seconds after 3 clicks: ${JSON.stringify(l)}`);
    await page.js("prefs.set('anim', false)");
    await clickLogo(10); l = await look();
    assert(l.giggle && !l.cracks && !l.burst && !l.shards && l.level === 0, `with animations off: ${JSON.stringify(l)}`);
    await sleep(900); l = await look();
    assert(l.normal, `with animations off, after a moment: ${JSON.stringify(l)}`);
    await page.js("prefs.set('sound', false)");
    const p = page.takeProblems();
    assert(!p.length, p.join('; '));
  });
  await step('fast clicks on the logo, or on the name, select no text', async () => {
    await openHome(page, mock.url);
    await page.waitFor("document.querySelector('#logo .buddy')", 'the logo');
    const at = (sel, side) => page.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width * ${side}, r.top + r.height / 2]; })()`);
    const mouse = async ([x, y], clicks) => {
      for (let c = 1; c <= clicks; c++) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: c });
    };
    await mouse(await at('#logo', 0.5), 3);
    let sel = await page.js('getSelection().toString()');
    assert(!sel.trim(), `a triple-click on the logo selects "${sel.trim()}"`);
    await page.js('getSelection().removeAllRanges()');
    await mouse(await at('#brand', 0.85), 2);
    sel = await page.js('getSelection().toString()');
    assert(!sel.trim(), `a double-click on the name selects "${sel.trim()}"`);
    await sleep(2300); // let the logo calm down
    const p = page.takeProblems();
    assert(!p.length, p.join('; '));
  });
  await step('with the mouse away the browser runs the strip, not the script, and handing it over either way moves no buddy', async () => {
    await page.resize(1366, 768);
    await openHome(page, mock.url);
    await page.js("prefs.set('anim', true)");
    await page.waitFor("document.querySelector('#parade').getClientRects().length && document.querySelectorAll('#parade .pb').length === 8", 'the strip');
    const away = await page.js(`JSON.stringify({ mode: parade.mode, running: [...document.querySelectorAll('#parade .pb')].filter((e) => e.classList.contains('css-run') && e.getAnimations().length === 1).length })`).then(JSON.parse);
    assert(away.mode === 'css' && away.running === 8, `with the mouse away: ${JSON.stringify(away)}`);
    const moved = await page.js("(async () => { const xs = () => parade.list.map((b) => b.e.getBoundingClientRect().left); const a = xs(); await new Promise((r) => setTimeout(r, 300)); const c = xs(); return a.every((v, i) => c[i] !== v); })()");
    assert(moved, 'the buddies are not moving');
    // In one go, so no time passes between the two readings.
    const jumps = await page.js(`JSON.stringify((() => {
      const xs = () => parade.list.map((b) => b.e.getBoundingClientRect().left), most = (a, c) => Math.max(...a.map((v, i) => Math.abs(v - c[i])));
      let a = xs(); dispatchEvent(new PointerEvent('pointermove', { clientX: 5, clientY: paradeRect().top + 11, pointerType: 'mouse' }));
      const take = { mode: parade.mode, jump: most(a, xs()) };
      parade.ptr = null; a = xs(); paradeHandBack();
      return { take, back: { mode: parade.mode, jump: most(a, xs()) } };
    })())`).then(JSON.parse);
    assert(jumps.take.mode === 'js' && jumps.take.jump < 1, `when the mouse comes near: ${JSON.stringify(jumps.take)}`);
    assert(jumps.back.mode === 'css' && jumps.back.jump < 1, `when the browser takes them back: ${JSON.stringify(jumps.back)}`);
    await page.js("prefs.set('anim', false)");
    const p = page.takeProblems();
    assert(!p.length, p.join('; '));
  });
  await step('the buddies in the bottom strip bounce off the mouse one after another, never pass through it, and run forward again after it leaves', async () => {
    await page.resize(1366, 768);
    await openHome(page, mock.url);
    await page.js("prefs.set('anim', true)"); // with animations off the strip is hidden
    await page.waitFor("document.querySelector('#parade').getClientRects().length && document.querySelectorAll('#parade .pb').length === 8", 'the strip');
    const read = () => page.js(`JSON.stringify([...document.querySelectorAll('#parade .pb')].map((e) => [e.getBoundingClientRect().left, +e.dataset.dir]))`).then(JSON.parse);
    const y = await page.js("(() => { const r = document.querySelector('#parade').getBoundingClientRect(); return r.top + r.height / 2; })()");
    const move = (x, yy) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: yy });
    let lead = null;
    for (let i = 0; i < 30 && !lead; i++) { lead = (await read()).filter(([x, d]) => d === 1 && x > 200 && x < 900).sort((a, b) => b[0] - a[0])[0]; if (!lead) await sleep(100); }
    assert(lead, 'no buddy on screen to run into the mouse');
    const wall = Math.round(lead[0] + 18 + 40);
    await move(wall, y);
    let prev = await read(), most = 0;
    for (const end = Date.now() + 2500; Date.now() < end;) {
      await sleep(40);
      const now = await read();
      now.forEach(([x], i) => {
        const [px] = prev[i];
        if (Math.abs(x - px) < 100 && Math.sign(px + 9 - wall) !== Math.sign(x + 9 - wall)) throw new Error(`buddy ${i + 1} went through the mouse (${Math.round(px)} to ${Math.round(x)}, mouse at ${wall})`);
      });
      most = Math.max(most, now.filter(([, d]) => d === -1).length);
      prev = now;
    }
    assert(most >= 4, `only ${most} buddies turned back at the mouse; the whole group of 4 should`);
    await move(wall, 100);
    await page.waitFor("[...document.querySelectorAll('#parade .pb')].every((e) => e.dataset.dir === '1')", 'every buddy to run forward again', 5000);
    await page.waitFor("parade.mode === 'css'", 'the browser to run the strip again', 2000);
    await page.js("prefs.set('anim', false)");
    const p = page.takeProblems();
    assert(!p.length, p.join('; '));
  });
  await step('Claude\'s faded suggested next message shows above the message box and a click, or Tab, puts it in; typed text, hints and busy sessions never do', async () => {
    // 1. Reading the screen: only text drawn all faded counts (the cursor may sit on the first character).
    const E = '\x1b[', rule = '─'.repeat(80);
    const box = (line) => `\n⏺ Done.\n\n${rule.slice(0, 60)} main ─\n❯ ${line}\n${rule}\n  ⏸ plan mode on\n`;
    const cases = [
      ['faded, cursor on the first letter', box(`${E}7mr${E}0;2mun the tests${E}0m`), 'run the tests'],
      ['faint', box(`${E}2mrun the tests${E}0m`), 'run the tests'],
      ['grey from the 256 colours', box(`${E}38;5;246mrun the tests${E}39m`), 'run the tests'],
      ['grey from true colour', box(`${E}38;2;153;153;153mrun the tests${E}39m`), 'run the tests'],
      ['typed text', box('run the tests'), null],
      ['typed text in white', box(`${E}38;2;255;255;255mrun the tests${E}39m`), null],
      ['an empty box', box(`${E}7m ${E}0m`), null],
      ['typed text, then faded text', box(`hello ${E}7m ${E}0m${E}2mworld${E}0m`), null],
      ['the hint in an empty box', box(`${E}7mT${E}0;2mry "fix lint errors"${E}0m`), null],
      ['no input box on the screen', '\n Do you want to make this edit?\n ❯ 1. Yes\n', null],
    ];
    for (const [what, screen, want] of cases) assert(parseSuggestion(screen) === want, `${what}: read ${JSON.stringify(parseSuggestion(screen))}, expected ${JSON.stringify(want)}`);
    // 2. A throwaway copy with the real server and page, whose docs-site screen shows a suggestion.
    const m = await startMock();
    try {
      const show = (id, line) => {
        fs.writeFileSync(path.join(m.dir, 'screens', id), box(line));
        m.tmux('respawn-pane', '-k', '-t', id, path.join(m.dir, 'bin', 'claude')); // the fake one, by its full path
      };
      show('sdemo004', `${E}7mr${E}0;2mun the build and check the docs${E}0m`);
      show('sdemo001', 'a message I typed myself'); // real text in the box: not a suggestion
      const ask = (id) => fetch(`${m.url}/api/sessions/${id}/suggestion`).then((r) => r.json());
      let got = null;
      for (let i = 0; i < 50 && !got?.suggestion; i++) { await sleep(200); got = await ask('sdemo004'); }
      assert(got.suggestion === 'run the build and check the docs', `the server read ${JSON.stringify(got)}`);
      const typed = await ask('sdemo001');
      assert(typed.suggestion === null, `typed text was offered as a suggestion: ${JSON.stringify(typed)}`);
      assert((await fetch(`${m.url}/api/sessions/nope/suggestion`)).status === 404, 'an unknown session did not answer 404');
      await page.resize(1366, 768);
      await openHome(page, m.url);
      await page.js("prefs.set('anim', false)");
      const open = (name) => page.js(`[...document.querySelectorAll('#active .card')].find((c) => c.querySelector('.name')?.textContent === ${JSON.stringify(name)}).click()`);
      const chip = () => page.js(`JSON.stringify({ shown: !document.querySelector('#suggest').classList.contains('hidden') && document.querySelector('#suggest').getClientRects().length > 0, text: document.querySelector('#suggest .sg-t').textContent, box: document.querySelector('#input').value })`).then(JSON.parse);
      await page.waitFor("document.querySelectorAll('#active .card').length === 4", 'the home screen');
      await open('docs-site');
      await page.waitFor(`${shown('#composer')} && !document.querySelector('#suggest').classList.contains('hidden')`, 'the suggestion to show (the session has to be idle first)', 15000);
      let c = await chip();
      assert(c.shown && c.text === 'run the build and check the docs' && !c.box, `the chip: ${JSON.stringify(c)}`);
      const inside = await page.js("(() => { const a = document.querySelector('#suggest').getBoundingClientRect(), b = document.querySelector('#composer').getBoundingClientRect(); return a.left >= b.left && a.right <= b.right && a.bottom <= document.querySelector('#input').getBoundingClientRect().top; })()");
      assert(inside, 'the chip is not inside the message area, above the box');
      await page.js(click('#suggest .sg-use'));
      c = await chip();
      assert(!c.shown && c.box === 'run the build and check the docs', `after a click: ${JSON.stringify(c)}`);
      // Sent: the chip goes away at once, and Tab with an empty box takes the next one.
      await page.js("input.value = ''; autosize(); sug.hidden = ''");
      await page.waitFor("!document.querySelector('#suggest').classList.contains('hidden')", 'the suggestion to come back', 8000);
      await page.js("document.querySelector('#input').focus()");
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await sleep(200);
      c = await chip();
      assert(!c.shown && c.box === 'run the build and check the docs', `after Tab: ${JSON.stringify(c)}`);
      // Typing hides it; the cross hides it until the suggestion changes.
      await page.js("input.value = ''; autosize()");
      await page.waitFor("!document.querySelector('#suggest').classList.contains('hidden')", 'the suggestion to come back', 8000);
      await page.js("input.value = 'x'; input.dispatchEvent(new Event('input'))");
      assert(!(await chip()).shown, 'the chip stayed while typing');
      await page.js("input.value = ''; input.dispatchEvent(new Event('input')); autosize()");
      await page.waitFor("!document.querySelector('#suggest').classList.contains('hidden')", 'the suggestion to come back', 8000);
      await page.js(click('#suggest .sg-x'));
      await sleep(3500);
      assert(!(await chip()).shown, 'the chip came back after the cross');
      // Other sessions: text typed by hand, a session that is working, and one asking a question show none.
      for (const name of ['login-form', 'search-bug', 'unit-tests']) {
        await page.js(click('#back'));
        await page.waitFor("document.querySelectorAll('#active .card').length === 4", 'the home screen');
        await open(name);
        await page.waitFor(shown('#composer'), 'the chat');
        await sleep(5000);
        c = await chip();
        assert(!c.shown, `${name} shows a suggestion: ${JSON.stringify(c)}`);
      }
      const p = page.takeProblems();
      assert(!p.length, p.join('; '));
    } finally {
      await openHome(page, mock.url).catch(() => {}); // the steps after this one expect the page on the main sandbox
      page.takeProblems();
      m.stop();
    }
  });
  await step('While Claude works: Random wording follows the Settings choice, changes its word at random, and a style that is gone falls back to the ring', async () => {
    const m = await startMock();
    try {
      // search-bug keeps printing, as a working Claude does (a static screen only reads as working for 2 seconds).
      m.tmux('respawn-pane', '-k', '-t', 'sdemo003', `bash -c 'while :; do clear; printf "\\n ✻ Working… %s\\n\\n${'─'.repeat(50)}\\n❯ \\n${'─'.repeat(50)}\\n  esc to interrupt\\n" $(date +%s%N); sleep 0.5; done'`);
      await page.resize(1366, 768);
      await openHome(page, m.url); // animations are off here: the still wording first
      const open = (name) => page.js(`[...document.querySelectorAll('#active .card')].find((c) => c.querySelector('.name')?.textContent === ${JSON.stringify(name)}).click()`);
      await page.waitFor("document.querySelectorAll('#active .card').length === 4", 'the home screen');
      await open('search-bug');
      await page.waitFor(`${shown('#composer')} && currentSession().status === 'working'`, 'search-bug to be working', 15000);
      const look = () => page.js(`JSON.stringify((() => { const line = document.querySelector('#thinking:not(.hidden)');
        return { busy: $('composer').classList.contains('busy'), line: line?.textContent || null, wd: line?.querySelector('.wd')?.textContent || null }; })())`).then(JSON.parse);
      const pick = async (style) => { await page.js(`prefs.set('workStyle', ${JSON.stringify(style)}); renderStage()`); await sleep(250); return look(); };
      let l = await pick('ring');
      assert(l.busy && !l.line, `ring: ${JSON.stringify(l)}`);
      l = await pick('text');
      assert(!l.busy && l.line === 'Claude is working…' && !l.wd, `text line: ${JSON.stringify(l)}`);
      l = await pick('words'); // still: one fixed word
      assert(!l.busy && l.wd === 'Chilling…', `still wording: ${JSON.stringify(l)}`);
      await page.js("prefs.set('anim', true)");
      l = await pick('words');
      const WORDS = await page.js('WS_WORDS');
      assert(!l.busy && WORDS.includes(l.wd), `wording: ${JSON.stringify(l)}`);
      // It changes by itself, and never to the same word twice in a row.
      const seen = [l.wd];
      for (let i = 0; i < 2; i++) {
        await page.waitFor(`document.querySelector('#thinking .wd') && document.querySelector('#thinking .wd').textContent !== ${JSON.stringify(seen[seen.length - 1])}`, 'the word to change', 9000);
        seen.push((await look()).wd);
        assert(WORDS.includes(seen[seen.length - 1]), `a word that is not on the list: ${seen.join(' | ')}`);
      }
      // Background work keeps the plain text line; a value saved by an older version (Skater, Frost) shows the ring.
      assert(await page.js("wsStyleOf({ background: true }) === 'text'"), 'background work does not keep the text line');
      l = await pick('skater');
      assert(l.busy && !l.line, `a style that is gone: ${JSON.stringify(l)}`);
      // Settings: three choices, nothing else added, and the choice is saved.
      await page.js(click('#back'));
      await page.waitFor("document.querySelectorAll('#active .card').length === 4", 'the home screen');
      await page.js(click('#settingsBtn'));
      await page.waitFor("document.querySelector('#settings').open", 'settings');
      const labels = await page.js("[...document.querySelectorAll('#settings .seg button')].map((b) => b.textContent).filter((t) => /^(Ring|Text line|Random wording)$/.test(t)).join('|')");
      assert(labels === 'Ring|Text line|Random wording', `the choices: ${labels}`);
      assert(await page.js("!document.querySelector('.ws-demo, .ws-layer')"), 'Settings shows a preview');
      await page.js("[...document.querySelectorAll('#settings .seg button')].find((b) => b.textContent === 'Random wording').click()");
      assert(await page.js("prefs.get('workStyle') === 'words'"), 'the choice was not saved');
      await page.js("document.querySelector('#settings').close()");
      const p = page.takeProblems();
      assert(!p.length, p.join('; '));
    } finally {
      await openHome(page, mock.url).catch(() => {});
      page.takeProblems();
      m.stop();
    }
  });
  await step('the Ice buddy is everywhere, and nothing says Pac-Man, ghost, pellet or chomp', async () => {
    const n = await page.js(`JSON.stringify({ cards: [...document.querySelectorAll('#active .card .buddy')].filter((b) => !b.closest('.track')).length, logo: document.querySelectorAll('#logo .buddy').length,
      needs: document.querySelectorAll('#active .card .buddy.b-needs').length, meters: document.querySelectorAll('#active .card .track .runner .buddy').length,
      parade: document.querySelectorAll('#parade .buddy').length, empty: document.querySelectorAll('#emptyArt .buddy').length })`);
    assert(n === JSON.stringify({ cards: 4, logo: 1, needs: 1, meters: 4, parade: 8, empty: 4 }), `buddies found: ${n}`);
    await page.js(click('#settingsBtn'));
    await page.waitFor("document.querySelector('#settings').open", 'settings');
    const words = await page.js(`[document.body.textContent, document.title, ...[...document.querySelectorAll('[title], [aria-label], option')].map((e) => [e.title, e.getAttribute('aria-label'), e.textContent].join(' ')),
      ...Object.values(SOUNDS).flatMap((g) => Object.values(g).map((s) => s.label))].join('\\n').match(/pac-?man|ghosts?\\b|pellets?|chomp|waka/gi)`);
    await page.js("document.querySelector('#settings').close()");
    assert(!words, `still on screen: ${[...new Set(words || [])].join(', ')}`);
  });
  await step('colours and sounds chosen before the Ice buddy still work', async () => {
    await page.js("localStorage.setItem('qubic.prefs', JSON.stringify({ sound: false, alerts: false, anim: false, labNudge: 'off', soundDone: 'waka', soundNeeds: 'death' }))");
    await page.js('window.__old = true'); await page.reload();
    await page.waitFor("!window.__old && document.readyState === 'complete' && typeof prefs !== 'undefined'", 'the page to reload');
    const r = await page.js(`JSON.stringify({ done: prefs.get('soundDone'), needs: prefs.get('soundNeeds'),
      colours: ['#ff4d4d', '#ff9ad5', '#4de1ff', '#ffa63d', '#6ee7a0', '#a78bfa', '#5b8cff', '#f5f5f5'].filter((c) => sessionColor('x', c) !== c || !buddySVG(c, 'normal', 30).includes(TINTS[c][1])) })`);
    assert(r === JSON.stringify({ done: 'clink', needs: 'melt', colours: [] }), `after reload: ${r}`);
  });
}

// ---------- run ----------
const started = Date.now();
const cleanups = [];
const cleanup = (opts) => { for (const c of cleanups.splice(0).reverse()) { try { c(opts); } catch { /* best effort */ } } };
process.on('exit', () => cleanup());

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'qubic-check-'));
// Interrupted: not a result, so leave nothing behind.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { cleanup(); fs.rmSync(out, { recursive: true, force: true }); process.exit(130); });
let mock = null;
try {
  checkSyntax();
  if (failures.length) console.log('Stopping here: fix the syntax first.');
  else {
    // The team hand-offs run entirely in this process (no server, no browser), so they run beside everything
    // else and their results are printed at stage 6.
    const handoffs = [];
    const handoffRun = quick || !want('handoffs') ? null : checkTeamFlow({
      assert,
      step: async (name, fn) => {
        const t0 = Date.now();
        let err = null;
        try { await fn(); } catch (e) { err = e.message; }
        handoffs.push({ name, err, secs: (Date.now() - t0) / 1000 });
      },
    }).catch((e) => handoffs.push({ name: 'team hand-offs', err: e.message, secs: 0 }));
    mock = await startMock();
    cleanups.push(mock.stop);
    const daily = await startMock({ isDefault: true });
    cleanups.push(daily.stop);
    await checkServer(mock, daily);
    if (quick) throw Object.assign(new Error('quick'), { quick: true });
    const page = await launch();
    cleanups.push(page.close);
    if (want('screens')) { await checkScreens(page, mock, daily, out); await checkUse({ step, assert, page, out, openHome, cleanups }); }
    if (want('lab')) {
    console.log('4. Lab');
    await checkLab({ step, assert, second: mock, page, out, inspect, openHome, sizes: SIZES, cleanups, takeProblems: page.takeProblems, fail, ok });
    await checkKeep({ step, assert, page, out, inspect, openHome, sizes: SIZES, cleanups, takeProblems: page.takeProblems, fail, ok });
    }
    if (want('groups')) {
    console.log('5. Groups and teams');
    await checkGroups({ step, assert, mock, page, out, inspect, openHome, sizes: SIZES, takeProblems: page.takeProblems, fail, ok });
    }
    console.log('6. Team hand-offs');
    if (handoffRun) await handoffRun;
    for (const h of handoffs) { if (h.err) fail(h.name, h.err); else ok(h.name); timings.push([h.secs, h.name]); }
  }
} catch (e) {
  if (!e.quick) fail('check', e.message);
}
if (mock && (failures.length || keep)) fs.writeFileSync(path.join(out, 'server.log'), mock.readLog());
cleanup();
const secs = ((Date.now() - started) / 1000).toFixed(1);
if (!failures.length && !keep) fs.rmSync(out, { recursive: true, force: true });
else if (fs.readdirSync(out).length) console.log(`Screenshots and server log: ${out}`);
else fs.rmSync(out, { recursive: true, force: true });
const slow = timings.sort((a, b) => b[0] - a[0]).slice(0, 15);
console.log(`\nSlowest steps (${timings.length} steps, ${timings.reduce((n, t) => n + t[0], 0).toFixed(0)}s inside steps):`);
for (const [t, n] of slow) console.log(`  ${t.toFixed(1).padStart(6)}s  ${n.slice(0, 110)}`);
console.log(failures.length ? `\nFAILED: ${failures.length} problem(s) in ${secs}s` : `\nPASSED in ${secs}s`);
process.exit(failures.length ? 1 : 0);
