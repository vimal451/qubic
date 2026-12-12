// Windows (WSL 2) checks. bin/qubic.sh runs as if inside WSL (QUBIC_WSL=1), with Windows' own
// programs faked: powershell.exe writes down what it was asked to run, wslpath turns a Linux path
// into a Windows one. Covered: the setup checks (Claude Code or Node.js found only on the Windows
// side, WSL 1), opening Qubic in the Windows browser, the Start-menu shortcut (made once, only by
// the everyday copy), --hold keeping WSL awake while Qubic runs, and the page's hint for projects
// on the Windows drive.
// Run alone (node tools/check-wsl.mjs) or from check.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT, startMock } from './mock.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LAUNCHER = path.join(ROOT, 'bin/qubic.sh');

// Run the launcher; resolves with its exit code and output. `proc` lets a caller watch it run.
function launcher(args, env, { timeout = 20000, onStart } = {}) {
  return new Promise((resolve) => {
    const p = spawn('bash', [LAUNCHER, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const t = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
    onStart?.(p);
  });
}

// Something answering like a running Qubic, so the launcher goes straight to opening the window.
function fakeQubic() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => { res.writeHead(req.url === '/api/state' ? 200 : 404, { 'content-type': 'application/json' }); res.end('{}'); });
    s.listen(0, '127.0.0.1', () => resolve({ port: s.address().port, close: () => new Promise((r) => { s.closeAllConnections?.(); s.close(r); }) }));
  });
}

