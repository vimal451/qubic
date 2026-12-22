// Qubic server: manages Claude Code sessions in tmux, serves the UI,
// bridges browser terminals (xterm.js) to tmux via a pty over WebSocket.
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import pty from 'node-pty';
import { mountFlows } from './flows.js';
import { mountRelay } from './relay.js';
import { mountLab } from './lab.js';
import { mountVersion, MY_BRANCH } from './version.js';
import { mountMods } from './mods.js';
import { mountAccounts } from './accounts.js';
import { geminiPrompt, geminiCommand } from './agents.js';
import { sendWhenReady, hasInputBox } from './firstmessage.js';
import { mountShare } from './share.js';
import { sameFileClashes } from './samefile.js';
import { newTasks, taskLine, progressOf } from './progress.js';
import { parseSuggestion } from './suggest.js';
import { mountGroups } from './groups.js';
import { terminalRecord, shownInstead } from './background.js';
import { outdated } from '../bin/qubic-deps.mjs';
import { ensureSpawnHelpers } from '../bin/qubic-pty.mjs';
import { projectRoot, indexFile, indexStatus, loadIndex, graphData, fileInfo } from './indexer.js';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Before any terminal opens: node-pty's prebuilt spawn-helper can arrive without its execute bit (macOS).
ensureSpawnHelpers(ROOT);
const PORT = Number(process.env.QUBIC_PORT || 7777);
const HOST = '127.0.0.1';
const HOME = process.env.QUBIC_HOME || path.join(os.homedir(), '.qubic');
const SNAP_DIR = path.join(HOME, 'snapshots');
const META_FILE = path.join(HOME, 'sessions.json');
const UPLOAD_DIR = path.join(HOME, 'uploads');
const SETTINGS_FILE = path.join(HOME, 'settings.json');
const DEFAULT_HOME = path.join(os.homedir(), '.qubic');
// A second copy of Qubic needs its own tmux socket and data folder so it cannot touch your real sessions.
const SOCKET = process.env.QUBIC_SOCKET || 'qubic';
const ISOLATED = SOCKET !== 'qubic';
const SAFE = !!process.env.QUBIC_SAFE; // safe mode: no mods
// The format of the files in the data folder. Raise it when a change would confuse an older Qubic.
const DATA_FORMAT = 1;
const realPath = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const OWN_HOME = realPath(HOME) !== realPath(DEFAULT_HOME);
if (!/^[A-Za-z0-9_-]{1,32}$/.test(SOCKET)) {
  console.error('Qubic: QUBIC_SOCKET may only contain letters, digits, "-" and "_" (32 at most).');
  process.exit(1);
}
if (ISOLATED && !OWN_HOME) {
  console.error(`Qubic: QUBIC_SOCKET is "${SOCKET}" but the data folder is your real one (${DEFAULT_HOME}). Set QUBIC_HOME to a different folder.`);
  process.exit(1);
}
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// If Qubic is started from inside a Claude Code session, don't pass that session's identity on to new ones.
for (const k of Object.keys(process.env)) {
  if (/^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|CHILD_\w+|SESSION_ATTENDED|EXECPATH|MESSAGING_\w+))$/.test(k)) delete process.env[k];
}
// Nor a Lab chat's settings (a Qubic started from inside one must keep its own snapshots).
delete process.env.QUBIC_SNAP_DIR;
delete process.env.QUBIC_LAB;

fs.mkdirSync(SNAP_DIR, { recursive: true });

// Data written by a newer Qubic (for example after going back to stock) is read, but its format marker
// is left alone, and Lab shows a warning with the backups the guard took.
const FORMAT_FILE = path.join(HOME, 'data-format.json');
let storedFormat = null;
try { storedFormat = JSON.parse(fs.readFileSync(FORMAT_FILE, 'utf8')).format; } catch { /* new data folder */ }
if (!(storedFormat > DATA_FORMAT)) fs.writeFileSync(FORMAT_FILE, JSON.stringify({ format: DATA_FORMAT }));
const dataFormat = () => ({ format: DATA_FORMAT, stored: storedFormat ?? DATA_FORMAT, newer: storedFormat > DATA_FORMAT });

// Per-session settings: overrides only the statusLine so we capture snapshots.
fs.writeFileSync(
  SETTINGS_FILE,
  JSON.stringify({
    statusLine: { type: 'command', command: `bash ${JSON.stringify(path.join(ROOT, 'bin/dash-statusline.sh'))}` },
  }),
);

// ---------- metadata ----------
const loadMeta = () => {
  try { return JSON.parse(fs.readFileSync(META_FILE, 'utf8')); } catch { return {}; }
};
const saveMeta = (m) => fs.writeFileSync(META_FILE, JSON.stringify(m, null, 2));
// Lab was called Studio before: carry the mark on its chats over once.
{
  const meta = loadMeta();
  let moved = false;
  for (const m of Object.values(meta)) if (m && m.studio && !m.lab) { m.lab = m.studio; delete m.studio; moved = true; }
  if (moved) saveMeta(meta);
}

// ---------- tmux ----------
// The tmux server keeps the folder and environment of whatever first started it, for every later session.
// Start it from the user's home folder (never the app folder, which may be moved or trashed).
const tmux = (...args) => run('tmux', ['-L', SOCKET, ...args], { cwd: os.homedir() });

// Can a new tmux session really read this folder and run claude? Checked before anything is stopped.
async function canStartIn(cwd) {
  const id = `probe${crypto.randomBytes(4).toString('hex')}`;
  try {
    // cd explicitly: if tmux cannot enter the folder it silently starts somewhere else.
    await tmux('new-session', '-d', '-s', id, '-c', cwd, '-x', '200', '-y', '50', '-e', `QUBIC_PROBE=${cwd}`,
      'cd "$QUBIC_PROBE" && ls . >/dev/null && claude --version >/dev/null && echo QUBIC_OK || echo QUBIC_FAIL; sleep 20');
    let screen = '';
    for (let i = 0; i < 40 && !/QUBIC_(OK|FAIL)/.test(screen); i++) {
      await new Promise((r) => setTimeout(r, 250));
      screen = (await tmux('capture-pane', '-p', '-t', id)).stdout;
    }
    return { ok: /QUBIC_OK/.test(screen), why: screen.replace(/QUBIC_(OK|FAIL)/g, '').replace(/\s+/g, ' ').trim().slice(0, 300) };
  } catch (e) { return { ok: false, why: String(e.stderr || e.message || e) }; }
  finally { await tmux('kill-session', '-t', id).catch(() => {}); }
}

const panePid = new Map(); // running session id -> the process in its terminal
async function liveSessions() {
  try {
    const { stdout } = await tmux('list-sessions', '-F', '#{session_name} #{pane_pid}');
    const rows = stdout.split('\n').filter(Boolean).map((l) => l.split(' '));
    panePid.clear();
    for (const [id, pid] of rows) panePid.set(id, Number(pid));
    return new Set(rows.map(([id]) => id));
  } catch { return new Set(); }
}

const paneState = new Map(); // id -> { hash, changedAt, tail }
const qubicBusy = new Map(); // id -> until (ms): Qubic itself is driving one of Claude's menus (e.g. /model), so it is not a question for you
const driving = (id) => (qubicBusy.get(id) || 0) > Date.now();

// Claude Code's footer lists background work: "auto mode on · 2 shells, 1 monitor · ← 2 agents".
// ("← 2 agents" is always there and is not work in progress.) While agents run, a small list
// ("◯ general-purpose  <task>") appears under the footer.
function parseBackground(lines) {
  const fi = lines.findIndex((l) => /(?:accept edits|plan mode|auto mode|manual mode|default mode|bypass permissions) on\b|\? for shortcuts/i.test(l));
  if (fi < 0) return null;
  const parts = lines[fi].split(' · ').map((x) => x.trim());
  const text = parts.slice(1).filter((x) => /^\d+ [a-z]+/i.test(x) && !x.startsWith('←')).join(', ');
  const count = (re) => Number(text.match(re)?.[1] || 0);
  const agents = [];
  for (const l of lines.slice(fi + 1)) {
    const m = l.match(/^\s*[●◯○◉]\s+(\S.*?)(?:\s{2,}(\S.*?))?\s*$/);
    if (m && m[1] !== 'main') agents.push({ name: m[1].slice(0, 40), desc: (m[2] || '').slice(0, 120) });
  }
  if (!text && !agents.length) return null;
  return { text, shells: count(/(\d+) shells?/i), monitors: count(/(\d+) monitors?/i), agents };
}

async function pollPane(id) {
  try {
    const { stdout } = await tmux('capture-pane', '-p', '-t', id, '-S', '-30');
    const hash = crypto.createHash('sha1').update(stdout).digest('hex');
    const prev = paneState.get(id);
    const lines = stdout.trimEnd().split('\n');
    const tail = lines.slice(-24).join('\n');
    // Permission mode shows in the footer: "⏵⏵ auto mode on (shift+tab to cycle)", "⏸ plan mode on", ...
    const foot = lines.slice(-8).join('\n');
    let mode = prev?.mode || 'default'; // keep the last known mode while a dialog hides the footer
    const mm = foot.match(/(accept edits|plan mode|auto mode|manual mode|default mode|bypass permissions)\s+on/i);
    if (mm) mode = { 'accept edits': 'accept', 'plan mode': 'plan', 'auto mode': 'auto', 'manual mode': 'default', 'default mode': 'default', 'bypass permissions': 'bypass' }[mm[1].toLowerCase()];
    else if (/\? for shortcuts/.test(foot)) mode = 'default';
    paneState.set(id, {
      hash,
      changedAt: !prev || prev.hash !== hash ? Date.now() : prev.changedAt,
      tail, full: lines.slice(-70).join('\n'), mode, bg: parseBackground(lines.slice(-12)), escAt: prev?.escAt || 0,
    });
  } catch { paneState.delete(id); }
}

// A real dialog has a selected numbered option ("❯ 1. Yes") or a selector footer at the bottom of the
// screen. Words like "Do you want to" in the conversation above must never count, or a card stays on
// "needs you" for as long as that text is still visible.
function isPrompt(tail) {
  const lines = tail.split('\n').filter((l) => l.trim());
  const bottom = lines.slice(-14);
  const OPT = /^[\s│┃|]*❯?\s*\d+\.\s/;               // a numbered option, selected or not
  for (let i = 0; i < bottom.length; i++) {
    if (!/^[\s│┃|]*❯\s*\d+\.\s/.test(bottom[i])) continue;
    // An earlier message you sent also starts with "❯ 1. …". Tell them apart: below a past message
    // sits the idle input prompt, and a real menu has more than one numbered option.
    if (bottom.slice(i + 1).some((l) => /^[\s│┃|]*❯(\s|$)/.test(l) && !OPT.test(l))) continue;
    if ([bottom[i - 1], bottom[i + 1]].some((l) => l && OPT.test(l))) return true;
  }
  if (lines.slice(-6).some((l) => /enter to (confirm|select)|esc to cancel/i.test(l) && !/^\s*[●⎿✻✶>❯]/.test(l))) return true; // Claude writes these in lower case now
  return /\(y\/n\)\s*$/i.test(lines[lines.length - 1] || '');
}

// A panel Claude opened over its input box (/status, /usage, /config, /help, /mcp…): a footer that says Esc
// closes it, and no input box. Anything typed now goes into the panel, so it counts as waiting for you.
const PANEL_FOOT = /\besc to (close|go back|exit|dismiss|return)\b/i;
function isPanel(tail) {
  const lines = tail.split('\n').filter((l) => l.trim());
  return lines.slice(-3).some((l) => PANEL_FOOT.test(l)) && !hasInputBox(askedText(tail)); // (an older box can still be above the panel)
}
const panelOpen = (id) => { const p = paneState.get(id); return !!p && !driving(id) && agentOf.get(id) !== 'gemini' && isPanel(p.tail); };
// What to show of a question or panel: from the line Claude draws above it, without the conversation before it.
function askedText(tail) {
  const lines = tail.split('\n'), i = lines.findLastIndex((l) => /^\s*▔{20,}\s*$/.test(l));
  return i >= 0 && lines.slice(i + 1).some((l) => l.trim()) ? lines.slice(i + 1).join('\n') : tail;
}

function deriveStatus(id) {
  const p = paneState.get(id);
  if (!p) return 'idle';
  if (driving(id)) return 'working';
  if (agentOf.get(id) === 'gemini' ? geminiPrompt(p.tail) : isPrompt(p.tail)) return 'waiting';
  if (panelOpen(id)) return 'waiting';
  // Right after you press Interrupt, Claude drops "esc to interrupt" from its footer as soon as it has stopped,
  // but the screen still changes for a moment ("Interrupted…"), which would read as "working" for another
  // couple of seconds. Trust the footer in that window.
  if (p.escAt && Date.now() - p.escAt < 10000 && !/esc to interrupt/i.test(p.tail.split('\n').slice(-6).join('\n'))) return 'idle';
  return Date.now() - p.changedAt < 2500 ? 'working' : 'idle';
}

// Claude can be "idle" at the prompt while shells or agents still run in the background; show that
// as working so the card is honest and the "finished" alert waits for the real end.
function statusOf(id) {
  const st = deriveStatus(id);
  return st === 'idle' && paneState.get(id)?.bg ? 'working' : st;
}

