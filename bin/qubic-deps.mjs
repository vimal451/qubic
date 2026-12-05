#!/usr/bin/env node
// Are the packages in node_modules the ones package-lock.json asks for? Offline: it only reads files.
//   node bin/qubic-deps.mjs [folder] [--install]
// Exits 0 when they match (after running npm install, with --install), 1 when they do not.
// Used by `qubic start`, by Lab's version switches and updates, and by the server at start, so new code
// never runs on old packages.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Packages that differ from the lock file, as "name installed → wanted". Empty when they match.
export function outdated(dir) {
  let lock;
  try { lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8')); } catch { return []; }
  const out = [];
  for (const [key, want] of Object.entries(lock.packages || {})) {
    if (!key || want.link || !want.version) continue;
    let have = null;
    try { have = JSON.parse(fs.readFileSync(path.join(dir, key, 'package.json'), 'utf8')).version; } catch { /* not installed */ }
    if (have === want.version || (have === null && want.optional)) continue;
    out.push(`${key.replace(/^.*node_modules\//, '')} ${have || 'missing'} → ${want.version}`);
  }
  return out;
}

// A linked node_modules belongs to another copy of Qubic (Lab ideas and test copies link to it): never
// install into it from here.
export const linked = (dir) => { try { return fs.lstatSync(path.join(dir, 'node_modules')).isSymbolicLink(); } catch { return false; } };

export function install(dir) {
  const bin = path.dirname(process.execPath);
  const npm = fs.existsSync(path.join(bin, 'npm')) ? path.join(bin, 'npm') : 'npm';
  // --no-save: install exactly what the lock file says and leave package.json and the lock file as they are.
  const r = spawnSync(npm, ['install', '--no-audit', '--no-fund', '--no-save', '--no-update-notifier'], {
    cwd: dir, stdio: 'inherit', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH || ''}` },
  });
  return r.status === 0;
}

const list = (a) => `${a.slice(0, 5).join(', ')}${a.length > 5 ? `, and ${a.length - 5} more` : ''}`;

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const dir = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  let bad = outdated(dir);
  if (bad.length && args.includes('--install')) {
    if (linked(dir)) {
      console.error(`Qubic: node_modules in ${dir} is a link to another copy, so its packages are not installed from here.`);
      process.exit(1);
    }
    console.log(`Qubic: installing packages (${list(bad)})…`);
    if (!install(dir)) { console.error('Qubic: npm install failed. It needs the internet, and C/C++ build tools for node-pty.'); process.exit(1); }
    bad = outdated(dir);
  }
  if (bad.length) { console.error(`Qubic: packages are out of date (${list(bad)}). Run:  npm install`); process.exit(1); }
}
