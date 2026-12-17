// Sending a session its first message: wait until Claude shows its own input box and has been quiet
// for a moment, then type the text once. Used by Lab (an idea's goal) and Teams (the team's goal).
// While Claude asks something first (such as "trust this folder"), the state is 'trust'.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

import { geminiReady } from './agents.js';

// Where the screen shows Claude's own input box, so a message can be typed into it.
// A divider wider than the pane wraps onto more lines (a session's window was made narrower and
// the screen not drawn again yet): consecutive divider lines count as one.
export function hasInputBox(screen) {
  const lines = screen.split('\n');
  // Claude can write the git branch into the divider: "──── main ─".
  const isRule = (l) => /^[─━]+(?: \S(?:.*\S)? [─━]+)?$/.test(l.trim());
  const rules = []; // [first line, last line] of each divider
  lines.forEach((l, i) => {
    if (!isRule(l)) return;
    const last = rules[rules.length - 1];
    if (last && last[1] === i - 1) last[1] = i; else rules.push([i, i]);
  });
  const wide = rules.filter(([a, b]) => b > a || lines[a].trim().length >= 20);
  if (wide.length < 2) return false;
  const top = wide[wide.length - 2], bottom = wide[wide.length - 1];
  return bottom[0] > top[1] + 1 && /^\s*❯/.test(lines[top[1] + 1]);
}

// Resolves true once Claude shows its input box and has been idle for a moment (false: gave up).
export async function whenReady(d, session, { wait = 10 * 60000, setState = () => {}, stillWanted = () => true } = {}) {
  const end = Date.now() + wait;
  let idleSince = 0;
  try {
    for (;;) {
      if (!stillWanted() || !(await d.liveSessions()).has(session) || d.loadMeta()[session]?.closedAt) return false;
      await d.pollPane(session);
      const st = d.deriveStatus(session);
      setState(st === 'waiting' ? 'trust' : 'waiting');
      if (st === 'idle' && (d.loadMeta()[session]?.agent === 'gemini' ? geminiReady(d.paneTail(session)) : hasInputBox(d.paneTail(session)))) {
        if (!idleSince) idleSince = Date.now();
        if (Date.now() - idleSince > 1500) return true;
      } else idleSince = 0;
      if (Date.now() > end) return false;
      await sleep(1000);
    }
  } catch { return false; }
}

// d: { liveSessions, loadMeta, pollPane, deriveStatus, paneTail, sendToSession }.
// setState(state) is told 'waiting', 'trust', 'sent' or 'unsent'. Resolves with the last state.
export async function sendWhenReady(d, session, text, { wait = 10 * 60000, setState = () => {}, stillWanted = () => true } = {}) {
  let state = null;
  const set = (s) => { if (s !== state) { state = s; setState(s); } };
  const live = async () => (await d.liveSessions()).has(session) && !d.loadMeta()[session]?.closedAt;
  try {
    set('waiting');
    const end = Date.now() + wait;
    let idleSince = 0;
    for (;;) {
      if (!stillWanted()) return state;
      if (!(await live())) { set('unsent'); return state; }
      await d.pollPane(session);
      const st = d.deriveStatus(session);
      set(st === 'waiting' ? 'trust' : 'waiting');
      if (st === 'idle' && (d.loadMeta()[session]?.agent === 'gemini' ? geminiReady(d.paneTail(session)) : hasInputBox(d.paneTail(session)))) {
        if (!idleSince) idleSince = Date.now();
        if (Date.now() - idleSince > 1500) {
          const out = await d.sendToSession(session, text);
          if (out.code === 200) { set('sent'); return state; }
          idleSince = 0;
        }
      } else idleSince = 0;
      if (Date.now() > end) { set('unsent'); return state; }
      await sleep(1000);
    }
  } catch { set('unsent'); return state; }
}