function readSnapshot(id) {
  try {
    const f = path.join(SNAP_DIR, `${id}.json`);
    const st = fs.statSync(f);
    return { data: JSON.parse(fs.readFileSync(f, 'utf8')), updatedAt: st.mtimeMs };
  } catch { return null; }
}

// The conversation a session shows. Usually its own (m.sessionId); a terminal connected to a conversation that
// runs in the background shows that one (see background.js).
const configOf = (m) => m.env?.CLAUDE_CONFIG_DIR || path.dirname(PROJECTS);
function convoOf(id, m = loadMeta()[id]) {
  if (!m || m.agent === 'gemini') return m?.sessionId || null;
  const rec = terminalRecord(configOf(m), panePid.get(id), id);
  const own = m.sessionId || rec?.sessionId || null;
  return (own && shownInstead(configOf(m), findTranscript(m.cwd, own), rec)) || own;
}
// The status Claude last reported for that conversation. A background one reports without a Qubic session id,
// so bin/dash-statusline.sh saves it under its own.
function snapshotOf(id, convo) {
  const own = readSnapshot(id);
  return (convo && own?.data?.session_id !== convo && readSnapshot(`bg-${convo}`)) || (convo && own?.data?.session_id && own.data.session_id !== convo ? null : own);
}

const branchCache = new Map(); // cwd -> { at, value, pending }
async function branchOf(cwd) {
  const hit = branchCache.get(cwd);
  if (hit && (Date.now() - hit.at < 5000 || hit.pending)) return hit.pending || hit.value;
  const pending = run('git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 4000 })
    .then((r) => r.stdout.trim()).catch(() => null);
  branchCache.set(cwd, { at: Date.now(), value: hit?.value ?? null, pending });
  const value = await pending;
  branchCache.set(cwd, { at: Date.now(), value });
  return value;
}

let defaultEnvFn = null; // set by Claude accounts: the environment new sessions start with
let accountLaunchFn = null; // set by Claude accounts: account name -> { agent, env, envFile }
const agentOf = new Map(); // session id -> 'gemini' (anything else is Claude)
let lab = null; // set once Lab is mounted
let groups = null; // set once groups (and teams) are mounted
async function startSession(name, cwd, extraArgs = [], { reuseId, sessionId, lab: labSlug, team, env: extraEnv } = {}) {
  const id = reuseId || `s${crypto.randomBytes(4).toString('hex')}`;
  // Extra environment for Claude (a mod can set one, for example to run it under another login). It is kept
  // with the session, so resuming applies it again; pass {} to clear it.
  // A Lab chat keeps being one when it is resumed: its own settings, briefing and environment.
  labSlug = labSlug || loadMeta()[id]?.lab || null;
  // So does a team role: its brief and permission settings come back with it.
  team = labSlug ? null : team || loadMeta()[id]?.team || null;
  // No env given: a resumed session keeps its own; a new one (not a Lab chat or team role) gets the current account's.
  // A team role is always Claude: it follows the current account only if that is a Claude one (its config folder).
  if (extraEnv === undefined) {
    const now = defaultEnvFn?.() || {};
    extraEnv = loadMeta()[id]?.env || (reuseId || labSlug ? {} : team ? (now.CLAUDE_CONFIG_DIR ? now : {}) : now);
  }
  // Which tool the account runs: Claude, or another agent such as Gemini.
  const al = extraEnv.QUBIC_ACCOUNT ? accountLaunchFn?.(extraEnv.QUBIC_ACCOUNT) : null;
  const agent = al?.agent === 'gemini' && !labSlug && !team ? 'gemini' : 'claude';
  // A session in a group gets the group's notes; a team role also its brief and settings.
  const launch = labSlug ? lab?.launch(labSlug) : groups?.launch(id, team, cwd) || null;
  if (labSlug && !launch) throw new Error('This Lab idea no longer exists.');
  if (team && !launch?.role) team = null; // the team was removed: an ordinary session from now on
  const prompts = [];
  // An indexed project: put the "use the code index" guidance in Claude's system prompt, so it
  // survives /clear and compaction and needs no message from the user.
  let indexed = false;
  try { indexed = !!indexStatus(projectRoot(cwd)); } catch { /* no index */ }
  if (indexed) prompts.push(indexGuide());
  if (launch) prompts.push(launch.prompt);
  const env = { QUBIC_HOME: HOME, QUBIC_SOCKET: SOCKET, ...(launch?.env || {}), ...extraEnv, ...(agent === 'gemini' ? al.env || {} : {}) };
  await tmux(
    'new-session', '-d', '-s', id, '-c', cwd, '-x', '200', '-y', '50',
    '-e', `CLAUDE_DASH_ID=${id}`,
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    ...(agent === 'gemini'
      ? geminiCommand(al.envFile, extraArgs)
      : [
        ...(launch?.wrap || []),
        'claude', '--settings', launch?.settings || SETTINGS_FILE, '--add-dir', UPLOAD_DIR, ...(launch?.addDirs || []),
        ...(launch?.args || []), ...extraArgs,
        ...(prompts.length ? ['--append-system-prompt', prompts.join('\n\n')] : []),
      ]),
  );
  if (agent === 'gemini') agentOf.set(id, 'gemini'); else agentOf.delete(id);
  await tmux('set-option', '-t', id, 'status', 'off');
  const meta = loadMeta();
  meta[id] = { name, cwd, createdAt: meta[id]?.createdAt || Date.now(), sessionId: sessionId || null, ...(indexed ? { qidx: true } : {}), ...(labSlug ? { lab: labSlug } : {}), ...(team ? { team } : {}), ...(Object.keys(extraEnv).length ? { env: extraEnv } : {}), ...(agent === 'gemini' ? { agent } : {}) };
  saveMeta(meta);
  return id;
}

// ---------- external (non-Qubic) claude processes ----------
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROJECTS = path.join(os.homedir(), '.claude', 'projects');
const projectDirFor = (cwd) => path.join(PROJECTS, cwd.replace(/[^A-Za-z0-9]/g, '-'));

// Latest transcript facts for a project dir: session id, model, branch, tokens in context.
function transcriptInfo(cwd) {
  const dir = projectDirFor(cwd);
  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
  } catch { return null; }
  if (!files.length) return null;
  const file = path.join(dir, files[0].f);
  const sessionId = files[0].f.replace(/\.jsonl$/, '');
  // Only the tail: transcripts get big.
  const size = fs.statSync(file).size;
  const len = Math.min(size, 512 * 1024);
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, len, size - len); } finally { fs.closeSync(fd); }
  let model = null, branch = null, tokens = null, effort = null;
  for (const line of buf.toString('utf8').split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.gitBranch) branch = o.gitBranch;
    const u = o.message?.usage;
    if (o.type === 'assistant' && u) {
      model = o.message.model || model;
      effort = o.effort || effort;
      tokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    }
  }
  return { sessionId, model, branch, tokens, effort, lastActive: files[0].t, valid: UUID_RE.test(sessionId) };
}

async function discoverExternal() {
  // A second copy must never list (and so never adopt, which stops them) Claude processes it did not start.
  if (ISOLATED) return [];
  let pids;
  try { pids = (await run('pgrep', ['-x', 'claude'])).stdout.split('\n').filter(Boolean).map(Number); }
  catch { return []; }
  const found = [];
  for (const pid of pids) {
    if (process.platform === 'darwin') {
      // macOS has no /proc: ask ps for the args, tty and environment, and lsof for the cwd.
      try {
        const [info, envOut, cwdOut] = await Promise.all([
          run('ps', ['-o', 'tty=,args=', '-p', String(pid)]),
          run('ps', ['eww', '-o', 'command=', '-p', String(pid)]),
          run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']),
        ]);
        const [tty, ...cmd] = info.stdout.trim().split(/\s+/);
        if (cmd.includes('--chrome-native-host') || cmd.includes('-p') || cmd.includes('--print')) continue;
        if (!tty || !tty.startsWith('ttys')) continue; // not interactive
        if (/(^|\s)CLAUDE_DASH_ID=/.test(envOut.stdout)) continue; // ours
        const cwd = cwdOut.stdout.split('\n').find((l) => l.startsWith('n'))?.slice(1);
        if (cwd) found.push({ pid, cwd });
      } catch { /* process vanished or not ours to read */ }
      continue;
    }
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
      if (cmd.includes('--chrome-native-host') || cmd.includes('-p') || cmd.includes('--print')) continue;
      if (!fs.readlinkSync(`/proc/${pid}/fd/0`).startsWith('/dev/pts/')) continue; // not interactive
      const env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8');
      if (/(^|\0)CLAUDE_DASH_ID=/.test(env)) continue; // ours
      const cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
      found.push({ pid, cwd });
    } catch { /* process vanished or not ours to read */ }
  }
  const perCwd = found.reduce((m, e) => m.set(e.cwd, (m.get(e.cwd) || 0) + 1), new Map());
  // A Qubic session in the same folder also writes transcripts there.
  for (const m of Object.values(loadMeta())) perCwd.set(m.cwd, (perCwd.get(m.cwd) || 0) + 1);
  return Promise.all(found.map(async ({ pid, cwd }) => {
    const info = transcriptInfo(cwd);
    const shared = perCwd.get(cwd) > 1;
    let adoptable = !!(info && info.valid) && !shared;
    let adoptNote = null;
    if (!info) adoptNote = 'No conversation transcript found for this folder yet.';
    else if (shared) adoptNote = 'Another claude (or Qubic session) uses this folder, so the right conversation is ambiguous. Close the others or resume it manually.';
    return {
      pid, cwd,
      name: path.basename(cwd),
      sessionId: info?.sessionId || null,
      model: info?.model || null,
      effort: info?.effort || null,
      branch: info?.branch || (await branchOf(cwd)),
      tokens: info?.tokens ?? null,
      lastActive: info?.lastActive || null,
      adoptable, adoptNote,
      activeMs: info ? timesFor(path.join(projectDirFor(cwd), `${info.sessionId}.jsonl`)).activeMs : null,
    };
  }));
}


// ---------- incremental transcript scanning ----------
// Active time = sum of gaps between consecutive conversation messages, ignoring gaps
// longer than IDLE_MS (you were away).
//
// Transcripts can be tens of MB. Each file is read only from where the last scan stopped,
// in chunks, yielding to the event loop so other requests (chat, terminal, polling) never stall.
const IDLE_MS = 10 * 60e3;
const dayKey = (t) => new Date(t).toLocaleDateString('en-CA');
const TS_RE = /"timestamp":"([^"]+)"/;
const MSG_RE = /"type":"(?:user|assistant)"/;
const tick = () => new Promise((r) => setImmediate(r));

function scanIncremental(file, cache, init, onLine) {
  let st;
  try { st = fs.statSync(file); } catch { return Promise.resolve(null); }
  let c = cache.get(file);
  if (c?.promise) return c.promise; // a scan is already running; share it
  if (!c || st.size < c.offset) { c = { offset: 0, data: init(), promise: null }; cache.set(file, c); }
  if (st.size === c.offset) return Promise.resolve(c.data);
  c.promise = (async () => {
    let fh;
    try {
      fh = await fs.promises.open(file, 'r');
      let pos = c.offset;
      let leftover = Buffer.alloc(0);
      while (pos < st.size) {
        const len = Math.min(4 * 1024 * 1024, st.size - pos);
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, pos);
        pos += len;
        const chunk = leftover.length ? Buffer.concat([leftover, buf]) : buf;
        const nl = chunk.lastIndexOf(10);
        if (nl < 0) { leftover = chunk; continue; }
        const lines = chunk.subarray(0, nl).toString('utf8').split('\n');
        for (let i = 0; i < lines.length; i++) {
          onLine(lines[i], c.data);
          if ((i & 255) === 255) await tick();
        }
        leftover = chunk.subarray(nl + 1);
        c.offset = pos - leftover.length;
        await tick();
      }
      return c.data;
    } catch { cache.delete(file); return null; }
    finally { c.promise = null; await fh?.close().catch(() => {}); }
  })();
  return c.promise;
}

const timeCache = new Map();
function timeLine(line, d) {
  if (!line.includes('"timestamp"') || !MSG_RE.test(line)) return;
  const m = TS_RE.exec(line);
  const ts = m && Date.parse(m[1]);
  if (!ts) return;
  if (d.last != null) {
    const gap = ts - d.last;
    if (gap > 0 && gap <= IDLE_MS) { d.total += gap; const k = dayKey(ts); d.days[k] = (d.days[k] || 0) + gap; }
  }
  if (d.last == null || ts > d.last) d.last = ts;
  if (d.first == null || ts < d.first) d.first = ts;
}
const scanTimes = (file) => scanIncremental(file, timeCache, () => ({ last: null, first: null, total: 0, days: {} }), timeLine);

// Synchronous: returns what is cached now and refreshes in the background.
function timesFor(file) {
  if (!file) return { activeMs: null, todayMs: null };
  scanTimes(file);
  const d = timeCache.get(file)?.data;
  if (!d || d.first == null) return { activeMs: null, todayMs: null };
  const now = Date.now();
  const tail = d.last != null && now - d.last <= IDLE_MS ? Math.floor((now - d.last) / 60000) * 60000 : 0;
  return { activeMs: d.total + tail, todayMs: (d.days[dayKey(now)] || 0) + tail };
}

