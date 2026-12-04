#!/usr/bin/env node
// Qubic code index CLI. Run from inside a project: node qubic-index.js <map|find|callers|outline|impact|status|reindex> [arg]
import { projectRoot, loadIndex, buildIndex, runQuery, indexStatus } from '../server/indexer.js';

const [cmd = 'help', ...rest] = process.argv.slice(2);
const root = projectRoot(process.cwd());

if (cmd === 'reindex') {
  const built = buildIndex(root);
  console.log(`Indexed ${built.stats.files} files, ${built.stats.symbols} symbols in ${built.ms} ms.`);
  process.exit(0);
}

let idx = loadIndex(root);
if (!idx) {
  console.log('This project has no code index (not built, or the user removed it). Use normal search (grep, reading files) instead.');
  process.exit(0);
}

const st = indexStatus(root);
if (cmd === 'status') {
  console.log(`${root}\n${st.stats.files} files, ${st.stats.symbols} symbols, built ${st.builtAt}${st.stale ? ' (OUT OF DATE: run reindex)' : ''}`);
} else {
  if (st?.stale && cmd !== 'help') { console.error('(project changed since the last index, refreshing…)'); idx = buildIndex(root); }
  console.log(runQuery(idx, cmd, rest.join(' ')));
}
