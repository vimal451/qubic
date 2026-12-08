// Same-file heads-up: two open sessions on one file, where at least one of them is changing it.
// Each session brings the files it touched (from its conversation log): { [absolute path]: { read, edit } },
// the last time it read and edited each one. Only touches within the window count, so a file a session
// finished with a while ago does not keep warning. Two sessions that only read a file are fine.
import path from 'node:path';

export const SAME_FILE_WINDOW_MS = 20 * 60000;

// sessions: [{ id, name, cwd, touched }]. Returns { [id]: [{ file, path, with: [{ id, name }] }] }.
export function sameFileClashes(sessions, now = Date.now(), windowMs = SAME_FILE_WINDOW_MS) {
  const since = now - windowMs;
  const byFile = new Map(); // path -> [{ s, edited }]
  for (const s of sessions) {
    for (const [p, t] of Object.entries(s.touched || {})) {
      const edited = t.edit >= since;
      if (!edited && !(t.read >= since)) continue;
      if (!byFile.has(p)) byFile.set(p, []);
      byFile.get(p).push({ s, edited });
    }
  }
  const out = {};
  for (const [p, on] of byFile) {
    if (on.length < 2 || !on.some((x) => x.edited)) continue;
    for (const { s } of on) {
      const rel = s.cwd ? path.relative(s.cwd, p) : '';
      (out[s.id] ||= []).push({
        file: rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : p,
        path: p,
        with: on.filter((x) => x.s !== s).map((x) => ({ id: x.s.id, name: x.s.name })),
      });
    }
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.file.localeCompare(b.file));
  return out;
}
