#!/usr/bin/env node
// #1726: eslint-suppressions.json only shrinks. Compares the file with the merge base's copy and
// fails on a file or a rule the base did not have, a count above the base's, or an entry whose
// file is gone (a file re-created at that path would inherit it). A lower count or a removed
// entry passes. The base is the prose guard's (e2e/prose-guard.spec.ts): the merge base of HEAD
// with $PROSE_BASE, else origin/main. It only reads the repository, never fetches.
//
//   node scripts/suppressions-ratchet.mjs [--base <ref>]   compare with the merge base
//   node scripts/suppressions-ratchet.mjs --self-test      check compare() on made-up files
//
// Run by `npm run lint` (scripts/lint.mjs) and by e2e/suppressions-ratchet.spec.ts in CI's mock
// shards, which check out main's history. A merge base without this script has no ratchet yet.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const WEB = join(import.meta.dirname, '..');
const FILE = 'web/eslint-suppressions.json';

/** What `head` adds over `base`, each as one line; `exists(file)` says whether a file is there. */
export function compare(base, head, exists) {
  const failures = [];
  for (const [file, rules] of Object.entries(head)) {
    if (!exists(file)) failures.push(`${file}: no such file, remove its entry`);
    if (!(file in base)) {
      failures.push(`${file}: new file in the baseline`);
      continue;
    }
    for (const [rule, { count }] of Object.entries(rules)) {
      const was = base[file][rule]?.count;
      if (was === undefined) failures.push(`${file}: new rule ${rule} in the baseline`);
      else if (count > was) failures.push(`${file}: ${rule} went up from ${was} to ${count}`);
    }
  }
  return failures;
}

function selfTest() {
  const base = { 'a.ts': { r1: { count: 2 } }, 'b.ts': { r1: { count: 1 } } };
  const all = () => true;
  const cases = [
    ['a lower count', { 'a.ts': { r1: { count: 1 } }, 'b.ts': { r1: { count: 1 } } }, all, 0],
    ['a removed entry', { 'a.ts': { r1: { count: 2 } } }, all, 0],
    ['a higher count', { 'a.ts': { r1: { count: 3 } } }, all, 1],
    ['a new rule', { 'a.ts': { r1: { count: 2 }, r2: { count: 1 } } }, all, 1],
    ['a new file', { 'a.ts': { r1: { count: 2 } }, 'c.ts': { r1: { count: 1 } } }, all, 1],
    ['a missing file', base, (file) => file !== 'b.ts', 1],
  ];
  let failed = 0;
  for (const [name, head, exists, want] of cases) {
    const got = compare(base, head, exists).length;
    if (got !== want) {
      failed += 1;
      console.error(`suppressions-ratchet self-test: ${name}: ${got} failures, want ${want}`);
    }
  }
  return failed ? 1 : 0;
}

const git = (...args) =>
  execFileSync('git', args, { cwd: WEB, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** The merge base, or null when there is none (no such ref, or a shallow checkout). */
export function mergeBase(ref = process.env.PROSE_BASE || 'origin/main') {
  try {
    return git('merge-base', 'HEAD', ref).trim();
  } catch {
    return null;
  }
}

export function ratchet(sha) {
  try {
    git('cat-file', '-e', `${sha}:web/scripts/suppressions-ratchet.mjs`);
  } catch {
    return [];
  }
  let base = {};
  try {
    base = JSON.parse(git('show', `${sha}:${FILE}`));
  } catch {
    // No baseline on the merge base: every entry is new.
  }
  const path = join(WEB, 'eslint-suppressions.json');
  const head = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  return compare(base, head, (file) => existsSync(join(WEB, file)));
}

if (process.argv[1] === import.meta.filename) {
  if (process.argv.includes('--self-test')) process.exit(selfTest());
  const at = process.argv.indexOf('--base');
  const ref = at > 0 ? process.argv[at + 1] : undefined;
  const sha = mergeBase(ref);
  if (!sha) {
    console.error(`suppressions-ratchet: no merge base with ${ref ?? 'origin/main'}`);
    process.exit(1);
  }
  const failures = ratchet(sha);
  for (const line of failures) console.error(`suppressions-ratchet: ${line}`);
  process.exit(failures.length ? 1 : 0);
}