async function projectTimes(cwd) {
  const dir = projectDirFor(cwd);
  const out = { totalMs: 0, todayMs: 0, conversations: 0, firstAt: null };
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch { return out; }
  const today = dayKey(Date.now());
  for (const f of files) {
    const d = await scanTimes(path.join(dir, f));
    if (!d || d.first == null) continue;
    out.conversations++;
    out.totalMs += d.total;
    out.todayMs += d.days[today] || 0;
    if (out.firstAt == null || d.first < out.firstAt) out.firstAt = d.first;
  }
  return out;
}

// Conversation stats: message counts, tools used, files touched.
const convoCache = new Map();
function convoLine(line, stats) {
  if (!MSG_RE.test(line)) return;
  let o; try { o = JSON.parse(line); } catch { return; }
  if (o.isSidechain || !o.message) return;
  const c = o.message.content;
  if (o.type === 'user') {
    const real = typeof c === 'string' ? !!stripTags(c) && !/^<(local-command|command-)/.test(c.trim())
      : Array.isArray(c) && c.some((b) => b.type === 'text' && stripTags(b.text || ''));
    if (real && !o.isMeta) stats.userMessages++;
    taskLine(stats.tasks, o, real && !o.isMeta);
  } else if (Array.isArray(c)) {
    taskLine(stats.tasks, o, false);
    if (c.some((b) => b.type === 'text' && b.text?.trim())) stats.assistantMessages++;
    for (const b of c) {
      if (b.type !== 'tool_use') continue;
      stats.toolCalls++;
      stats.tools[b.name] = (stats.tools[b.name] || 0) + 1;
      const f = /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name) && (b.input?.file_path || b.input?.notebook_path);
      if (typeof f === 'string') stats.files[f] = (stats.files[f] || 0) + 1;
      // When each file was last read or edited, for the same-file heads-up.
      const p = /^(Read|Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name) && (b.input?.file_path || b.input?.notebook_path);
      const at = Date.parse(o.timestamp);
      if (typeof p === 'string' && p && at) {
        const abs = path.resolve(o.cwd || '/', p);
        const t = stats.touched[abs] ||= { read: 0, edit: 0 };
        const k = b.name === 'Read' ? 'read' : 'edit';
        if (at > t[k]) t[k] = at;
      }
    }
  }
  const u = o.message.usage;
  if (o.type === 'assistant' && u) stats.tokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
}
const conversationStats = (file) => scanIncremental(file, convoCache, () => ({
  userMessages: 0, assistantMessages: 0, toolCalls: 0, tools: {}, files: {}, touched: {}, tokens: null, tasks: newTasks(),
}), convoLine);

// ---------- project info (the "i" panel) ----------
async function git(cwd, ...args) {
  try { return (await run('git', ['-C', cwd, ...args], { timeout: 4000, maxBuffer: 1 << 20 })).stdout.trim(); }
  catch { return null; }
}

// Tokens currently in the context window vs its size (from Claude's statusline data).
function ctxTokens(cw) {
  const u = cw?.current_usage, size = cw?.context_window_size;
  if (!size) return { ctxUsed: null, ctxSize: null };
  const used = u ? (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
    : Math.round((size * (cw.used_percentage || 0)) / 100);
  return { ctxUsed: used, ctxSize: size };
}

async function gitInfo(cwd) {
  const root = await git(cwd, 'rev-parse', '--show-toplevel');
  if (!root) return null;
  const [status, log, remote, count] = await Promise.all([
    git(cwd, 'status', '--porcelain=v1', '-b'),
    git(cwd, 'log', '-6', '--format=%h%x09%ar%x09%an%x09%s'),
    git(cwd, 'remote', 'get-url', 'origin'),
    git(cwd, 'rev-list', '--count', 'HEAD'),
  ]);
  const lines = (status || '').split('\n').filter(Boolean);
  const head = lines.shift() || '';
  const ahead = Number(head.match(/ahead (\d+)/)?.[1] || 0);
  const behind = Number(head.match(/behind (\d+)/)?.[1] || 0);
  const upstream = head.match(/\.\.\.(\S+)/)?.[1] || null;
  return {
    root,
    branch: head.replace(/^## /, '').split('...')[0].replace(/^No commits yet on /, '') || null,
    upstream, ahead, behind,
    changed: lines.filter((l) => !l.startsWith('??')).length,
    untracked: lines.filter((l) => l.startsWith('??')).length,
    // strip any user:password@ from the remote URL before it leaves the server
    remote: remote ? remote.replace(/\/\/[^/@\s]+@/, '//') : null,
    commits: count ? Number(count) : null,
    recent: (log || '').split('\n').filter(Boolean).map((l) => {
      const [hash, when, author, ...subj] = l.split('\t');
      return { hash, when, author, subject: subj.join('\t') };
    }),
  };
}

function projectInfo(root) {
  const out = { kinds: [], name: null, scripts: [], readme: null, claudeMd: false };
  const read = (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch { return null; } };
  const pkg = read('package.json');
  if (pkg) {
    try {
      const j = JSON.parse(pkg);
      out.kinds.push('Node');
      out.name = out.name || j.name || null;
      out.scripts = Object.keys(j.scripts || {}).slice(0, 10);
    } catch { out.kinds.push('Node'); }
  }
  const pom = read('pom.xml');
  if (pom) {
    out.kinds.push('Maven');
    out.name = out.name || pom.replace(/<parent>[\s\S]*?<\/parent>/, '').match(/<artifactId>([^<]+)</)?.[1] || null;
  }
  if (read('build.gradle') || read('build.gradle.kts')) out.kinds.push('Gradle');
  const py = read('pyproject.toml');
  if (py) { out.kinds.push('Python'); out.name = out.name || py.match(/^name\s*=\s*"([^"]+)"/m)?.[1] || null; }
  const gomod = read('go.mod');
  if (gomod) { out.kinds.push('Go'); out.name = out.name || gomod.match(/^module\s+(\S+)/m)?.[1] || null; }
  const cargo = read('Cargo.toml');
  if (cargo) { out.kinds.push('Rust'); out.name = out.name || cargo.match(/^name\s*=\s*"([^"]+)"/m)?.[1] || null; }
  const readme = read('README.md') || read('readme.md');
  if (readme) {
    const first = readme.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l && !l.startsWith('[!') && !l.startsWith('<'));
    out.readme = first ? first.slice(0, 200) : null;
  }
  out.claudeMd = fs.existsSync(path.join(root, 'CLAUDE.md'));
  return out;
}

// The list of other terminals' claude processes changes rarely, but building it reads transcript
// tails synchronously; refresh it in the background at most every 6 s instead of on every poll.
const extCache = { at: 0, value: null, pending: null };
async function discoverExternalCached() {
  const fresh = extCache.value && Date.now() - extCache.at < 6000;
  if (!fresh && !extCache.pending) {
    extCache.pending = discoverExternal().then((v) => { extCache.value = v; extCache.at = Date.now(); })
      .catch(() => {}).finally(() => { extCache.pending = null; });
  }
  if (!extCache.value) await extCache.pending;
  return extCache.value || [];
}

// Which copy of Qubic this is, so the UI can mark anything that is not your everyday one.
async function instanceInfo() {
  const isDefault = !ISOLATED && !OWN_HOME;
  return {
    isDefault, isolated: ISOLATED,
    name: process.env.QUBIC_INSTANCE || (ISOLATED ? SOCKET : OWN_HOME ? path.basename(HOME) : 'qubic'),
    port: PORT, socket: SOCKET, home: HOME, branch: await branchOf(ROOT), safe: SAFE,
  };
}

// The last plan usage seen for each Claude account (a chat reports its own account's), kept in a file so it
// is still there when no chat on that account is open. Key: the account's name, '' for the default one.
const LIMITS_BY_FILE = path.join(HOME, 'limits-by-account.json');
let limitsBy = {};
try { limitsBy = JSON.parse(fs.readFileSync(LIMITS_BY_FILE, 'utf8')); } catch { /* none yet */ }
let limitsByDirty = false;
function noteLimits(m, at, r) {
  const key = m.env?.QUBIC_ACCOUNT || '';
  if ((limitsBy[key]?.at || 0) >= at) return;
  limitsBy[key] = { at, five: r.five_hour || null, seven: r.seven_day || null };
  limitsByDirty = true;
}

async function buildState() {
  const external = await discoverExternalCached();
  const meta = loadMeta();
  const live = await liveSessions();
  await Promise.all([...live].map(pollPane));

  let limits = null;
  const sessions = [];
  const recent = [];
  let metaDirty = false;
  const touchedBy = []; // open sessions and the files they read or edited, for the same-file heads-up
  for (const id of Object.keys(meta)) {
    const m = meta[id];
    if (m.agent === 'gemini') agentOf.set(id, 'gemini');
    const alive = live.has(id);
    const own = readSnapshot(id)?.data?.session_id || (!m.sessionId && alive && m.agent !== 'gemini' && terminalRecord(configOf(m), panePid.get(id), id)?.sessionId);
    if (own && UUID_RE.test(own) && m.sessionId !== own) {
      m.sessionId = own; // remember the conversation so it can be resumed later
      metaDirty = true;
    }
    const convo = convoOf(id, m), snap = snapshotOf(id, convo), d = snap?.data || {};
    if (d.rate_limits && snap) noteLimits(m, snap.updatedAt, d.rate_limits);
    if (!alive || m.closedAt) {
      recent.push({
        id, name: m.name, color: m.color || null, cwd: m.cwd,
        closedAt: m.closedAt || snap?.updatedAt || m.createdAt,
        group: groups?.markOf(id, m.team) || null,
        resumable: !!m.sessionId,
        activeMs: timesFor(convo ? findTranscript(m.cwd, convo) : null).activeMs,
        model: d.model?.display_name || null,
        contextPct: d.context_window?.used_percentage ?? null,
      });
      continue;
    }
    if (d.rate_limits && (!limits || snap.updatedAt > limits.at)) {
      limits = { at: snap.updatedAt, five: d.rate_limits.five_hour, seven: d.rate_limits.seven_day };
    }
    const tf = convo ? findTranscript(m.cwd, convo) : null;
    if (tf) conversationStats(tf); // warm in the background so the info drawer opens instantly
    touchedBy.push({ id, name: m.name, cwd: m.cwd, touched: tf ? convoCache.get(tf)?.data?.touched : null });
    sessions.push({
      id,
      ...timesFor(tf),
      name: m.name,
      color: m.color || null,
      cwd: m.cwd,
      lab: m.lab || null,
      agent: m.agent || 'claude',
      progress: tf ? progressOf(convoCache.get(tf)?.data?.tasks) : null, // Claude's own task list: done out of all
      createdAt: m.createdAt,
      group: groups?.markOf(id, m.team) || null,
      alive,
      status: alive ? statusOf(id) : 'stopped',
      background: alive && deriveStatus(id) === 'idle' && !!paneState.get(id)?.bg,
      flowRunning: flows.activeOf(id),
      bg: alive ? paneState.get(id)?.bg || null : null,
      mode: alive ? paneState.get(id)?.mode || 'default' : null,
      saver: m.saver || 'off',
      prompt: alive && deriveStatus(id) === 'waiting' ? askedText((panelOpen(id) ? paneState.get(id)?.full : paneState.get(id)?.tail) || '') || null : null, // a panel can be taller than a question
      panel: alive && panelOpen(id), // that prompt is a panel to read and close, not a question
      branch: await branchOf(d.workspace?.current_dir || m.cwd),
      model: d.model?.display_name || null,
      effort: d.effort?.level || null,
      contextPct: d.context_window?.used_percentage ?? null,
      ...ctxTokens(d.context_window),
      cost: d.cost?.total_cost_usd ?? null,
      snapshotAt: snap?.updatedAt || null,
    });
  }
  if (metaDirty) saveMeta(meta);
  if (limitsByDirty) { limitsByDirty = false; try { fs.writeFileSync(LIMITS_BY_FILE, JSON.stringify(limitsBy)); } catch { /* read-only */ } }
  // A group's (or team's) notes.md is shared on purpose: every member writes in its own section, so it never warns.
  const groupNotes = path.join(HOME, 'groups') + path.sep;
  const clashes = sameFileClashes(touchedBy, Date.now(), undefined, (p) => p.startsWith(groupNotes) && path.basename(p) === 'notes.md');
  for (const s of sessions) s.sameFile = clashes[s.id] || [];
  // Sessions without a group first, as before; then each group's sessions together, in group order.
  if (groups) {
    const rank = new Map();
    groups.order().forEach((g, gi) => g.members.forEach((sid, mi) => rank.set(sid, (gi + 1) * 1000 + mi)));
    const at = new Map(sessions.map((s, i) => [s.id, i]));
    sessions.sort((a, b) => (rank.get(a.id) || 0) - (rank.get(b.id) || 0) || at.get(a.id) - at.get(b.id));
  }
  recent.sort((a, b) => b.closedAt - a.closedAt);
  return { sessions, recent: recent.slice(0, 200), external, limits, limitsBy, groups: groups?.summary() || [], experiments: experimentsNow, instance: await instanceInfo(), now: Date.now() };
}

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
// Small bodies everywhere, except chat messages, which can be long pastes.
// Long messages, whole flow graphs, team notes (they grow past 10 KB) and teams (up to 12 roles, 2000 characters each).
const SEND_PATH = /^\/api\/(sessions\/[^/]+\/send|flows\/[^/]+|lab\/notebook|groups\/[^/]+\/(notes|team|team\/edit)|teams|teams\/design)$/;
const jsonSmall = express.json({ limit: '10kb' }), jsonBig = express.json({ limit: '1mb' });
app.use((req, res, next) => (SEND_PATH.test(req.path) ? jsonBig : jsonSmall)(req, res, (e) => {
  if (e?.type === 'entity.too.large') return res.status(413).json({ error: 'That is too long to send. Shorten the text and try again.' });
  next(e);
}));

// Block DNS-rebinding and cross-site requests: this server can run shell commands.
const allowedHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
app.use((req, res, next) => {
  if (!allowedHosts.has(req.headers.host || '')) return res.status(403).end();
  const origin = req.headers.origin;
  if (origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ''))) return res.status(403).end();
  next();
});

