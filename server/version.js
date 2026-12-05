// Your Qubic: keep ideas into your own version (the branch my-qubic), switch between it and stock (the
// branch you installed, usually main), take updates, and always be able to go back.
//
// Switching is done by a small guard script that lives in ~/.qubic/guard, outside Qubic's code, so a
// broken version cannot remove the way back. It stops the server, checks out the version, starts it,
// and if it does not answer within 30 seconds it returns to the previous version and its data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { outdated } from '../bin/qubic-deps.mjs';

const run = promisify(execFile);
const GUARD_VERSION = 3;
export const MY_BRANCH = 'my-qubic';

// Shell-quote for the guard's settings file.
const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

const GUARD = `#!/bin/bash
# qubic-guard v${GUARD_VERSION}. Written by Qubic; lives outside Qubic's code on purpose.
#   qubic-guard switch <commit> <label>   run another version; go back if it does not start
#   qubic-guard restart [safe]            restart the same version (safe = without mods)
#   qubic-guard restore <backup folder>   put back the data saved before a switch
#   qubic-rescue                          back to stock without mods, whatever state Qubic is in
set -u
G="$(cd "$(dirname "$0")" && pwd)"
. "$G/guard.env"
STATUS="$G/status.json"
LOG="$DATA/server.log"

say() { "$NODE" -e 'const [f, ...kv] = process.argv.slice(1); const o = { at: Date.now() };
  for (let i = 0; i < kv.length; i += 2) o[kv[i]] = kv[i + 1];
  require("fs").writeFileSync(f + ".tmp", JSON.stringify(o)); require("fs").renameSync(f + ".tmp", f);' "$@"; }
pid_ok() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
stop_server() {
  local p; p="$(cat "$DATA/server.pid" 2>/dev/null)"
  # A server started by an older Qubic wrote no pid file: ask who listens on the port.
  pid_ok "$p" || p="$(PATH=/usr/sbin:/usr/bin:/sbin:/bin; lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | head -n 1)"
  pid_ok "$p" || p="$(PATH=/usr/sbin:/usr/bin:/sbin:/bin; ss -ltnpH "sport = :$PORT" 2>/dev/null | grep -o 'pid=[0-9]*' | head -n 1 | cut -d= -f2)"
  if pid_ok "$p" && /bin/ps -o command= -p "$p" 2>/dev/null | grep -q 'server/index.js'; then
    kill "$p"; for _ in $(seq 1 50); do pid_ok "$p" || break; sleep 0.1; done
    pid_ok "$p" && kill -9 "$p"
  fi
  for _ in $(seq 1 30); do curl -fs "http://127.0.0.1:$PORT/api/state" >/dev/null 2>&1 || return 0; sleep 0.2; done
}
start_server() { # 0 when it answers within 30 seconds
  cd "$ROOT" || return 1
  QUBIC_PORT="$PORT" QUBIC_HOME="$DATA" QUBIC_SAFE="\${1:-}" nohup "$NODE" server/index.js </dev/null >>"$LOG" 2>&1 &
  local p=$!
  for _ in $(seq 1 150); do
    pid_ok "$p" || return 1
    curl -fs "http://127.0.0.1:$PORT/api/state" >/dev/null 2>&1 && curl -fs "http://127.0.0.1:$PORT/" >/dev/null 2>&1 && return 0
    sleep 0.2
  done
  kill "$p" 2>/dev/null; return 1
}
backup() {
  B="$G/backups/$(date +%Y%m%d-%H%M%S)-$$"; mkdir -p "$B/lab"
  cp -p "$DATA"/*.json "$B/" 2>/dev/null; cp -p "$DATA"/lab/*.json "$B/lab/" 2>/dev/null
  ls -1dt "$G"/backups/*/ 2>/dev/null | tail -n +11 | while read -r old; do rm -rf "$old"; done
}
restore_data() { # backups from before Lab was renamed keep its files under studio/
  cp -p "$1"/*.json "$DATA/" 2>/dev/null; mkdir -p "$DATA/lab"
  cp -p "$1"/studio/*.json "$DATA/lab/" 2>/dev/null; cp -p "$1"/lab/*.json "$DATA/lab/" 2>/dev/null; return 0; }
tail_log() { tail -n 25 "$LOG" 2>/dev/null; }
# Install the packages the checked-out version asks for, when they differ from node_modules (offline check).
deps() { [ -f "$G/deps.mjs" ] || return 0; "$NODE" "$G/deps.mjs" "$ROOT" --install >>"$LOG" 2>&1; }

mkdir "$G/lock" 2>/dev/null || { say "$G/busy.json" state busy; exit 1; }
trap 'rmdir "$G/lock" 2>/dev/null' EXIT
cmd="\${1:-}"; cd "$ROOT" || exit 1

case "$cmd" in
  switch)
    target="$(git rev-parse --verify -q "$2^{commit}")" || { say "$STATUS" state failed reason "Unknown version $2."; exit 1; }
    label="$3"; prev="$(git rev-parse HEAD)"; prevref="$(git symbolic-ref -q --short HEAD || echo "$prev")"; prevlabel="$(cat "$G/label" 2>/dev/null || echo unknown)"
    if [ -n "$(git status --porcelain)" ]; then say "$STATUS" state failed reason "Qubic's folder has uncommitted changes, so it was not switched." label "$prevlabel" commit "$prev"; exit 1; fi
    # Commits made by hand while a version ran would be on no branch, and lost from sight by switching.
    if [ "$prevref" = "$prev" ] && [ -z "$(git for-each-ref --contains "$prev" --format=x refs/heads)" ]; then
      say "$STATUS" state failed reason "Qubic's folder has commits that are on no branch. Put them on one first (git branch <name>), so they are not lost." label "$prevlabel" commit "$prev"; exit 1
    fi
    say "$STATUS" state switching label "$label" commit "$target" prev "$prev" prevLabel "$prevlabel"
    backup; stop_server
    # Stock is checked out as its branch, so the folder is left as it was before any switch.
    if [ "$label" = stock ] && [ "$(git rev-parse "$STOCK")" = "$target" ]; then co="$STOCK"; else co="--detach $target"; fi
    why=""
    if ! git checkout -q $co; then why="It could not be checked out."
    elif ! deps; then why="Its packages could not be installed (npm install needs the internet).
$(tail_log)"
    elif ! start_server; then why="$(tail_log)"; fi
    if [ -z "$why" ]; then
      echo "$label" > "$G/label"
      say "$STATUS" state ok label "$label" commit "$target" prev "$prev" prevLabel "$prevlabel" backup "$B"
    else
      stop_server
      git checkout -q -f "$prevref" 2>/dev/null || git checkout -q -f --detach "$prev"; deps; restore_data "$B"; start_server
      say "$STATUS" state failed label "$prevlabel" commit "$prev" tried "$label" triedCommit "$target" backup "$B" reason "The new version did not start, so Qubic went back to the previous one.
$why"
    fi ;;
  restart)
    deps; stop_server
    if start_server "\${2:-}"; then say "$STATUS" state ok label "$(cat "$G/label" 2>/dev/null || echo unknown)" commit "$(git rev-parse HEAD)" safe "\${2:-}"
    else say "$STATUS" state failed reason "Qubic did not start again.
$(tail_log)"; fi ;;
  restore)
    [ -d "$2" ] || { say "$STATUS" state failed reason "No backup at $2."; exit 1; }
    stop_server; backup; restore_data "$2"; start_server
    say "$STATUS" state ok label "$(cat "$G/label" 2>/dev/null || echo unknown)" commit "$(git rev-parse HEAD)" restored "$2" backup "$B" ;;
  rescue)
    stop_server; backup
    [ -n "$(git status --porcelain)" ] && git -c user.name=Qubic -c user.email=qubic@localhost stash push -q -u -m "qubic-rescue $(date)"
    git checkout -q -f "$STOCK" && echo stock > "$G/label"
    deps || echo "Packages could not be installed; starting with the ones there. See $LOG"
    if start_server safe; then say "$STATUS" state ok label stock commit "$(git rev-parse HEAD)" safe safe rescued yes backup "$B"
      echo "Qubic is back on stock, without mods: http://127.0.0.1:$PORT"
    else say "$STATUS" state failed reason "Rescue could not start Qubic.
$(tail_log)"; echo "Qubic did not start. See $LOG"; exit 1; fi ;;
  *) echo "usage: qubic-guard switch <commit> <label> | restart [safe] | restore <folder> | rescue" >&2; exit 2 ;;
esac
`;

