// Team hand-off checks: the real flow engine (server/flows.js) and team logic (server/teams.js) with
// role sessions that answer from a script, so every path is exercised without Claude: the default
// wiring, Signal checks, bugs going back to the developer as one-line hand-offs, the brakes (same bug,
// usage, BLOCKED), Pause and Resume, and the notes kept as the team's ticket.
// Run alone (node tools/check-teamflow.mjs) or from check.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mountFlows } from '../server/flows.js';
import { makeTeams, buildFlow, setSection } from '../server/teams.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A tiny stand-in for express: routes by method and pattern, called directly.
function fakeApp() {
  const routes = [];
  const add = (m) => (p, h) => routes.push({ m, re: new RegExp(`^${p.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), h });
  const app = { get: add('GET'), put: add('PUT'), post: add('POST'), delete: add('DELETE'), patch: add('PATCH') };
  app.call = (m, url, body) => new Promise((resolve) => {
    const r = routes.find((x) => x.m === m && x.re.test(url));
    if (!r) return resolve({ status: 404, body: { error: 'no route' } });
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); } };
    r.h({ params: { ...r.re.exec(url).groups }, query: {}, body: body || {} }, res);
  });
  return app;
}

export async function checkTeamFlow({ step, assert }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qtf-'));
  const notes = path.join(home, 'notes.md');
  const SIDS = { pm: 'tpm', dev: 'tdev', qa: 'tqa' };
  const meta = Object.fromEntries(Object.values(SIDS).map((s) => [s, { name: s }]));
  const said = {}, script = {}, mark = {}, reply = {}, turnDone = {};
  let usage = 10;
  // a role session: what it is sent is recorded; it answers with the next line of its script
  const d = {
    HOME: home, loadMeta: () => meta, liveSessions: async () => new Set(Object.keys(meta)), pollPane: async () => {},
    deriveStatus: () => 'idle', statusOf: () => 'idle', paneTail: () => `${'─'.repeat(40)} main ─\n❯ \n${'─'.repeat(50)}\n  ⏸ manual mode on`, startSession: async () => { throw new Error('no new sessions here'); },
    async sendToSession(id, text) {
      (said[id] ||= []).push(text);
      const next = (script[id] || []).shift() ?? 'SUMMARY: nothing scripted\nSIGNAL: BLOCKED';
      // { early, full, after }: like Claude pausing before its final words, the screen quiet meanwhile
      if (typeof next === 'object') { reply[id] = next.early; turnDone[id] = false; setTimeout(() => { reply[id] = next.full; turnDone[id] = true; }, next.after); }
      else { reply[id] = next; turnDone[id] = true; }
      mark[id] = (mark[id] || 0) + 1;
      return { code: 200 };
    },
    turnEnded: (id) => turnDone[id] !== false,
    replyMark: (id) => mark[id] || 0, replySince: (id) => reply[id] || '', replyAfter: (id) => reply[id] || '', lastReply: (id) => reply[id] || '',
  };
  const app = fakeApp();
  const flows = mountFlows(app, d);
  const g = { id: 'g0000beef', name: 'Todo', members: Object.values(SIDS), team: { goal: 'A todo app', roles: Object.fromEntries(Object.entries(SIDS).map(([r, s]) => [s, r])) } };
  const NAMES = { pm: 'Product manager', dev: 'Developer', qa: 'QA' };
  const roleName = (_g, r) => NAMES[r] || r;
  const teams = makeTeams({ flows: flows.team, limits: () => ({ five: { used_percentage: usage } }), group: () => g, roleName, notesFile: () => notes });
  const fresh = () => {
    fs.writeFileSync(notes, '# Team notes: Todo\n\n## Goal\n\nA todo app\n\n## Requirements\n\n(x)\n\n## Status\n\nNot started.\n\n## Bugs and changes\n\nNone open.\n\n## History\n\n## Developer\n\n');
    for (const k of Object.keys(said)) delete said[k];
    const f = buildFlow(g, { roleName, notesFile: () => notes });
    flows.team.put(g.id, f);
    return flows.team.get(g.id);
  };
  const F = `/api/flows/ft-${g.id}`;
  const view = async () => (await app.call('GET', F)).body;
  const until = async (what, fn, ms = 90000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return; await sleep(250); } throw new Error(`timed out waiting for ${what}`); };
  const ended = async () => { await until('the run to end', async () => !(await view()).run.active); await sleep(50); return view(); };
  const ok = (sum, sig = 'DONE', more = '') => `I did the thing.\n${more}${more ? '\n' : ''}SUMMARY: ${sum}\nSIGNAL: ${sig}`;

  try {
    await step('a team flow is wired from its roles: PM → Developer → QA → PM review → Team finished, fixes go back to the developer', async () => {
      const f = fresh();
      const labels = f.nodes.filter((n) => n.type === 'prompt').map((n) => n.label).join(' → ');
      assert(labels === 'Product manager → Developer → QA → Product manager · review', `wiring: ${labels}`);
      const checks = f.nodes.filter((n) => n.type === 'check');
      assert(checks.length === 4 && checks.every((n) => n.cfg.mode === 'signal'), 'each role is not followed by a Signal check');
      const loops = f.edges.filter((e) => e.loop);
      const devId = f.nodes.find((n) => n.label === 'Developer').id;
      assert(loops.length === 2 && loops.every((e) => e.to === devId && e.port === 'c1' && e.max === 25), `repeat links: ${JSON.stringify(loops.map((e) => [e.port, e.max]))}`);
      assert(f.brakes.usage === 80 && f.brakes.sameBug === 3, 'the default brakes are not 80% and 3 times');
      const v = await view();
      assert(v.team?.group === g.id && v.brakes?.usage === 80, 'the flow API does not show a team flow with its brakes');
      // a role left: a two-role team (no product manager) still has a way to finish
      const g2 = { ...g, members: [SIDS.dev, SIDS.qa] };
      const f2 = buildFlow(g2, { roleName, notesFile: () => notes });
      assert(f2.nodes.filter((n) => n.type === 'prompt').map((n) => n.label).join() === 'Developer,QA' && f2.edges.some((e) => e.to === f2.team.done), 'a team without a product manager cannot finish');
    });

    await step('a full run: QA reports a bug, the developer is handed just that line, fixes it, and the team finishes', async () => {
      fresh();
      script[SIDS.pm] = [ok('Wrote 3 requirements.', 'READY'), ok('All requirements met.', 'ACCEPT')];
      script[SIDS.dev] = [ok('Built the list and the form.'), ok('Fixed b1: empty titles are refused.')];
      script[SIDS.qa] = [ok('One bug.', 'BUGS', 'Some notes first.\n- BUG b1 | app.js:12 | repro: npm test -- empty | expected: refused | got: saved'), ok('b1 fixed, all pass.', 'PASS')];
      assert((await app.call('POST', `${F}/run`)).status === 200, 'run refused');
      const v = await ended();
      assert(said[SIDS.pm]?.length === 2 && said[SIDS.dev]?.length === 2 && said[SIDS.qa]?.length === 2, `turns: pm ${said[SIDS.pm]?.length}, dev ${said[SIDS.dev]?.length}, qa ${said[SIDS.qa]?.length}`);
      assert(/^Team goal: A todo app/.test(said[SIDS.pm][0]) && /SIGNAL: READY or BLOCKED/.test(said[SIDS.pm][0]), 'the product manager was not sent the goal and its signals');
      const fix = said[SIDS.dev][1];
      assert(fix.includes('BUG b1 | app.js:12 | repro: npm test -- empty | expected: refused | got: saved') && fix.includes('SUMMARY: One bug.'), 'the developer was not handed the bug line');
      assert(!fix.includes('Some notes first') && !fix.includes('I did the thing'), 'the developer was handed the whole reply, not just the hand-off');
      assert(/fix only those/.test(fix) && /re-run only its repro/.test(fix), 'the developer was not told to fix only the listed items');
      assert(/re-check each open item/.test(said[SIDS.qa][1]), 'QA was not told to re-check open bugs first');
      assert(v.team.state === 'done' && v.run.notices.some((n) => /finished/.test(n.title)), `the team did not finish: ${v.team.state}`);
      const dev = v.nodes.find((n) => n.label === 'Developer');
      assert(dev.hist?.length === 2 && dev.hist[1].summary === 'Fixed b1: empty titles are refused.' && dev.hist[1].signal === 'DONE', 'the developer block does not keep its turns');
      const text = fs.readFileSync(notes, 'utf8');
      assert(/## Status\n\nFinished/.test(text), 'the notes Status is not Finished');
      assert(/## Bugs and changes\n\nNone open\.\n\nFixed:\n- \[x\] BUG b1/.test(text), `the notes do not list b1 as fixed:\n${text}`);
      const hist = /## History\n\n([\s\S]*?)\n\n## /.exec(text)?.[1] || '';
      assert(hist.split('\n').length >= 7 && /Team finished/.test(hist.split('\n')[0]) && /QA: BUGS · One bug\./.test(hist), `the History is not kept, newest first:\n${hist}`);
      assert(/## Developer\n/.test(text) && /## Goal\n\nA todo app/.test(text), 'a section the roles own was lost');
    });

    await step('a designed team works in its own order; a check sends a problem straight to the role that fixes it, then checks again', async () => {
      const P = { 'x-lead': 'tpm', 'x-script': 'tdev', 'x-anim': 'tqa', 'x-chk': 'tchk' };
      meta.tchk = { name: 'tchk' };
      Object.assign(NAMES, { 'x-lead': 'Producer', 'x-script': 'Scriptwriter', 'x-anim': 'Animator', 'x-chk': 'Video Checker' });
      const saved = { members: g.members, team: g.team };
      g.members = Object.values(P);
      g.team = { goal: 'A video', roles: Object.fromEntries(Object.entries(P).map(([r, sid]) => [sid, r])), order: Object.keys(P),
        pipeline: [{ role: 'x-lead', kind: 'lead' }, { role: 'x-script', kind: 'make' }, { role: 'x-anim', kind: 'make' }, { role: 'x-chk', kind: 'check', back: ['x-script', 'x-anim'] }],
        review: true, reviewBack: ['x-anim'] };
      try {
        const f = fresh();
        const labels = f.nodes.filter((n) => n.type === 'prompt').map((n) => n.label).join(' → ');
        assert(labels === 'Producer → Scriptwriter → Animator → Video Checker → Scriptwriter · fix → Animator · fix → Producer · review → Animator · fix', `wiring: ${labels}`);
        const sig = (l) => f.nodes.find((n) => n.label === l).cfg.options.join();
        assert(sig('Video Checker · signal') === 'PASS,FIX_SCRIPTWRITER,FIX_ANIMATOR,BLOCKED' && sig('Producer · review · signal') === 'ACCEPT,FIX_ANIMATOR,BLOCKED' && sig('Producer · signal') === 'READY,BLOCKED', 'the signals of a designed team');
        assert(f.edges.filter((e) => e.loop).length === 3 && f.edges.filter((e) => e.loop).every((e) => f.nodes.find((n) => n.id === e.to).label.match(/Video Checker|Producer · review/)), 'each fix should go straight back to the check that asked for it');
        script.tpm = [ok('Plan written.', 'READY'), ok('Looks right.', 'ACCEPT')];
        script.tdev = [ok('Script written.')];
        script.tqa = [ok('Scenes animated.'), ok('Fixed f1: the title scene is 5 s now.')];
        script.tchk = [ok('One problem.', 'FIX_ANIMATOR', 'FIX f1 | for: Animator | scene 1 | the title is cut off | show it for 5 s'), ok('All good.', 'PASS')];
        assert((await app.call('POST', `${F}/run`)).status === 200, 'run refused');
        const v = await ended();
        assert(v.team.state === 'done', `the designed team did not finish: ${teams.view(g.id).text}`);
        const n = (sid) => said[sid]?.length || 0;
        assert(n('tpm') === 2 && n('tdev') === 1 && n('tqa') === 2 && n('tchk') === 2, `turns: producer ${n('tpm')}, scriptwriter ${n('tdev')}, animator ${n('tqa')}, checker ${n('tchk')} (the scriptwriter should not be asked again)`);
        assert(/You lead this team/.test(said.tpm[0]) && /final review/.test(said.tpm[1]), 'the lead was not given the plan and then the final review');
        assert(/FIX_SCRIPTWRITER sends them to the Scriptwriter; FIX_ANIMATOR sends them to the Animator/.test(said.tchk[0]), 'the check was not told who fixes what');
        assert(/fix what the Video Checker found/.test(said.tqa[1]) && said.tqa[1].includes('FIX f1 | for: Animator | scene 1') && /for: Animator\)/.test(said.tqa[1]), 'the animator was not handed just the FIX line');
        assert(said.tchk[1].includes('SUMMARY: Fixed f1') && /re-check each open item/.test(said.tchk[1]), 'the check did not get the fix back');
        assert(/Fixed:\n- \[x\] FIX f1/.test(fs.readFileSync(notes, 'utf8')), 'the notes do not list f1 as fixed');
      } finally { g.members = saved.members; g.team = saved.team; delete meta.tchk; }
    });

    await step('a bug that keeps coming back stops the team before the developer\'s third try; Resume carries on', async () => {
      fresh();
      const bug = 'BUG b2 | app.js:40 | repro: npm test -- dates | expected: sorted | got: unsorted';
      script[SIDS.pm] = [ok('Requirements.', 'READY'), ok('Accepted.', 'ACCEPT')];
      script[SIDS.dev] = [ok('Built.'), ok('Tried.'), ok('Tried again.'), ok('Fixed for real.')];
      script[SIDS.qa] = [ok('b2', 'BUGS', bug), ok('b2 again', 'BUGS', bug), ok('b2 still', 'BUGS', bug), ok('pass', 'PASS')];
      await app.call('POST', `${F}/run`);
      let v = await ended();
      assert(v.run.paused && /b2 was reported 3 times/.test(v.run.paused.why), `no same-bug brake: ${JSON.stringify(v.run.paused)}`);
      assert(said[SIDS.dev].length === 3, `the developer had ${said[SIDS.dev].length} turns, not 3 (build + 2 fixes)`);
      assert(v.team.state === 'needs' && teams.view(g.id).state === 'needs', 'the team is not marked as needing you');
      assert(/reported 3 times/.test(fs.readFileSync(notes, 'utf8')), 'the notes do not show how often the bug came back');
      assert((await app.call('PUT', F, { ...v, brakes: { usage: 80, sameBug: 0 } })).status === 200 && (await view()).brakes.sameBug === 0, 'the brake could not be changed');
      assert((await app.call('POST', `${F}/resume`)).status === 200, 'resume refused');
      v = await ended();
      assert(said[SIDS.dev].length === 4 && said[SIDS.dev][3].includes(bug), 'Resume did not give the developer the bug again');
      assert(v.team.state === 'done', `the resumed team did not finish: ${v.team.state}`);
      const loop = v.edges.find((e) => e.loop && e.n);
      assert(loop?.n === 3, `Resume reset the repeat count (${loop?.n})`);
    });

    await step('BLOCKED, or no SIGNAL line, stops the team and asks you', async () => {
      fresh();
      script[SIDS.pm] = [ok('Requirements.', 'READY')];
      script[SIDS.dev] = [ok('Need the API key from the user.', 'BLOCKED')];
      await app.call('POST', `${F}/run`);
      let v = await ended();
      assert(said[SIDS.qa] === undefined, 'QA ran after the developer was blocked');
      assert(v.team.state === 'needs' && v.run.notices.some((n) => n.title === 'Team needs you' && /Need the API key/.test(n.text)), 'BLOCKED did not ask you');
      fresh();
      script[SIDS.pm] = ['I wrote things but forgot the lines.'];
      await app.call('POST', `${F}/run`);
      v = await ended();
      assert(v.team.state === 'needs' && /without a SIGNAL line/.test(teams.view(g.id).text), 'a reply with no SIGNAL line did not stop the team');
    });

    await step('a role that pauses before its final words is waited for: its turn ends when Claude says so, not when the screen goes quiet', async () => {
      fresh();
      script[SIDS.pm] = [{ early: 'Every flow I probed works. I\'m recording the review in the notes now.', full: ok('Wrote requirements.', 'READY'), after: 6000 }, ok('Ok.', 'ACCEPT')];
      script[SIDS.dev] = [ok('Built.')];
      script[SIDS.qa] = [ok('pass', 'PASS')];
      await app.call('POST', `${F}/run`);
      const v = await ended();
      assert(v.team.state === 'done', `the team stopped on the half-written reply: ${teams.view(g.id).text}`);
      assert(v.nodes.find((n) => n.label === 'Product manager').hist?.[0]?.signal === 'READY', 'the product manager\'s signal was not read from its final words');
    });

    await step('after a missing SIGNAL line, ▶ on that role\'s Signal block reads its latest reply and carries on', async () => {
      const f = fresh();
      script[SIDS.pm] = ['I wrote the requirements but forgot the lines.'];
      await app.call('POST', `${F}/run`);
      let v = await ended();
      assert(v.team.state === 'needs' && !said[SIDS.dev], 'the team did not stop for the missing SIGNAL line');
      reply[SIDS.pm] = ok('Requirements R1-R2 written.', 'READY'); // you asked it to add its lines
      script[SIDS.dev] = [ok('Built.')];
      script[SIDS.qa] = [ok('pass', 'PASS')];
      script[SIDS.pm] = [ok('Ok.', 'ACCEPT')];
      const sig = f.nodes.find((n) => n.label === 'Product manager · signal').id;
      assert((await app.call('POST', `${F}/run`, { from: sig })).status === 200, 'run from the Signal block refused');
      v = await ended();
      assert(said[SIDS.dev]?.[0].includes('SUMMARY: Requirements R1-R2 written.'), 'the Signal block did not read the latest reply');
      assert(v.team.state === 'done', `the team did not carry on to the end: ${teams.view(g.id).text}`);
    });

    await step('the usage brake holds the team before the next role starts', async () => {
      fresh();
      usage = 85;
      await app.call('POST', `${F}/run`);
      const v = await ended();
      usage = 10;
      assert(!said[SIDS.pm] && v.run.paused && /usage is at 85%/.test(v.run.paused.why), 'the team started over the usage brake');
      assert(v.team.state === 'needs', 'the usage brake did not mark the team as needing you');
    });

    await step('Pause lets the current role finish, then holds; Resume hands on what it said', async () => {
      fresh();
      script[SIDS.pm] = [ok('Wrote requirements R1-R3.', 'READY'), ok('Ok.', 'ACCEPT')];
      script[SIDS.dev] = [ok('Built.')];
      script[SIDS.qa] = [ok('pass', 'PASS')];
      await app.call('POST', `${F}/run`);
      await until('the product manager to be sent the goal', async () => said[SIDS.pm]?.length === 1);
      const p = await app.call('POST', `${F}/pause`);
      assert(p.status === 200 && p.body.run.pauseReq, 'pause refused');
      let v = await ended();
      assert(v.run.paused?.why === 'Paused.' && !said[SIDS.dev], 'the team did not hold before the developer');
      assert(v.team.state === 'paused' && teams.view(g.id).state === 'paused', 'the team does not say it is paused');
      await app.call('POST', `${F}/resume`);
      v = await ended();
      assert(said[SIDS.dev]?.[0].includes('SUMMARY: Wrote requirements R1-R3.'), 'after Resume the developer was not handed the product manager\'s summary');
      assert(v.team.state === 'done', 'the resumed team did not finish');
      assert((await app.call('POST', `${F}/pause`)).status === 409, 'a flow that is not running could be paused');
    });

    await step('the notes keep their other sections when Qubic writes Status', async () => {
      const t = setSection('# T\n\n## Goal\n\nG\n\n## Status\n\nold\n\n## Mine\n\nkeep\n', 'Status', 'new');
      assert(t === '# T\n\n## Goal\n\nG\n\n## Status\n\nnew\n\n## Mine\n\nkeep\n', `setSection: ${JSON.stringify(t)}`);
      assert(setSection('# T\n', 'History', '- a').endsWith('## History\n\n- a\n\n'), 'a missing section was not added');
    });
  } finally {
    for (const id of flows.team.ids()) flows.team.remove(id);
    await sleep(1200); // the flow timer stops once nothing runs
    fs.rmSync(home, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failed = 0;
  const step = async (name, fn) => { try { await fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); } };
  const assert = (c, m) => { if (!c) throw new Error(m); };
  await checkTeamFlow({ step, assert });
  console.log(failed ? `${failed} FAILED` : 'PASSED');
  process.exit(failed ? 1 : 0);
}