app.use(express.static(path.join(ROOT, 'public')));
app.use('/vendor/xterm', express.static(path.join(ROOT, 'node_modules/@xterm/xterm')));
app.use('/vendor/fit', express.static(path.join(ROOT, 'node_modules/@xterm/addon-fit')));

app.get('/api/state', async (_req, res) => {
  try { res.json(await buildState()); }
  catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

app.post('/api/sessions', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim().slice(0, 40) || 'session';
    let cwd = String(req.body?.cwd || '').trim() || os.homedir();
    if (cwd.startsWith('~')) cwd = path.join(os.homedir(), cwd.slice(1));
    cwd = path.resolve(cwd);
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
      return res.status(400).json({ error: `Directory not found: ${cwd}` });
    }
    res.json({ id: await startSession(name, cwd) });
  } catch (e) {
    res.status(500).json({ error: String(e.stderr || e.message || e) });
  }
});

// Adopt an external claude: stop it, then resume its conversation inside Qubic.
app.post('/api/adopt', async (req, res) => {
  try {
    const pid = Number(req.body?.pid);
    if (!Number.isInteger(pid) || pid < 2) return res.status(400).json({ error: 'bad pid' });
    // Re-discover rather than trust the client: pid must still be an external claude.
    const ext = (await discoverExternal()).find((e) => e.pid === pid);
    if (!ext) return res.status(404).json({ error: 'Process is no longer a running external claude.' });
    if (!ext.adoptable) return res.status(409).json({ error: ext.adoptNote || 'Not adoptable.' });

    const probe = await canStartIn(ext.cwd);
    if (!probe.ok) return res.status(500).json({ error: `Not adopted, your session was left running. Qubic could not start a new one in this folder: ${probe.why || 'no output'}` });

    // It may have ended on its own since it was listed; then there is nothing to stop.
    try { process.kill(pid, 'SIGTERM'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
    const deadline = Date.now() + 8000;
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } }; // works without /proc (macOS)
    while (alive() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    if (alive()) {
      return res.status(500).json({ error: 'claude did not exit after SIGTERM. Close it manually, then retry.' });
    }
    res.json({ id: await startSession(ext.name, ext.cwd, ['--resume', ext.sessionId], { sessionId: ext.sessionId }) });
  } catch (e) {
    res.status(500).json({ error: String(e.stderr || e.message || e) });
  }
});

// Close: stop claude but keep the entry so it shows under Recent and can be resumed.
// Close: stop the session but keep it under Recent, with its conversation, to resume later.
async function closeSession(id) {
  const meta = loadMeta();
  if (!meta[id]) return false;
  const snap = readSnapshot(id);
  if (snap?.data?.session_id && UUID_RE.test(snap.data.session_id)) meta[id].sessionId = snap.data.session_id;
  meta[id].closedAt = Date.now();
  saveMeta(meta);
  try { await tmux('kill-session', '-t', id); } catch { /* already gone */ }
  paneState.delete(id);
  return true;
}
app.delete('/api/sessions/:id', async (req, res) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) return res.status(400).end();
  if (!(await closeSession(id))) return res.status(404).end();
  res.json({ ok: true });
});

const SESSION_COLORS = ['#ff4d4d', '#ff9ad5', '#4de1ff', '#ffa63d', '#6ee7a0', '#a78bfa', '#5b8cff', '#f5f5f5'];
// Rename: display name only (tmux id and transcript untouched).
app.patch('/api/sessions/:id', (req, res) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) return res.status(400).end();
  const meta = loadMeta();
  if (!meta[id]) return res.status(404).end();
  if (typeof req.body?.color === 'string') { // session colour: one of the palette, or '' for automatic
    const c = req.body.color;
    if (c && !SESSION_COLORS.includes(c)) return res.status(400).json({ error: 'Unknown colour.' });
    if (c) meta[id].color = c; else delete meta[id].color;
    saveMeta(meta);
    return res.json({ ok: true, color: c });
  }
  const name = typeof req.body?.name === 'string' ? req.body.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40) : '';
  if (!name) return res.status(400).json({ error: 'Name cannot be empty.' });
  meta[id].name = name;
  saveMeta(meta);
  try { groups?.renamed?.(id, name); } catch (e) { console.error('rename:', e); } // a team role's card: the role takes the name
  res.json({ ok: true, name });
});

// Forget: remove a recent entry for good (the conversation transcript itself is untouched).
app.delete('/api/recent/:id', async (req, res) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) return res.status(400).end();
  if ((await liveSessions()).has(id)) return res.status(409).json({ error: 'Session is running.' });
  const meta = loadMeta();
  delete meta[id];
  saveMeta(meta);
  try { fs.unlinkSync(path.join(SNAP_DIR, `${id}.json`)); } catch { /* none */ }
  flows.forget(id); // its flow goes with it
  res.json({ ok: true });
});

// Resume: start a closed session again on the same conversation. Throws with .code for the reply.
async function resumeSession(id) {
  const m = loadMeta()[id];
  if (!m) throw Object.assign(new Error('Unknown session.'), { code: 404 });
  if ((await liveSessions()).has(id)) return id; // already running
  if (!fs.existsSync(m.cwd)) throw Object.assign(new Error(`Folder no longer exists: ${m.cwd}`), { code: 400 });
  const convo = convoOf(id, m); // a background conversation it showed: connect to that one again
  const args = m.agent !== 'gemini' && convo && UUID_RE.test(convo) ? ['--resume', convo] : []; // Gemini has no conversation to resume
  await startSession(m.name, m.cwd, args, { reuseId: id, sessionId: m.agent === 'gemini' ? m.sessionId : convo });
  return id;
}
app.post('/api/sessions/:id/resume', async (req, res) => {
  try {
    const { id } = req.params;
    if (!ID_RE.test(id)) return res.status(400).end();
    res.json({ id: await resumeSession(id) });
  } catch (e) {
    res.status(e.code || 500).json({ error: String(e.stderr || e.message || e) });
  }
});


// ---------- chat: transcript -> messages, and input -> tmux ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stripTags = (t) => t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
const resultText = (c) =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b.type === 'text' ? b.text : '')).join('\n') : '';

function toolSummary(input = {}) {
  const pick = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.description ?? input.url ?? input.query ?? input.prompt;
  if (typeof pick === 'string') return pick.slice(0, 240);
  const v = Object.values(input).find((x) => typeof x === 'string');
  return v ? v.slice(0, 240) : '';
}

function normalizeLine(o) {
  const out = [];
  const m = o.message;
  if (!m || o.isSidechain || o.isMeta) return out;
  const ts = o.timestamp;
  if (o.type === 'user') {
    if (typeof m.content === 'string') {
      const cmd = m.content.match(/<command-name>([^<]+)<\/command-name>/);
      if (cmd) return [{ id: o.uuid, k: 'cmd', text: cmd[1].trim(), ts }];
      // Output of a built-in slash command (/cost, /status, ...): show it as the terminal would.
      const so = m.content.match(/<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/);
      if (so) {
        const text = so[1].replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').trim().slice(0, 20000);
        return text ? [{ id: o.uuid, k: 'out', text, ts }] : out;
      }
      if (/^<(local-command|command-)/.test(m.content.trim())) return out;
      const t = stripTags(m.content);
      if (t) out.push({ id: o.uuid, k: 'user', text: t, ts });
    } else if (Array.isArray(m.content)) {
      m.content.forEach((b, i) => {
        if (b.type === 'text') {
          const t = stripTags(b.text || '');
          if (t) out.push({ id: `${o.uuid}:${i}`, k: 'user', text: t, ts });
        } else if (b.type === 'image') {
          out.push({ id: `${o.uuid}:${i}`, k: 'user', text: '[image]', ts });
        } else if (b.type === 'tool_result') {
          out.push({ id: `${o.uuid}:${i}`, k: 'result', toolId: b.tool_use_id, error: !!b.is_error, text: resultText(b.content).slice(0, 1500), ts });
        }
      });
    }
  } else if (o.type === 'assistant' && Array.isArray(m.content)) {
    m.content.forEach((b, i) => {
      if (b.type === 'text' && b.text?.trim()) out.push({ id: `${o.uuid}:${i}`, k: 'assistant', text: b.text, ts });
      else if (b.type === 'tool_use') out.push({ id: b.id, k: 'tool', name: b.name, summary: toolSummary(b.input), ts });
    });
  }
  return out;
}

function findTranscript(cwd, sessionId) {
  if (!UUID_RE.test(sessionId)) return null;
  const direct = path.join(projectDirFor(cwd), `${sessionId}.jsonl`);
  if (fs.existsSync(direct)) return direct;
  try { // cwd may differ from the encoded launch dir (symlinks); search all projects
    for (const d of fs.readdirSync(PROJECTS)) {
      const f = path.join(PROJECTS, d, `${sessionId}.jsonl`);
      if (fs.existsSync(f)) return f;
    }
  } catch { /* none */ }
  return null;
}

// What happened in a session so far, as text to hand to another tool: from Claude's transcript, or (Gemini,
// or no transcript yet) from the terminal's scrollback.
async function handoffOf(id) {
  const m = loadMeta()[id];
  if (!m) return { from: 'Claude', text: '' };
  const cut = (t, n) => (t.length > n ? `${t.slice(0, n)}…` : t);
  const convo = convoOf(id, m);
  if (m.agent !== 'gemini' && convo) {
    const f = findTranscript(m.cwd, convo);
    if (f) {
      const lines = readTranscript(f, null).entries.filter((e) => e.k === 'user' || e.k === 'assistant' || e.k === 'tool').slice(-60)
        .map((e) => (e.k === 'tool' ? `[used ${e.name}: ${cut(e.summary || '', 120)}]` : `${e.k === 'user' ? 'User' : 'Claude'}: ${cut(String(e.text || '').trim(), 1500)}`));
      let text = '';
      for (const l of lines.reverse()) { if (text.length + l.length > 9000) break; text = `${l}\n\n${text}`; }
      if (text.trim()) return { from: 'Claude', text: text.trim() };
    }
  }
  let text = '';
  try { text = (await tmux('capture-pane', '-p', '-t', id, '-S', '-400')).stdout.replace(/\n{3,}/g, '\n\n').trim().slice(-9000); } catch { /* not running */ }
  return { from: m.agent === 'gemini' ? 'Gemini' : 'Claude', text };
}

// Read complete lines from `offset` (or the recent tail when offset is null).
function readTranscript(file, offset) {
  const size = fs.statSync(file).size;
  let start = offset == null ? Math.max(0, size - 800 * 1024) : Math.min(offset, size);
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    let text = buf.toString('utf8');
    if (offset == null && start > 0) { // tail started mid-line: drop the partial first line
      const nl = text.indexOf('\n');
      if (nl < 0) return { entries: [], offset: size };
      start += Buffer.byteLength(text.slice(0, nl + 1));
      text = text.slice(nl + 1);
    }
    const lastNl = text.lastIndexOf('\n');
    if (lastNl < 0) return { entries: [], offset: start };
    const complete = text.slice(0, lastNl + 1);
    const entries = [];
    for (const line of complete.split('\n')) {
      if (!line) continue;
      try { entries.push(...normalizeLine(JSON.parse(line))); } catch { /* skip bad line */ }
    }
    return { entries, offset: start + Buffer.byteLength(complete) };
  } finally { fs.closeSync(fd); }
}

function pasteText(id, text) {
  const buf = `qsend-${crypto.randomBytes(4).toString('hex')}`;
  return new Promise((resolve, reject) => {
    const p = spawn('tmux', ['-L', SOCKET, 'load-buffer', '-b', buf, '-']);
    p.on('error', reject);
    p.on('close', (c) => (c === 0 ? resolve() : reject(new Error('tmux load-buffer failed'))));
    p.stdin.end(text);
  }).then(() => tmux('paste-buffer', '-p', '-d', '-b', buf, '-t', id)); // bracketed paste, then delete buffer
}

const KEYS = { enter: 'Enter', escape: 'Escape', up: 'Up', down: 'Down', left: 'Left', right: 'Right', tab: 'Tab', 'shift-tab': 'BTab' };

