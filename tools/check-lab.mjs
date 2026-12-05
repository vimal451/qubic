// Lab checks for `npm run check`. They run an everyday-looking Qubic from a throwaway git clone of
// this folder, inside the sandbox, so ideas, branches and previews never touch your real repository.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFileSync, spawn } from 'node:child_process';
import { ROOT, startMock, sleep } from './mock.mjs';

const PREVIEW_PORTS = new Set([7790, 7791, 7792, 7793, 7794, 7795, 7796, 7797, 7798, 7799]);

function makeClone() {
  const base = fs.realpathSync(os.tmpdir()).length > 60 ? '/tmp' : os.tmpdir();
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(base, 'qchk-clone-')));
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', ...a], { env, stdio: 'pipe' }).toString();
  const files = execFileSync('git', ['-C', ROOT, 'ls-files', '-co', '--exclude-standard', '-z'], { stdio: 'pipe' }).toString().split('\0').filter(Boolean);
  for (const f of files) {
    const from = path.join(ROOT, f);
    if (!fs.existsSync(from) || fs.lstatSync(from).isSymbolicLink()) continue;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(from, path.join(dir, f));
  }
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'Qubic as it is now');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), 'node_modules\n');
  return { dir, git, env, remove: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) };
}

export async function checkLab({ step, assert, second, page, out, inspect, openHome, sizes, cleanups, takeProblems, fail, ok }) {
  const clone = makeClone();
  cleanups.push(clone.remove);
  const daily = await startMock({ root: clone.dir, isDefault: true });
  cleanups.push(daily.stop);
  // Lab's short tmux folder in /tmp belongs to this sandbox: remove it afterwards.
  const tmuxBase = path.dirname((await (await fetch(`${daily.url}/api/lab`)).json()).tmux.chats);
  if (/^\/tmp\/qubic-lab-\d+-[0-9a-f]{8}$/.test(tmuxBase)) cleanups.push(() => fs.rmSync(tmuxBase, { recursive: true, force: true }));
  else throw new Error(`unexpected Lab tmux folder ${tmuxBase}`);
  const call = async (base, method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const api = (method, url, body) => call(daily.url, method, url, body);
  const lab = async () => (await api('GET', '/api/lab')).body;
  const build = async (slug) => (await lab()).builds.find((b) => b.slug === slug);
  const until = async (what, fn, ms = 15000) => {
    const end = Date.now() + ms;
    for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(250); }
  };
  const gitIn = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', ...a], { env: clone.env, stdio: 'pipe' }).toString();
  const branches = () => gitIn(clone.dir, 'branch', '--format=%(refname:short)').split('\n').filter(Boolean);
  const runs = path.join(daily.dir, 'runs');
  const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const GOAL = 'Make the chat text bigger.';
  const goalCount = (id) => read(path.join(runs, `${id}.inbox`)).split('\n').filter((l) => l.includes(GOAL)).length;
  const dataDir = path.join(daily.home, '.qubic');
  let idea = null;
  const used = new Set();

  await step('data from before Lab was renamed (it was called Studio) is carried over', async () => {
    const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()).length > 60 ? '/tmp' : os.tmpdir(), 'qchk-rename-'));
    cleanups.push(() => fs.rmSync(home, { recursive: true, force: true }));
    const data = path.join(home, 'data'), old = path.join(data, 'studio');
    fs.mkdirSync(path.join(old, 'notebook'), { recursive: true });
    fs.writeFileSync(path.join(old, 'notebook', 'notebook.md'), 'Notes from before.\n');
    fs.writeFileSync(path.join(old, 'builds.json'), '{}');
    fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify({ sold0001: { name: 'Studio: old idea', cwd: home, createdAt: 1, studio: 'old-idea' } }));
    const port = await new Promise((resolve) => { const srv = net.createServer().listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); }); });
    const env = { PATH: process.env.PATH, HOME: home, QUBIC_HOME: data, QUBIC_PORT: String(port), QUBIC_SOCKET: `qchk-rn-${process.pid}`, TMUX_TMPDIR: home };
    const srv = spawn(process.execPath, [path.join(clone.dir, 'server', 'index.js')], { env, cwd: home, stdio: 'ignore' });
    cleanups.push(() => { try { srv.kill('SIGKILL'); } catch { /* gone */ } });
    await until('the server', async () => (await fetch(`http://127.0.0.1:${port}/api/state`).catch(() => null))?.ok, 15000);
    const note = (await call(`http://127.0.0.1:${port}`, 'GET', '/api/lab/notebook')).body.text;
    srv.kill('SIGKILL');
    assert(note === 'Notes from before.\n', `the notebook did not come over: ${JSON.stringify(note)}`);
    assert(fs.lstatSync(old).isSymbolicLink() && fs.readlinkSync(old) === 'lab', 'no link left for chats started under the old name');
    const m = JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8')).sold0001;
    assert(m.lab === 'old-idea' && !('studio' in m), `the chat's mark was not carried over: ${JSON.stringify(m)}`);
  });

  await step('Lab is refused in a second copy', async () => {
    const s = (await call(second.url, 'GET', '/api/lab')).body;
    assert(s.available === false && /second copy/i.test(s.why || ''), `got ${JSON.stringify(s).slice(0, 200)}`);
    const r = await call(second.url, 'POST', '/api/lab/builds', { name: 'x' });
    assert(r.status === 409, `creating answered ${r.status}`);
  });

  await step('Lab is available in an everyday clone', async () => {
    const s = await lab();
    assert(s.available === true, s.why || 'not available');
    assert(s.dirty === 0, `the clone looks changed (${s.dirty}): node_modules is not excluded?`);
  });

  await step('a new idea gets its own copy on its own branch', async () => {
    const r = await api('POST', '/api/lab/builds', { prompt: GOAL });
    assert(r.status === 200, `create answered ${r.status} ${r.body.error || ''}`);
    idea = { slug: r.body.slug, id: r.body.id, dir: path.join(dataDir, 'build', r.body.slug) };
    assert(idea.slug === 'make-the-chat-text', `slug ${idea.slug}`);
    assert((await build(idea.slug)).name === 'Make the chat text bigger', `name ${(await build(idea.slug)).name}`);
    assert(fs.existsSync(path.join(idea.dir, 'server', 'index.js')), 'the copy has no files');
    assert(fs.lstatSync(path.join(idea.dir, 'node_modules')).isSymbolicLink(), 'node_modules is not a link');
    assert(branches().includes(`mine/${idea.slug}`), `branch mine/${idea.slug} missing`);
    assert(gitIn(idea.dir, 'status', '--porcelain').trim() === '', `the new copy shows changes:\n${gitIn(idea.dir, 'status', '--porcelain')}`);
  });
  if (!idea) return;

  await step('the build chat starts in plan mode, without bypass, cut off from real data and tmux', async () => {
    const args = (await until('the chat to start', () => read(path.join(runs, `${idea.id}.args`)))).split('\n');
    const env = Object.fromEntries(read(path.join(runs, `${idea.id}.env`)).split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    assert(args[args.indexOf('--permission-mode') + 1] === 'plan', 'not started in plan mode');
    assert(!args.some((a) => /dangerously|bypassPermissions/.test(a)), 'started with a bypass option');
    assert(args.some((a) => a.includes('You are in Qubic Lab')), 'no Lab briefing');
    const settings = JSON.parse(read(args[args.indexOf('--settings') + 1]) || '{}');
    assert(settings.permissions?.disableBypassPermissionsMode === 'disable', 'bypass mode is not disabled in its settings');
    assert(settings.permissions?.deny?.some((r) => r.includes('git push')), 'git push is not denied');
    assert(env.QUBIC_HOME?.startsWith(path.join(dataDir, 'lab', 'run') + path.sep), `QUBIC_HOME is ${env.QUBIC_HOME}`);
    assert(env.QUBIC_SOCKET && env.QUBIC_SOCKET !== 'qubic', `QUBIC_SOCKET is ${env.QUBIC_SOCKET}`);
    assert(env.QUBIC_PORT && env.QUBIC_PORT !== '7777' && env.QUBIC_PORT !== String(daily.port), `QUBIC_PORT is ${env.QUBIC_PORT}`);
    assert(!('TMUX' in env), 'TMUX is set inside the chat, so tmux commands would reach Qubic\'s own sessions');
    assert(env.TMUX_TMPDIR && env.TMUX_TMPDIR !== daily.env.TMUX_TMPDIR, 'the chat uses Qubic\'s tmux folder');
    assert(env.QUBIC_SNAP_DIR === path.join(dataDir, 'snapshots'), `snapshots go to ${env.QUBIC_SNAP_DIR}`);
  });

  await step('the idea is not sent while Claude asks to trust the folder', async () => {
    await until('the trust question', async () => (await build(idea.slug))?.goalState === 'trust');
    await sleep(4000);
    assert(goalCount(idea.id) === 0, 'the idea was typed into the trust question');
    assert((await build(idea.slug)).goalState === 'trust', 'goal state changed without an answer');
  });

  await step('after trusting, the idea arrives exactly once', async () => {
    const r = await api('POST', `/api/lab/builds/${idea.slug}/trust`);
    assert(r.status === 200, `Trust this folder answered ${r.status} ${r.body.error || ''}`);
    await until('the idea to be sent', async () => (await build(idea.slug))?.goalState === 'sent', 25000);
    await sleep(3000);
    assert(goalCount(idea.id) === 1, `the idea arrived ${goalCount(idea.id)} times`);
  });

  await step('reopening a closed chat keeps its safety and does not resend the idea', async () => {
    const argsFile = path.join(runs, `${idea.id}.args`);
    fs.rmSync(argsFile, { force: true });
    assert((await api('DELETE', `/api/sessions/${idea.id}`)).status === 200, 'could not close the chat');
    const r = await api('POST', `/api/lab/builds/${idea.slug}/open`);
    assert(r.status === 200 && r.body.id === idea.id, `open answered ${r.status} ${JSON.stringify(r.body)}`);
    const args = (await until('the chat to restart', () => read(argsFile))).split('\n');
    assert(args[args.indexOf('--permission-mode') + 1] === 'plan', 'reopened without plan mode');
    assert(args.some((a) => a.includes('You are in Qubic Lab')), 'reopened without the briefing');
    assert(!read(path.join(runs, `${idea.id}.env`)).split('\n').some((l) => l.startsWith('TMUX=')), 'reopened with TMUX set');
    await sleep(12000); // long enough for a resend to happen, if anything would send one
    assert(goalCount(idea.id) === 1, `the idea arrived ${goalCount(idea.id)} times`);
    assert((await build(idea.slug)).goalState === 'sent', 'the idea is being sent again');
  });

  await step('a sample-data preview runs the idea in the made-up world', async () => {
    const r = await api('POST', `/api/lab/builds/${idea.slug}/preview`, { kind: 'sample' });
    assert(r.status === 200 && r.body.state === 'running', `preview: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    assert(PREVIEW_PORTS.has(r.body.port), `port ${r.body.port} is outside 7790-7799`);
    used.add(r.body.port);
    const s = (await call(r.body.url, 'GET', '/api/state')).body;
    assert(s.instance && !s.instance.isDefault && s.instance.name === idea.slug, `instance ${JSON.stringify(s.instance)}`);
    const names = s.sessions.map((x) => x.name).sort().join(', ');
    assert(names === 'docs-site, login-form, search-bug, unit-tests', `it lists ${names}`);
    idea.sampleUrl = r.body.url;
  });

  await step('a real-Claude preview needs confirming, and has its own data and tmux', async () => {
    assert((await api('POST', `/api/lab/builds/${idea.slug}/preview`, { kind: 'real' })).status === 400, 'started without confirmation');
    const r = await api('POST', `/api/lab/builds/${idea.slug}/preview`, { kind: 'real', confirm: true });
    assert(r.status === 200 && r.body.state === 'running', `preview: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    assert(PREVIEW_PORTS.has(r.body.port), `port ${r.body.port}`);
    used.add(r.body.port);
    if (r.body.url !== idea.sampleUrl) assert(!(await fetch(`${idea.sampleUrl}/api/state`).then(() => true, () => false)), 'the sample preview is still running next to it');
    const s = (await call(r.body.url, 'GET', '/api/state')).body;
    assert(s.instance?.isolated && s.sessions.length === 0, `it sees ${s.sessions.length} session(s)`);
    const made = await call(r.body.url, 'POST', '/api/sessions', { name: 'p', cwd: daily.world.playground });
    assert(made.status === 200, `starting a session in it answered ${made.status} ${made.body.error || ''}`);
    const sock = path.join((await lab()).tmux.previews, `tmux-${process.getuid()}`, `pv-${idea.slug}`);
    assert(fs.existsSync(sock), 'its tmux is not in Lab\'s private folder');
    assert(!daily.tmux('list-sessions', '-F', '#{session_name}').split('\n').includes(made.body.id), 'its session landed in Qubic\'s own tmux');
    idea.realUrl = r.body.url; idea.sock = sock;
  });

  await step('stopping a preview ends it and its tmux', async () => {
    assert((await api('DELETE', `/api/lab/builds/${idea.slug}/preview`)).status === 200, 'stop failed');
    assert(!(await fetch(`${idea.realUrl}/api/state`).then(() => true, () => false)), 'still answering');
    let up = true;
    try { execFileSync('tmux', ['-S', idea.sock, 'list-sessions'], { stdio: 'pipe' }); } catch { up = false; }
    assert(!up, 'its tmux server is still running');
    assert(!fs.existsSync(idea.sock), 'its tmux socket file was left behind');
  });

  const stub = (code) => fs.writeFileSync(path.join(idea.dir, 'tools', 'check.mjs'), code);
  await step('the check runner reports a pass, a failure, and a changed check', async () => {
    stub("console.log('stub ok');\n");
    assert((await api('POST', `/api/lab/builds/${idea.slug}/check`)).status === 200, 'could not start');
    assert((await api('POST', `/api/lab/builds/${idea.slug}/check`)).status === 409, 'a second check started at the same time');
    let c = await until('the check', async () => { const b = await build(idea.slug); return b.check?.state === 'done' && b.check; }, 60000);
    assert(c.ok && c.output.includes('stub ok'), `pass not reported: ${JSON.stringify(c).slice(0, 300)}`);
    assert(c.changedCheck, 'a changed check was not flagged');
    stub("console.log('stub broke'); process.exit(1);\n");
    await api('POST', `/api/lab/builds/${idea.slug}/check`);
    c = await until('the check', async () => { const b = await build(idea.slug); return b.check?.state === 'done' && b.check.output.includes('broke') && b.check; }, 60000);
    assert(c.ok === false, 'a failure was reported as a pass');
  });

  await step('deleting an idea with uncommitted work asks first, then removes it all', async () => {
    const r = await api('DELETE', `/api/lab/builds/${idea.slug}`);
    assert(r.status === 409 && r.body.dirty === 1, `answered ${r.status} ${JSON.stringify(r.body)}`);
    assert(fs.existsSync(idea.dir), 'the copy was removed without asking');
    const r2 = await api('DELETE', `/api/lab/builds/${idea.slug}`, { discard: 1 });
    assert(r2.status === 200 && !r2.body.keptBranch, `answered ${r2.status} ${JSON.stringify(r2.body)}`);
    assert(!fs.existsSync(idea.dir), 'the copy is still there');
    assert(!branches().includes(`mine/${idea.slug}`), 'the empty branch was kept');
    const st = (await api('GET', '/api/state')).body;
    assert(!st.sessions.some((s) => s.id === idea.id) && !st.recent.some((s) => s.id === idea.id), 'its chat is still listed');
    assert(!gitIn(clone.dir, 'worktree', 'list').includes(idea.slug), 'git still lists the copy');
  });

  await step('a branch with commits is kept, and a new idea never reuses its name', async () => {
    const a = (await api('POST', '/api/lab/builds', { prompt: 'Keep me' })).body;
    assert(a.slug === 'keep-me', `slug ${a.slug}`);
    assert((await api('POST', '/api/lab/builds', { prompt: '  ' })).status === 400, 'an empty prompt was accepted');
    const dir = path.join(dataDir, 'build', 'keep-me');
    fs.writeFileSync(path.join(dir, 'NOTE.md'), 'kept\n');
    gitIn(dir, 'add', 'NOTE.md'); gitIn(dir, 'commit', '-qm', 'A change worth keeping');
    const r = await api('DELETE', '/api/lab/builds/keep-me');
    assert(r.status === 200 && r.body.keptBranch === 'mine/keep-me' && r.body.commits === 1, `answered ${JSON.stringify(r.body)}`);
    assert(branches().includes('mine/keep-me') && !fs.existsSync(dir), 'branch lost or folder left');
    const b = (await api('POST', '/api/lab/builds', { prompt: 'Keep me' })).body;
    assert(b.slug === 'keep-me-2', `slug ${b.slug}`);
    assert((await api('DELETE', '/api/lab/builds/keep-me-2')).status === 200, 'could not delete');
  });

  // ---------- the dialog ----------
  const shot = (await api('POST', '/api/lab/builds', { prompt: 'Show me around.' })).body;
  const before = failuresAt();
  function failuresAt() { return fail.count(); }
  for (const [w, h] of sizes) {
    const size = `${w}x${h}`;
    const problems = [];
    try {
      await page.resize(w, h);
      await openHome(page, daily.url);
      // The occasional question: it fits, and Not now closes it.
      await page.js('window.labNudge()');
      await page.waitFor("document.getElementById('nudge')", 'the Lab question');
      problems.push(...await page.js(`(${inspect})(${JSON.stringify(['#nudge', '#nudge textarea', '#nudge .solid', '#nudge .ghost'])}, { vertical: true })`));
      await page.js("document.querySelector('#nudge .ghost').click()");
      if (await page.js("!!document.getElementById('nudge')")) problems.push('Not now did not close the question');
      await page.js("document.getElementById('madeby').scrollIntoView({ block: 'center' })");
      problems.push(...await page.js(`(${inspect})(['#madeby'], { vertical: true })`));
      await page.js("document.getElementById('labBtn').click()");
      await page.waitFor("document.getElementById('lab').open && document.querySelector('#lab .st-idea')", 'the Lab dialog');
      await sleep(400);
      // Each part must be reachable: scrolled to, it is visible and not covered.
      const see = async (sel) => {
        await page.js(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: 'center' })`);
        problems.push(...await page.js(`(${inspect})(${JSON.stringify([sel])}, { vertical: true })`));
      };
      for (const sel of ['#lab .shead2', '#stPrompt', '#stCreate', '#lab .st-idea .st-actions', '#stNote', '#lab > menu .solid', '#lab > menu .madeby']) await see(sel);
      await page.js("[...document.querySelectorAll('#lab .st-idea button')].find((b) => b.textContent.startsWith('Try with real')).click()");
      await page.waitFor("document.querySelector('#lab .st-confirm')", 'the real-preview question');
      await sleep(300);
      problems.push(...await page.js(`(${inspect})(${JSON.stringify(['#lab .st-confirm .solid'])}, { vertical: true })`));
    } catch (e) { problems.push(e.message.split('\n')[0]); }
    problems.push(...takeProblems());
    await page.screenshot(path.join(out, `${size}-lab.png`));
    await page.js("document.getElementById('lab').close()").catch(() => {});
    for (const p of problems) fail(`${size} lab`, p);
  }
  if (fail.count() === before) ok(`lab dialog at ${sizes.map(([w, h]) => `${w}x${h}`).join(', ')}`);
  await api('DELETE', `/api/lab/builds/${shot.slug}`);

  await step('Accept on a card answers "Yes, I trust this folder", not the highlighted "No, exit"', async () => {
    const r = await api('POST', '/api/lab/builds', { prompt: 'Accept from the card.' });
    assert(r.status === 200, `idea not made: ${r.body.error}`);
    await until('the trust question', async () => (await build(r.body.slug))?.goalState === 'trust', 20000);
    await page.resize(1366, 768);
    await openHome(page, daily.url);
    await page.waitFor(`document.querySelector('#active .card[data-id="${r.body.id}"] .qa .solid')`, 'Accept on the card', 15000);
    await page.js(`document.querySelector('#active .card[data-id="${r.body.id}"] .qa .solid').click()`);
    await until('the idea to be sent after Accept', async () => (await build(r.body.slug))?.goalState === 'sent', 25000);
    assert((await call(daily.url, 'GET', '/api/state')).body.sessions.some((s) => s.id === r.body.id), 'the chat exited');
    takeProblems();
    await api('DELETE', `/api/lab/builds/${r.body.slug}`);
  });

  await step('nothing from Lab is left running', async () => {
    for (const p of used) assert(!(await fetch(`http://127.0.0.1:${p}/api/state`).then(() => true, () => false)), `port ${p} still answers`);
    assert((await lab()).builds.length === 0, 'ideas are left');
  });
}
