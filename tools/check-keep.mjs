// Checks for keeping ideas, switching versions, mods and sharing (part of `npm run check`).
// Everything runs on a throwaway git clone in the sandbox, with a local "upstream" and "fork" made of
// bare repositories in the sandbox, so nothing reaches your real repository or the network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, startMock, sleep } from './mock.mjs';
import { scanDiff, prUrl } from '../server/share.js';

function sandboxDir(prefix) {
  const base = fs.realpathSync(os.tmpdir()).length > 60 ? '/tmp' : os.tmpdir();
  return fs.realpathSync(fs.mkdtempSync(path.join(base, prefix)));
}

export async function checkKeep({ step, assert, page, out, inspect, openHome, sizes, cleanups, takeProblems, fail, ok }) {
  const top = sandboxDir('qchk-keep-');
  cleanups.push(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }));
  const env = { PATH: process.env.PATH, HOME: top, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', ...a], { env, stdio: 'pipe' }).toString();

  // upstream (bare) <- clone (where Qubic runs, main tracks upstream/main)
  const upstream = path.join(top, 'upstream.git'), fork = path.join(top, 'fork.git'), dir = path.join(top, 'qubic');
  fs.mkdirSync(dir);
  const files = execFileSync('git', ['-C', ROOT, 'ls-files', '-co', '--exclude-standard', '-z'], { stdio: 'pipe' }).toString().split('\0').filter(Boolean);
  for (const f of files) {
    const from = path.join(ROOT, f);
    if (!fs.existsSync(from) || fs.lstatSync(from).isSymbolicLink()) continue;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(from, path.join(dir, f));
  }
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'Qubic as it is now');
  // Its own copy of the packages: updates install into it, and must never touch the real ones.
  if (process.platform === 'darwin') execFileSync('cp', ['-cR', path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules')]);
  else fs.cpSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), { recursive: true, verbatimSymlinks: true });
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), 'node_modules\n');
  git(top, 'init', '-q', '--bare', '-b', 'main', upstream); git(top, 'init', '-q', '--bare', '-b', 'main', fork);
  git(dir, 'remote', 'add', 'origin', `file://${upstream}`);
  git(dir, 'push', '-q', '-u', 'origin', 'main');

  // npm never reaches the network or the real cache from here.
  const npmEnv = { npm_config_cache: path.join(top, 'npm-cache'), npm_config_offline: 'true', npm_config_update_notifier: 'false' };
  let mock = await startMock({ root: dir, isDefault: true, extraEnv: npmEnv });
  const data = path.join(mock.home, '.qubic');
  cleanups.push(mock.stop);
  // After a switch the server is started by the guard, not by the mock: stop that one too. Cleanups run
  // last-first, so this runs before mock.stop deletes the sandbox, and with it server.pid.
  cleanups.push(() => { try { process.kill(Number(fs.readFileSync(path.join(data, 'server.pid'), 'utf8')), 'SIGKILL'); } catch { /* gone */ } });
  const tmuxBase = path.dirname((await (await fetch(`${mock.url}/api/lab`)).json()).tmux.chats);
  if (/^\/tmp\/qubic-lab-\d+-[0-9a-f]{8}$/.test(tmuxBase)) cleanups.push(() => fs.rmSync(tmuxBase, { recursive: true, force: true }));

  const api = async (method, url, body, ms = 240000) => {
    const r = await fetch(mock.url + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const until = async (what, fn, ms = 20000) => {
    const end = Date.now() + ms;
    for (;;) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(300); }
  };
  const version = async () => (await api('GET', '/api/lab/version', null, 10000)).body;
  const head = () => git(dir, 'rev-parse', 'HEAD').trim();
  const sha = (ref) => git(dir, 'rev-parse', ref).trim();
  // Wait for the guard to finish what it started after t0, and for the server to answer again.
  const settled = async (t0, ms = 60000) => until('the guard to finish', async () => {
    const st = JSON.parse(fs.readFileSync(path.join(data, 'guard', 'status.json'), 'utf8'));
    if (st.at < t0 || st.state === 'switching' || fs.existsSync(path.join(data, 'guard', 'lock'))) return null;
    const v = await version();
    return v.running ? { st, v } : null;
  }, ms);
  const newIdea = async (prompt) => {
    const r = await api('POST', '/api/lab/builds', { prompt });
    assert(r.status === 200, `idea not made: ${r.status} ${JSON.stringify(r.body)}`);
    return { slug: r.body.slug, dir: path.join(data, 'build', r.body.slug) };
  };
  const commitIn = (cwd, file, text, msg) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text); git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', msg);
  };

  // ---------- Keep it ----------
  let good;
  await step('Keep it: refused without commits or with uncommitted work, then combined and checked', async () => {
    good = await newIdea('Add a note to the readme.');
    let r = await api('POST', `/api/lab/builds/${good.slug}/keep`);
    assert(r.status === 409 && /no commits/.test(r.body.error), `kept an idea with no commits: ${r.status} ${r.body.error}`);
    fs.appendFileSync(path.join(good.dir, 'README.md'), '\nKept from an idea.\n');
    r = await api('POST', `/api/lab/builds/${good.slug}/keep`);
    assert(r.status === 409 && /uncommitted/.test(r.body.error), `kept an idea with uncommitted work: ${r.status}`);
    git(good.dir, 'commit', '-qam', 'A note');
    r = await api('POST', `/api/lab/builds/${good.slug}/keep`);
    assert(r.status === 200 && r.body.kept, `keep failed: ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`);
    assert(git(dir, 'show', 'my-qubic:README.md').includes('Kept from an idea.'), 'my-qubic does not hold the idea');
    assert(sha('main') === head(), 'keeping moved the running copy or stock');
    assert(!git(dir, 'worktree', 'list').includes('_merge'), 'the scratch worktree was left behind');
  });

  await step('Keep it: a version that fails the quick check is not kept', async () => {
    const bad = await newIdea('Break the server.');
    commitIn(bad.dir, 'server/index.js', `${fs.readFileSync(path.join(bad.dir, 'server/index.js'), 'utf8')}\nthis is not javascript(\n`, 'Broken');
    const before = sha('my-qubic');
    const r = await api('POST', `/api/lab/builds/${bad.slug}/keep`);
    assert(r.status === 409 && /quick check/.test(r.body.error), `a broken idea was kept: ${r.status} ${r.body.error}`);
    assert(sha('my-qubic') === before, 'my-qubic moved anyway');
    await api('DELETE', `/api/lab/builds/${bad.slug}`);
  });

  // ---------- switching ----------
  await step('Use my version: Qubic restarts on it, sessions keep running, data is saved first', async () => {
    const v0 = await version();
    assert(v0.running.label === 'stock' && v0.mine?.ahead >= 1, `unexpected start: ${JSON.stringify(v0.running)} ${JSON.stringify(v0.mine)}`);
    const sessions = mock.tmux('list-sessions', '-F', '#S').trim();
    fs.writeFileSync(path.join(data, 'marker.json'), '{"kept":1}');
    const t0 = Date.now();
    const r = await api('POST', '/api/lab/version/switch', { to: 'mine' });
    assert(r.status === 200 && r.body.switching, `switch refused: ${r.status} ${r.body.error}`);
    const { st, v } = await settled(t0);
    assert(st.state === 'ok' && v.running.label === 'mine' && head() === sha('my-qubic'), `not on my version: ${JSON.stringify(st)}`);
    assert(mock.tmux('list-sessions', '-F', '#S').trim() === sessions, 'sessions changed during the switch');
    assert(fs.existsSync(path.join(st.backup, 'marker.json')), 'the data was not saved before switching');
  });

  await step('a version that does not start is undone by itself, with its data put back', async () => {
    // Something the quick check cannot catch: the server stops at startup.
    const wt = path.join(top, 'wt-broken');
    git(dir, 'worktree', 'add', '-q', '--detach', wt, 'my-qubic');
    commitIn(wt, 'server/index.js', `if (!process.env.QUBIC_LAB_TEST_NEVER) process.exit(3);\n${fs.readFileSync(path.join(wt, 'server/index.js'), 'utf8')}`, 'Does not start');
    const broken = git(wt, 'rev-parse', 'HEAD').trim();
    git(dir, 'worktree', 'remove', '--force', wt);
    const good2 = sha('my-qubic');
    git(dir, 'branch', '-f', 'my-qubic', broken);
    git(dir, 'checkout', '-q', '--detach', good2); // the running copy, unchanged
    fs.writeFileSync(path.join(data, 'marker.json'), '{"kept":2}');
    const t0 = Date.now();
    await api('POST', '/api/lab/version/switch', { to: 'stock' }).then(async () => settled(t0));
    // From stock, try the broken version.
    const t1 = Date.now();
    await api('POST', '/api/lab/version/switch', { to: 'mine' });
    const { st, v } = await settled(t1, 90000);
    assert(st.state === 'failed' && st.tried === 'mine', `the broken version was not reported: ${JSON.stringify(st)}`);
    assert(v.running.label === 'stock' && head() === sha('main'), `not back on the previous version: ${v.running.label}`);
    assert(git(dir, 'symbolic-ref', '-q', '--short', 'HEAD').trim() === 'main', 'going back left the folder off its branch');
    assert(JSON.parse(fs.readFileSync(path.join(data, 'marker.json'), 'utf8')).kept === 2, 'data not put back');
    git(dir, 'branch', '-f', 'my-qubic', good2);
  });

  await step('qubic-rescue brings back stock without mods, whatever state Qubic is in', async () => {
    let t0 = Date.now();
    await api('POST', '/api/lab/version/switch', { to: 'mine' });
    const onMine = await settled(t0);
    assert(onMine.v.running.label === 'mine', `not on my version before the test: ${JSON.stringify(onMine.st)}`);
    // A commit made by hand while your version runs is on no branch: switching is refused, not lost.
    commitIn(dir, 'docs/by-hand.md', 'by hand\n', 'By hand');
    const handMade = head();
    const refused = await api('POST', '/api/lab/version/switch', { to: 'stock' });
    assert(refused.status === 409 && /no branch/.test(refused.body.error), `switched away from a commit on no branch: ${refused.status}`);
    git(dir, 'checkout', '-q', '--detach', sha('my-qubic'));
    assert(git(dir, 'cat-file', '-t', handMade).trim() === 'commit', 'the hand-made commit is gone');
    fs.writeFileSync(path.join(dir, 'stray.txt'), 'left over');
    t0 = Date.now();
    const said = execFileSync(path.join(data, 'guard', 'qubic-rescue'), { env: mock.env, timeout: 90000 }).toString();
    const { v } = await settled(t0);
    assert(/back on stock/.test(said) && v.running.label === 'stock' && v.running.safe, `rescue did not work: ${said} ${JSON.stringify(v.running)}`);
    assert(git(dir, 'symbolic-ref', '-q', '--short', 'HEAD').trim() === 'main', 'stock is not checked out as its branch');
    assert(!fs.existsSync(path.join(dir, 'stray.txt')) && git(dir, 'stash', 'list').includes('qubic-rescue'), 'uncommitted work was not put aside');
    t0 = Date.now();
    await api('POST', '/api/lab/version/restart', { safe: false });
    assert(!(await settled(t0)).v.running.safe, 'did not restart with mods');
  });

  await step('a backup can be put back', async () => {
    const name = (await version()).backups.find((b) => fs.existsSync(path.join(data, 'guard', 'backups', b, 'marker.json')));
    assert(name, 'no backup with the marker');
    fs.unlinkSync(path.join(data, 'marker.json'));
    const t0 = Date.now();
    assert((await api('POST', '/api/lab/version/restore', { backup: name })).status === 200, 'restore refused');
    await settled(t0);
    assert(fs.existsSync(path.join(data, 'marker.json')), 'the backup was not restored');
    assert((await api('POST', '/api/lab/version/restore', { backup: '../../etc' })).status === 404, 'a path outside the backups was accepted');
  });

  await step('data written by a newer Qubic is kept as it is and reported', async () => {
    fs.writeFileSync(path.join(data, 'data-format.json'), '{"format":99}');
    const t0 = Date.now();
    await api('POST', '/api/lab/version/restart', {});
    const { v } = await settled(t0);
    assert(v.data.newer && v.data.stored === 99, `not reported: ${JSON.stringify(v.data)}`);
    assert(JSON.parse(fs.readFileSync(path.join(data, 'data-format.json'), 'utf8')).format === 99, 'the newer format marker was overwritten');
    fs.writeFileSync(path.join(data, 'data-format.json'), '{"format":1}');
  });

  // ---------- updates ----------
  await step('updates: found, combined with your version, checked, all or nothing', async () => {
    const other = path.join(top, 'other');
    git(top, 'clone', '-q', `file://${upstream}`, other);
    commitIn(other, 'docs/NEWS.md', 'Something new upstream.\n', 'Upstream change');
    git(other, 'push', '-q', 'origin', 'main');
    let r = await api('POST', '/api/lab/version/fetch');
    assert(r.status === 200 && r.body.upstream.behind === 1, `update not found: ${r.status} ${JSON.stringify(r.body.upstream || r.body.error)}`);
    // A broken update is refused and changes nothing.
    commitIn(other, 'server/index.js', `${fs.readFileSync(path.join(other, 'server/index.js'), 'utf8')}\n)broken(\n`, 'Broken upstream');
    git(other, 'push', '-q', 'origin', 'main');
    await api('POST', '/api/lab/version/fetch');
    const [m0, s0] = [sha('main'), sha('my-qubic')];
    r = await api('POST', '/api/lab/version/update');
    assert(r.status === 409 && sha('main') === m0 && sha('my-qubic') === s0, `a broken update went in: ${r.status} ${r.body.error}`);
    assert(git(dir, 'symbolic-ref', '-q', '--short', 'HEAD').trim() === 'main', 'a refused update left the folder off its branch');
    git(other, 'revert', '--no-edit', 'HEAD'); git(other, 'push', '-q', 'origin', 'main');
    await api('POST', '/api/lab/version/fetch');
    const t0 = Date.now();
    r = await api('POST', '/api/lab/version/update');
    assert(r.status === 200 && r.body.updated, `update failed: ${r.status} ${r.body.error}`);
    if (r.body.switching) await settled(t0);
    assert(git(dir, 'show', 'my-qubic:docs/NEWS.md').includes('upstream') && git(dir, 'show', 'my-qubic:README.md').includes('Kept from an idea.'), 'my-qubic lacks the update or the idea');
    assert(sha('main') === git(upstream, 'rev-parse', 'main').trim(), 'stock did not move to the update');
    assert((await version()).upstream.behind === 0, 'still behind');
  });

  await step('an update that needs other packages installs them; one whose packages cannot be installed changes nothing', async () => {
    const other = path.join(top, 'other');
    const realLock = fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8');
    // A tiny package as a local file, so nothing is downloaded.
    const tarball = (ver) => {
      const src = path.join(top, `pkg-${ver}`, 'package');
      fs.mkdirSync(src, { recursive: true });
      fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'qubic-check-dep', version: ver, main: 'index.js' }));
      fs.writeFileSync(path.join(src, 'index.js'), `module.exports = '${ver}';\n`);
      fs.mkdirSync(path.join(other, 'vendor'), { recursive: true });
      const file = path.join(other, 'vendor', `qubic-check-dep-${ver}.tgz`);
      execFileSync('tar', ['-czf', file, '-C', path.dirname(src), 'package']);
      return file;
    };
    const needs = (ver) => {
      const f = path.join(other, 'package.json'), p = JSON.parse(fs.readFileSync(f, 'utf8'));
      p.dependencies['qubic-check-dep'] = `file:vendor/qubic-check-dep-${ver}.tgz`;
      fs.writeFileSync(f, `${JSON.stringify(p, null, 2)}\n`);
      // Its own cache: Qubic's installs must find the package file in the version, not left over in a cache.
      execFileSync('npm', ['install', '--package-lock-only', '--no-audit', '--no-fund'], { cwd: other, env: { ...env, ...npmEnv, npm_config_cache: path.join(top, 'npm-cache-upstream') }, stdio: 'pipe' });
    };
    const installed = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', 'qubic-check-dep', 'package.json'), 'utf8')).version; } catch { return null; } };
    const push = (msg) => { git(other, 'add', '-A'); git(other, 'commit', '-qm', msg); git(other, 'push', '-q', 'origin', 'main'); };

    tarball('1.0.0'); needs('1.0.0'); push('Needs a package');
    await api('POST', '/api/lab/version/fetch');
    let t0 = Date.now();
    let r = await api('POST', '/api/lab/version/update', null, 600000);
    assert(r.status === 200 && r.body.updated, `update failed: ${r.status} ${r.body.error} ${(r.body.output || '').slice(-400)}`);
    if (r.body.switching) await settled(t0, 300000);
    let v = await version();
    assert(installed() === '1.0.0', `the new package was not installed: ${installed()}`);
    assert(v.running && v.packages.length === 0 && head() === sha(v.running.label === 'mine' ? 'my-qubic' : 'main'), `not running the update with its packages: ${JSON.stringify(v.packages)}`);
    assert(git(dir, 'status', '--porcelain').trim() === '', 'installing changed tracked files');

    // The next version names a package file that is not there: npm install fails.
    const missing = tarball('1.1.0'); needs('1.1.0'); fs.unlinkSync(missing); push('Needs a package that cannot be installed');
    await api('POST', '/api/lab/version/fetch');
    const [m0, s0] = [sha('main'), sha('my-qubic')];
    t0 = Date.now();
    r = await api('POST', '/api/lab/version/update', null, 600000);
    if (r.body.switching) await settled(t0, 300000); // only if it wrongly went ahead: let it finish before failing
    assert(r.status === 409 && /packages/.test(r.body.error) && sha('main') === m0 && sha('my-qubic') === s0, `an update whose packages failed went in: ${r.status} ${JSON.stringify(r.body).slice(0, 300)} main ${m0.slice(0, 7)}→${sha('main').slice(0, 7)} mine ${s0.slice(0, 7)}→${sha('my-qubic').slice(0, 7)} lock@main: ${git(dir, 'show', 'main:package-lock.json').includes('1.1.0')}`);
    // The same version through the guard directly: it goes back, packages and all.
    t0 = Date.now();
    try { execFileSync(path.join(data, 'guard', 'qubic-guard'), ['switch', 'origin/main', 'stock'], { env: mock.env, timeout: 300000, stdio: 'pipe' }); } catch { /* reports through status.json */ }
    const done = await settled(t0, 120000);
    assert(done.st.state === 'failed' && /packages could not be installed/.test(done.st.reason), `not reported: ${JSON.stringify(done.st).slice(0, 300)}`);
    assert(head() === m0 && installed() === '1.0.0' && done.v.packages.length === 0, `not back on the previous version and its packages: ${installed()}`);
    assert(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8') === realLock && !fs.existsSync(path.join(ROOT, 'node_modules', 'qubic-check-dep')), 'the real copy was touched');
  });

  // ---------- mods ----------
  const modDir = path.join(data, 'mods', 'hello');
  const writeMod = (dirname, { api: apiV = 1, client, server } = {}) => {
    fs.mkdirSync(dirname, { recursive: true });
    fs.writeFileSync(path.join(dirname, 'mod.json'), JSON.stringify({ name: 'Hello', description: 'Says hello.', version: '1.0', api: apiV }));
    fs.writeFileSync(path.join(dirname, 'client.js'), client ?? "qubicMod('hello', (q) => { q.addButton({ label: 'Hello', onClick: () => q.toast('hi') }); q.on('state', () => { window.helloSeen = (window.helloSeen || 0) + 1; }); });\n");
    fs.writeFileSync(path.join(dirname, 'style.css'), '.modbtn[data-mod=hello] { letter-spacing: 1px; }\n');
    fs.writeFileSync(path.join(dirname, 'server.js'), server ?? "export default (q) => { q.route('get', '/ping', (req, res) => res.json({ pong: q.name })); };\n");
  };
  const mods = async () => (await api('GET', '/api/mods')).body.mods;
  const ping = async () => (await api('GET', '/api/mod/hello/ping')).body.pong;

  await step('a mod does nothing until its exact files are approved', async () => {
    writeMod(modDir);
    let m = (await mods()).find((x) => x.name === 'hello');
    assert(m && !m.approved && !m.active, 'an unapproved mod is active');
    assert(!(await ping()) && (await api('GET', '/api/mods/active')).body.length === 0, 'an unapproved mod runs');
    assert((await fetch(`${mock.url}/mods/user/hello/client.js`)).status === 404, 'an unapproved mod\'s page part is served');
    let r = await api('POST', '/api/mods/hello/approve', { hash: 'deadbeef' });
    assert(r.status === 409, 'approved with a hash that does not match');
    r = await api('POST', '/api/mods/hello/approve', { hash: m.hash });
    assert(r.status === 200 && r.body.active, `approval failed: ${r.status} ${r.body.error}`);
    assert((await ping()) === 'hello', 'the approved mod\'s route does not answer');
    fs.appendFileSync(path.join(modDir, 'client.js'), '// changed\n');
    m = (await mods()).find((x) => x.name === 'hello');
    assert(m.changed && !m.active && !(await ping()), 'a changed mod still runs');
    await api('POST', '/api/mods/hello/approve', { hash: m.hash });
    await api('POST', '/api/mods/hello/enable', { on: false });
    assert(!(await ping()), 'a turned-off mod runs');
    await api('POST', '/api/mods/hello/enable', { on: true });
    assert((await ping()) === 'hello', 'turning it back on did not work');
  });

  await step('mods load in the page through the hook API; a broken one does not stop Qubic', async () => {
    writeMod(path.join(data, 'mods', 'broken'), { client: "qubicMod('broken', () => { throw new Error('boom'); });\n", server: 'export default () => { throw new Error(\'server boom\'); };\n' });
    const b = (await mods()).find((x) => x.name === 'broken');
    await api('POST', '/api/mods/broken/approve', { hash: b.hash });
    writeMod(path.join(data, 'mods', 'old-api'), { api: 0 });
    assert((await mods()).find((x) => x.name === 'old-api').problems.length, 'a mod for another API version has no problem shown');
    assert((await api('POST', '/api/mods/old-api/approve', { hash: (await mods()).find((x) => x.name === 'old-api').hash })).status === 409, 'a mod for another API was approved');
    assert((await mods()).find((x) => x.name === 'broken').error?.includes('server boom'), 'the server error is not reported');
    await openHome(page, mock.url);
    await page.waitFor("document.querySelector('.modbtn[data-mod=hello]') && window.helloSeen > 0", 'the mod button and state event', 10000);
    assert(await page.js("qubicMods.errors.get('broken') === 'boom'"), 'the page error is not reported');
    assert(await page.js("document.querySelectorAll('#active .card').length > 0"), 'Qubic stopped working with a broken mod');
    assert(await page.js("getComputedStyle(document.querySelector('.modbtn[data-mod=hello]')).letterSpacing === '1px'"), 'the mod style is not loaded');
    takeProblems();
  });

  await step('safe mode loads no mods', async () => {
    let t0 = Date.now();
    await api('POST', '/api/lab/version/restart', { safe: true });
    await settled(t0);
    assert(!(await ping()) && (await api('GET', '/api/mods/active')).body.length === 0, 'mods run in safe mode');
    await openHome(page, mock.url);
    await sleep(800);
    assert(await page.js("!document.querySelector('.modbtn')"), 'the mod button is there in safe mode');
    t0 = Date.now();
    await api('POST', '/api/lab/version/restart', { safe: false });
    await settled(t0);
    assert((await ping()) === 'hello', 'mods did not come back');
    takeProblems();
  });

  await step('a link to a folder outside is not a mod and is never removed; ideas that only add a mod can be installed', async () => {
    fs.symlinkSync(path.join(top, 'other'), path.join(data, 'mods', 'outside'));
    assert(!(await mods()).some((x) => x.name === 'outside'), 'a link to a folder outside is listed as a mod');
    assert((await api('DELETE', '/api/mods/outside')).status !== 200 && fs.existsSync(path.join(top, 'other')), 'removed a folder outside the mods folder');
    fs.unlinkSync(path.join(data, 'mods', 'outside'));
    assert((await api('DELETE', '/api/mods/broken')).status === 200 && !fs.existsSync(path.join(data, 'mods', 'broken')), 'remove failed');
    fs.rmSync(path.join(data, 'mods', 'old-api'), { recursive: true });
    const idea = await newIdea('A mod that greets.');
    writeMod(path.join(idea.dir, 'mods', 'greeter'));
    fs.writeFileSync(path.join(idea.dir, 'mods', 'greeter', 'client.js'), "qubicMod('greeter', () => {});\n");
    git(idea.dir, 'add', '-A'); git(idea.dir, 'commit', '-qm', 'Greeter mod');
    const b = (await api('GET', '/api/lab')).body.builds.find((x) => x.slug === idea.slug);
    assert(b.onlyMods.join() === 'greeter', `not seen as mod-only: ${JSON.stringify(b.onlyMods)}`);
    assert((await api('POST', `/api/lab/builds/${idea.slug}/install-mod`, { name: 'greeter' })).status === 200, 'install failed');
    const g = (await mods()).find((x) => x.name === 'greeter' && x.source === 'user');
    assert(g && !g.approved, 'an installed mod is approved without asking');
    await api('DELETE', `/api/lab/builds/${idea.slug}`, { discard: 0 });
  });

  // ---------- sharing ----------
  await step('secret scan and pull request addresses', async () => {
    const diff = '+++ b/x.js\n@@ -1,0 +1,3 @@\n+const t = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";\n+const p = "/Users/someone/work";\n+ok\n+++ b/.env\n';
    const f = scanDiff(diff);
    assert(f.some((x) => x.kind === 'GitHub token' && x.line === 1) && f.some((x) => /home folder/.test(x.kind) && x.line === 2) && f.some((x) => x.file === '.env'), `scan missed: ${JSON.stringify(f)}`);
    assert(!f.some((x) => x.text.includes('ghp_abcdefghijkl')), 'the scan repeats the secret');
    assert(prUrl('https://github.com/up/qubic.git', 'https://github.com/me/qubic.git', 'main', 'lab/x', 'T') === 'https://github.com/up/qubic/compare/main...me%3Alab%2Fx?expand=1&title=T', 'fork PR address');
    assert(prUrl('git@github.com:up/qubic.git', 'git@github.com:up/qubic.git', 'main', 'b') === 'https://github.com/up/qubic/compare/main...b?expand=1', 'same-repo PR address');
  });

  await step('push happens only when asked, after review and the scan, never forced', async () => {
    commitIn(good.dir, 'docs/token.md', 'token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789"\n', 'Oops');
    const info = (await api('GET', `/api/lab/share/${good.slug}`)).body;
    assert(info.commits === 2 && info.findings.length === 1 && info.description.body.includes('A note'), `share info: ${JSON.stringify({ c: info.commits, f: info.findings, e: info.error })}`);
    assert(git(fork, 'branch').trim() === '', 'something reached the fork before Push');
    let r = await api('POST', '/api/lab/share/remote', { url: `file://${fork}` });
    assert(r.status === 200 && r.body.name === 'fork', `fork not added: ${r.body.error}`);
    r = await api('POST', '/api/lab/share/access', { remote: 'fork' });
    assert(r.body.canPush === true, `access check: ${JSON.stringify(r.body)}`);
    git(dir, 'remote', 'add', 'nowhere', `file://${top}/missing.git`);
    assert((await api('POST', '/api/lab/share/access', { remote: 'nowhere' })).body.canPush === false, 'a missing remote looks pushable');
    const push = (extra) => api('POST', '/api/lab/share/push', { ref: good.slug, remote: 'fork', branch: 'lab/note', ...extra });
    assert((await push({})).status === 400, 'pushed without review');
    r = await push({ reviewed: true });
    assert(r.status === 409 && r.body.findings?.length === 1, `pushed past the scan: ${r.status}`);
    assert(git(fork, 'branch').trim() === '', 'something reached the fork before it was allowed');
    r = await push({ reviewed: true, secretsOk: true });
    assert(r.status === 200 && r.body.pushed && git(fork, 'rev-parse', 'lab/note').trim() === sha(`mine/${good.slug}`), `push failed: ${r.status} ${r.body.error}`);
    // Never forced: a branch there with other history is not overwritten.
    git(good.dir, 'reset', '-q', '--hard', 'HEAD~1'); commitIn(good.dir, 'docs/other.md', 'x\n', 'Different');
    r = await push({ reviewed: true });
    assert(r.status === 502 && git(fork, 'log', '-1', '--format=%s', 'lab/note').trim() === 'Oops', `a push overwrote history: ${r.status}`);
    assert((await push({ reviewed: true, branch: '../x' })).status === 400, 'a bad branch name was accepted');
  });

  await step('a recipe holds the idea, the changes and screenshots, and starts a new idea elsewhere', async () => {
    const r = await api('POST', `/api/lab/builds/${good.slug}/recipe`);
    assert(r.status === 200, `recipe failed: ${r.body.error}`);
    const md = fs.readFileSync(path.join(r.body.dir, 'recipe.md'), 'utf8');
    for (const f of ['recipe.md', 'changes.patch', 'home.png', 'chat.png']) assert(r.body.files.includes(f), `recipe lacks ${f}: ${r.body.files} ${md.match(/No screenshots.*/)?.[0] || ''}`);
    assert(md.includes('Add a note to the readme.') && md.includes('![home.png](home.png)'), 'recipe.md lacks the idea or screenshots');
    const im = await api('POST', '/api/lab/recipes/import', { path: r.body.dir });
    assert(im.status === 200 && im.body.slug, `import failed: ${im.body.error}`);
    const b = (await api('GET', '/api/lab')).body.builds.find((x) => x.slug === im.body.slug);
    assert(b.name.startsWith('Recipe:') && /recipe/.test(b.goal) && fs.existsSync(b.goal.match(/It is in (\S+)/)[1]), `imported idea: ${b.name} ${b.goal}`);
    assert((await api('POST', '/api/lab/recipes/import', { path: '/etc/passwd' })).status === 400, 'a non-recipe file was imported');
    // A single recipe file next to other files brings only itself.
    fs.writeFileSync(path.join(top, 'loose-recipe.md'), '# Qubic recipe: Loose\n\nJust this.\n');
    fs.writeFileSync(path.join(top, 'private-notes.md'), 'not part of it\n');
    const one = await api('POST', '/api/lab/recipes/import', { path: path.join(top, 'loose-recipe.md') });
    const oneDir = (await api('GET', '/api/lab')).body.builds.find((x) => x.slug === one.body.slug).goal.match(/It is in (\S+)/)[1];
    assert(fs.readdirSync(oneDir).join() === 'loose-recipe.md', `a single recipe file brought others: ${fs.readdirSync(oneDir)}`);
    await api('DELETE', `/api/lab/builds/${one.body.slug}`);
    await api('DELETE', `/api/lab/builds/${im.body.slug}`);
  });

  // ---------- the dialog ----------
  const before = fail.count();
  for (const [w, h] of sizes) {
    const size = `${w}x${h}`, problems = [];
    try {
      await page.resize(w, h);
      await openHome(page, mock.url);
      await page.js("document.getElementById('labBtn').click()");
      await page.waitFor("document.querySelector('#stVersion .st-actions') && document.querySelector('#lab .st-mod')", 'Your Qubic and Mods');
      await sleep(300);
      const see = async (sel) => {
        await page.js(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: 'center' })`);
        problems.push(...await page.js(`(${inspect})(${JSON.stringify([sel])}, { vertical: true })`));
      };
      for (const sel of ['#stVersion .st-actions', '#lab .st-mod .st-actions']) await see(sel);
      await page.js("[...document.querySelectorAll('#lab .st-idea button')].find((b) => b.textContent === 'Share…').click()");
      await page.waitFor("document.querySelector('#lab .st-share')", 'the share panel');
      await sleep(300);
      for (const sel of ['#lab .st-share .st-check', '#lab .st-share textarea', '#lab .st-share .solid']) await see(sel);
      // each checkbox sits at the start of its own label's line, beside the text (not stretched onto a line of its own)
      const boxes = await page.js(`JSON.stringify([...document.querySelectorAll('#lab .st-share .st-check')].map((l) => { const c = l.querySelector('input').getBoundingClientRect(), r = l.getBoundingClientRect(); return { w: Math.round(c.width), h: Math.round(r.height), left: Math.round(c.left - r.left), mid: Math.round(Math.abs((c.top + c.height / 2) - (r.top + r.height / 2))) }; }))`).then(JSON.parse);
      for (const b of boxes) if (b.w > 24 || b.h > 34 || b.left > 12 || b.mid > 4) problems.push(`a Share checkbox is out of place: ${JSON.stringify(b)}`);
      await page.screenshot(path.join(out, `${size}-lab-share.png`));
    } catch (e) { problems.push(e.message.split('\n')[0]); }
    problems.push(...takeProblems().filter((p) => !/boom|mod "broken"/.test(p)));
    await page.js("document.getElementById('lab').close()").catch(() => {});
    for (const p of problems) fail(`${size} lab keep/share`, p);
  }
  if (fail.count() === before) ok(`Your Qubic, Mods and Share at ${sizes.length} sizes`);

  await step('the Push button in the dialog needs review first and links to the pull request page', async () => {
    await page.resize(1366, 768);
    await openHome(page, mock.url);
    await page.js("document.getElementById('labBtn').click()");
    await page.waitFor("[...document.querySelectorAll('#lab .st-idea button')].some((b) => b.textContent === 'Share…')", 'Share');
    await page.js("[...document.querySelectorAll('#lab .st-idea button')].find((b) => b.textContent === 'Share…').click()");
    await page.waitFor("document.querySelector('#lab .st-share')", 'the share panel');
    await page.js("document.querySelector('#lab .st-share .solid').click()");
    await page.waitFor("/Read the changes/.test(document.querySelector('#lab .st-share .err').textContent)", 'the review warning');
    // GitHub-looking addresses, so the pull request link can be made; git sends the push to the local fork.
    git(dir, 'remote', 'set-url', 'origin', 'https://github.com/example/qubic.git');
    git(dir, 'remote', 'add', 'ghfork', 'https://github.com/me/qubic.git');
    git(dir, 'config', `url.file://${fork}.pushInsteadOf`, 'https://github.com/me/qubic.git');
    await page.js("document.getElementById('lab').close()");
    await page.js("document.getElementById('labBtn').click()");
    await page.waitFor("[...document.querySelectorAll('#lab .st-idea button')].some((b) => b.textContent === 'Share…')", 'Share');
    await page.js("[...document.querySelectorAll('#lab .st-idea button')].find((b) => b.textContent === 'Share…').click()");
    await page.waitFor("document.getElementById('stRemote')", 'the share panel again');
    await page.js(`(() => { const s = document.getElementById('stRemote'); s.value = 'ghfork'; s.dispatchEvent(new Event('change')); })()`);
    await page.js("[...document.querySelectorAll('#lab .st-share .st-field input')].pop().value = 'lab/from-dialog'; [...document.querySelectorAll('#lab .st-share .st-field input')].pop().dispatchEvent(new Event('input'))");
    await page.js("document.querySelector('#lab .st-share .st-check input').click()");
    await page.js("document.querySelector('#lab .st-share .solid').click()");
    await page.waitFor("document.getElementById('stPr')", 'the pull request link', 30000);
    const href = await page.js("document.getElementById('stPr').href");
    assert(href.startsWith('https://github.com/example/qubic/compare/main...me%3Alab%2Ffrom-dialog'), `link: ${href}`);
    assert(git(fork, 'rev-parse', 'lab/from-dialog').trim() === sha(`mine/${good.slug}`), 'the dialog push did not arrive');
    await page.js("document.getElementById('lab').close()");
    takeProblems();
  });

  await step('nothing is left running', async () => {
    assert((await api('DELETE', `/api/lab/builds/${good.slug}`)).status === 200, 'the idea could not be deleted');
    assert(!git(dir, 'worktree', 'list').includes('build/'), 'idea worktrees left');
  });
}