app.get('/api/sessions/:id/messages', (req, res) => {
  const { id } = req.params;
  if (!ID_RE.test(id)) return res.status(400).end();
  const m = loadMeta()[id];
  if (!m) return res.status(404).end();
  const sessionId = convoOf(id, m);
  if (!sessionId) return res.json({ sessionId: null, entries: [], offset: 0 });
  const file = findTranscript(m.cwd, sessionId);
  if (!file) return res.json({ sessionId, entries: [], offset: 0 });
  const off = req.query.offset == null ? null : Math.max(0, Number(req.query.offset) || 0);
  try { res.json({ sessionId, ...readTranscript(file, off) }); }
  catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});


// The info drawer loads in parts so fast sections show immediately and slow ones
// (git, big transcripts) fill in as they finish.
app.get('/api/sessions/:id/info', async (req, res) => {
  try {
    const { id } = req.params;
    if (!ID_RE.test(id)) return res.status(400).end();
    const m = loadMeta()[id];
    if (!m) return res.status(404).end();
    const convo = convoOf(id, m), file = convo ? findTranscript(m.cwd, convo) : null;
    const part = String(req.query.part || 'meta');
    const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);

    if (part === 'meta') {
      const snap = snapshotOf(id, convo)?.data || {};
      const root = (await git(m.cwd, 'rev-parse', '--show-toplevel')) || m.cwd;
      return res.json({
        root,
        session: {
          id, name: m.name, cwd: m.cwd, sessionId: m.sessionId || null,
          model: snap.model?.display_name || null, effort: snap.effort?.level || null,
          version: snap.version || null, cost: snap.cost?.total_cost_usd ?? null,
          contextPct: snap.context_window?.used_percentage ?? null, startedAt: m.createdAt,
        },
        project: projectInfo(root),
      });
    }
    if (part === 'git') return res.json({ git: await gitInfo(m.cwd) });
    if (part === 'time') {
      if (file) await scanTimes(file);
      const t = timesFor(file);
      const proj = await projectTimes(m.cwd);
      return res.json({ time: {
        conversationMs: t.activeMs, todayMs: t.todayMs, projectMs: proj.totalMs, projectTodayMs: proj.todayMs,
        conversations: proj.conversations, firstAt: proj.firstAt, idleMinutes: IDLE_MS / 60000,
      } });
    }
    if (part === 'convo') {
      const cs = file ? await conversationStats(file) : null;
      return res.json({ convo: cs && {
        userMessages: cs.userMessages, assistantMessages: cs.assistantMessages, toolCalls: cs.toolCalls,
        tools: top(cs.tools, 6), files: top(cs.files, 8), tokens: cs.tokens,
      } });
    }
    res.status(400).json({ error: 'bad part' });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

// One message at a time per session, so two quick sends can never mix their text.
const sendLocks = new Map();
function withSendLock(id, fn) {
  const run = (sendLocks.get(id) || Promise.resolve()).catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  sendLocks.set(id, tail);
  tail.then(() => { if (sendLocks.get(id) === tail) sendLocks.delete(id); });
  return run;
}

// Send a message into a session's chat box. Used by the chat endpoint and by flows.
function sendToSession(id, text, decline = false) {
  return withSendLock(id, async () => {
    await pollPane(id); // fresh look: the cached state can be a second old
    for (let i = 0; i < 4 && panelOpen(id); i++) { // a panel (/status…) would swallow the message: close it first
      await tmux('send-keys', '-t', id, 'Escape');
      await sleep(400);
      await pollPane(id);
    }
    if (panelOpen(id)) return { code: 409, error: 'Claude has a panel open. Close it in the Terminal tab, then send again.', waiting: true };
    if (deriveStatus(id) === 'waiting') {
      if (!decline) return { code: 409, error: 'Claude is waiting for your answer. Use Confirm or Decline, or decline it and send this message instead.', waiting: true };
      await tmux('send-keys', '-t', id, 'Escape'); // "chat instead": dismiss the question first
      await sleep(600);
      await pollPane(id);
      if (deriveStatus(id) === 'waiting') return { code: 409, error: 'Could not dismiss the question. Answer it first.', waiting: true };
    }
    await pasteText(id, text.replace(/\r\n/g, '\n'));
    await sleep(150);
    await tmux('send-keys', '-t', id, 'Enter');
    return { code: 200 };
  });
}

app.post('/api/sessions/:id/send', async (req, res) => {
  try {
    const { id } = req.params;
    const text = req.body?.text, decline = req.body?.decline === true;
    if (!ID_RE.test(id) || typeof text !== 'string' || !text.trim() || text.length > 200000) return res.status(400).json({ error: 'bad request' });
    if (!loadMeta()[id] || !(await liveSessions()).has(id)) return res.status(404).json({ error: 'Session is not running.' });
    const mark = replyMark(id); // where the transcript stood before this message
    const out = await sendToSession(id, text, decline);
    if (out.code !== 200) return res.status(out.code).json({ error: out.error, waiting: out.waiting });
    flows.noteChat(id, text, mark); // it becomes a block in this session's Flow tab
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: String(e.stderr || e.message || e) }); }
});

// ---------- flows: what a session's transcript says Claude replied ----------
function sessionFile(id) {
  const m = loadMeta()[id];
  if (!m) return null;
  const sid = convoOf(id, m) || readSnapshot(id)?.data?.session_id;
  return sid ? findTranscript(m.cwd, sid) : null;
}
const replyMark = (id) => { try { const f = sessionFile(id); return f ? fs.statSync(f).size : 0; } catch { return 0; } };
function replySince(id, mark) { // everything Claude said since `mark`
  try {
    const f = sessionFile(id);
    return f ? readTranscript(f, mark).entries.filter((e) => e.k === 'assistant').map((e) => e.text).join('\n\n') : '';
  } catch { return ''; }
}
// Has Claude finished the turn that started at `mark`? Its last message of a turn is saved with
// stop_reason "end_turn" (a message before a tool call has "tool_use"). A quiet screen alone is not
// enough: Claude can pause for a few seconds between its last tool call and its final words.
function turnEnded(id, mark) {
  try {
    const f = sessionFile(id);
    if (!f) return true;
    const size = fs.statSync(f).size;
    if (size <= mark) return false;
    const fd = fs.openSync(f, 'r');
    try {
      const len = Math.min(size - mark, 4 * 1024 * 1024), buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      let stop = null;
      for (const line of buf.toString('utf8').split('\n')) {
        if (!line.includes('"type":"assistant"')) continue;
        try { const e = JSON.parse(line); if (e.type === 'assistant' && !e.isSidechain) stop = e.message?.stop_reason ?? null; } catch { /* a cut first line */ }
      }
      return stop === 'end_turn';
    } finally { fs.closeSync(fd); }
  } catch { return true; }
}
function replyAfter(id, mark) { // Claude's reply to the one message that starts at `mark`
  try {
    const f = sessionFile(id);
    if (!f) return '';
    let seenUser = false;
    const out = [];
    for (const e of readTranscript(f, mark).entries) {
      if (e.k === 'user') { if (seenUser) break; seenUser = true; continue; }
      if (seenUser && e.k === 'assistant') out.push(e.text);
    }
    return out.join('\n\n');
  } catch { return ''; }
}
function lastReply(id) { // Claude's reply to the latest message
  try {
    const f = sessionFile(id);
    if (!f) return '';
    const es = readTranscript(f, null).entries;
    let i = es.length - 1;
    while (i >= 0 && es[i].k !== 'user') i--;
    return es.slice(i + 1).filter((e) => e.k === 'assistant').map((e) => e.text).join('\n\n');
  } catch { return ''; }
}

// ---------- background work: live output of running shells and agents ----------
// Claude Code streams a background shell's output to a file under /tmp/claude-<uid>/..., and an
// agent's activity to a transcript. Read the tails of the newest ones so the chat can show them.
const TASK_ROOT = path.join(os.tmpdir(), `claude-${process.getuid ? process.getuid() : ''}`);
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;
function tailBytes(file, n) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size, start = Math.max(0, size - n);
    const buf = Buffer.alloc(size - start); fs.readSync(fd, buf, 0, buf.length, start);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}
function agentStep(file) {
  const lines = tailBytes(file, 60000).split('\n').filter(Boolean).reverse();
  for (const ln of lines) {
    let o; try { o = JSON.parse(ln); } catch { continue; }
    const c = o.message?.content;
    if (o.type !== 'assistant' || !Array.isArray(c)) continue;
    const tu = [...c].reverse().find((b) => b.type === 'tool_use');
    if (tu) return `${tu.name}: ${toolSummary(tu.input)}`.slice(0, 200);
    const tx = c.find((b) => b.type === 'text' && b.text?.trim());
    if (tx) return tx.text.trim().replace(/\s+/g, ' ').slice(0, 200);
  }
  return null;
}
app.get('/api/sessions/:id/background', (req, res) => {
  try {
    const { id } = req.params;
    const m = ID_RE.test(id) ? loadMeta()[id] : null;
    if (!m) return res.status(404).json({ error: 'Unknown session.' });
    const convo = convoOf(id, m);
    if (!convo || !UUID_RE.test(convo)) return res.json({ tasks: [] });
    const bg = paneState.get(id)?.bg;
    const dir = path.join(TASK_ROOT, path.basename(projectDirFor(m.cwd)), convo, 'tasks');
    let names = [];
    try { names = fs.readdirSync(dir).filter((n) => /^[\w-]+\.output$/.test(n)); } catch { return res.json({ tasks: [] }); }
    const files = names.map((n) => {
      const f = path.join(dir, n); let l, st;
      try { l = fs.lstatSync(f); st = fs.statSync(f); } catch { return null; }
      return { id: n.replace(/\.output$/, ''), file: f, agent: l.isSymbolicLink(), mtime: st.mtimeMs, size: st.size };
    }).filter(Boolean).sort((a, b) => b.mtime - a.mtime);
    const nSh = Math.min(4, (bg?.shells || 0) + (bg?.monitors || 0));
    const nAg = Math.min(3, bg?.agents?.length || 0);
    const pick = [...files.filter((f) => !f.agent).slice(0, nSh), ...files.filter((f) => f.agent).slice(0, nAg)];
    const tasks = pick.map((f) => {
      try {
        if (f.agent) {
          const real = fs.realpathSync(f.file);
          if (!real.startsWith(PROJECTS + path.sep)) return null;
          return { id: f.id, kind: 'agent', updatedAt: f.mtime, step: agentStep(real) };
        }
        const lines = tailBytes(f.file, 16000).replace(ANSI_RE, '').replace(/\r/g, '\n').split('\n')
          .map((x) => x.trimEnd().slice(0, 220)).filter((x) => x.trim());
        return { id: f.id, kind: 'shell', updatedAt: f.mtime, bytes: f.size, lines: lines.slice(-14) };
      } catch { return null; }
    }).filter(Boolean);
    res.json({ tasks, now: Date.now() });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

// ---------- token saver: ask Claude to keep replies short ----------
// Qubic's own wording (no plugin needed). The leading marker lets the chat view show a short note
// instead of the whole instruction. It only shortens replies, not context or tool output.
const SAVER_KEEP = 'Code, commands, file paths, error messages and numbers must stay exact. For security warnings and before anything destructive or hard to undo, write clear full sentences. Keep this style for every reply until I say otherwise.';
const SAVER = {
  lite: 'Keep replies short. No greetings, filler, hedging or recap of what you just did; go straight to the answer. Full sentences are fine.',
  full: 'Be terse. Drop articles and filler, fragments are fine, prefer short words, no pleasantries or recaps.',
  ultra: 'Maximum brevity. Abbreviate common terms (config, auth, DB, req, res, fn), use arrows for cause and effect (X → Y), use one word when one word is enough, skip conjunctions.',
};
const saverText = (level) => level === 'off'
  ? '[Qubic token saver: off] Return to your normal reply style: complete sentences and normal explanations. Acknowledge with only: Token saver: off.'
  : `[Qubic token saver: ${level}] ${SAVER[level]} ${SAVER_KEEP} Acknowledge with only: Token saver: ${level}.`;

app.post('/api/sessions/:id/saver', async (req, res) => {
  try {
    const { id } = req.params;
    const level = req.body?.level;
    if (!ID_RE.test(id) || !['off', 'lite', 'full', 'ultra'].includes(level)) return res.status(400).json({ error: 'bad request' });
    const meta = loadMeta();
    if (!meta[id] || !(await liveSessions()).has(id)) return res.status(404).json({ error: 'Session is not running.' });
    await pollPane(id);
    if (deriveStatus(id) !== 'idle') return res.status(409).json({ error: 'Wait until Claude is idle, then try again.' });
    await withSendLock(id, async () => {
      await pasteText(id, saverText(level));
      await sleep(150);
      await tmux('send-keys', '-t', id, 'Enter');
    });
    if (level === 'off') delete meta[id].saver; else meta[id].saver = level;
    saveMeta(meta);
    res.json({ ok: true, saver: level });
  } catch (e) { res.status(500).json({ error: String(e.stderr || e.message || e) }); }
});

// ---------- Qubic code index: index the session's project, show status, teach Claude to use it ----------
const INDEX_CLI = path.join(ROOT, 'bin', 'qubic-index.js');
const idxRuns = new Map();   // repo root -> { running, startedAt, code, tail }
const idxStatCache = new Map(); // repo root -> { mtime, status }
async function idxState(id) {
  const m = loadMeta()[id];
  if (!m) return null;
  const root = projectRoot(m.cwd);
  const head = await git(m.cwd, 'rev-parse', 'HEAD');
  let st = null;
  try {
    const mt = fs.statSync(indexFile(root)).mtimeMs, c = idxStatCache.get(root);
    st = c && c.mt === mt && c.head === head ? c.st : indexStatus(root);
    idxStatCache.set(root, { mt, head, st });
  } catch { st = null; }
  const r = idxRuns.get(root);
  return {
    root, isGit: !!head, indexed: !!st, stale: !!st?.stale, indexedAt: st?.builtAt || null, stats: st?.stats || null,
    running: !!r?.running, startedAt: r?.startedAt || null, told: !!m.qidx,
    error: r && !r.running && r.code ? (r.tail || '').trim().split('\n').slice(-3).join('\n') || `exit ${r.code}` : null,
    cli: INDEX_CLI,
  };
}
app.get('/api/sessions/:id/index', async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return res.status(400).end();
    const st = await idxState(req.params.id);
    st ? res.json(st) : res.status(404).json({ error: 'No such session' });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});
app.post('/api/sessions/:id/index/build', async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return res.status(400).end();
    const st = await idxState(req.params.id);
    if (!st) return res.status(404).json({ error: 'No such session' });
    if (st.running) return res.json({ ok: true, running: true });
    const rec = { running: true, startedAt: Date.now(), code: null, tail: '' };
    idxRuns.set(st.root, rec);
    // A child process, so a big project can't stall the dashboard.
    const child = spawn(process.execPath, [INDEX_CLI, 'reindex'], { cwd: st.root, env: { ...process.env, QUBIC_HOME: HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (d) => { rec.tail = (rec.tail + d.toString()).slice(-1500); };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    const done = (code) => { rec.running = false; rec.code = code ?? 1; };
    child.on('error', (e) => { rec.tail += String(e.message); done(1); });
    child.on('close', done);
    res.json({ ok: true, running: true });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});
app.get('/api/sessions/:id/index/graph', async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return res.status(400).end();
    const m = loadMeta()[req.params.id];
    if (!m) return res.status(404).json({ error: 'No such session' });
    const idx = loadIndex(projectRoot(m.cwd));
    if (!idx) return res.status(404).json({ error: 'not indexed' });
    res.json(graphData(idx, Math.min(2000, Math.max(50, Number(req.query.limit) || 400))));
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});
app.get('/api/sessions/:id/index/file', async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return res.status(400).end();
    const m = loadMeta()[req.params.id];
    if (!m) return res.status(404).json({ error: 'No such session' });
    const idx = loadIndex(projectRoot(m.cwd));
    const info = idx && fileInfo(idx, String(req.query.path || ''));
    info ? res.json(info) : res.status(404).json({ error: 'not found' });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});
app.delete('/api/sessions/:id/index', async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return res.status(400).end();
    const st = await idxState(req.params.id);
    if (!st) return res.status(404).json({ error: 'No such session' });
    if (st.running) return res.status(409).json({ error: 'Wait for indexing to finish.' });
    try { fs.unlinkSync(indexFile(st.root)); } catch { /* already gone */ }
    idxStatCache.delete(st.root);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});
const indexGuide = () => `This project has a Qubic code index. For questions about where something is defined, what uses it, what a file contains, or what a change could affect, run one of these in the shell before grepping through many files: node ${INDEX_CLI} map | find <name> | callers <name> | outline <file> | impact <file-or-name>. Results are name and import based leads: confirm by reading the code, and skip the index for small, obvious edits. It refreshes itself when the project changes. If it says there is no index, the user removed it: use normal search instead.`;
const indexText = () => `[Qubic code index] This project has a code index. Before searching with grep or reading many files, use it from the shell:
node ${INDEX_CLI} map              (overview: folders, files, main symbols)
node ${INDEX_CLI} find <name>      (where a function, class or file is defined)
node ${INDEX_CLI} callers <name>   (where a symbol is used)
node ${INDEX_CLI} outline <file>   (symbols and imports in a file)
node ${INDEX_CLI} impact <file-or-name>   (what could be affected by changing it)
node ${INDEX_CLI} reindex          (refresh after big changes)
It is name and import based, so treat results as leads and confirm by reading the code. Acknowledge with only: Code index ready.`;
app.post('/api/sessions/:id/index/use', async (req, res) => {
  try {
    const { id } = req.params;
    if (!ID_RE.test(id)) return res.status(400).end();
    const meta = loadMeta();
    if (!meta[id] || !(await liveSessions()).has(id)) return res.status(404).json({ error: 'Session is not running.' });
    await pollPane(id);
    if (deriveStatus(id) !== 'idle') return res.status(409).json({ error: 'Wait until Claude is idle, then try again.' });
    await withSendLock(id, async () => {
      await pasteText(id, indexText());
      await sleep(150);
      await tmux('send-keys', '-t', id, 'Enter');
    });
    meta[id].qidx = true; saveMeta(meta);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: String(e.stderr || e.message || e) }); }
});

