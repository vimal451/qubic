// "While Claude works" styles. The ring and the plain text line are in app.js and style.css; this adds
// Skater, Frost and Fun words. renderStage() calls workStyleApply() each time it draws; Settings shows the
// same code in a small preview. Everything here is cheap to draw (moves and fades only) so it stays smooth
// on a computer that draws without its graphics chip.
//   skater: the Ice buddy skates around the edge of the message box, leaving a short frost trail
//   frost:  frost grows along the edge of the message box, with crystals that sparkle; it melts when Claude is done
//   words:  the text line, with playful ice words that change every few seconds
const WS_STYLES = ['ring', 'text', 'skater', 'frost', 'words'];
const WS_WORDS = ['Chilling…', 'Defrosting ideas…', 'Polishing the ice…', 'Counting snowflakes…', 'Freezing the bugs…', 'Sharpening the icicles…',
  'Stirring the frost…', 'Chipping away…', 'Skating through the code…', 'Thawing a plan…', 'Stacking ice cubes…', 'Shaving the ice…'];
const WS_WORD_MS = 4500;
// No motion: animations are off in Settings, or the computer asks for less motion.
const wsStill = () => !prefs.animOn() || matchMedia('(prefers-reduced-motion: reduce)').matches;
// Background work keeps the text line: it says what is running.
const wsStyleOf = (s) => (s && s.background ? 'text' : (WS_STYLES.includes(prefs.get('workStyle')) ? prefs.get('workStyle') : 'ring'));
const wsHash = (id) => [...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0);
function workWord(id, step = Math.floor(Date.now() / WS_WORD_MS)) {
  return wsStill() ? WS_WORDS[0] : WS_WORDS[(step + wsHash(id)) % WS_WORDS.length];
}

// The message box's edge as a closed path: [x, y] corners, cut short of the rounded corners.
function wsPath(W, H, size, radius = 16) {
  const r = Math.min(radius, W / 4, H / 4);
  const pts = [[r, 0], [W - r, 0], [W, r], [W, H - r], [W - r, H], [r, H], [0, H - r], [0, r], [r, 0]];
  const legs = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const total = legs.reduce((a, b) => a + b, 0);
  let at = 0;
  const frames = pts.map(([x, y], i) => {
    if (i) at += legs[i - 1];
    return { transform: `translate(${(x - size / 2).toFixed(1)}px, ${(y - size / 2).toFixed(1)}px)`, offset: i === pts.length - 1 ? 1 : at / total };
  });
  return { frames, total };
}

function wsSkater(layer, box, color, still) {
  const SIZE = 20, SPEED = 300; // px per second
  const buddy = el('div', 'ws-sk');
  buddy.innerHTML = `<span class="ws-bob">${buddySVG(color, 'normal', SIZE, { still: true, bare: true })}</span>`;
  if (still) { buddy.classList.add('rest'); layer.append(buddy); return () => {}; }
  // The trail: small frost dots on the same path, a little behind.
  const parts = [{ node: buddy, size: SIZE, delay: 0 }, ...[0, 1, 2, 3, 4].map((i) => {
    const d = el('i', 'ws-dot'), size = 7 - i;
    d.style.width = d.style.height = `${size}px`; d.style.opacity = String(0.75 - i * 0.14);
    return { node: d, size, delay: -(i + 1) * 120 };
  })];
  layer.append(...parts.slice(1).map((p) => p.node), buddy);
  const run = () => {
    const W = box.offsetWidth, H = box.offsetHeight;
    if (!W || !H) return;
    for (const p of parts) {
      const { frames, total } = wsPath(W, H, p.size);
      const timing = { duration: (total / SPEED) * 1000, iterations: Infinity };
      if (p.anim) { p.anim.effect.setKeyframes(frames); p.anim.effect.updateTiming(timing); } // keeps going from where it is
      else p.anim = p.node.animate(frames, { ...timing, delay: p.delay, fill: 'both' });
    }
  };
  const ro = new ResizeObserver(run);
  ro.observe(box); run();
  return () => { ro.disconnect(); parts.forEach((p) => p.anim?.cancel()); };
}

function wsFrost(layer) {
  layer.append(el('div', 'ws-frost'));
  // The same crystals every time: fixed pseudo-random places along the edge, which appear one after another.
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 20; i++) {
    const side = rnd(), f = rnd() * 100, c = el('i', 'ws-cr');
    const [x, y] = side < 0.38 ? [f, 0] : side < 0.76 ? [f, 100] : side < 0.88 ? [0, f] : [100, f];
    c.style.cssText = `left:${x}%;top:${y}%;--sz:${(5 + rnd() * 6).toFixed(1)}px;--rot:${Math.round(rnd() * 60 - 30)}deg;--d:${(i * 0.45).toFixed(2)}s;--t:${(2.2 + rnd() * 1.6).toFixed(2)}s`;
    layer.append(c);
  }
  return () => {};
}

// Puts the style on `box` (the message box, or the box in Settings' preview). Returns stop(fade).
function wsMount(box, style, color) {
  const still = wsStill();
  const layer = el('div', `ws-layer ws-${style}${still ? ' ws-still' : ''}`);
  layer.setAttribute('aria-hidden', 'true');
  box.append(layer);
  const undo = style === 'skater' ? wsSkater(layer, box, color, still) : wsFrost(layer);
  return (fade) => {
    undo();
    if (!fade || still) { layer.remove(); return; }
    layer.classList.add('ws-out'); // frost melts, the skater fades out
    setTimeout(() => layer.remove(), 700);
  };
}

// The message box in the chat: called on every draw, so it only acts when something changed.
let wsCur = { key: '', stop: null };
function workStyleApply(style, on, s) {
  const want = on && (style === 'skater' || style === 'frost') ? `${style}|${s.id}` : '';
  if (wsCur.key === want) return;
  wsCur.stop?.(true);
  wsCur = { key: want, stop: null };
  if (want) wsCur.stop = wsMount($('composer'), style, sessionColor(s.id, s.color));
}

// The label on the text line cycles by the clock, so it does not depend on how often the page redraws.
setInterval(() => {
  const sp = document.querySelector('#thinking:not(.hidden) .wd');
  if (!sp || !openId) return;
  const w = workWord(openId);
  if (sp.textContent === w) return;
  sp.textContent = w;
  sp.classList.remove('wd-in'); void sp.offsetWidth; sp.classList.add('wd-in');
}, 1000);

// Settings: a small made-up message box that shows the chosen style, so it can be seen without a session working.
function workStyleDemo(host, style) {
  host.replaceChildren();
  const box = el('div', `ws-box${style === 'ring' ? ' busy' : ''}`);
  box.append(el('span', null, 'Message Claude…'));
  host.append(box);
  let stop = () => {}, timer = 0;
  if (style === 'skater' || style === 'frost') stop = wsMount(box, style, FROST);
  if (style === 'text' || style === 'words') {
    const line = el('div', 'thinking');
    line.innerHTML = buddySVG(FROST, 'work', 16) + '<span class="trail"><i></i><i></i><i></i><i></i></span>';
    const label = el('span', style === 'words' ? 'wd' : null, style === 'words' ? WS_WORDS[0] : 'Claude is working…');
    line.append(label); host.append(line);
    if (style === 'words' && !wsStill()) {
      let n = 0;
      timer = setInterval(() => { label.textContent = WS_WORDS[++n % WS_WORDS.length]; label.classList.remove('wd-in'); void label.offsetWidth; label.classList.add('wd-in'); }, 2200);
    }
  }
  return () => { clearInterval(timer); stop(false); };
}
