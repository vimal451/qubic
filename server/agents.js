// Agents other than Claude Code that a session can run (so far: Google's Gemini CLI). What differs per tool
// lives here: how it is started, how its screen looks when it asks something or is ready for input, and the
// handoff text that carries a piece of work from one tool to another.
// Written from how the Gemini CLI is documented to behave, so its screen texts may need adjusting.

const lastLines = (screen, n) => screen.split('\n').filter((l) => l.trim()).slice(-n).join('\n');

// An approval question on Gemini's screen ("Allow execution of: …?", "Apply this change?", "Allow once").
// Gemini draws every question (trust this folder, how to sign in, allow this tool) as a list with "● 1." on the selected line.
export const geminiPrompt = (tail) => {
  const t = lastLines(tail, 16);
  return /^[\s│|]*●\s*\d+\.\s/m.test(t) || /Allow once|Allow always|Allow execution|Apply this change\?|Waiting for user confirmation|Do you trust the files|\(Use Enter to select\)/i.test(t);
};

// Gemini's own input box is ready: "> Type your message or @path/to/file" between two bars.
export const geminiReady = (screen) => /Type your message|^[\s│|]*>\s/m.test(lastLines(screen, 10));

// `gemini` started through sh, which first loads the account's secrets (kept in a private file, so they never
// show in the process list or the session records).
export function geminiCommand(envFile, args = []) {
  return ['sh', '-c', 'f="$1"; shift; if [ -n "$f" ] && [ -f "$f" ]; then set -a; . "$f"; set +a; fi; exec gemini "$@"', 'sh', envFile || '', ...args];
}

// The first message a tool gets when a piece of work moves to it from another. `from` names the tool before.
export function handoffMessage(from, to, text) {
  return [
    from === to ? `This work was started in an earlier ${from} session (another account) and carries on here.` : `This work was started in ${from} and moved to ${to}. Here is what happened so far (the most recent part of the conversation):`,
    '', '---', text, '---', '',
    'Read it, then continue from where it stopped. Do not start over, and do not repeat finished steps. If anything is unclear, look at the files in this folder first.',
  ].join('\n');
}
