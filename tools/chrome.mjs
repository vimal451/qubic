// A small headless-browser helper that talks the DevTools protocol over `ws` (already a dependency).
// Works with Chrome, Chromium, Edge or Brave. Set CHROME=/path/to/browser to choose one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findBrowser() {
  if (process.env.CHROME) return fs.existsSync(process.env.CHROME) ? process.env.CHROME : null;
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'];
  const onPath = (process.env.PATH || '').split(path.delimiter).flatMap((d) => names.map((n) => path.join(d, n)));
  const mac = ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser']
    .flatMap((n) => ['/Applications', path.join(os.homedir(), 'Applications')].map((a) => `${a}/${n}.app/Contents/MacOS/${n}`));
  return [...onPath, ...mac].find((p) => fs.existsSync(p)) || null;
}

export async function launch() {
  const bin = findBrowser();
  if (!bin) throw new Error('No Chrome, Chromium, Edge or Brave found. Install one, or set CHROME=/path/to/browser.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'qchk-browser-'));
  const proc = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars',
    '--no-first-run', '--no-default-browser-check', '--force-device-scale-factor=1', '--use-mock-keychain', '--password-store=basic',
    ...(process.getuid() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore', detached: true });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    // Its own process group: on Linux, Chromium's helper processes outlive the main one and keep writing
    // to the profile, so stop them all before removing it.
    try { process.kill(-proc.pid, 'SIGKILL'); } catch { try { proc.kill('SIGKILL'); } catch { /* gone */ } }
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* still shutting down */ }
  };

  try {
    let target;
    for (let i = 0; i < 80 && !target; i++) {
      await sleep(150);
      if (proc.exitCode !== null) throw new Error(`The browser exited at once (${bin}).`);
      try {
        const port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
        target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
      } catch { /* starting */ }
    }
    if (!target) throw new Error(`Could not connect to the browser (${bin}).`);

    const ws = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 64 << 20 });
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    let seq = 0;
    const waiting = new Map();
    const problems = [];
    const urls = new Map();
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); return; }
      const p = m.params;
      if (m.method === 'Runtime.exceptionThrown') problems.push(`page error: ${(p.exceptionDetails.exception?.description || p.exceptionDetails.text).split('\n').slice(0, 3).join(' ')}`);
      else if (m.method === 'Runtime.consoleAPICalled' && p.type === 'error') problems.push(`console error: ${p.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)}`);
      else if (m.method === 'Network.requestWillBeSent') urls.set(p.requestId, p.request.url);
      else if (m.method === 'Network.responseReceived' && p.response.status >= 400) problems.push(`request failed: ${p.response.status} ${p.response.url}`);
      else if (m.method === 'Network.loadingFailed' && !p.canceled) problems.push(`request failed: ${p.errorText} ${urls.get(p.requestId) || ''}`);
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${method}: no answer from the browser`)); }, 15000);
      waiting.set(id, (m) => { clearTimeout(timer); if (m.error) reject(new Error(`${method}: ${m.error.message}`)); else resolve(m.result); });
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');

    const js = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    return {
      js, send,
      goto: (url) => send('Page.navigate', { url }),
      reload: () => send('Page.reload'),
      resize: (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
      async waitFor(expression, what, ms = 8000) {
        const end = Date.now() + ms;
        for (;;) {
          try { if (await js(`!!(${expression})`)) return; } catch { /* page still loading */ }
          if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
          await sleep(100);
        }
      },
      async screenshot(file) {
        const { data } = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
      },
      takeProblems: () => [...new Set(problems.splice(0))],
      close: () => { try { ws.close(); } catch { /* gone */ } close(); },
    };
  } catch (e) {
    close();
    throw e;
  }
}