// Change model + effort for this session only, by driving Claude's own /model picker
// (Up/Down to the model, Left/Right on the effort slider, then "s" = this session only,
// so the user's saved default is never touched).
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODEL_WORDS = { default: 'default', opus: 'opus', sonnet: 'sonnet', fable: 'fable', haiku: 'haiku' };
// Used by the chat's model menu and by Edit team. Throws with .code for the reply.
async function switchModel(id, model, effort = null) {
  const cap = async () => (await tmux('capture-pane', '-p', '-t', id)).stdout;
  let opened = false;
  try {
    if (!loadMeta()[id] || !(await liveSessions()).has(id)) throw Object.assign(new Error('Session is not running.'), { code: 404 });
    await pollPane(id);
    if (deriveStatus(id) !== 'idle') throw Object.assign(new Error('Wait until Claude is idle, then try again.'), { code: 409 });
    qubicBusy.set(id, Date.now() + 20000);
    await withSendLock(id, async () => {
      await tmux('send-keys', '-t', id, '-l', '/model');
      await sleep(250);
      await tmux('send-keys', '-t', id, 'Enter');
      opened = true;
      let screen = '';
      for (let i = 0; i < 12; i++) { await sleep(250); screen = await cap(); if (/Select model/.test(screen)) break; }
      if (!/Select model/.test(screen)) throw Object.assign(new Error('Claude did not open its model picker.'), { code: 409 });
      const rows = [...screen.matchAll(/^\s*(❯)?\s*(\d)\.\s+(\S+)/gm)].map((m) => ({ cur: !!m[1], name: m[3].toLowerCase() }));
      const want = rows.findIndex((r) => r.name.startsWith(model));
      const from = rows.findIndex((r) => r.cur);
      if (want < 0 || from < 0) throw Object.assign(new Error('That model is not in the picker for this account.'), { code: 409 });
      const d = want - from;
      for (let i = 0; i < Math.abs(d); i++) { await tmux('send-keys', '-t', id, d > 0 ? 'Down' : 'Up'); await sleep(90); }
      if (effort) {
        await sleep(250);
        const m = (await cap()).match(/\b(low|medium|high|xhigh|max)\s+effort\b/i);
        if (m) {
          const e = EFFORTS.indexOf(m[1].toLowerCase()), t = EFFORTS.indexOf(effort);
          for (let i = 0; i < Math.abs(t - e); i++) { await tmux('send-keys', '-t', id, t > e ? 'Right' : 'Left'); await sleep(90); }
        }
      }
      await sleep(200);
      await tmux('send-keys', '-t', id, 's');
      // In a conversation that has started, Claude asks "Switch model?" (it reads the history again). You
      // already chose, so answer Yes: it is the highlighted first option.
      for (let i = 0; i < 16; i++) {
        await sleep(250);
        screen = (await cap()).trimEnd().split('\n').slice(-14).join('\n');
        if (/Switch model\?/.test(screen)) {
          if (!/❯\s*1\.\s*Yes/.test(screen)) throw Object.assign(new Error('Claude asked something unexpected about the switch. Answer it in the Terminal tab.'), { code: 409 });
          await tmux('send-keys', '-t', id, 'Enter');
          break;
        }
        if (i >= 3 && hasInputBox(screen)) break; // nothing asked: it switched
      }
      opened = false;
    });
    setTimeout(() => qubicBusy.delete(id), 1500); // let the screen settle before it counts as a question again
  } catch (e) {
    qubicBusy.delete(id);
    if (opened) { try { await tmux('send-keys', '-t', id, 'Escape'); await sleep(150); await tmux('send-keys', '-t', id, 'Escape'); } catch { /* gone */ } }
    throw e;
  }
}
app.post('/api/sessions/:id/model', async (req, res) => {
  const { id } = req.params;
  const model = MODEL_WORDS[req.body?.model];
  const effort = req.body?.effort == null ? null : String(req.body.effort);
  if (!ID_RE.test(id) || !model || (effort && !EFFORTS.includes(effort))) return res.status(400).json({ error: 'bad request' });
  try { await switchModel(id, model, effort); res.json({ ok: true }); }
  catch (e) { res.status(Number.isInteger(e.code) && e.code >= 400 ? e.code : 500).json({ error: String(e.stderr || e.message || e) }); }
});

// The text sitting in Claude's own input box (between the two horizontal rules), or '' when it is empty
// or only shows its placeholder hint.
function inputBoxText(screen) {
  const lines = screen.replace(ANSI_RE, '').split('\n');
  const rules = [];
  lines.forEach((l, i) => { if (/^[─━]{20,}\s*$/.test(l.trim())) rules.push(i); });
  if (rules.length < 2) return '';
  const a = rules[rules.length - 2], b = rules[rules.length - 1];
  const body = lines.slice(a + 1, b).map((l) => l.replace(/\s+$/, ''));
  if (!body.length || !/^\s*❯/.test(body[0])) return '';
  const out = body.map((l, i) => (i === 0 ? l.replace(/^\s*❯\s?/, '') : l.replace(/^ {1,2}/, ''))).join('\n').trim();
  return /^Try "/.test(out) ? '' : out;
}

// Interrupt (Esc). If Claude had not started on the message yet, Claude Code puts it back into its own
// input box. Do the same here: hand the text back so the chat can put it in the message box to edit, and
// empty Claude's box so the next message is not glued onto it.
app.post('/api/sessions/:id/interrupt', async (req, res) => {
  try {
    const { id } = req.params;
    if (!ID_RE.test(id)) return res.status(400).end();
    if (!loadMeta()[id] || !(await liveSessions()).has(id)) return res.status(404).json({ error: 'Session is not running.' });
    await tmux('send-keys', '-t', id, 'Escape');
    const ps = paneState.get(id); if (ps) ps.escAt = Date.now();
    let restored = '';
    for (let i = 0; i < 6; i++) {          // up to ~1.5 s for Claude to hand the message back
      await sleep(250);
      const screen = (await tmux('capture-pane', '-p', '-t', id)).stdout;
      restored = inputBoxText(screen);
      if (restored) break;
      if (i >= 2 && !/esc to interrupt/i.test(screen.split('\n').slice(-6).join('\n'))) break; // it stopped; nothing came back
    }
    if (restored) {
      await withSendLock(id, async () => {
        await tmux('send-keys', '-t', id, 'Escape'); await sleep(120); await tmux('send-keys', '-t', id, 'Escape'); // clears a non-empty box
        await sleep(300);
        if (inputBoxText((await tmux('capture-pane', '-p', '-t', id)).stdout)) await tmux('send-keys', '-t', id, 'C-u');
      });
    }
    await pollPane(id);
    res.json({ ok: true, restored });
  } catch (e) { res.status(500).json({ error: String(e.stderr || e.message || e) }); }
});

app.post('/api/sessions/:id/key', async (req, res) => {
  try {
    const { id } = req.params;
    const list = Array.isArray(req.body?.keys) ? req.body.keys.slice(0, 12) : [req.body?.key]; // several keys = pick a menu option: Down, Down, Enter
    const keys = list.map((k) => KEYS[k]);
    if (!ID_RE.test(id) || !keys.length || keys.some((k) => !k)) return res.status(400).json({ error: 'bad request' });
    if (!loadMeta()[id] || !(await liveSessions()).has(id)) return res.status(404).json({ error: 'Session is not running.' });
    await tmux('send-keys', '-t', id, ...keys);
    if (list.length === 1 && list[0] === 'escape') { const ps = paneState.get(id); if (ps) { ps.escAt = Date.now(); await pollPane(id); } }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: String(e.stderr || e.message || e) }); }
});

