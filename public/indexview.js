// Index tab: a map of the project's files and how they depend on each other (from Qubic's code index).
const iv = {
  id: null, data: null, nodes: [], byId: new Map(), edges: [], sel: null, hover: null, q: '', solo: null, impact: false,
  f: null, fopen: false, view: { x: 0, y: 0, k: 1 }, alpha: 0, raf: 0, size: { w: 0, h: 0 }, limit: 400, info: null, drag: null, hl: null,
};
const ivCanvas = $('idxCanvas'), ivCtx = ivCanvas.getContext('2d'), ivSide = $('idxSide'), ivTip = $('idxTip');
const dirHue = (d) => { let h = 0; for (const c of d) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const baseName = (p) => p.split('/').pop();
const ivDefaultF = () => ({ kinds: { i: true, r: true }, hideLang: new Set(), hideDir: new Set(), minDeg: 0, noIso: false, focus: 0 });
const LANG_NAME = { js: 'JS / TS', py: 'Python', java: 'Java', kt: 'Kotlin', go: 'Go', rs: 'Rust', cs: 'C#', rb: 'Ruby', php: 'PHP' };

async function loadIndexView(force) {
  if (!openId) return;
  const id = openId;
  if (!force && iv.id === id && iv.data) { ivResize(); ivKick(0.3); ivSideDraw(); return; }
  iv.id = id; iv.data = null; iv.sel = null; iv.info = null; iv.hl = null; iv.f = ivDefaultF(); iv.q = '';
  ivSide.replaceChildren(el('div', 'iv-empty', 'Loading…'));
  let st = null;
  try { st = await api('GET', `/api/sessions/${id}/index`); } catch { /* ignore */ }
  if (iv.id !== id) return;
  if (!st || !st.indexed) { ivEmpty(st); return; }
  try { iv.data = await api('GET', `/api/sessions/${id}/index/graph?limit=${iv.limit}`); } catch (e) { ivSide.replaceChildren(el('div', 'iv-empty', e.message)); return; }
  if (iv.id !== id) return;
  ivInit();
  ivResize(); ivSideDraw(); ivKick(1);
}
function ivEmpty(st) {
  ivCtx.clearRect(0, 0, ivCanvas.width, ivCanvas.height);
  const box = el('div', 'iv-empty');
  box.append(el('b', null, st?.running ? 'Indexing…' : 'This project is not indexed'),
    el('p', null, 'Index it to see a map of its files and how they depend on each other.'));
  if (!st?.running) {
    const b = el('button', 'solid', 'Index project'); b.type = 'button';
    b.onclick = async () => { b.disabled = true; await gnBuild(); iv.poll = setInterval(async () => { await gnLoad(true); if (gn.st && !gn.st.running) { clearInterval(iv.poll); loadIndexView(true); } }, 1200); };
    box.append(b);
  }
  ivSide.replaceChildren(box);
}
function ivInit() {
  const dirs = [...new Set(iv.data.nodes.map((n) => n.dir))].sort();
  const anchor = new Map(dirs.map((d, i) => [d, { x: Math.cos((i / dirs.length) * 6.283) * 260, y: Math.sin((i / dirs.length) * 6.283) * 200 }]));
  iv.nodes = iv.data.nodes.map((n, i) => {
    const a = anchor.get(n.dir), ang = i * 2.399;
    return { ...n, x: a.x + Math.cos(ang) * (20 + (i % 9) * 6), y: a.y + Math.sin(ang) * (20 + (i % 9) * 6), vx: 0, vy: 0, r: Math.min(15, 3.5 + Math.sqrt(n.score) * 1.1), hue: dirHue(n.dir), a, fixed: false, lname: n.id.toLowerCase(), names: n.names.map((x) => x.toLowerCase()) };
  });
  [...iv.nodes].sort((a, b) => b.score - a.score).slice(0, 10).forEach((n) => { n.top = true; });
  iv.byId = new Map(iv.nodes.map((n) => [n.id, n]));
  iv.edges = iv.data.edges.map((e) => ({ s: iv.byId.get(e.s), t: iv.byId.get(e.t), k: e.k, w: e.w })).filter((e) => e.s && e.t);
  iv.out = new Map(); iv.inn = new Map();
  iv.edges.forEach((e) => { (iv.out.get(e.s.id) || iv.out.set(e.s.id, []).get(e.s.id)).push(e.t.id); (iv.inn.get(e.t.id) || iv.inn.set(e.t.id, []).get(e.t.id)).push(e.s.id); });
  iv.maxDeg = 0; iv.nodes.forEach((n) => { n.deg = (iv.out.get(n.id)?.length || 0) + (iv.inn.get(n.id)?.length || 0); iv.maxDeg = Math.max(iv.maxDeg, n.deg); });
  ivRefilter(false);
  iv.alpha = 1;                                     // settle the layout up front, then fit it to the canvas
  for (let i = 0, n = iv.nodes.length > 900 ? 70 : 160; i < n; i++) { ivStep(); iv.alpha *= iv.nodes.length > 900 ? 0.94 : 0.975; }
  iv.alpha = 0; iv.fitted = false; iv.touched = false;
}
// Which nodes and edges are shown, from the filters. Hidden nodes keep their place but are skipped everywhere.
function ivRefilter(relayout) {
  const f = iv.f, N = iv.nodes;
  N.forEach((n) => { n.vis = !f.hideDir.has(n.dir) && !f.hideLang.has(n.lang); n.deg = 0; });
  for (const e of iv.edges) if (f.kinds[e.k] && e.s.vis && e.t.vis) { e.s.deg++; e.t.deg++; }
  N.forEach((n) => { if (n.vis && (n.deg < f.minDeg || (f.noIso && n.deg === 0))) n.vis = false; });
  if (iv.sel && f.focus) {                                   // only the selected file and what touches it
    const keep = new Set([iv.sel.id]); let layer = [iv.sel.id];
    for (let d = 0; d < f.focus; d++) {
      const next = [];
      for (const e of iv.edges) {
        if (!f.kinds[e.k] || !e.s.vis || !e.t.vis) continue;
        if (layer.includes(e.s.id) && !keep.has(e.t.id)) { keep.add(e.t.id); next.push(e.t.id); }
        if (layer.includes(e.t.id) && !keep.has(e.s.id)) { keep.add(e.s.id); next.push(e.s.id); }
      }
      layer = next;
    }
    N.forEach((n) => { n.vis = n.vis && keep.has(n.id); });
    iv.sel.vis = true;
  }
  for (const e of iv.edges) e.on = !!(f.kinds[e.k] && e.s.vis && e.t.vis);
  iv.visCount = N.filter((n) => n.vis).length;
  if (relayout && iv.visCount) {
    iv.alpha = 0.8;
    for (let i = 0; i < 90; i++) { ivStep(); iv.alpha *= 0.96; }
    iv.alpha = 0;
    if (!iv.touched) ivFit();
  }
}
function ivFilterCount() {
  const f = iv.f;
  return (f.kinds.i ? 0 : 1) + (f.kinds.r ? 0 : 1) + f.hideLang.size + f.hideDir.size + (f.minDeg ? 1 : 0) + (f.noIso ? 1 : 0) + (f.focus ? 1 : 0);
}
function ivFit() {
  const { w, h } = iv.size; if (!iv.nodes.length || !w) return;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const n of iv.nodes) { if (!n.vis) continue; x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
  const k = Math.max(0.25, Math.min(1.6, 0.88 * Math.min(w / Math.max(40, x1 - x0), h / Math.max(40, y1 - y0))));
  iv.view = { x: -(x0 + x1) / 2, y: -(y0 + y1) / 2, k }; iv.fitted = true;
}

// ---- layout: a small force simulation (links pull, nodes push, folders cluster) ----
function ivStep() {
  const N = iv.nodes, a = iv.alpha;
  for (let i = 0; i < N.length; i++) {
    const p = N[i];
    if (!p.vis) continue;
    for (let j = i + 1; j < N.length; j++) {
      const q = N[j]; if (!q.vis) continue; let dx = p.x - q.x, dy = p.y - q.y, d2 = dx * dx + dy * dy;
      if (d2 > 250000) continue;
      if (d2 < 1) { dx = Math.random() - .5; dy = Math.random() - .5; d2 = 1; }
      const f = (2600 / d2) * a, d = Math.sqrt(d2);
      p.vx += (dx / d) * f; p.vy += (dy / d) * f; q.vx -= (dx / d) * f; q.vy -= (dy / d) * f;
    }
    p.vx += (p.a.x - p.x) * 0.012 * a; p.vy += (p.a.y - p.y) * 0.012 * a;   // folder cluster
    p.vx -= p.x * 0.002 * a; p.vy -= p.y * 0.002 * a;                       // centre
  }
  for (const e of iv.edges) {
    if (!e.on) continue;
    const dx = e.t.x - e.s.x, dy = e.t.y - e.s.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
    const f = (d - 90) * 0.012 * Math.min(2, 0.5 + e.w / 6) * a;
    e.s.vx += (dx / d) * f; e.s.vy += (dy / d) * f; e.t.vx -= (dx / d) * f; e.t.vy -= (dy / d) * f;
  }
  for (const p of N) {
    if (!p.vis) continue;
    if (p.fixed) { p.vx = p.vy = 0; continue; }
    p.vx *= 0.82; p.vy *= 0.82; p.x += p.vx; p.y += p.vy;
  }
}
function ivKick(a) { iv.alpha = Math.max(iv.alpha, a); if (!iv.raf) iv.raf = requestAnimationFrame(ivLoop); }
function ivLoop() {
  iv.raf = 0;
  if (tab !== 'idx') return;
  if (iv.alpha > 0.02) { for (let i = 0; i < 2; i++) ivStep(); iv.alpha *= 0.985; }
  ivDraw();
  if (iv.alpha > 0.02 || iv.drag) iv.raf = requestAnimationFrame(ivLoop);
}
function ivResize() {
  const par = ivCanvas.parentElement, r = { width: par.clientWidth, height: par.clientHeight }, dpr = devicePixelRatio || 1; // client sizes ignore the zoom transform
  if (!r.width) return;
  if (Math.abs(r.width - iv.size.w) > 20 || Math.abs(r.height - iv.size.h) > 20) { if (!iv.touched) iv.fitted = false; }
  iv.size = { w: r.width, h: r.height };
  ivCanvas.width = Math.round(r.width * dpr); ivCanvas.height = Math.round(r.height * dpr);
  ivCanvas.style.width = `${r.width}px`; ivCanvas.style.height = `${r.height}px`;
  if (iv.data) { if (!iv.fitted) ivFit(); ivDraw(); }
}
new ResizeObserver(() => { if (tab === 'idx') ivResize(); }).observe(ivCanvas.parentElement);

// ---- highlight sets ----
function ivRelated() {
  const f = iv.sel || iv.hover; if (!f) return null;
  const set = new Set([f.id]);
  if (iv.sel && iv.impact) {            // everything that depends on it, up to 2 steps
    let layer = [f.id];
    for (let d = 0; d < 2; d++) { const next = []; layer.forEach((id) => (iv.inn.get(id) || []).forEach((x) => { if (!set.has(x) && iv.byId.get(x)?.vis) { set.add(x); next.push(x); } })); layer = next; }
  } else { const ok = (x) => iv.byId.get(x)?.vis; (iv.out.get(f.id) || []).forEach((x) => ok(x) && set.add(x)); (iv.inn.get(f.id) || []).forEach((x) => ok(x) && set.add(x)); }
  return set;
}
function ivMatch(n) {
  if (!iv.q) return true;
  return n.lname.includes(iv.q) || n.names.some((x) => x.includes(iv.q));
}

// ---- drawing ----
function ivDraw() {
  const dpr = devicePixelRatio || 1, c = ivCtx, { w, h } = iv.size;
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
  if (!iv.nodes.length) return;
  const cs = getComputedStyle(document.documentElement), text = cs.getPropertyValue('--text').trim() || '#eee', pac = cs.getPropertyValue('--pac').trim() || '#fc0';
  const light = document.documentElement.dataset.theme === 'light';
  const { x: vx, y: vy, k } = iv.view, X = (x) => w / 2 + (x + vx) * k, Y = (y) => h / 2 + (y + vy) * k;
  const rel = ivRelated(), filt = iv.q;
  iv.matches = filt ? iv.nodes.filter((n) => n.vis && ivMatch(n)).length : 0;
  const dim = (n) => (rel && !rel.has(n.id)) || (filt && !ivMatch(n));
  c.lineWidth = 1;
  for (const e of iv.edges) {
    if (!e.on) continue;
    const on = rel && rel.has(e.s.id) && rel.has(e.t.id) && (e.s === (iv.sel || iv.hover) || e.t === (iv.sel || iv.hover) || iv.impact);
    const faded = dim(e.s) || dim(e.t);
    c.strokeStyle = on ? pac : light ? `rgba(20,20,40,${faded ? 0.03 : 0.12})` : `rgba(255,255,255,${faded ? 0.03 : e.k === 'i' ? 0.16 : 0.08})`;
    c.lineWidth = on ? 1.4 : 1;
    c.beginPath(); c.moveTo(X(e.s.x), Y(e.s.y)); c.lineTo(X(e.t.x), Y(e.t.y)); c.stroke();
  }
  for (const n of iv.nodes) {
    if (!n.vis) continue;
    const px = X(n.x), py = Y(n.y);
    if (px < -20 || py < -20 || px > w + 20 || py > h + 20) continue;
    const r = n.r * Math.max(0.6, Math.min(1.6, k)), faded = dim(n);
    c.globalAlpha = faded ? 0.18 : 1;
    c.fillStyle = `hsl(${n.hue} ${light ? 55 : 65}% ${light ? 48 : 62}%)`;
    c.beginPath(); c.arc(px, py, r, 0, 6.283); c.fill();
    if (n === iv.sel) { c.globalAlpha = 1; c.strokeStyle = pac; c.lineWidth = 2.5; c.beginPath(); c.arc(px, py, r + 3, 0, 6.283); c.stroke(); }
    else if (iv.q && !faded) { c.strokeStyle = text; c.lineWidth = 1.5; c.beginPath(); c.arc(px, py, r + 2, 0, 6.283); c.stroke(); }
    const label = n === iv.sel || n === iv.hover || (rel && !iv.impact && rel.has(n.id) && !faded) || (iv.q && !faded && iv.matches < 25) || n.top || k > 2.2;
    if (label && !(faded && n !== iv.sel)) {
      c.globalAlpha = faded ? 0.3 : 0.95; c.fillStyle = text; c.font = `${n === iv.sel ? 600 : 400} 11px ui-monospace, monospace`;
      c.fillText(baseName(n.id), px + r + 4, py + 3.5);
    }
  }
  c.globalAlpha = 1;
}
function ivHit(mx, my) {
  const { w, h } = iv.size, { x: vx, y: vy, k } = iv.view;
  let best = null, bd = 1e9;
  for (const n of iv.nodes) {
    if (!n.vis) continue;
    const dx = w / 2 + (n.x + vx) * k - mx, dy = h / 2 + (n.y + vy) * k - my, d = Math.hypot(dx, dy), r = n.r * Math.max(0.6, Math.min(1.6, k)) + 4;
    if (d < r && d < bd) { best = n; bd = d; }
  }
  return best;
}
const ivPos = (e) => { const r = ivCanvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
ivCanvas.addEventListener('mousedown', (e) => {
  const [mx, my] = ivPos(e), n = ivHit(mx, my);
  iv.touched = true;
  iv.drag = { n, mx, my, moved: false, vx: iv.view.x, vy: iv.view.y };
  if (n) { n.fixed = true; }
});
addEventListener('mousemove', (e) => {
  if (tab !== 'idx') return;
  const [mx, my] = ivPos(e);
  if (iv.drag) {
    const d = iv.drag; if (Math.hypot(mx - d.mx, my - d.my) > 3) d.moved = true;
    if (d.moved) {
      if (d.n) { const { w, h } = iv.size, { x: vx, y: vy, k } = iv.view; d.n.x = (mx - w / 2) / k - vx; d.n.y = (my - h / 2) / k - vy; ivKick(0.25); }
      else { iv.view.x = d.vx + (mx - d.mx) / iv.view.k; iv.view.y = d.vy + (my - d.my) / iv.view.k; ivDraw(); }
    }
    return;
  }
  const r = ivCanvas.getBoundingClientRect();
  if (mx < 0 || my < 0 || mx > r.width || my > r.height) { if (iv.hover) { iv.hover = null; ivTip.classList.add('hidden'); ivDraw(); } return; }
  const n = ivHit(mx, my);
  if (n !== iv.hover) { iv.hover = n; ivCanvas.style.cursor = n ? 'pointer' : 'grab'; ivDraw(); }
  if (n) {
    ivTip.textContent = `${n.id} · ${n.lines} lines · ${n.syms} symbols`;
    ivTip.style.left = `${mx + 14}px`; ivTip.style.top = `${my + 14}px`; ivTip.classList.remove('hidden');
  } else ivTip.classList.add('hidden');
});
addEventListener('mouseup', () => {
  const d = iv.drag; if (!d) return; iv.drag = null;
  if (d.n) d.n.fixed = false;
  if (!d.moved) ivSelect(d.n || null);
});
ivCanvas.addEventListener('wheel', (e) => {
  e.preventDefault(); iv.touched = true;
  const [mx, my] = ivPos(e), { w, h } = iv.size, o = iv.view, k2 = Math.max(0.25, Math.min(4, o.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
  // keep the point under the cursor fixed
  const wx = (mx - w / 2) / o.k - o.x, wy = (my - h / 2) / o.k - o.y;
  o.k = k2; o.x = (mx - w / 2) / k2 - wx; o.y = (my - h / 2) / k2 - wy;
  ivDraw();
}, { passive: false });
ivCanvas.addEventListener('dblclick', () => { ivFit(); iv.touched = false; ivDraw(); });

// ---- selection + side panel ----
async function ivSelect(n) {
  iv.sel = n; iv.impact = false; iv.info = null;
  if (iv.f.focus || (!n && iv.focused)) { iv.focused = !!(n && iv.f.focus); ivRefilter(true); }
  ivDraw(); ivSideDraw();
  if (!n) return;
  try { const info = await api('GET', `/api/sessions/${iv.id}/index/file?path=${encodeURIComponent(n.id)}`); if (iv.sel === n) { iv.info = info; ivSideDraw(); } } catch { /* ignore */ }
}
function ivFileLink(p, extra) {
  const b = el('button', 'iv-link'); b.type = 'button'; b.title = p;
  b.append(el('span', 'iv-name', baseName(p)), el('span', 'iv-dir', p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''));
  if (extra) b.append(el('em', null, extra));
  b.onclick = () => { const n = iv.byId.get(p); if (n) { ivSelect(n); ivFocus(n); } else toast('Not in the map (outside the top files shown)'); };
  return b;
}
function ivFocus(n) { iv.view.x = -n.x; iv.view.y = -n.y; ivDraw(); }
function ivSection(title, count, kids) {
  const s = el('div', 'iv-sec'); s.append(el('div', 'mm-h', `${title}${count != null ? ` · ${count}` : ''}`), ...kids); return s;
}
function ivSideDraw() {
  const d = iv.data; if (!d) return;
  const search = el('input', 'iv-search'); search.type = 'search'; search.placeholder = 'Find a file or symbol…'; search.value = iv.q;
  search.oninput = () => { iv.q = search.value.trim().toLowerCase(); ivDraw(); };
  search.onkeydown = (e) => { if (e.key === 'Enter') { const m = iv.nodes.filter((n) => n.vis && ivMatch(n)).sort((a, b) => b.score - a.score)[0]; if (m) { ivSelect(m); ivFocus(m); } } };
  const kids = [search];
  if (!iv.sel) {
    const sum = el('div', 'iv-sum');
    sum.append(el('b', null, `${d.stats.files.toLocaleString()} files`), document.createTextNode(` · ${d.stats.symbols.toLocaleString()} symbols`));
    kids.push(sum, el('div', 'mm-hint', d.shown < d.total ? `Showing the ${d.shown} most connected of ${d.total} files. Click a dot to see its details, drag to move, scroll to zoom, double-click to reset.` : 'Click a dot to see its details, drag to move, scroll to zoom, double-click to reset.'));
    const lim = el('div', 'mm-seg');
    [200, 400, 800, 1500].forEach((n) => { const b = el('button', iv.limit === n ? 'on' : null, String(n)); b.type = 'button'; b.onclick = () => { iv.limit = n; loadIndexView(true); }; lim.append(b); });
    if (d.total > 200) { kids.push(el('div', 'mm-h', 'Files loaded'), lim); }
    kids.push(ivFilters());
    const counts = {}; iv.nodes.forEach((n) => { counts[n.dir] = (counts[n.dir] || 0) + 1; });
    const leg = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([dir, n]) => {
      const off = iv.f.hideDir.has(dir);
      const b = el('button', `iv-legend${off ? ' off' : ''}`); b.type = 'button'; b.title = off ? 'Show this folder' : 'Hide this folder';
      const dot = el('i'); dot.style.background = `hsl(${dirHue(dir)} 65% 62%)`;
      b.append(dot, el('span', null, dir), el('em', null, String(n)));
      b.onclick = () => { off ? iv.f.hideDir.delete(dir) : iv.f.hideDir.add(dir); ivApply(); };
      return b;
    });
    kids.push(ivSection('Folders', null, leg));
    kids.push(ivSection('Most connected', null, [...iv.nodes].sort((a, b) => b.score - a.score).slice(0, 8).map((n) => ivFileLink(n.id))));
  } else {
    const n = iv.sel, i = iv.info;
    const head = el('div', 'iv-file'); head.append(el('b', null, baseName(n.id)), el('div', 'iv-path', n.id), el('div', 'mm-hint', `${n.lines} lines · ${n.syms} symbols`));
    const back = el('button', 'ghost iv-back', '← All files'); back.type = 'button'; back.onclick = () => ivSelect(null);
    const row = el('div', 'iv-actions');
    const ask = el('button', 'solid', 'Ask Claude'); ask.type = 'button';
    ask.onclick = () => { setTab('chat'); const box = $('input'); box.value = `Use the code index to explain ${n.id}: what it does, and what depends on it.`; box.dispatchEvent(new Event('input')); box.focus(); };
    const imp = el('button', iv.impact ? 'solid' : 'ghost', iv.impact ? 'Hide impact' : 'Show impact'); imp.type = 'button';
    imp.title = 'Highlight everything that depends on this file, up to 2 steps away';
    imp.onclick = () => { iv.impact = !iv.impact; ivDraw(); ivSideDraw(); };
    row.append(ask, imp);
    const foc = el('div', 'iv-focus'); foc.append(el('span', null, 'Focus'));
    const seg = el('div', 'mm-seg');
    [[0, 'All'], [1, '1 step'], [2, '2 steps']].forEach(([v, l]) => { const b = el('button', iv.f.focus === v ? 'on' : null, l); b.type = 'button'; b.title = 'Show only this file and the files connected to it'; b.onclick = () => { iv.f.focus = v; iv.focused = !!v; ivApply(); }; seg.append(b); });
    foc.append(seg);
    kids.push(back, head, row, foc, ivFilters());
    if (!i) kids.push(el('div', 'mm-hint', 'Loading…'));
    else {
      if (i.syms.length) kids.push(ivSection('Symbols', i.syms.length, i.syms.slice(0, 80).map((y) => { const r = el('div', 'iv-sym'); r.append(el('span', 'iv-k', y.k), el('span', null, y.n), el('em', null, `:${y.l}`)); return r; })));
      if (i.imports.length) kids.push(ivSection('Imports', i.imports.length, i.imports.map((p) => ivFileLink(p))));
      if (i.importedBy.length) kids.push(ivSection('Imported by', i.importedBy.length, i.importedBy.slice(0, 40).map((p) => ivFileLink(p))));
      if (i.usedBy.length) kids.push(ivSection('Used by', i.usedBy.length, i.usedBy.map((u) => ivFileLink(u.path, u.names.slice(0, 3).join(', ')))));
      if (i.uses.length) kids.push(ivSection('Uses', i.uses.length, i.uses.map((u) => ivFileLink(u.path, u.names.slice(0, 3).join(', ')))));
      if (i.packages.length) kids.push(ivSection('Packages', i.packages.length, [el('div', 'mm-hint', i.packages.join(', '))]));
    }
  }
  const keep = search.value; ivSide.replaceChildren(...kids);
  void keep;
}

function ivApply() { ivRefilter(true); ivDraw(); ivSideDraw(); }
function ivFilters() {
  const f = iv.f, n = ivFilterCount();
  const box = el('details', 'iv-filters'); box.open = iv.fopen || n > 0;
  box.ontoggle = () => { iv.fopen = box.open; };
  const sum = el('summary'); sum.append(document.createTextNode('Filters'));
  if (n) sum.append(el('em', 'iv-badge', String(n)));
  sum.append(el('span', 'iv-vis', `${iv.visCount} of ${iv.nodes.length} shown`));
  box.append(sum);
  const chip = (label, on, fn, title) => { const b = el('button', `iv-chip${on ? ' on' : ''}`, label); b.type = 'button'; if (title) b.title = title; b.onclick = fn; return b; };
  const row = (t, ...kids) => { const r = el('div', 'iv-frow'); r.append(el('div', 'iv-fl', t)); const w = el('div', 'iv-chips'); w.append(...kids); r.append(w); return r; };
  box.append(row('Lines',
    chip('Imports', f.kinds.i, () => { f.kinds.i = !f.kinds.i; ivApply(); }, 'File A imports file B'),
    chip('Uses', f.kinds.r, () => { f.kinds.r = !f.kinds.r; ivApply(); }, 'File A mentions a function or class that file B defines')));
  const langs = {}; iv.nodes.forEach((x) => { langs[x.lang] = (langs[x.lang] || 0) + 1; });
  if (Object.keys(langs).length > 1) box.append(row('Language', ...Object.entries(langs).sort((a, b) => b[1] - a[1]).map(([l, c]) =>
    chip(`${LANG_NAME[l] || l} ${c}`, !f.hideLang.has(l), () => { f.hideLang.has(l) ? f.hideLang.delete(l) : f.hideLang.add(l); ivApply(); }))));
  const max = Math.min(30, iv.maxDeg || 0);
  if (max > 1) {
    const val = el('span', 'iv-val', f.minDeg ? `${f.minDeg}+` : 'any');
    const rng = el('input'); rng.type = 'range'; rng.min = 0; rng.max = max; rng.value = f.minDeg;
    rng.oninput = () => { val.textContent = +rng.value ? `${rng.value}+` : 'any'; };
    rng.onchange = () => { f.minDeg = +rng.value; ivApply(); };
    const r = el('div', 'iv-frow'); r.append(el('div', 'iv-fl', 'Min. connections'));
    const w = el('div', 'iv-chips iv-range'); w.append(rng, val); r.append(w); box.append(r);
  }
  box.append(row('', chip('Hide unconnected files', f.noIso, () => { f.noIso = !f.noIso; ivApply(); })));
  if (n) { const rs = el('button', 'ghost iv-reset', 'Reset filters'); rs.type = 'button'; rs.onclick = () => { iv.f = ivDefaultF(); iv.focused = false; ivApply(); }; box.append(rs); }
  return box;
}
