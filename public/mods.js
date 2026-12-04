// Mod loader for the page (mod API 1, see docs/MODS.md). Loaded last. A mod's client.js calls
//   qubicMod('<name>', (q) => { ... })
// and gets a small, stable API. Errors in a mod are caught and reported, and never stop Qubic.
const qubicMods = (() => {
  const API = 1;
  const handlers = { state: [], open: [] };
  const errors = new Map();
  const report = (name, e) => {
    if (errors.has(name)) return;
    errors.set(name, String(e?.message || e));
    console.warn(`[mod ${name}]`, e);
    toast(`The mod "${name}" had an error. See Studio → Mods.`);
  };
  const guarded = (name, fn) => (...a) => { try { return fn(...a); } catch (e) { report(name, e); return undefined; } };

  function apiFor(name) {
    const storeKey = `qubic.mod.${name}`;
    return Object.freeze({
      version: API,
      name,
      // Events: 'state' (each refresh, with the dashboard state) and 'open' (a session was opened, with its id).
      on(event, cb) { if (handlers[event] && typeof cb === 'function') handlers[event].push(guarded(name, cb)); },
      // A button in the top bar, before Studio and Settings.
      addButton({ label, title, onClick }) {
        const b = el('button', 'ghost modbtn', String(label || name).slice(0, 30)); b.type = 'button';
        b.title = title || `${label} (mod: ${name})`; b.dataset.mod = name;
        b.onclick = guarded(name, () => onClick?.());
        $('studioBtn').before(b);
        return b;
      },
      toast: (msg) => toast(String(msg).slice(0, 200)),
      // This mod's own server routes (/api/mod/<name>/...) and Qubic's API.
      fetch: (p, init) => fetch(`/api/mod/${name}${p.startsWith('/') ? p : `/${p}`}`, init),
      qubic: (method, url, body) => api(method, url, body),
      store: {
        get: (k) => { try { return JSON.parse(localStorage.getItem(storeKey) || '{}')[k]; } catch { return undefined; } },
        set: (k, v) => { try { const o = JSON.parse(localStorage.getItem(storeKey) || '{}'); o[k] = v; localStorage.setItem(storeKey, JSON.stringify(o)); } catch { /* storage blocked */ } },
      },
      el, state: () => state, openId: () => openId,
    });
  }

  window.qubicMod = (name, setup) => { try { setup(apiFor(String(name))); } catch (e) { report(String(name), e); } };

  async function load() {
    if (new URLSearchParams(location.search).has('safe')) return; // ?safe: this page without mods
    let list = [];
    try { list = await api('GET', '/api/mods/active'); } catch { return; }
    for (const m of list) {
      const base = `/mods/${m.source}/${m.name}`;
      if (m.style) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = `${base}/style.css?v=${m.hash}`; document.head.append(l); }
      if (m.client) {
        const s = document.createElement('script'); s.src = `${base}/client.js?v=${m.hash}`;
        s.onerror = () => report(m.name, new Error('could not load client.js'));
        document.body.append(s);
      }
    }
  }
  load();
  return { emit: (event, arg) => { for (const h of handlers[event] || []) h(arg); }, errors };
})();
