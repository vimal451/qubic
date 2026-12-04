// Qubic's own code index: a light, dependency-free map of a project (files, symbols, imports and
// where each symbol is mentioned). It is name-based, not a full compiler graph, so results are
// good leads that Claude should confirm by reading the file. The index lives under QUBIC_HOME,
// never inside the project.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const HOME = process.env.QUBIC_HOME || path.join(os.homedir(), '.qubic');
const DIR = path.join(HOME, 'index');
const SKIP_DIR = /(^|\/)(node_modules|dist|build|out|target|vendor|\.git|\.next|\.venv|venv|__pycache__|coverage|\.gradle|\.idea|\.gitnexus)(\/|$)/;
const LANG = {
  js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js',
  py: 'py', java: 'java', kt: 'kt', go: 'go', rs: 'rs', cs: 'cs', rb: 'rb', php: 'php',
};
const MAX_BYTES = 400 * 1024;
const MAX_FILES = 8000;
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'else', 'do', 'try', 'with', 'new', 'await', 'super', 'constructor']);

const git = (cwd, args) => { try { return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };

export function projectRoot(cwd) { return git(cwd, ['rev-parse', '--show-toplevel']) || path.resolve(cwd); }
export function indexFile(root) {
  return path.join(DIR, `${crypto.createHash('sha1').update(root).digest('hex').slice(0, 12)}-${path.basename(root).replace(/[^\w.-]/g, '_')}.json`);
}

function listFiles(root) {
  let rel = git(root, ['ls-files', '-co', '--exclude-standard']);
  if (rel == null) {
    rel = [];
    const walk = (d, depth) => {
      if (depth > 12 || rel.length > MAX_FILES * 2) return;
      let ents; try { ents = fs.readdirSync(path.join(root, d), { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const p = d ? `${d}/${e.name}` : e.name;
        if (SKIP_DIR.test(`${p}/`)) continue;
        if (e.isDirectory()) walk(p, depth + 1); else rel.push(p);
      }
    };
    walk('', 0);
    rel = rel.join('\n');
  }
  return String(rel).split('\n').filter((p) => p && !SKIP_DIR.test(`${p}/`) && LANG[p.split('.').pop().toLowerCase()]);
}

// ---------- symbol extraction (regex per language) ----------
function symbolsOf(lang, lines) {
  const out = [];
  const add = (name, kind, i, exported) => { if (name && name.length > 1 && !KEYWORDS.has(name)) out.push({ n: name, k: kind, l: i + 1, e: exported ? 1 : 0 }); };
  lines.forEach((ln, i) => {
    let m;
    if (lang === 'js') {
      if ((m = ln.match(/^\s*(export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([\w$]+)/))) return add(m[2], 'function', i, m[1]);
      if ((m = ln.match(/^\s*(export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([\w$]+)/))) return add(m[2], 'class', i, m[1]);
      if ((m = ln.match(/^\s*(export\s+)?(?:declare\s+)?(interface|type|enum)\s+([\w$]+)/))) return add(m[3], m[2], i, m[1]);
      if ((m = ln.match(/^\s*(export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(async\s*)?(\(|function\b|[\w$]+\s*=>)/))) return add(m[2], 'function', i, m[1]);
      if ((m = ln.match(/^\s*export\s+(?:const|let|var)\s+([\w$]+)/))) return add(m[1], 'const', i, true);
      if ((m = ln.match(/^\s{2,}(?:(?:public|private|protected|static|async|get|set|override|readonly)\s+)*([\w$]+)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::\s*[^{=]+)?\{\s*$/))) return add(m[1], 'method', i, false);
    } else if (lang === 'py') {
      if ((m = ln.match(/^\s*(?:async\s+)?def\s+(\w+)/))) return add(m[1], /^\s/.test(ln) ? 'method' : 'function', i, !m[1].startsWith('_'));
      if ((m = ln.match(/^\s*class\s+(\w+)/))) return add(m[1], 'class', i, !m[1].startsWith('_'));
    } else if (lang === 'go') {
      if ((m = ln.match(/^func\s+(?:\([^)]*\)\s*)?(\w+)/))) return add(m[1], 'function', i, /^[A-Z]/.test(m[1]));
      if ((m = ln.match(/^type\s+(\w+)\s+(struct|interface)/))) return add(m[1], m[2], i, /^[A-Z]/.test(m[1]));
    } else if (lang === 'rs') {
      if ((m = ln.match(/^\s*(pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+(\w+)/))) return add(m[2], 'function', i, m[1]);
      if ((m = ln.match(/^\s*(pub(?:\([^)]*\))?\s+)?(struct|enum|trait)\s+(\w+)/))) return add(m[3], m[2], i, m[1]);
    } else if (lang === 'kt') {
      if ((m = ln.match(/^\s*(?:(?:public|private|internal|protected|override|open|suspend|inline)\s+)*fun\s+(?:<[^>]+>\s*)?(?:[\w.]+\.)?(\w+)/))) return add(m[1], 'function', i, !/private/.test(ln));
      if ((m = ln.match(/\b(class|interface|object|enum class)\s+(\w+)/))) return add(m[2], m[1].split(' ')[0], i, !/private/.test(ln));
    } else if (lang === 'java' || lang === 'cs') {
      if ((m = ln.match(/\b(class|interface|enum|record|struct)\s+(\w+)/)) && !/^\s*(\/\/|\*)/.test(ln)) return add(m[2], m[1], i, /\bpublic\b/.test(ln));
      if ((m = ln.match(/^\s*(?:(?:public|private|protected|internal|static|final|abstract|synchronized|override|virtual|async)\s+)+[\w<>\[\],.?\s]+?\s+(\w+)\s*\([^;]*\)?\s*(?:throws\s+[\w,.\s]+)?\{?\s*$/))) return add(m[1], 'method', i, /\bpublic\b/.test(ln));
    } else if (lang === 'rb') {
      if ((m = ln.match(/^\s*def\s+(?:self\.)?(\w+[?!]?)/))) return add(m[1], 'method', i, true);
      if ((m = ln.match(/^\s*(class|module)\s+([\w:]+)/))) return add(m[2].split('::').pop(), m[1], i, true);
    } else if (lang === 'php') {
      if ((m = ln.match(/^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+(\w+)/))) return add(m[1], 'function', i, !/private/.test(ln));
      if ((m = ln.match(/^\s*(?:abstract\s+|final\s+)?(class|interface|trait)\s+(\w+)/))) return add(m[2], m[1], i, true);
    }
  });
  return out;
}

// ---------- imports ----------
const JS_EXT = ['', '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '/index.js', '/index.ts', '/index.tsx', '/index.jsx'];
function importsOf(lang, file, text, fileSet, byBase) {
  const found = new Set(), ext = new Set();
  const dir = path.posix.dirname(file);
  const hit = (p) => { if (fileSet.has(p)) { found.add(p); return true; } return false; };
  if (lang === 'js') {
    const re = /(?:from\s+|import\s*\(\s*|import\s+|require\(\s*)['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(text))) {
      const spec = m[1];
      if (spec.startsWith('.')) {
        const base = path.posix.normalize(path.posix.join(dir, spec));
        const stripped = base.replace(/\.(m?js|cjs)$/, '');
        if (!JS_EXT.some((e) => hit(base + e)) ) JS_EXT.some((e) => hit(stripped + e));
      } else ext.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
    }
  } else if (lang === 'py') {
    const re = /^\s*(?:from\s+(\.*)([\w.]*)\s+import|import\s+([\w.]+))/gm;
    let m;
    while ((m = re.exec(text))) {
      const dots = m[1] || '', mod = (m[2] || m[3] || '').replace(/\./g, '/');
      const base = dots ? path.posix.normalize(path.posix.join(dir, ...Array(dots.length - 1).fill('..'), mod)) : mod;
      if (!(hit(`${base}.py`) || hit(`${base}/__init__.py`) || (!dots && (hit(`src/${base}.py`) || hit(`src/${base}/__init__.py`))))) { if (!dots) ext.add((m[2] || m[3]).split('.')[0]); }
    }
  } else if (lang === 'java' || lang === 'kt') {
    const re = /^\s*import\s+(?:static\s+)?([\w.]+?)(?:\.\*)?;?\s*$/gm;
    let m;
    while ((m = re.exec(text))) {
      const cls = m[1].split('.').pop(), cands = byBase.get(cls);
      if (cands) cands.forEach((p) => found.add(p)); else ext.add(m[1].split('.').slice(0, 2).join('.'));
    }
  }
  found.delete(file);
  return { imports: [...found], ext: [...ext].slice(0, 12) };
}

// ---------- build ----------
export function buildIndex(root) {
  const t0 = Date.now();
  const rels = listFiles(root).slice(0, MAX_FILES);
  const fileSet = new Set(rels), byBase = new Map();
  rels.forEach((p) => { const b = path.posix.basename(p).replace(/\.[^.]+$/, ''); (byBase.get(b) || byBase.set(b, []).get(b)).push(p); });
  const files = {}, texts = {};
  for (const rel of rels) {
    let text;
    try { const st = fs.statSync(path.join(root, rel)); if (st.size > MAX_BYTES) continue; text = fs.readFileSync(path.join(root, rel), 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    if (text.length / Math.max(1, lines.length) > 300) continue; // minified / generated
    const lang = LANG[rel.split('.').pop().toLowerCase()];
    files[rel] = { lang, lines: lines.length, syms: symbolsOf(lang, lines), ...importsOf(lang, rel, text, fileSet, byBase) };
    texts[rel] = lines;
  }
  // where each defined name is mentioned (outside its own definition line)
  const names = new Set();
  Object.values(files).forEach((f) => f.syms.forEach((s) => { if (s.n.length >= 3) names.add(s.n); }));
  const idRe = /[A-Za-z_$][\w$]*/g;
  for (const [rel, lines] of Object.entries(texts)) {
    const defs = new Set(files[rel].syms.map((s) => `${s.n}:${s.l}`));
    const refs = Object.create(null); // names like "constructor" or "toString" must not hit Object.prototype
    lines.forEach((ln, i) => {
      if (ln.length > 600) return;
      const seen = new Set();
      for (const w of ln.match(idRe) || []) {
        if (!names.has(w) || seen.has(w) || defs.has(`${w}:${i + 1}`)) continue;
        seen.add(w);
        const a = refs[w] || (refs[w] = []);
        if (a.length < 8) a.push(i + 1);
      }
    });
    if (Object.keys(refs).length) files[rel].refs = refs;
  }
  const symbols = Object.values(files).reduce((n, f) => n + f.syms.length, 0);
  const idx = { v: 1, root, builtAt: new Date().toISOString(), head: git(root, ['rev-parse', 'HEAD']), ms: Date.now() - t0, files, stats: { files: Object.keys(files).length, symbols } };
  fs.mkdirSync(DIR, { recursive: true });
  const f = indexFile(root), tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(idx));
  fs.renameSync(tmp, f);
  return idx;
}

export function loadIndex(root) {
  try {
    const idx = JSON.parse(fs.readFileSync(indexFile(root), 'utf8'));
    for (const f of Object.values(idx.files)) if (f.refs) f.refs = Object.assign(Object.create(null), f.refs); // JSON gives plain objects
    return idx;
  } catch { return null; }
}
export function indexStatus(root) {
  let st; try { st = fs.statSync(indexFile(root)); } catch { return null; }
  const idx = loadIndex(root);
  if (!idx) return null;
  const head = git(root, ['rev-parse', 'HEAD']);
  return { builtAt: idx.builtAt, stats: idx.stats, stale: !!(head && idx.head && head !== idx.head), bytes: st.size, ms: idx.ms };
}

// ---------- queries (return plain text for the terminal / Claude) ----------
const importers = (idx) => {
  const rev = Object.create(null);
  for (const [p, f] of Object.entries(idx.files)) f.imports.forEach((q) => (rev[q] ||= []).push(p));
  return rev;
};
const inbound = (idx, rev) => {
  const n = Object.create(null);
  for (const f of Object.values(idx.files)) for (const w of Object.keys(f.refs || {})) n[w] = (n[w] || 0) + 1;
  return (p) => (rev[p]?.length || 0) * 2 + idx.files[p].syms.reduce((s, y) => s + (n[y.n] || 0), 0) / 4;
};
const where = (f, line) => { let best = null; for (const s of f.syms) if (s.l <= line && (!best || s.l > best.l)) best = s; return best ? ` in ${best.n}` : ''; };

export function runQuery(idx, cmd, arg = '') {
  const files = idx.files, out = [];
  const q = arg.trim();
  if (cmd === 'map') {
    const rev = importers(idx), score = inbound(idx, rev);
    const dirs = new Map();
    for (const p of Object.keys(files)) { const d = path.posix.dirname(p); (dirs.get(d) || dirs.set(d, []).get(d)).push(p); }
    out.push(`Project map: ${idx.stats.files} files, ${idx.stats.symbols} symbols (built ${idx.builtAt.slice(0, 16).replace('T', ' ')})`);
    [...dirs.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 60).forEach(([d, ps]) => {
      out.push(`\n${d === '.' ? '(root)' : d}/`);
      ps.sort((a, b) => score(b) - score(a)).slice(0, 8).forEach((p) => {
        const sy = files[p].syms;
        const pub = sy.filter((s) => s.e || s.k === 'class');
        const top = (pub.length ? pub : sy.filter((s) => s.k !== 'method')).slice(0, 6).map((s) => s.n).join(', ');
        out.push(`  ${path.posix.basename(p)}${top ? `  — ${top}` : ''}`);
      });
      if (ps.length > 8) out.push(`  … +${ps.length - 8} more`);
    });
  } else if (cmd === 'find') {
    if (!q) return 'usage: find <name>';
    const lq = q.toLowerCase(), hits = [];
    for (const [p, f] of Object.entries(files)) for (const s of f.syms) {
      const ln = s.n.toLowerCase();
      const rank = ln === lq ? 0 : ln.startsWith(lq) ? 1 : ln.includes(lq) ? 2 : -1;
      if (rank >= 0) hits.push({ rank, s, p });
    }
    for (const p of Object.keys(files)) if (p.toLowerCase().includes(lq)) hits.push({ rank: 3, file: p });
    hits.sort((a, b) => a.rank - b.rank);
    hits.slice(0, 30).forEach((h) => out.push(h.file ? `file      ${h.file}` : `${h.s.k.padEnd(10)}${h.s.n}  ${h.p}:${h.s.l}${h.s.e ? '  (exported)' : ''}`));
    if (!hits.length) out.push(`No symbol or file matching "${q}".`);
    else if (hits.length > 30) out.push(`… ${hits.length - 30} more, narrow the name`);
  } else if (cmd === 'callers') {
    if (!q) return 'usage: callers <name>';
    const defs = [];
    for (const [p, f] of Object.entries(files)) f.syms.filter((s) => s.n === q).forEach((s) => defs.push(`${p}:${s.l}`));
    out.push(defs.length ? `${q} is defined at: ${defs.join(', ')}` : `No definition of "${q}" found (showing mentions).`);
    let n = 0;
    for (const [p, f] of Object.entries(files)) {
      const ls = f.refs?.[q]; if (!ls) continue;
      n++; if (n <= 40) out.push(`  ${p}: ${ls.map((l) => `${l}${where(f, l)}`).join(', ')}`);
    }
    out.push(n ? `${n} file(s) mention it${n > 40 ? ' (first 40 shown)' : ''}. Name-based: confirm by reading.` : 'No other mentions.');
  } else if (cmd === 'outline') {
    const p = Object.keys(files).find((x) => x === q) || Object.keys(files).find((x) => x.endsWith(`/${q}`) || x.endsWith(q));
    if (!p) return `No file matching "${q}".`;
    out.push(`${p}  (${files[p].lines} lines)`);
    if (files[p].imports.length) out.push(`  imports: ${files[p].imports.join(', ')}`);
    if (files[p].ext.length) out.push(`  packages: ${files[p].ext.join(', ')}`);
    files[p].syms.forEach((s) => out.push(`  ${String(s.l).padStart(5)}  ${s.k.padEnd(10)}${s.n}${s.e ? '  (exported)' : ''}`));
  } else if (cmd === 'impact') {
    if (!q) return 'usage: impact <file-or-name>';
    const rev = importers(idx);
    let seeds = Object.keys(files).filter((x) => x === q || x.endsWith(`/${q}`));
    const byName = [];
    for (const [p, f] of Object.entries(files)) if (f.syms.some((s) => s.n === q)) byName.push(p);
    if (!seeds.length) seeds = byName;
    if (!seeds.length) return `No file or symbol matching "${q}".`;
    out.push(`Impact of changing ${q}  (defined in: ${seeds.join(', ')})`);
    const direct = new Set();
    if (!seeds.includes(q) || byName.length) for (const [p, f] of Object.entries(files)) if (f.refs?.[q] && !seeds.includes(p)) direct.add(p);
    seeds.forEach((s) => (rev[s] || []).forEach((p) => direct.add(p)));
    // a file target: also files that mention any symbol it defines (covers plain <script> files)
    const defCount = Object.create(null);
    for (const f of Object.values(files)) new Set(f.syms.map((y) => y.n)).forEach((n) => { defCount[n] = (defCount[n] || 0) + 1; });
    const own = new Set(); const mine = new Set();
    seeds.forEach((sf) => { if (sf === q || sf.endsWith(`/${q}`)) files[sf].syms.forEach((y) => { if (y.n.length >= 4 && y.k !== 'method' && (defCount[y.n] || 0) <= 2) own.add(y.n); }); });
    for (const [p, f] of Object.entries(files)) {
      if (seeds.includes(p)) { if (f.refs?.[q]) mine.add(p); continue; }
      for (const w of own) if (f.refs?.[w]) { direct.add(p); break; }
    }
    const seen = new Set([...seeds, ...direct]), levels = [[...direct]];
    for (let d = 0; d < 2 && levels[d]; d++) {
      const next = [];
      levels[d].forEach((p) => (rev[p] || []).forEach((x) => { if (!seen.has(x)) { seen.add(x); next.push(x); } }));
      if (next.length) levels.push(next);
    }
    const names = ['Direct (mention it or import the file)', 'One step further (import those)', 'Two steps further'];
    levels.forEach((l, i) => { if (l.length) { out.push(`\n${names[i]}: ${l.length}`); l.slice(0, 25).forEach((p) => out.push(`  ${p}`)); if (l.length > 25) out.push(`  … +${l.length - 25} more`); } });
    if (!direct.size) out.push(mine.size ? 'Only used inside its own file.' : 'Nothing else mentions or imports it.');
    out.push('\nName and import based, so dynamic use is not seen. Confirm by reading.');
  } else {
    return 'commands: map | find <name> | callers <name> | outline <file> | impact <file-or-name> | status | reindex';
  }
  return out.join('\n');
}

// ---------- structured data for the visual view ----------
const topDir = (p) => { const parts = p.split('/'); return parts.length > 2 ? parts.slice(0, 2).join('/') : parts.length > 1 ? parts[0] : '(root)'; };

// Files as nodes, "A depends on B" as edges: A imports B ("i"), or A mentions a symbol B defines ("r").
export function graphData(idx, limit = 400) {
  const files = idx.files, paths = Object.keys(files);
  const defCount = Object.create(null), defIn = Object.create(null);
  for (const [p, f] of Object.entries(files)) for (const n of new Set(f.syms.map((y) => y.n))) { defCount[n] = (defCount[n] || 0) + 1; (defIn[n] ||= []).push(p); }
  const w = new Map(); // "a\tb" -> { k, w }
  const edge = (a, b, k, inc = 1) => {
    if (a === b) return;
    const key = `${a}\t${b}`, e = w.get(key);
    if (e) { e.w += inc; if (k === 'i') e.k = 'i'; } else w.set(key, { k, w: inc });
  };
  for (const [p, f] of Object.entries(files)) {
    f.imports.forEach((q) => edge(p, q, 'i', 2));
    for (const name of Object.keys(f.refs || {})) {
      if (name.length < 4 || (defCount[name] || 0) > 2) continue;
      (defIn[name] || []).forEach((q) => edge(p, q, 'r'));
    }
  }
  const score = Object.create(null);
  for (const [key, e] of w) { const [, b] = key.split('\t'); score[b] = (score[b] || 0) + e.w; }
  const keep = paths.sort((a, b) => (score[b] || 0) - (score[a] || 0)).slice(0, limit);
  const set = new Set(keep);
  const edges = [];
  for (const [key, e] of w) { const [a, b] = key.split('\t'); if (set.has(a) && set.has(b)) edges.push({ s: a, t: b, k: e.k, w: e.w }); }
  edges.sort((a, b) => b.w - a.w);
  return {
    total: paths.length, shown: keep.length, built: idx.builtAt, stats: idx.stats,
    nodes: keep.map((p) => ({ id: p, dir: topDir(p), lang: files[p].lang, lines: files[p].lines, syms: files[p].syms.length, score: score[p] || 0, names: files[p].syms.slice(0, 300).map((y) => y.n) })),
    edges: edges.slice(0, 4000),
  };
}

export function fileInfo(idx, p) {
  const f = idx.files[p];
  if (!f) return null;
  const importedBy = [], usedBy = [], uses = Object.create(null);
  const own = new Set(f.syms.filter((y) => y.n.length >= 4).map((y) => y.n));
  for (const [q, g] of Object.entries(idx.files)) {
    if (q === p) continue;
    if (g.imports.includes(p)) importedBy.push(q);
    const hit = Object.keys(g.refs || {}).filter((n) => own.has(n));
    if (hit.length) usedBy.push({ path: q, names: hit.slice(0, 6) });
  }
  const defIn = Object.create(null);
  for (const [q, g] of Object.entries(idx.files)) for (const y of g.syms) if (q !== p && y.n.length >= 4) (defIn[y.n] ||= new Set()).add(q);
  for (const name of Object.keys(f.refs || {})) for (const q of defIn[name] || []) if (defIn[name].size <= 2) (uses[q] ||= []).push(name);
  return {
    path: p, lang: f.lang, lines: f.lines, syms: f.syms, imports: f.imports, packages: f.ext, importedBy,
    usedBy: usedBy.sort((a, b) => b.names.length - a.names.length).slice(0, 40),
    uses: Object.entries(uses).map(([q, names]) => ({ path: q, names: names.slice(0, 6) })).slice(0, 40),
  };
}