const git = (cwd, ...args) => run('git', ['-C', cwd, ...args], { timeout: 120000, maxBuffer: 16 << 20 }).then((r) => r.stdout);
const ok = (p) => p.then(() => true, () => false);

export function mountVersion(app, d) {
  const G = path.join(d.HOME, 'guard');
  const STATE = path.join(d.HOME, 'lab', 'version.json');
  let vstate = {};
  try { vstate = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { /* first run */ }
  const saveState = () => fs.writeFileSync(STATE, JSON.stringify(vstate, null, 2));
  let busy = null; // what is running right now: 'keep', 'update', ...

  // The guard: (re)written when missing or older. Never in a second copy.
  function installGuard() {
    if (d.ISOLATED) return;
    fs.mkdirSync(G, { recursive: true });
    const f = path.join(G, 'qubic-guard');
    let have = 0;
    try { have = Number(fs.readFileSync(f, 'utf8').match(/qubic-guard v(\d+)/)?.[1] || 0); } catch { /* none */ }
    if (have < GUARD_VERSION) fs.writeFileSync(f, GUARD, { mode: 0o755 });
    // The guard checks packages with this copy, so it works whatever version is checked out.
    try { fs.copyFileSync(path.join(d.ROOT, 'bin', 'qubic-deps.mjs'), path.join(G, 'deps.mjs')); } catch { /* older checkout */ }
    fs.writeFileSync(path.join(G, 'qubic-rescue'), `#!/bin/bash\n# Back to stock Qubic, without mods. Use this when Qubic will not open.\nexec "$(dirname "$0")/qubic-guard" rescue\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(G, 'guard.env'), [
      `ROOT=${q(d.ROOT)}`, `PORT=${q(d.PORT)}`, `DATA=${q(d.HOME)}`, `NODE=${q(process.execPath)}`, `STOCK=${q(stockBranch())}`,
    ].join('\n') + '\n');
  }

  function stockBranch() { return vstate.stock || 'main'; }
  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const sha = (ref) => git(d.ROOT, 'rev-parse', '--verify', '-q', `${ref}^{commit}`).then((s) => s.trim(), () => null);

  async function ready() {
    const a = await d.availability();
    if (!a.available) throw Object.assign(new Error(a.why), { code: 409 });
    if (!vstate.stock) { // the branch Qubic was installed on is "stock"
      const cur = (await git(d.ROOT, 'symbolic-ref', '-q', '--short', 'HEAD').catch(() => '')).trim();
      vstate.stock = cur && cur !== MY_BRANCH && !cur.startsWith('mine/') ? cur : 'main';
      saveState();
      installGuard();
    }
  }

  async function info() {
    const status = readJson(path.join(G, 'status.json'));
    const head = (await git(d.ROOT, 'rev-parse', 'HEAD')).trim();
    const stock = await sha(stockBranch());
    const mine = await sha(MY_BRANCH);
    const label = head === mine ? 'mine' : head === stock ? 'stock' : (fs.existsSync(path.join(G, 'label')) ? fs.readFileSync(path.join(G, 'label'), 'utf8').trim() : 'other');
    const upstream = (await git(d.ROOT, 'rev-parse', '--abbrev-ref', `${stockBranch()}@{upstream}`).catch(() => '')).trim() || null;
    let behind = null;
    if (upstream) behind = Number((await git(d.ROOT, 'rev-list', '--count', `${stockBranch()}..${upstream}`).catch(() => '0')).trim());
    const backups = (() => { try { return fs.readdirSync(path.join(G, 'backups')).sort().reverse().slice(0, 5); } catch { return []; } })();
    return {
      running: { commit: head.slice(0, 7), label, safe: !!d.SAFE },
      stock: { branch: stockBranch(), commit: stock?.slice(0, 7) || null },
      mine: mine ? { branch: MY_BRANCH, commit: mine.slice(0, 7), ahead: Number((await git(d.ROOT, 'rev-list', '--count', `${stockBranch()}..${MY_BRANCH}`)).trim()) } : null,
      upstream: upstream ? { ref: upstream, behind, fetchedAt: vstate.fetchedAt || null } : null,
      guard: status, busy, backups, rescue: path.join(G, 'qubic-rescue'),
      data: d.dataFormat(),
      packages: outdated(d.ROOT),
    };
  }

  // Merge `ref` into `onto` in a scratch worktree, run the quick check there, and only then move the branch.
  async function mergeChecked(onto, ref, message) {
    const dir = path.join(d.HOME, 'lab', 'run', '_merge');
    await git(d.ROOT, 'worktree', 'remove', '--force', dir).catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
    await git(d.ROOT, 'worktree', 'prune');
    const start = (await sha(onto)) || (await sha(stockBranch()));
    await git(d.ROOT, 'worktree', 'add', '-q', '--detach', dir, start);
    try {
      try {
        await run('git', ['-C', dir, '-c', 'user.name=Qubic Lab', '-c', 'user.email=lab@localhost', 'merge', '--no-ff', '-q', '-m', message, ref], { timeout: 60000 });
      } catch {
        const files = (await git(dir, 'diff', '--name-only', '--diff-filter=U').catch(() => '')).split('\n').filter(Boolean);
        await git(dir, 'merge', '--abort').catch(() => {});
        throw Object.assign(new Error(`These files changed in both, so they could not be combined: ${files.join(', ') || 'unknown'}. Ask the idea's chat to bring in your version and resolve them.`), { code: 409, conflicts: files });
      }
      const env = { PATH: process.env.PATH, HOME: os.homedir(), LANG: process.env.LANG || 'en_US.UTF-8', ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) };
      fs.symlinkSync(path.join(d.ROOT, 'node_modules'), path.join(dir, 'node_modules'));
      if (outdated(dir).length) {
        // The combined version asks for other packages: check it with those, on a copy, not on the running ones.
        fs.unlinkSync(path.join(dir, 'node_modules'));
        await fs.promises.cp(path.join(d.ROOT, 'node_modules'), path.join(dir, 'node_modules'), { recursive: true, verbatimSymlinks: true });
        const inst = await run(process.execPath, [path.join(d.ROOT, 'bin', 'qubic-deps.mjs'), dir, '--install'], { cwd: dir, env: { ...process.env, ...env }, timeout: 600000, maxBuffer: 8 << 20 }).then(
          () => null, (e) => `${e.stdout || ''}${e.stderr || ''}` || e.message);
        if (inst) throw Object.assign(new Error('The new version needs packages that could not be installed (npm install needs the internet), so nothing was changed.'), { code: 409, output: inst.slice(-6000) });
      }
      const check = await run(process.execPath, ['tools/check.mjs', '--quick'], { cwd: dir, env, timeout: 180000, maxBuffer: 8 << 20 }).then(
        (r) => ({ ok: true, output: r.stdout }), (e) => ({ ok: false, output: `${e.stdout || ''}${e.stderr || ''}` || e.message }));
      if (!check.ok) throw Object.assign(new Error('The combined version failed the quick check, so nothing was changed.'), { code: 409, output: check.output.slice(-6000) });
      const result = (await git(dir, 'rev-parse', 'HEAD')).trim();
      // A checked-out branch cannot be moved: let go of it first (the files stay as they are).
      const cur = (await git(d.ROOT, 'symbolic-ref', '-q', '--short', 'HEAD').catch(() => '')).trim();
      if (cur === onto) await git(d.ROOT, 'checkout', '-q', '--detach');
      await git(d.ROOT, 'branch', '-f', onto, result);
      return result;
    } finally {
      await git(d.ROOT, 'worktree', 'remove', '--force', dir).catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // A version can be switched only when the guard is free and Qubic's folder has nothing uncommitted.
  async function switchTo(commit, label) {
    if (fs.existsSync(path.join(G, 'lock'))) throw Object.assign(new Error('A switch is already in progress.'), { code: 409 });
    if ((await git(d.ROOT, 'status', '--porcelain')).trim()) throw Object.assign(new Error('Qubic\'s folder has uncommitted changes. Commit or remove them first, so nothing is lost.'), { code: 409 });
    const onBranch = await ok(git(d.ROOT, 'symbolic-ref', '-q', 'HEAD'));
    if (!onBranch && !(await git(d.ROOT, 'for-each-ref', '--contains', 'HEAD', '--format=x', 'refs/heads')).trim()) {
      throw Object.assign(new Error('Qubic\'s folder has commits that are on no branch. Put them on one first (git branch <name>), so they are not lost.'), { code: 409 });
    }
    installGuard();
    const env = { ...process.env };
    delete env.QUBIC_SAFE;
    spawn('bash', [path.join(G, 'qubic-guard'), 'switch', commit, label], { env, cwd: os.homedir(), detached: true, stdio: 'ignore' }).unref();
  }

  const handle = (fn) => async (req, res) => {
    try { await ready(); res.json(await fn(req)); }
    catch (e) { res.status(e.code && e.code >= 400 ? e.code : 500).json({ error: String(e.stderr || e.message || e), output: e.output, conflicts: e.conflicts }); }
  };
  const exclusive = async (what, fn) => {
    if (busy) throw Object.assign(new Error(`Busy: ${busy}. Try again when it is done.`), { code: 409 });
    busy = what;
    try { return await fn(); } finally { busy = null; }
  };

  app.get('/api/lab/version', handle(() => info()));

  // Keep an idea: combine its branch into your version, checked first.
  app.post('/api/lab/builds/:slug/keep', handle((req) => exclusive('keeping an idea', async () => {
    const b = d.getBuild(req.params.slug);
    if (!b) throw Object.assign(new Error('No such idea.'), { code: 404 });
    if (fs.existsSync(b.dir) && (await git(b.dir, 'status', '--porcelain')).trim()) {
      throw Object.assign(new Error('This idea has uncommitted changes. Ask its chat to commit them first.'), { code: 409 });
    }
    if (Number((await git(d.ROOT, 'rev-list', '--count', `${b.base}..${b.branch}`)).trim()) === 0) {
      throw Object.assign(new Error('Nothing to keep yet: this idea has no commits.'), { code: 409 });
    }
    const commit = await mergeChecked(MY_BRANCH, b.branch, `Keep: ${b.name}`);
    b.keptAt = Date.now(); d.saveBuilds();
    const mods = (await git(d.ROOT, 'diff', '--name-only', `${b.base}...${b.branch}`)).split('\n').filter(Boolean);
    const onlyMods = mods.length > 0 && mods.every((f) => f.startsWith('mods/'));
    return { kept: true, commit: commit.slice(0, 7), mods: onlyMods ? [...new Set(mods.map((f) => f.split('/')[1]))] : [] };
  })));

  app.post('/api/lab/version/switch', handle(async (req) => {
    const to = req.body?.to;
    let ref, label;
    if (to === 'stock') { ref = stockBranch(); label = 'stock'; }
    else if (to === 'mine') { ref = MY_BRANCH; label = 'mine'; }
    else throw Object.assign(new Error('Switch to what?'), { code: 400 });
    const commit = await sha(ref);
    if (!commit) throw Object.assign(new Error(to === 'mine' ? 'You have no version of your own yet. Keep an idea first.' : `No ${ref} branch.`), { code: 409 });
    await exclusive('switching', () => switchTo(commit, label));
    return { switching: true, to: label, commit: commit.slice(0, 7) };
  }));

  app.post('/api/lab/version/restart', handle(async (req) => {
    if (fs.existsSync(path.join(G, 'lock'))) throw Object.assign(new Error('A switch is already in progress.'), { code: 409 });
    installGuard();
    spawn('bash', [path.join(G, 'qubic-guard'), 'restart', req.body?.safe ? 'safe' : ''], { env: { ...process.env }, cwd: os.homedir(), detached: true, stdio: 'ignore' }).unref();
    return { restarting: true };
  }));

  app.post('/api/lab/version/restore', handle(async (req) => {
    const name = String(req.body?.backup || '');
    if (!/^[\w-]+$/.test(name) || !fs.existsSync(path.join(G, 'backups', name))) throw Object.assign(new Error('No such backup.'), { code: 404 });
    if (fs.existsSync(path.join(G, 'lock'))) throw Object.assign(new Error('A switch is already in progress.'), { code: 409 });
    installGuard();
    spawn('bash', [path.join(G, 'qubic-guard'), 'restore', path.join(G, 'backups', name)], { env: { ...process.env }, cwd: os.homedir(), detached: true, stdio: 'ignore' }).unref();
    return { restoring: true };
  }));

  // Look for updates from where Qubic was installed from (a network call, only when you click).
  app.post('/api/lab/version/fetch', handle(() => exclusive('looking for updates', async () => {
    const up = (await git(d.ROOT, 'rev-parse', '--abbrev-ref', `${stockBranch()}@{upstream}`).catch(() => '')).trim();
    if (!up) throw Object.assign(new Error(`The ${stockBranch()} branch does not follow a remote branch, so there is nowhere to get updates from.`), { code: 409 });
    const remote = up.split('/')[0];
    await git(d.ROOT, 'fetch', '-q', remote);
    vstate.fetchedAt = Date.now(); saveState();
    return info();
  })));

  // Take the update: move stock forward, bring it into your version (checked), then run what you ran.
  app.post('/api/lab/version/update', handle(() => exclusive('updating', async () => {
    const stock = stockBranch();
    const up = (await git(d.ROOT, 'rev-parse', '--abbrev-ref', `${stock}@{upstream}`).catch(() => '')).trim();
    if (!up) throw Object.assign(new Error('Nowhere to get updates from.'), { code: 409 });
    if (Number((await git(d.ROOT, 'rev-list', '--count', `${stock}..${up}`)).trim()) === 0) return { updated: false, why: 'Already up to date.' };
    if (!(await ok(git(d.ROOT, 'merge-base', '--is-ancestor', stock, up)))) {
      throw Object.assign(new Error(`Your ${stock} branch has commits of its own, so it cannot simply move forward. Keep your changes on ${MY_BRANCH} instead.`), { code: 409 });
    }
    if ((await git(d.ROOT, 'status', '--porcelain')).trim()) throw Object.assign(new Error('Qubic\'s folder has uncommitted changes. Commit or remove them first.'), { code: 409 });
    const before = await info();
    await git(d.ROOT, 'checkout', '-q', '--detach'); // the running copy stays as it is
    const oldStock = await sha(stock);
    await git(d.ROOT, 'branch', '-f', stock, up);
    let mineResult = null;
    if (await sha(MY_BRANCH)) {
      try { mineResult = await mergeChecked(MY_BRANCH, stock, `Update from ${up}`); }
      catch (e) {
        await git(d.ROOT, 'branch', '-f', stock, oldStock); // all or nothing
        if (before.running.label === 'stock') await git(d.ROOT, 'checkout', '-q', stock).catch(() => {}); // same commit: back on the branch
        throw e;
      }
    }
    const label = before.running.label;
    const target = label === 'mine' ? MY_BRANCH : label === 'stock' ? stock : null;
    if (target) await switchTo(await sha(target), label);
    return { updated: true, stock: (await sha(stock)).slice(0, 7), mine: mineResult?.slice(0, 7) || null, switching: !!target };
  })));

  installGuard();
  return { info, MY_BRANCH, stockBranch };
}