export async function checkWsl({ step, assert, page, openHome }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qwsl-'));
  const mnt = path.join(dir, 'mnt') + '/';
  const stub = path.join(dir, 'stub');
  const pslog = path.join(dir, 'powershell.log');
  fs.mkdirSync(stub, { recursive: true });
  const write = (f, body) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body, { mode: 0o755 }); };
  write(path.join(stub, 'powershell.exe'), '#!/bin/bash\nfor a; do last=$a; done\nprintf \'%s\\n=====\\n\' "$last" >>"$PSLOG"\n');
  write(path.join(stub, 'wslpath'), '#!/bin/bash\nprintf \'\\\\\\\\wsl.localhost\\\\Ubuntu%s\\n\' "$(printf \'%s\' "$2" | tr / \'\\\\\')"\n');
  const nodeDir = path.join(dir, 'node'); // Linux's node, alone in its folder (no claude beside it)
  fs.mkdirSync(nodeDir);
  fs.symlinkSync(process.execPath, path.join(nodeDir, 'node'));
  const env = (extra = {}) => {
    const home = path.join(dir, 'home');
    fs.mkdirSync(home, { recursive: true });
    return {
      PATH: [stub, nodeDir, '/usr/bin', '/bin'].join(':'), HOME: home, PSLOG: pslog,
      QUBIC_WSL: '1', QUBIC_WSL_MNT: mnt, QUBIC_WSL_KERNEL: '5.15.167.4-microsoft-standard-WSL2', WSL_DISTRO_NAME: 'Ubuntu',
      QUBIC_PORT: '1', // nothing listens there: Qubic is "not running"
      ...extra,
    };
  };
  const psCalls = () => { try { return fs.readFileSync(pslog, 'utf8').split('\n=====\n').filter((s) => s.trim()); } catch { return []; } };

  try {
    await step('WSL: Claude Code installed only on Windows is caught before Qubic starts, with the command that fixes it', async () => {
      write(path.join(mnt, 'c/Users/me/AppData/Roaming/npm/claude'), '#!/bin/sh\n');
      const r = await launcher([], env({ PATH: [stub, nodeDir, path.join(mnt, 'c/Users/me/AppData/Roaming/npm'), '/usr/bin', '/bin'].join(':') }));
      assert(r.code === 1 && /the claude found is the Windows one/.test(r.out) && r.out.includes('curl -fsSL https://claude.ai/install.sh | bash'), `exit ${r.code}: ${r.out}`);
      const none = await launcher([], env());
      assert(none.code === 1 && /Claude Code is not installed inside Linux/.test(none.out), `without claude, exit ${none.code}: ${none.out}`);
      assert(!psCalls().length, 'it opened a window although Qubic could not start');
    });

    await step('WSL: Node.js found only on Windows is caught; WSL 1 is pointed out with the command to switch', async () => {
      write(path.join(mnt, 'c/Program Files/nodejs/node'), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`);
      const r = await launcher([], env({ PATH: [stub, path.join(mnt, 'c/Program Files/nodejs'), '/usr/bin', '/bin'].join(':') }));
      assert(r.code === 1 && /the Node\.js found is the Windows one/.test(r.out) && r.out.includes('Windows (WSL 2)'), `exit ${r.code}: ${r.out}`);
      const one = await launcher([], env({ QUBIC_WSL_KERNEL: '4.4.0-19041-Microsoft' }));
      assert(one.out.includes('this looks like WSL 1') && one.out.includes('wsl --set-version Ubuntu 2'), `no WSL 1 note: ${one.out}`);
    });

    await step('WSL: Qubic opens in the Windows browser (Chrome, else Edge, else the default) and is added to the Start menu once', async () => {
      const q = await fakeQubic();
      try {
        fs.rmSync(pslog, { force: true });
        const r = await launcher([], env({ QUBIC_PORT: String(q.port) }));
        assert(r.code === 0, `exit ${r.code}: ${r.out}`);
        const calls = psCalls();
        assert(calls.length === 2, `expected the shortcut and the window, got ${calls.length} PowerShell calls`);
        const [lnk, open] = calls;
        assert(lnk.includes("'Qubic.lnk'") && lnk.includes("GetFolderPath('Programs')") && lnk.includes('qubic.ico'), `not a Start-menu shortcut: ${lnk}`);
        assert(lnk.includes(`-e bash -l ''${LAUNCHER}'' --hold`) && lnk.includes("wsl.exe -d ''Ubuntu''") && lnk.includes('-WindowStyle Hidden'), `the shortcut does not start Qubic in this Linux: ${lnk}`);
        assert(lnk.includes('\\\\wsl.localhost\\Ubuntu') && lnk.includes('icon.ico'), `the icon is not copied from Linux: ${lnk}`);
        assert(open.includes(`'http://127.0.0.1:${q.port}'`) && /'chrome', 'msedge'/.test(open) && open.includes('--app=') && /Start-Process \$u\s*$/.test(open), `not opened as an app window: ${open}`);
        assert(r.out.includes('added Qubic to the Windows Start menu'), `nothing said about the shortcut: ${r.out}`);
        fs.rmSync(pslog, { force: true });
        const again = await launcher([], env({ QUBIC_PORT: String(q.port) }));
        assert(again.code === 0 && psCalls().length === 1 && !psCalls()[0].includes('Qubic.lnk'), `the shortcut was made again: ${psCalls().length} calls`);
        fs.rmSync(pslog, { force: true });
        const other = await launcher([], env({ QUBIC_PORT: String(q.port), QUBIC_HOME: path.join(dir, 'second'), QUBIC_SOCKET: 'qtest' }));
        assert(other.code === 0 && psCalls().length === 1 && !psCalls()[0].includes('Qubic.lnk'), 'a second copy of Qubic touched the Start-menu shortcut');
      } finally { await q.close(); }
    });

    await step('WSL: the Start-menu shortcut keeps WSL awake while Qubic runs, and lets go once it has stopped', async () => {
      const q = await fakeQubic();
      let proc, closed = false;
      const done = launcher(['--hold'], env({ QUBIC_PORT: String(q.port), QUBIC_HOLD_EVERY: '0.2', QUBIC_HOLD_TRIES: '3' }), { onStart: (p) => { proc = p; p.on('close', () => { closed = true; }); } });
      await sleep(1500);
      assert(proc && !closed, 'it stopped holding while Qubic was still running');
      await q.close();
      const r = await done;
      assert(r.code === 0, `exit ${r.code}: ${r.out}`);
    });

    if (page) {
      const wsl = await startMock({ extraEnv: { QUBIC_WSL: '1' } });
      try {
        await step('WSL: a project on the Windows drive gets a hint in the New box; Linux folders and other systems do not', async () => {
          await openHome(page, wsl.url);
          assert(await page.js('state.instance.wsl === true'), 'the page was not told it runs under WSL');
          const hint = async (v) => page.js(`(() => { openNew(); $('fCwd').value = ${JSON.stringify(v)}; $('fCwd').dispatchEvent(new Event('input')); const h = !$('fHint').classList.contains('hidden'); $('dlg').close(); return h; })()`);
          assert(await hint('/mnt/c/Users/me/shop'), 'no hint for /mnt/c');
          assert(!(await hint('/home/me/shop')) && !(await hint('~/shop')) && !(await hint('/mnt/data2')), 'a hint for a Linux folder');
          await page.js("state.instance.wsl = false");
          assert(!(await hint('/mnt/c/Users/me/shop')), 'a hint outside WSL');
        });
      } finally { wsl.stop(); }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failed = 0;
  const step = async (name, fn) => { try { await fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  await checkWsl({ step, assert });
  console.log(failed ? `${failed} FAILED` : 'PASSED');
  process.exit(failed ? 1 : 0);
}
