#!/usr/bin/env node
// `npm run lint`: ESLint in three passes over the same files, each in its own process under a
// 4 GB heap (#1585 phase 4). The typed rules need a TypeScript program; with every other rule in
// the same process the heap ran out. eslint.config.mjs picks the rules and files by LINT_PASS:
// `untyped` is every rule but TYPED_RULES, `typed-app` and `typed-e2e` are only those, over all
// but e2e/ and over e2e/ alone.
//
//   npm run lint [-- <eslint arguments>]   e.g. `-- app/inbox`, `-- --suppress-all`
//
// No warning passes (--max-warnings 0). A rewrite that would add an entry or raise a count is
// refused unless `--raise-suppressions` is given, and scripts/suppressions-ratchet.mjs then fails
// it against the merge base all the same (#1726): new findings are fixed, not baselined.
//
// Plain `npx eslint` runs the untyped rules only, and fails on a file with typed suppressions.
//
// eslint-suppressions.json stays one file. The untyped and the typed passes each get their rules'
// entries in a copy under $TMPDIR, since ESLint fails on entries for rules it did not run (the two
// typed halves share theirs: entries for files a pass ignores are not checked); a copy a pass
// rewrote (--suppress-all, --prune-suppressions) is merged back. The exit code is the worst pass's.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TYPED_RULES } from '../eslint.config.mjs';

import { compare, mergeBase, ratchet } from './suppressions-ratchet.mjs';

const SUPPRESSIONS = 'eslint-suppressions.json';
const ESLINT = join(import.meta.dirname, '../node_modules/eslint/bin/eslint.js');

function sorted(value) {
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sorted(value[key])]),
  );
}

// The same text ESLint writes (json-stable-stringify: sorted keys, two spaces, no newline).
const stringify = (value) => JSON.stringify(sorted(value), null, 2);

function slice(suppressions, typed) {
  const out = {};
  for (const [file, rules] of Object.entries(suppressions)) {
    const kept = Object.entries(rules).filter(([rule]) => rule in TYPED_RULES === typed);
    if (kept.length) out[file] = Object.fromEntries(kept);
  }
  return out;
}

const RAISE = '--raise-suppressions';
const eslintArgs = process.argv.slice(2).filter((arg) => arg !== RAISE);
const all = existsSync(SUPPRESSIONS) ? JSON.parse(readFileSync(SUPPRESSIONS, 'utf8')) : {};
const dir = mkdtempSync(join(tmpdir(), 'lint-'));
const copies = [false, true].map((typed) => {
  const file = join(dir, typed ? 'typed.json' : 'untyped.json');
  const text = stringify(slice(all, typed));
  writeFileSync(file, text);
  return { file, text };
});
// A path given on the command line may lie wholly in the other typed half.
const TYPED_ARGS = ['--no-warn-ignored', '--no-error-on-unmatched-pattern'];
const passes = [
  { pass: 'untyped', file: copies[0].file, args: [] },
  { pass: 'typed-app', file: copies[1].file, args: TYPED_ARGS },
  { pass: 'typed-e2e', file: copies[1].file, args: TYPED_ARGS },
];

let status = 0;
for (const { pass, file, args } of passes) {
  const run = spawnSync(
    process.execPath,
    [
      '--max-old-space-size=4096',
      ESLINT,
      '--suppressions-location',
      file,
      ...args,
      '--max-warnings',
      '0',
      ...eslintArgs,
    ],
    { stdio: 'inherit', env: { ...process.env, LINT_PASS: pass } },
  );
  status = Math.max(status, run.status ?? 2);
}

const after = copies.map(({ file }) => readFileSync(file, 'utf8'));
if (after.some((text, i) => text !== copies[i].text)) {
  const merged = {};
  for (const text of after) {
    for (const [file, rules] of Object.entries(JSON.parse(text))) {
      merged[file] = { ...merged[file], ...rules };
    }
  }
  const raised = compare(all, merged, () => true);
  if (raised.length && !process.argv.includes(RAISE)) {
    for (const line of raised) console.error(`lint: refused, ${line}`);
    console.error(`lint: ${SUPPRESSIONS} unchanged; fix the findings (or pass ${RAISE})`);
    status = Math.max(status, 1);
  } else writeFileSync(SUPPRESSIONS, stringify(merged));
}
rmSync(dir, { recursive: true, force: true });

// The ratchet's own self-test, then the ratchet against the merge base when there is one.
const selfTest = spawnSync(
  process.execPath,
  [join(import.meta.dirname, 'suppressions-ratchet.mjs'), '--self-test'],
  { stdio: 'inherit' },
);
status = Math.max(status, selfTest.status ?? 2);
const base = mergeBase();
if (base) {
  const failures = ratchet(base);
  for (const line of failures) console.error(`suppressions-ratchet: ${line}`);
  if (failures.length) status = Math.max(status, 1);
} else console.log('suppressions-ratchet: no merge base with origin/main, not compared');
process.exit(status);
