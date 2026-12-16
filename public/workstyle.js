// "Random wording" for "While Claude works" (Settings): the text line above the message box, with a playful
// ice word that changes every few seconds, picked at random. The ring and the plain text line are in app.js.
const WS_STYLES = ['ring', 'text', 'words'];
const WS_WORDS = ['Chilling…', 'Defrosting ideas…', 'Polishing the ice…', 'Counting snowflakes…', 'Freezing the bugs…', 'Sharpening the icicles…',
  'Stirring the frost…', 'Chipping away…', 'Skating through the code…', 'Thawing a plan…', 'Stacking ice cubes…', 'Shaving the ice…'];
const WS_WORD_MS = 4500;
// No motion: animations are off in Settings, or the computer asks for less motion.
const wsStill = () => !prefs.animOn() || matchMedia('(prefers-reduced-motion: reduce)').matches;
// Background work keeps the plain text line: it says what is running.
const wsStyleOf = (s) => (s && s.background ? 'text' : (WS_STYLES.includes(prefs.get('workStyle')) ? prefs.get('workStyle') : 'ring'));
// One word per session at a time; after WS_WORD_MS the next one is picked at random, never the same twice in a row.
const wsWord = new Map(); // session id -> { word, at }
function workWord(id) {
  if (wsStill()) return WS_WORDS[0];
  const now = Date.now(), cur = wsWord.get(id);
  if (cur && now - cur.at < WS_WORD_MS) return cur.word;
  const pool = WS_WORDS.filter((w) => w !== cur?.word);
  const word = pool[Math.floor(Math.random() * pool.length)];
  wsWord.set(id, { word, at: now });
  return word;
}

// The label cycles by the clock, so it does not depend on how often the page redraws.
setInterval(() => {
  const sp = document.querySelector('#thinking:not(.hidden) .wd');
  if (!sp || !openId) return;
  const w = workWord(openId);
  if (sp.textContent === w) return;
  sp.textContent = w;
  sp.classList.remove('wd-in'); void sp.offsetWidth; sp.classList.add('wd-in');
}, 1000);
