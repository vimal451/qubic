// User preferences (theme, animations, notifications). Loaded before app.js so the
// theme is applied before first paint.
const prefs = (() => {
  const KEY = 'qubic.prefs';
  const defaults = { theme: 'dark', anim: true, notify: false, sound: true, voiceSend: false, speak: false, soundDone: 'chime', soundNeeds: 'alert', compactCards: 'always', pttSpace: true, alerts: true, defaultView: 'chat', workStyle: 'ring', prevKey: 'Alt+Digit0', sideOpen: true, labNudge: 'sometimes', limitShow: 'left', taskProgress: true, flowChecklist: true, selectCopy: true };
  let v = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (saved.studioNudge && !saved.labNudge) saved.labNudge = saved.studioNudge; // Lab was called Studio before
    delete saved.studioNudge;
    if (saved.soundDone === 'waka') saved.soundDone = 'clink'; // the sounds were renamed with the Ice buddy
    if (saved.soundNeeds === 'death') saved.soundNeeds = 'melt';
    Object.assign(v, saved);
  } catch { /* storage blocked */ }
  const mq = matchMedia('(prefers-color-scheme: light)');
  const resolved = () => (v.theme === 'system' ? (mq.matches ? 'light' : 'dark') : v.theme === 'light' ? 'light' : 'dark');
  const apply = () => {
    const r = resolved();
    document.documentElement.dataset.theme = r;
    document.documentElement.classList.toggle('no-anim', !v.anim);
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = r === 'light' ? '#f4f4f8' : '#08080d';
  };
  mq.addEventListener?.('change', () => { if (v.theme === 'system') apply(); });
  apply();
  return {
    get: (k) => v[k],
    set(k, val) {
      v[k] = val;
      try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ }
      apply();
    },
    resolved,
    animOn: () => v.anim,
  };
})();


// Keyboard shortcuts are stored as "Ctrl+Alt+Shift+Code" using the physical key (event.code), so they work
// the same on every keyboard layout.
const combo = (() => {
  const NAMES = { Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
  const MODS = new Set(['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight']);
  // Shown names for the modifier keys: a Mac keyboard says Option, Control and Command.
  const MAC = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent);
  const modName = (m) => (MAC ? { Alt: 'Option', Ctrl: 'Control', Meta: 'Command' }[m] : null) || m;
  const keyName = (code) => NAMES[code] || code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');
  const fromEvent = (e) => [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', e.code].filter(Boolean).join('+');
  const label = (str) => String(str || '').split('+').map((p, i, a) => (i === a.length - 1 ? keyName(p) : modName(p))).join(' + ');
  // Why a combination can't be used, or null when it is fine.
  const problem = (str) => {
    const parts = str.split('+'), code = parts[parts.length - 1], mods = parts.slice(0, -1);
    if (!mods.includes('Alt')) return `Use ${modName('Alt')} with a key (Shift is optional).`;
    if (mods.includes('Meta')) return 'Leave the Windows/Command key out: the system often keeps it.';
    if (['Escape', 'Tab', 'Space', 'Enter', 'Backspace', 'Delete'].includes(code) || /^F\d+$/.test(code)) return `${keyName(code)} can't be used here.`;
    if (!mods.includes('Ctrl') && !mods.includes('Shift') && /^Digit[1-9]$/.test(code)) return `${label(str)} already jumps to session ${code.slice(5)}.`;
    if (!mods.includes('Ctrl') && !mods.includes('Shift') && code === 'ArrowLeft') return `${modName('Alt')} + ← already goes back to the home screen.`;
    return null;
  };
  return { fromEvent, label, problem, modName, isModifier: (e) => MODS.has(e.code), matches: (e, str) => !!str && fromEvent(e) === str };
})();
