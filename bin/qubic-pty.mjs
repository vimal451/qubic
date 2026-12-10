#!/usr/bin/env node
// node-pty starts terminals on macOS through a small program, spawn-helper. Some node-pty releases
// (1.1.0) ship the prebuilt one without its execute bit, so every terminal fails with
// "posix_spawnp failed". Make node-pty's own spawn-helper files executable: run after npm install
// (postinstall) and when the server starts, so updates from Lab and `qubic restart` are covered too.
// Files that are not there (Linux, a source build without prebuilds) are skipped.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// node-pty's spawn-helper files: the prebuilt ones for each platform, and a source build's.
export function spawnHelpers(root = ROOT) {
  let dir;
  try { dir = path.dirname(createRequire(path.join(root, 'package.json')).resolve('node-pty/package.json')); } catch { return []; }
  const found = [];
  const pre = path.join(dir, 'prebuilds');
  try { for (const p of fs.readdirSync(pre)) found.push(path.join(pre, p, 'spawn-helper')); } catch { /* no prebuilds */ }
  for (const b of ['Release', 'Debug']) found.push(path.join(dir, 'build', b, 'spawn-helper'));
  return found.filter((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } });
}

// Returns { fixed: [paths], failed: [{ file, error }] }. Never throws.
export function fixSpawnHelpers(root = ROOT) {
  const fixed = [], failed = [];
  for (const file of spawnHelpers(root)) {
    try {
      const mode = fs.statSync(file).mode & 0o777;
      if ((mode & 0o111) === 0o111) continue;
      fs.chmodSync(file, mode | 0o755);
      fixed.push(file);
    } catch (e) { failed.push({ file, error: e.code || e.message }); }
  }
  return { fixed, failed };
}

// One clear line when it cannot be fixed; quiet otherwise.
export function ensureSpawnHelpers(root = ROOT, log = console.warn) {
  const r = fixSpawnHelpers(root);
  if (r.failed.length) {
    log(`Qubic: could not make node-pty's spawn-helper executable (${r.failed.map((f) => `${f.file}: ${f.error}`).join('; ')}), so terminals may not open. Fix it with:  chmod +x ${r.failed.map((f) => JSON.stringify(f.file)).join(' ')}`);
  }
  return r;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = ensureSpawnHelpers();
  if (r.fixed.length) console.log(`Qubic: made node-pty's spawn-helper executable (${r.fixed.length} file${r.fixed.length === 1 ? '' : 's'}).`);
}
