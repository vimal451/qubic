// Task progress: what Claude's own task list says, read from the conversation log.
// Claude Code keeps a checklist while it works (the task tools: TaskCreate, TaskUpdate; older versions TodoWrite).
// This only counts what is in that list: done out of all. Nothing is guessed from other output.

export const newTasks = () => ({ items: new Map(), waiting: new Map() });

// One log line, already parsed. `real` is true for a message the person typed (not a tool result).
export function taskLine(t, o, real) {
  const c = o?.message?.content;
  if (!Array.isArray(c)) {
    if (real && allDone(t)) t.items.clear(); // a new request after a finished list: start clean
    return;
  }
  if (o.type === 'user') {
    if (real && allDone(t)) t.items.clear();
    for (const b of c) {
      if (b.type !== 'tool_result' || !t.waiting.has(b.tool_use_id)) continue;
      const w = t.waiting.get(b.tool_use_id); t.waiting.delete(b.tool_use_id);
      const text = typeof b.content === 'string' ? b.content : (Array.isArray(b.content) ? b.content.map((x) => x.text || '').join(' ') : '');
      const id = text.match(/Task #(\d+) created/)?.[1];
      if (id && !b.is_error) t.items.set(id, { subject: w.subject, active: w.active, status: 'pending' });
    }
    return;
  }
  for (const b of c) {
    if (b.type !== 'tool_use') continue;
    const i = b.input || {};
    if (b.name === 'TodoWrite' && Array.isArray(i.todos)) {
      t.items.clear();
      i.todos.forEach((x, n) => t.items.set(String(n + 1), { subject: String(x.content || x.subject || '').slice(0, 200), active: x.activeForm ? String(x.activeForm).slice(0, 200) : '', status: statusOf(x.status) }));
    } else if (b.name === 'TaskCreate') {
      t.waiting.set(b.id, { subject: String(i.subject || '').slice(0, 200), active: i.activeForm ? String(i.activeForm).slice(0, 200) : '' });
      if (t.waiting.size > 50) t.waiting.delete(t.waiting.keys().next().value);
    } else if (b.name === 'TaskUpdate') {
      const id = String(i.taskId ?? '');
      if (i.status === 'deleted') { t.items.delete(id); continue; }
      const x = t.items.get(id);
      if (!x) continue;
      if (i.status) x.status = statusOf(i.status);
      if (i.subject) x.subject = String(i.subject).slice(0, 200);
      if (i.activeForm) x.active = String(i.activeForm).slice(0, 200);
    }
  }
}

const statusOf = (s) => (s === 'completed' ? 'completed' : s === 'in_progress' ? 'in_progress' : 'pending');
const allDone = (t) => t.items.size > 0 && [...t.items.values()].every((x) => x.status === 'completed');

// What the page shows: { done, total, current, items } or null when there is no list.
export function progressOf(t) {
  if (!t || !t.items.size) return null;
  const items = [...t.items.values()];
  const done = items.filter((x) => x.status === 'completed').length;
  const now = items.find((x) => x.status === 'in_progress');
  return {
    done, total: items.length,
    current: now ? (now.active || now.subject) : null,
    items: items.slice(0, 40).map((x) => ({ text: x.subject, status: x.status })),
  };
}
