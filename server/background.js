// A terminal can show a conversation that is not its own: /resume (or the agents list) on one that runs in the
// background makes Claude connect the terminal to it, and the terminal's own conversation stays empty.
// What Claude records about that, all read only:
//   <config>/sessions/<pid>.json   the terminal's own conversation id; "parkedJobId" while it shows another one
//   the terminal's own log         "Opening "…", running in the background (1a2b3c4d)" as its last command
//   <config>/jobs/1a2b3c4d/state.json   that background conversation's id
import fs from 'node:fs';
import path from 'node:path';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const OPENING = /<local-command-stdout>Opening "[\s\S]*", running in the background \(([0-9a-f]{8})\)<\/local-command-stdout>/;
const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// Claude's own record of the process in a terminal (null: none, or it is another process by now).
export function terminalRecord(configDir, pid, id) {
  const r = pid ? json(path.join(configDir, 'sessions', `${pid}.json`)) : null;
  return r && r.pid === pid && UUID.test(r.sessionId || '') && (!r.tmux || String(r.tmux).startsWith(`${id}:`)) ? r : null;
}

// The short id of the background conversation a log ends on: its last command opened one, and nothing was said since.
export function openedIn(text) {
  for (const line of text.split('\n').reverse()) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.isSidechain || o.isMeta) continue;
    if (o.type === 'user' || o.type === 'assistant') return null;
    if (o.type === 'system' && o.subtype === 'local_command') return String(o.content || '').match(OPENING)?.[1] || null;
  }
  return null;
}

const seen = new Map(); // log file -> { key, short }
function openedInFile(file) {
  try {
    const st = fs.statSync(file), key = `${st.mtimeMs}:${st.size}`, hit = seen.get(file);
    if (hit?.key === key) return hit.short;
    const len = Math.min(st.size, 64 * 1024), buf = Buffer.alloc(len), fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, st.size - len); } finally { fs.closeSync(fd); }
    const short = openedIn(buf.toString('utf8'));
    seen.set(file, { key, short });
    return short;
  } catch { return null; }
}

// The background conversation shown instead of the one in `file`, or null. record: terminalRecord() when the
// session runs. A record without parkedJobId means the terminal is back on its own conversation.
export function shownInstead(configDir, file, record) {
  if (!file || (record && !record.parkedJobId)) return null;
  const short = openedInFile(file);
  if (!short) return null;
  const sid = json(path.join(configDir, 'jobs', short, 'state.json'))?.sessionId;
  if (UUID.test(sid || '')) return sid;
  try { // the job is gone: its log is still there, next to this one
    const f = fs.readdirSync(path.dirname(file)).find((x) => x.startsWith(`${short}-`) && UUID.test(x.replace(/\.jsonl$/, '')));
    return f ? f.replace(/\.jsonl$/, '') : null;
  } catch { return null; }
}
