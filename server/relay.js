// Chat to chat: send a message from one session's chat into another session, and (optionally)
// bring that session's reply back. Everything is user-driven: nothing is sent without a click, and
// a reply only comes back as a card in the asking chat; it is never fed to that chat's Claude by itself.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_TEXT = 20000;
const MAX_REPLY = 20000;
const WAIT_LIMIT = 20 * 60000; // how long to wait for the other chat to be free / to finish
const MAX_LAST = 60000;        // longest attached reply
const KEEP = 60;               // relays remembered

export function mountRelay(app, d) {
  const FILE = path.join(d.HOME, 'relays.json');
  let relays = [];
  try { relays = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* none yet */ }
  // A restart ends any wait that was in progress.
  for (const r of relays) if (['queued', 'sending', 'waiting'].includes(r.status)) { r.status = r.sentAt ? 'lost' : 'failed'; r.error = 'Qubic was restarted while this was in progress.'; }
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try { fs.writeFileSync(FILE, JSON.stringify(relays.slice(-KEEP))); } catch { /* ignore */ }
    }, 300);
  };
  const find = (id) => relays.find((r) => r.id === id);
  const view = (r) => ({ id: r.id, from: r.from, to: r.to, toName: r.toName, mode: r.mode, text: r.text, attached: !!r.attached, status: r.status, createdAt: r.createdAt, sentAt: r.sentAt, doneAt: r.doneAt, reply: r.reply, error: r.error, needs: !!r.needs });

  const live = async (id) => !!d.loadMeta()[id] && (await d.liveSessions()).has(id);

  async function run(r) {
    const t0 = Date.now();
    const fail = (msg) => { r.status = r.sentAt ? 'lost' : 'failed'; r.error = msg; r.doneAt = Date.now(); save(); };
    // 1. wait until the other chat is free (Claude is not mid-turn and not asking a question)
    for (;;) {
      if (r.status === 'cancelled') return;
      if (!(await live(r.to))) return fail('That chat is not running any more.');
      await d.pollPane(r.to);
      if (d.deriveStatus(r.to) === 'idle') break;
      r.needs = d.deriveStatus(r.to) === 'waiting';
      if (Date.now() - t0 > WAIT_LIMIT) return fail('Timed out waiting for that chat to be free.');
      await sleep(1500);
    }
    if (r.status === 'cancelled') return;
    // 2. send
    r.needs = false; r.status = 'sending'; save();
    const mark = d.replyMark(r.to);
    let out = null;
    for (let i = 0; i < 4; i++) {
      out = await d.sendToSession(r.to, r.out, false);
      if (out.code !== 409) break;
      await sleep(2000); // a question appeared in between
    }
    if (r.status === 'cancelled') return;
    if (!out || out.code !== 200) return fail((out && out.error) || 'Could not send.');
    r.sentAt = Date.now(); r.status = 'waiting'; save();
    // 3. wait for the other chat to finish its turn (same idea as a Flow Prompt block)
    let seen = false, idle = 0, i = 0;
    while (Date.now() - t0 < WAIT_LIMIT) {
      await sleep(1000);
      if (r.status === 'cancelled') return;
      await d.pollPane(r.to);
      if (++i % 5 === 0 && !(await live(r.to))) return fail('That chat ended before it replied.');
      const st = d.statusOf(r.to);
      r.needs = st === 'waiting';
      if (st === 'working' || st === 'waiting') { seen = true; idle = 0; continue; }
      if (d.replyMark(r.to) !== mark) seen = true;
      if (!seen && Date.now() - r.sentAt < 30000) continue;
      if (++idle >= 3) break;
    }
    if (r.status === 'cancelled') return;
    if (Date.now() - t0 >= WAIT_LIMIT) return fail('Timed out waiting for the reply.');
    r.needs = false;
    r.reply = (d.replyAfter(r.to, mark) || d.replySince(r.to, mark) || '').slice(0, MAX_REPLY);
    r.status = 'done'; r.doneAt = Date.now(); save();
  }

  app.get('/api/sessions/:id/relays', (req, res) => {
    if (!d.ID_RE.test(req.params.id)) return res.status(400).end();
    res.json({ relays: relays.filter((r) => r.from === req.params.id && !r.dismissed).map(view) });
  });

  // The latest reply in a chat, so the picker can offer to attach it.
  app.get('/api/sessions/:id/relay/last', (req, res) => {
    if (!d.ID_RE.test(req.params.id)) return res.status(400).end();
    res.json({ text: (d.lastReply(req.params.id) || '').slice(0, MAX_LAST) });
  });

  app.post('/api/sessions/:id/relay', async (req, res) => {
    try {
      const from = req.params.id, b = req.body || {};
      const to = String(b.to || ''), text = typeof b.text === 'string' ? b.text.trim() : '';
      const last = b.attachLast ? (d.lastReply(from) || '').trim().slice(0, MAX_LAST) : '';
      const mode = b.mode === 'hand' ? 'hand' : 'ask';
      if (!d.ID_RE.test(from) || !d.ID_RE.test(to) || (!text && !last) || text.length > MAX_TEXT) return res.status(400).json({ error: 'bad request' });
      if (from === to) return res.status(400).json({ error: 'Pick a different chat.' });
      if (!(await live(from))) return res.status(404).json({ error: 'This chat is not running.' });
      if (!(await live(to))) return res.status(404).json({ error: 'That chat is not running.' });
      if (relays.some((r) => r.to === to && ['queued', 'sending'].includes(r.status))) return res.status(409).json({ error: 'A message to that chat is already waiting to be sent.' });
      const meta = d.loadMeta();
      const fromName = meta[from].name || from, toName = meta[to].name || to;
      const where = String(meta[from].cwd || '').replace(/^\/home\/[^/]+/, '~');
      const body = [text, last ? `--- Last reply from "${fromName}" ---\n${last}\n--- end of reply ---` : ''].filter(Boolean).join('\n\n');
      const out = `[Message from Qubic chat "${fromName}" (${where})]\n${body}${b.short ? '\n\n(Please keep your answer short.)' : ''}`;
      const r = { id: `r${crypto.randomBytes(4).toString('hex')}`, from, to, toName, mode, text: text || 'The last reply of this chat', attached: !!last, out, status: 'queued', createdAt: Date.now() };
      relays.push(r); if (relays.length > KEEP * 2) relays = relays.slice(-KEEP);
      save();
      run(r).catch((e) => { r.status = r.sentAt ? 'lost' : 'failed'; r.error = String(e.message || e); r.doneAt = Date.now(); save(); });
      res.json({ ok: true, relay: view(r) });
    } catch (e) { res.status(500).json({ error: String(e.message || e) }); }
  });

  app.post('/api/relays/:rid/cancel', (req, res) => {
    const r = find(req.params.rid);
    if (!r) return res.status(404).end();
    if (['queued', 'sending', 'waiting'].includes(r.status)) { r.status = 'cancelled'; r.doneAt = Date.now(); save(); }
    res.json({ ok: true });
  });
  app.delete('/api/relays/:rid', (req, res) => {
    const r = find(req.params.rid);
    if (!r) return res.status(404).end();
    if (['queued', 'sending', 'waiting'].includes(r.status)) { r.status = 'cancelled'; r.doneAt = Date.now(); }
    r.dismissed = true; save();
    res.json({ ok: true });
  });
}
