// Claude Code shows a suggested next message in its input box, faded, after a turn ("run the tests"; accept
// it with Tab). On a plain screen capture it looks like typed text, so this reads a capture that keeps the
// styling (`tmux capture-pane -e`) and returns the text only when all of it is drawn faded: faint (SGR 2),
// bright black (90) or a mid grey. Typed text is drawn in the normal colour, so it is never taken for one.
// The first character may be drawn inverted: that is the cursor sitting on it.
const SGR = /\x1b\[([0-9;:]*)m/y;
const ANY_ESC = /\x1b\[[0-9;?:]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/y;
const RULE = /^[─━]{20,}$/;

// A grey that is not the normal text colour: white, black and every colour are left out.
function isGrey(fg) {
  if (!fg) return false;
  if (fg.n != null) return fg.n === 8 || (fg.n >= 239 && fg.n <= 250); // bright black, or the middle of the grey ramp
  const { r, g, b } = fg;
  return Math.max(r, g, b) - Math.min(r, g, b) <= 10 && r >= 70 && r <= 190;
}

function applySgr(style, params) {
  const p = params.split(/[;:]/).map((x) => (x === '' ? 0 : Number(x)));
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === 0) { style.dim = false; style.inv = false; style.fg = null; }
    else if (c === 2) style.dim = true;
    else if (c === 22) style.dim = false;
    else if (c === 7) style.inv = true;
    else if (c === 27) style.inv = false;
    else if (c === 39) style.fg = null;
    else if (c === 90) style.fg = { n: 8 };
    else if ((c >= 30 && c <= 37) || (c >= 91 && c <= 97)) style.fg = { n: -1 }; // a real colour, or the normal bright white
    else if (c === 38 && p[i + 1] === 5) { style.fg = { n: p[i + 2] }; i += 2; }
    else if (c === 38 && p[i + 1] === 2) { style.fg = { r: p[i + 2], g: p[i + 3], b: p[i + 4] }; i += 4; }
  }
}

// The cells of one line as [char, faded, inverted], styled as the capture draws them.
function cells(line) {
  const out = [], style = { dim: false, inv: false, fg: null };
  for (let i = 0; i < line.length;) {
    if (line[i] === '\x1b') {
      SGR.lastIndex = i;
      const m = SGR.exec(line);
      if (m) { applySgr(style, m[1]); i = SGR.lastIndex; continue; }
      ANY_ESC.lastIndex = i;
      const o = ANY_ESC.exec(line);
      i = o ? ANY_ESC.lastIndex : i + 1;
      continue;
    }
    const ch = String.fromCodePoint(line.codePointAt(i));
    out.push([ch, style.dim || isGrey(style.fg), style.inv]);
    i += ch.length;
  }
  return out;
}

export function parseSuggestion(screen) {
  const lines = String(screen || '').split('\n').map(cells);
  // The input box sits between the last two horizontal rules (the upper one may end with the git branch).
  const rules = [];
  lines.forEach((cs, i) => { if (/^[─━]{20,}/.test(cs.map((c) => c[0]).join('').trim())) rules.push(i); });
  if (rules.length < 2) return null;
  const body = lines.slice(rules[rules.length - 2] + 1, rules[rules.length - 1]);
  const prompt = body[0]?.findIndex((c) => c[0] === '❯');
  if (prompt == null || prompt < 0) return null;
  const rows = [body[0].slice(prompt + 1), ...body.slice(1)]; // what is in the box, row by row
  const solid = rows.flat().filter((c) => c[0].trim());
  if (!solid.length) return null; // empty box
  if (!solid.every(([, faded, inverted], i) => faded || (i === 0 && inverted))) return null; // some of it is real text
  const text = rows.map((cs) => cs.map((c) => c[0]).join('').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
  if (/^Try "/.test(text)) return null; // the hint in an empty box is not a message
  return text.slice(0, 300);
}