// ---------- folder picker for "New session" (directories only) ----------
app.get('/api/fs', (req, res) => {
  try {
    let p = String(req.query.path || '').trim() || os.homedir();
    if (p === '~' || p.startsWith('~/')) p = path.join(os.homedir(), p.slice(1));
    p = path.resolve(p);
    let st;
    try { st = fs.statSync(p); } catch { return res.status(400).json({ error: `Not found: ${p}` }); }
    if (!st.isDirectory()) return res.status(400).json({ error: `Not a folder: ${p}` });
    const hidden = req.query.hidden === '1';
    let ents;
    try { ents = fs.readdirSync(p, { withFileTypes: true }); }
    catch { return res.status(403).json({ error: `Cannot read ${p}` }); }
    const dirs = [];
    for (const e of ents) {
      if (!hidden && e.name.startsWith('.')) continue;
      let isDir = e.isDirectory();
      if (!isDir && e.isSymbolicLink()) { try { isDir = fs.statSync(path.join(p, e.name)).isDirectory(); } catch { /* broken link */ } }
      if (isDir) dirs.push(e.name);
    }
    dirs.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    const parent = path.dirname(p);
    res.json({
      path: p, parent: parent === p ? null : parent, home: os.homedir(),
      git: fs.existsSync(path.join(p, '.git')), dirs: dirs.slice(0, 600), truncated: dirs.length > 600,
    });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

// A new folder inside the folder being browsed (one level, never a path: no slashes, no ..).
app.post('/api/fs/folder', (req, res) => {
  try {
    let p = String(req.body?.path || '').trim();
    if (p === '~' || p.startsWith('~/')) p = path.join(os.homedir(), p.slice(1));
    if (!p) return res.status(400).json({ error: 'No folder to make it in.' });
    p = path.resolve(p);
    const name = String(req.body?.name ?? '').trim();
    if (!name) return res.status(400).json({ error: 'Give the folder a name.' });
    if (name.length > 200 || /[\u0000-\u001f\u007f/\\]/.test(name) || name === '.' || name === '..') return res.status(400).json({ error: 'A folder name cannot contain / or \\ and cannot be . or ..' });
    let st;
    try { st = fs.statSync(p); } catch { return res.status(400).json({ error: `Not found: ${p}` }); }
    if (!st.isDirectory()) return res.status(400).json({ error: `Not a folder: ${p}` });
    const made = path.join(p, name);
    try { fs.mkdirSync(made); }
    catch (e) {
      if (e.code === 'EEXIST') return res.status(409).json({ error: `“${name}” already exists here.` });
      if (e.code === 'EACCES' || e.code === 'EPERM' || e.code === 'EROFS') return res.status(403).json({ error: `Cannot make a folder in ${p} (no permission).` });
      throw e;
    }
    res.json({ ok: true, path: made });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

// ---------- git changes (diff view) ----------
const runGit = (root, args, max = 8 << 20) =>
  run('git', ['-C', root, ...args], { timeout: 10000, maxBuffer: max }).then((r) => r.stdout);

async function repoRoot(cwd) {
  try { return (await runGit(cwd, ['rev-parse', '--show-toplevel'], 1 << 16)).trim() || null; } catch { return null; }
}
// A new file has no git numbers: every line in it is an added one. Counted again only when the file changes.
const newLines = new Map(); // path -> { key, add, binary }
function countNew(abs) {
  try {
    const st = fs.lstatSync(abs);
    if (!st.isFile() || st.size > 2 * 1024 * 1024) return {};
    const key = `${st.mtimeMs}:${st.size}`, hit = newLines.get(abs);
    if (hit?.key === key) return hit;
    const buf = fs.readFileSync(abs), binary = buf.includes(0);
    let add = 0;
    if (!binary && buf.length) { for (const b of buf) if (b === 10) add++; if (buf[buf.length - 1] !== 10) add++; }
    if (newLines.size > 2000) newLines.clear();
    const rec = { key, add, binary };
    newLines.set(abs, rec);
    return rec;
  } catch { return {}; }
}
async function changedFiles(root) {
  let hasHead = true;
  try { await runGit(root, ['rev-parse', '--verify', '-q', 'HEAD'], 1 << 16); } catch { hasHead = false; }
  const base = hasHead ? 'HEAD' : (await runGit(root, ['hash-object', '-t', 'tree', '/dev/null'], 1 << 16)).trim();
  const st = (await runGit(root, ['status', '--porcelain=v1', '-z', '-uall'])).split('\0').filter(Boolean);
  const files = [];
  for (let i = 0; i < st.length; i++) {
    const code = st[i].slice(0, 2), p = st[i].slice(3);
    if (code[0] === 'R' || code[0] === 'C') i++; // next token is the old name
    const untracked = code === '??';
    files.push({ path: p, status: untracked ? 'A' : (code.trim()[0] || 'M'), untracked, add: 0, del: 0 });
  }
  if (files.length) {
    try {
      const num = (await runGit(root, ['diff', base, '--numstat', '-z'])).split('\0');
      for (let i = 0; i < num.length; i++) {
        const m = num[i].match(/^(\d+|-)\t(\d+|-)\t(.*)$/);
        if (!m) continue;
        let name = m[3];
        if (!name) { name = num[i + 2] || ''; i += 2; } // rename: "a\td\t\0old\0new"
        const f = files.find((x) => x.path === name);
        if (f) { f.add = m[1] === '-' ? 0 : +m[1]; f.del = m[2] === '-' ? 0 : +m[2]; f.binary = m[1] === '-'; }
      }
    } catch { /* stats are optional */ }
    for (const f of files.filter((x) => x.untracked).slice(0, 300)) { const n = countNew(path.join(root, f.path)); f.add = n.add || 0; if (n.binary) f.binary = true; }
  }
  return { base, files };
}

const sessionCwd = (id) => (ID_RE.test(id) ? loadMeta()[id]?.cwd || null : null);

app.get('/api/sessions/:id/diff', async (req, res) => {
  try {
    const cwd = sessionCwd(req.params.id);
    if (!cwd) return res.status(404).json({ error: 'Unknown session.' });
    const root = await repoRoot(cwd);
    if (!root) return res.json({ repo: false, files: [] });
    const { base, files } = await changedFiles(root);
    const want = req.query.file;
    if (want === undefined) return res.json({ repo: true, root, files });
    const f = files.find((x) => x.path === String(want)); // only files git reports as changed
    if (!f) return res.status(404).json({ error: 'File is not changed.' });
    const LIMIT = 300 * 1024;
    if (f.untracked) {
      const abs = path.join(root, f.path);
      const st = fs.lstatSync(abs); // a link is shown as a link, never followed
      if (!st.isFile()) return res.json({ file: f, diff: '', note: st.isSymbolicLink() ? `Link to ${fs.readlinkSync(abs)}` : 'Not a regular file.' });
      const buf = fs.readFileSync(abs).subarray(0, LIMIT);
      if (buf.includes(0)) return res.json({ file: f, diff: '', note: 'Binary file.' });
      const lines = buf.toString('utf8').split('\n');
      if (lines[lines.length - 1] === '') lines.pop();
      const diff = `@@ -0,0 +1,${lines.length} @@\n` + lines.map((l) => `+${l}`).join('\n');
      return res.json({ file: f, diff, truncated: st.size > LIMIT });
    }
    let diff = await runGit(root, ['diff', base, '--no-color', '--no-ext-diff', '-U4', '--', f.path]);
    const truncated = diff.length > LIMIT;
    if (truncated) diff = diff.slice(0, LIMIT);
    res.json({ file: f, diff, truncated, note: /^Binary files /m.test(diff) ? 'Binary file.' : null });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

// ---------- attachments ----------
const UPLOAD_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'txt', 'md', 'json', 'csv', 'log', 'yaml', 'yml', 'xml', 'html', 'sql']);
app.post('/api/sessions/:id/upload', express.raw({ type: () => true, limit: '15mb' }), (req, res) => {
  try {
    const { id } = req.params;
    if (!ID_RE.test(id) || !loadMeta()[id]) return res.status(404).json({ error: 'Unknown session.' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Empty file.' });
    const raw = path.basename(String(req.query.name || 'file')).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '') || 'file';
    const ext = (raw.split('.').pop() || '').toLowerCase();
    if (!raw.includes('.') || !UPLOAD_EXT.has(ext)) return res.status(400).json({ error: `File type .${ext} is not supported (images, PDF and text files only).` });
    const dir = path.join(UPLOAD_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${raw.slice(-80)}`);
    fs.writeFileSync(file, req.body);
    res.json({ ok: true, path: file, name: raw });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});
// drop the saved status of background conversations not seen for a month
try {
  for (const f of fs.readdirSync(SNAP_DIR).filter((x) => x.startsWith('bg-'))) if (Date.now() - fs.statSync(path.join(SNAP_DIR, f)).mtimeMs > 30 * 864e5) fs.unlinkSync(path.join(SNAP_DIR, f));
} catch { /* none yet */ }
// drop uploads older than a week
try {
  for (const d of fs.readdirSync(UPLOAD_DIR)) {
    for (const f of fs.readdirSync(path.join(UPLOAD_DIR, d))) {
      const fp = path.join(UPLOAD_DIR, d, f);
      if (Date.now() - fs.statSync(fp).mtimeMs > 7 * 864e5) fs.unlinkSync(fp);
    }
  }
} catch { /* none yet */ }

// ---------- autocomplete: slash commands and @files ----------
const BUILTIN_SLASH = [
  ['help', 'Show help and available commands'], ['clear', 'Start a new conversation (clears context)'],
  ['compact', 'Summarize the conversation to free up context'], ['context', 'Show what is using the context window'],
  ['cost', 'Show session cost'], ['usage', 'Show plan usage limits'], ['status', 'Show version, model and account'],
  ['model', 'Switch model'], ['config', 'Open settings'], ['permissions', 'Manage tool permissions'],
  ['memory', 'Edit CLAUDE.md memory files'], ['init', 'Create a CLAUDE.md for this project'], ['review', 'Review a pull request'],
  ['security-review', 'Security review of pending changes'], ['resume', 'Resume a previous conversation'],
  ['rewind', 'Rewind the conversation or code'], ['export', 'Export the conversation'], ['mcp', 'Manage MCP servers'],
  ['agents', 'Manage subagents'], ['hooks', 'Manage hooks'], ['add-dir', 'Add a working directory'], ['doctor', 'Check installation health'],
  ['vim', 'Toggle vim editing mode'], ['terminal-setup', 'Set up terminal key bindings'], ['statusline', 'Set up the status line'],
  ['output-style', 'Change the output style'], ['pr-comments', 'Show pull request comments'], ['login', 'Sign in'], ['logout', 'Sign out'],
  ['release-notes', 'Show release notes'], ['exit', 'Exit Claude Code'],
].map(([name, desc]) => ({ name, desc, kind: 'built-in' }));

function frontDesc(file) {
  try {
    const head = fs.readFileSync(file, 'utf8').slice(0, 1500);
    const m = head.match(/^---\n([\s\S]*?)\n---/);
    const d = m && m[1].match(/^description:\s*(.+)$/m);
    return d ? d[1].replace(/^["']|["']$/g, '').slice(0, 120) : '';
  } catch { return ''; }
}
function customCommands(cwd) {
  const out = [];
  const walk = (dir, prefix, kind, depth = 0) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory() && depth < 3) walk(path.join(dir, e.name), `${prefix}${e.name}:`, kind, depth + 1);
      else if (e.isFile() && e.name.endsWith('.md')) out.push({ name: prefix + e.name.slice(0, -3), desc: frontDesc(path.join(dir, e.name)), kind });
    }
  };
  const skills = (dir, kind) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const f = path.join(dir, e.name, 'SKILL.md');
      if (e.isDirectory() && fs.existsSync(f)) out.push({ name: e.name, desc: frontDesc(f), kind });
    }
  };
  const root = path.join(os.homedir(), '.claude');
  walk(path.join(root, 'commands'), '', 'command'); skills(path.join(root, 'skills'), 'skill');
  walk(path.join(cwd, '.claude', 'commands'), '', 'project'); skills(path.join(cwd, '.claude', 'skills'), 'project skill');
  return out;
}

const fileListCache = new Map(); // root -> { at, files }
async function listFiles(cwd) {
  const root = (await repoRoot(cwd)) || cwd;
  const hit = fileListCache.get(root);
  if (hit && Date.now() - hit.at < 15000) return { root, files: hit.files };
  let files = [];
  try {
    files = (await runGit(root, ['ls-files', '-co', '--exclude-standard', '-z'], 16 << 20)).split('\0').filter(Boolean);
  } catch {
    const stack = [['', 0]];
    while (stack.length && files.length < 20000) {
      const [rel, depth] = stack.pop();
      let ents; try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
      for (const e of ents) {
        if (e.name === 'node_modules' || e.name.startsWith('.git')) continue;
        if (e.isDirectory()) { if (depth < 5) stack.push([path.join(rel, e.name), depth + 1]); }
        else files.push(path.join(rel, e.name));
      }
    }
  }
  fileListCache.set(root, { at: Date.now(), files });
  return { root, files };
}

app.get('/api/sessions/:id/complete', async (req, res) => {
  try {
    const cwd = sessionCwd(req.params.id);
    if (!cwd) return res.status(404).json({ error: 'Unknown session.' });
    const q = String(req.query.q || '').toLowerCase().slice(0, 100);
    if (req.query.kind === 'slash') {
      const all = [...customCommands(cwd), ...BUILTIN_SLASH];
      const seen = new Set();
      const items = all.filter((c) => !seen.has(c.name) && seen.add(c.name))
        .filter((c) => c.name.toLowerCase().includes(q))
        .sort((a, b) => (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name))
        .slice(0, 30)
        .map((c) => ({ label: `/${c.name}`, insert: `/${c.name} `, desc: c.desc, kind: c.kind }));
      return res.json({ items });
    }
    if (req.query.kind === 'file') {
      const { root, files } = await listFiles(cwd);
      const scored = [];
      for (const f of files) {
        const lf = f.toLowerCase();
        const i = lf.indexOf(q);
        if (q && i < 0) continue;
        const base = lf.slice(lf.lastIndexOf('/') + 1);
        const stem = base.replace(/\.[^.]*$/, '');
        scored.push([q ? (stem === q || base === q ? 0 : base.startsWith(q) ? 1 : base.includes(q) ? 2 : 3) * 1000 + f.length : f.length, f]);
      }
      scored.sort((a, b) => a[0] - b[0]);
      const items = scored.slice(0, 12).map(([, f]) => {
        const rel = path.relative(cwd, path.join(root, f));
        return { label: rel, insert: `@${rel} `, kind: 'file' };
      });
      return res.json({ items });
    }
    res.status(400).json({ error: 'bad kind' });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

// ---------- pending action: what Claude is asking to do (edit diff / command) ----------
// Claude Code only writes a tool call to the transcript after you approve it, so the pending change is
// read from the permission dialog on the session's terminal screen and rebuilt as a diff.
const DIFF_ROW = /^\s*(\d+)\s([+\- ])(.*)$/;
function parsePaneDialog(text) {
  const lines = text.split('\n').map((l) => l.replace(/\s+$/, ''));
  let q = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*(?:[❯>]\s*)?Do you want to /.test(lines[i])) { q = i; break; }
  if (q < 0) return null;
  const question = lines[q].trim();
  const em = question.match(/Do you want to (make this edit to|create|overwrite|write to)\s+(.+?)\?\s*$/i);
  if (em) {
    const verb = /create/i.test(em[1]) ? 'create' : /overwrite|write to/i.test(em[1]) ? 'overwrite' : 'edit';
    const rules = [];
    for (let i = q - 1; i >= 0 && rules.length < 2; i--) if (/╌{5,}/.test(lines[i])) rules.push(i);
    if (rules.length < 2) return null;
    const rows = lines.slice(rules[1] + 1, rules[0]);
    const hunks = []; let cur = null, last = null, add = 0, del = 0;
    for (const r of rows) {
      const m = r.match(DIFF_ROW);
      if (!m) { cur = null; continue; } // "…" gaps and wrapped fragments break the hunk
      const no = +m[1], mark = m[2];
      if (!cur || (last != null && no > last + 1)) { cur = { start: no, rows: [] }; hunks.push(cur); }
      cur.rows.push(mark + m[3]); last = no;
      if (mark === '+') add++; else if (mark === '-') del++;
    }
    if (!hunks.length) return null;
    const diff = hunks.map((h) => {
      const oldN = h.rows.filter((x) => x[0] !== '+').length, newN = h.rows.filter((x) => x[0] !== '-').length;
      return [`@@ -${h.start},${oldN} +${h.start},${newN} @@`, ...h.rows].join('\n');
    }).join('\n');
    return { kind: 'edit', verb, file: em[2].trim(), status: verb === 'create' ? 'A' : 'M', add, del, diff, note: verb === 'overwrite' ? 'Overwrites the file' : null };
  }
  const bash = lines.slice(0, q).map((l, i) => [l, i]).reverse().find(([l]) => /^\s*Bash command\s*$/.test(l));
  if (bash) {
    const body = lines.slice(bash[1] + 1, q);
    while (body.length && !body[0].trim()) body.shift();
    while (body.length && !body[body.length - 1].trim()) body.pop();
    const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length), 99);
    if (body.length) return { kind: 'command', name: 'Bash', command: body.map((l) => l.slice(indent === 99 ? 0 : indent)).join('\n').slice(0, 4000) };
  }
  return null;
}

// The faded suggested next message in Claude's own input box (see suggest.js), or null. Only looked for while
// Claude is idle: while it works or asks something, the box is not offering one.
app.get('/api/sessions/:id/suggestion', async (req, res) => {
  try {
    const { id } = req.params;
    if (!ID_RE.test(id) || !loadMeta()[id]) return res.status(404).json({ error: 'Unknown session.' });
    if (!(await liveSessions()).has(id) || deriveStatus(id) !== 'idle') return res.json({ suggestion: null });
    const { stdout } = await tmux('capture-pane', '-p', '-e', '-t', id);
    res.json({ suggestion: parseSuggestion(stdout) });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

app.get('/api/sessions/:id/pending', async (req, res) => {
  try {
    const { id } = req.params;
    if (!ID_RE.test(id) || !loadMeta()[id]) return res.status(404).json({ error: 'Unknown session.' });
    if (!(await liveSessions()).has(id)) return res.json({ pending: null });
    const { stdout } = await tmux('capture-pane', '-p', '-t', id, '-S', '-400');
    res.json({ pending: parsePaneDialog(stdout) });
  } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

// ---------- fork: new session that continues a copy of this conversation ----------
app.post('/api/sessions/:id/fork', async (req, res) => {
  try {
    const { id } = req.params;
    const m = ID_RE.test(id) ? loadMeta()[id] : null;
    if (!m) return res.status(404).json({ error: 'Unknown session.' });
    const convo = convoOf(id, m);
    if (!convo || !UUID_RE.test(convo)) return res.status(409).json({ error: 'This session has no conversation to fork yet.' });
    const name = `${m.name} (fork)`.slice(0, 40);
    res.json({ id: await startSession(name, m.cwd, ['--resume', convo, '--fork-session']) });
  } catch (e) { res.status(500).json({ error: String(e.stderr || e.message || e) }); }
});

// ---------- WebSocket terminal bridge ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const origin = req.headers.origin || '';
  const m = url.pathname.match(/^\/term\/([A-Za-z0-9_-]{1,64})$/);
  if (!m || !allowedHosts.has(req.headers.host || '') ||
      !allowedHosts.has(origin.replace(/^https?:\/\//, ''))) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => bridge(ws, m[1]));
});

async function bridge(ws, id) {
  // Listen before any await: the browser sends its size the moment the socket opens, and a message
  // that arrives while we are still checking the session would be lost, leaving a tiny terminal.
  let term = null;
  let closed = false;
  let size = { cols: 120, rows: 30 };
  const pendingInput = [];
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.t === 'i' && typeof msg.d === 'string') {
      if (term) term.write(msg.d); else pendingInput.push(msg.d);
    } else if (msg.t === 'r') {
      size = { cols: Math.max(2, Math.min(500, msg.cols | 0)), rows: Math.max(2, Math.min(200, msg.rows | 0)) };
      try { term?.resize(size.cols, size.rows); } catch { /* exited */ }
    }
  });
  // Detach only: the tmux session (and Claude) keeps running.
  ws.on('close', () => { closed = true; try { term?.kill(); } catch { /* gone */ } });

  const live = await liveSessions();
  if (closed) return; // the browser left while we were checking: don't leave a stray tmux client behind
  if (!live.has(id) || !loadMeta()[id]) { ws.close(1008, 'no such session'); return; }

  term = pty.spawn('tmux', ['-L', SOCKET, 'attach-session', '-t', id], {
    name: 'xterm-256color',
    cols: size.cols,
    rows: size.rows,
    env: { ...process.env, TERM: 'xterm-256color' },
  });
  term.onData((d) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'o', d })); });
  term.onExit(() => ws.close());
  for (const d of pendingInput.splice(0)) term.write(d);
}

// The newest plan usage any running session reported (for a team's usage brake).
function currentLimits() {
  let best = null;
  for (const id of Object.keys(loadMeta())) {
    const snap = readSnapshot(id), r = snap?.data?.rate_limits;
    if (r && (!best || snap.updatedAt > best.at)) best = { at: snap.updatedAt, five: r.five_hour, seven: r.seven_day };
  }
  return best;
}

// Experimental features: off until turned on in Settings → Experimental. Kept here, not in the
// browser, so every browser and the API agree. Teams (with their hand-offs) is one until it is permanent.
const EXPERIMENTS_FILE = path.join(HOME, 'experiments.json');
const EXPERIMENT_DEFAULTS = { teams: false };
let experimentsNow = { ...EXPERIMENT_DEFAULTS };
try { experimentsNow = { ...EXPERIMENT_DEFAULTS, ...JSON.parse(fs.readFileSync(EXPERIMENTS_FILE, 'utf8')) }; } catch { /* none yet */ }
const teamsOn = () => !!experimentsNow.teams;
app.get('/api/experiments', (_req, res) => res.json(experimentsNow));
app.put('/api/experiments', (req, res) => {
  for (const k of Object.keys(EXPERIMENT_DEFAULTS)) if (typeof req.body?.[k] === 'boolean') experimentsNow[k] = req.body[k];
  fs.writeFileSync(EXPERIMENTS_FILE, JSON.stringify(experimentsNow, null, 2));
  if (!experimentsNow.teams) groups?.teamsOff(); // a team that is handing off stops
  res.json(experimentsNow);
});

const flows = mountFlows(app, {
  HOME, teamsOn, loadMeta, liveSessions, pollPane, deriveStatus, statusOf, startSession, sendToSession,
  paneTail: (id) => paneState.get(id)?.tail || '', replyMark, replySince, replyAfter, lastReply, turnEnded,
});

mountRelay(app, {
  HOME, ID_RE, loadMeta, liveSessions, pollPane, deriveStatus, statusOf, sendToSession, replyMark, replySince, replyAfter, lastReply,
});

// Stop a session and forget it entirely (used when a Lab idea is deleted with its folder).
async function forgetSession(id) {
  try { await tmux('kill-session', '-t', id); } catch { /* already gone */ }
  paneState.delete(id);
  const meta = loadMeta();
  delete meta[id];
  saveMeta(meta);
  try { fs.unlinkSync(path.join(SNAP_DIR, `${id}.json`)); } catch { /* none */ }
  flows.forget(id);
}

const mods = mountMods(app, { HOME, ROOT, SAFE, buildState });

// Claude accounts: more than one login to run chats on (server/accounts.js).
mountAccounts(app, {
  sessions: {
    meta: loadMeta, live: liveSessions, status: statusOf, close: closeSession, start: startSession,
    update: (fn) => { const meta = loadMeta(); fn(meta); saveMeta(meta); },
    defaultEnv: (fn) => { defaultEnvFn = typeof fn === 'function' ? fn : null; },
    accountLaunch: (fn) => { accountLaunchFn = typeof fn === 'function' ? fn : null; },
    handoff: (id) => handoffOf(id),
    // the id of the conversation a chat can continue: only one that is really on disk
    conversation: (id) => { const m = loadMeta()[id]; return m ? [convoOf(id, m), readSnapshot(id)?.data?.session_id, m.sessionId].find((sid) => sid && findTranscript(m.cwd, sid)) || null : null; },
    sendWhenReady: (id, text) => sendWhenReady({ liveSessions, loadMeta, pollPane, deriveStatus, paneTail: (x) => paneState.get(x)?.tail || '', sendToSession }, id, text),
  },
});

lab = mountLab(app, {
  HOME, ROOT, ISOLATED, SNAP_DIR, loadMeta, liveSessions, pollPane, deriveStatus, statusOf, sendToSession, startSession, forgetSession,
  paneTail: (id) => paneState.get(id)?.tail || '',
  sendKeys: (id, ...keys) => tmux('send-keys', '-t', id, ...keys),
});
groups = mountGroups(app, {
  // deriveStatus as the card shows it: background work counts as working, so a message waits for it
  HOME, HOMEDIR: os.homedir(), SETTINGS_FILE, loadMeta, liveSessions, pollPane, deriveStatus: statusOf, sendToSession, startSession,
  closeSession, resumeSession, switchModel, flows: flows.team, limits: currentLimits, teamsOn,
  updateMeta: (fn) => { const meta = loadMeta(); fn(meta); saveMeta(meta); },
  paneTail: (id) => paneState.get(id)?.tail || '',
});
const version = mountVersion(app, {
  HOME, ROOT, PORT, ISOLATED, SAFE, dataFormat, availability: lab.availability, getBuild: lab.getBuild, saveBuilds: lab.saveBuilds,
});
mountShare(app, {
  HOME, ROOT, NOTE_DIR: lab.NOTE_DIR, MY_BRANCH, stockBranch: version.stockBranch, availability: lab.availability,
  getBuild: lab.getBuild, createIdea: lab.createIdea, screenshots: lab.screenshots,
});

// Keep an idea that only adds mods/<name>: install it as a mod that survives updates (still to approve).
app.post('/api/lab/builds/:slug/install-mod', (req, res) => {
  const b = lab.getBuild(req.params.slug), name = String(req.body?.name || '');
  const from = b && path.join(b.dir, 'mods', name);
  if (!b || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(name) || !fs.existsSync(path.join(from, 'mod.json'))) return res.status(404).json({ error: 'No such mod in this idea.' });
  try { mods.install(from, name); res.json({ installed: name }); } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
});

server.listen(PORT, HOST, () => {
  console.log(`Qubic running at http://${HOST}:${PORT}${SAFE ? ' (safe mode: no mods)' : ''}`);
  const stale = outdated(ROOT);
  if (stale.length) console.warn(`Packages are out of date (${stale.slice(0, 5).join(', ')}). Run npm install, then qubic restart.`);
  // So the guard can stop exactly this server.
  fs.writeFileSync(path.join(HOME, 'server.pid'), String(process.pid));
});
// (A stale server.pid is harmless: the guard also checks the process is Qubic's server.)
// A forgotten promise (for example in a mod's server code) is logged rather than stopping Qubic, which
// would take every open window down with it. Sessions live in tmux and are not affected either way.
process.on('unhandledRejection', (e) => console.error('Unhandled error:', e?.stack || e));
