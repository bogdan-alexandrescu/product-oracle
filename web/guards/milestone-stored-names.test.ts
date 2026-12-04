import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, vi } from 'vitest';

// It reads the whole tree: a census, not a 5-second unit test.
vi.setConfig({ testTimeout: 120_000 });

/*
 * #1960 round 9, THE CENSUS AS A GUARD: a milestone's stored name may carry a number of its own ("M1 Prove it"). Every
 * line in web/app, web/components and web/lib that prints a stored milestone name field (a goal or track milestone's
 * name, next_milestone.name, a slice's, an alert's or a question's milestone_name, a change's target.name, a
 * suggestion's basis) goes through a helper of lib/milestone-code.ts (or a twin built on it), or is on ALLOWED with
 * why: a field a person edits shows what is stored, a value that is not printed, a PRD's own plan milestone (its own
 * number is its code), a name already read through a helper. A new raw reader fails here. The API's twin:
 * api/tests/test_milestone_stored_names.py. The census by field: e2e/ms-one-number.spec.ts.
 */

const ROOTS = ['app', 'components', 'lib'];
const SKIP = /(^|\/)(node_modules|mock)(\/|$)|\.test\.tsx?$|schema\.d\.ts$/;
const HELPER =
  /\b(milestoneName|splitName|codedName|nameBeside|trackWords|joinedNames|joinedWords|planWords|planFlag|sliceWords|keyDateWords|wholeName|goalMilestoneName|codedMilestone|goalMilestoneWords|mWords|alertSentence|bareName)\(/;
// #1960 round 10: `?.` as well as `.` (x?.name, target?.name, nxt?.name).
const FIELD = String.raw`\bnxt\??\.name\b|next_milestone\??\.name\b|\btarget\??\.name\b|\bmilestone_name\b|\b(s|suggestion)\??\.basis\b`;
// A goal or track milestone's name, in a file that reads milestones.
const NAME = String.raw`\b(m|gm|tm|ms|x|milestone)\??\.name\b`;
const READS_MILESTONES = /roadmap_code|goal_milestones|GoalMilestone|GmMilestone|next_milestone/;
// Printed: inside `${...}` or a JSX `{...}`, or the value a ternary or ?? gives (then printed).
const printed = (field: string) =>
  new RegExp(
    String.raw`(\$\{|\{)[^{}]*?(${field})[^{}]*\}|(\?\?|\?|\s:)\s*\(?\s*[\w.?!]*?(${field})(?!\s*[=!]==|\.)`,
  );
const FIELDS = printed(FIELD);
const NAMES = printed(NAME);

/** [file, the line's text, why it prints what it prints, how many lines it allows (default: any)]. */
const ALLOWED: [string, string, string, number?][] = [
  // A field a person edits, or the stored name as an attribute beside the helper's words.
  ['app/simple/goals/_map.tsx', 'title={m.name}', 'the strip and mover tip: the stored name whole'],
  ['app/simple/goals/_map.tsx', 'was={m.name}', 'the Rename field: edits the stored name'],
  ['app/simple/goals/_map.tsx', 'message: `Proposed: ${x.name}', 'echoes the name as typed'],
  [
    'app/simple/roadmap/_milestones.tsx',
    'patch(m.id, { name: m.name })',
    'Undo restores the stored name',
  ],
  [
    'app/simple/roadmap/_milestones.tsx',
    'before: { milestone: { name: m.name } }',
    'a change body',
  ],
  ['app/simple/roadmap/_milestones.tsx', 'draft.name.trim() || m.name', 'a change body'],
  ['app/simple/roadmap/_fields.tsx', 'name: m.name ?? null', 'a change body: the picked milestone'],
  ['app/simple/priorities/task-edit.tsx', 'o.name === m.name', 'a comparison'],
  [
    'app/simple/priorities/task-edit.tsx',
    'key={m.name} value={m.name}',
    'the select value the API takes',
  ],
  ['app/simple/priorities/task-edit.tsx', 'options.find((m) => m.name === name)', 'a comparison'],
  [
    'app/simple/priorities/task-edit.tsx',
    'name: item.milestone.name',
    "the item's milestone value",
  ],
  ['app/simple/roadmap/_lib.ts', '${code(m.name)}|${d}', 'a lookup key'],
  // Already read through a helper upstream.
  [
    'app/simple/page.tsx',
    'meta={`${m.name} ·',
    'm.name is goalMilestoneName/trackWords (simple-home)',
  ],
  [
    'app/simple/roadmap/_timeline.tsx',
    'const name = gantt ? (dated.length > 1 ? x.name',
    'a slice bar: its name',
  ],
  ['app/simple/roadmap/_card.tsx', '{x.name}</b>', 'a slice row: x.name is sliceWords'],
  ['app/simple/priorities/goal-buckets.tsx', '{x.name}', "a bucket's words (milestone-codes.ts)"],
  ['lib/milestone-code.ts', 'slice: { milestone: string; milestone_name: string }', 'a type'],
  [
    'lib/milestone-code.ts',
    '{ name: slice.milestone_name, code: slice.milestone }',
    'sliceWords itself',
  ],
  ['app/simple/goals/_editors.tsx', '{x.name}', "a goal's name (Goal it moves)", 1],
  // The API writes it through roadmap_codes.milestone_words (suggestions.py).
  ['app/inbox/_proposals.tsx', 'title={s.basis}', "a suggestion's basis, written by the rule"],
  ['app/inbox/_proposals.tsx', '{s.basis}', "a suggestion's basis, written by the rule"],
  ['app/simple/roadmap/_card.tsx', '{s.basis}', "a suggestion's basis, written by the rule"],
  [
    'app/simple/roadmap/_fields.tsx',
    '${item.suggestion.basis}',
    "a suggestion's basis, written by the rule",
  ],
  // An item's milestone (item.milestone.name): for a goal milestone the API writes it in one number through
  // roadmap_codes.milestone_words (service.py, #1960 round 10); only a track milestone's (service.py:744) or an
  // item-source one carries the stored value, the one a picker takes back.
  [
    'app/simple/roadmap/_lanes.tsx',
    '${item.milestone.name ??',
    "an item's milestone: one number from the API, else the track's or item's stored value",
  ],
  [
    'app/simple/roadmap/_timeline.tsx',
    '${item.milestone.name ??',
    "an item's milestone: one number from the API, else the track's or item's stored value",
  ],
  [
    'lib/simple-home.ts',
    'i.milestone ? i.milestone.name',
    "an item's milestone: one number from the API, else the track's or item's stored value",
  ],
  [
    'app/simple/roadmap/_card.tsx',
    "value: item.milestone?.name ?? 'None'",
    "an item's milestone: one number from the API, else the track's or item's stored value",
  ],
  // A change's target.name that is not a milestone's: a decision sheet's suggestion names its decision.
  [
    'app/simple/page.tsx',
    ': c.target.name;',
    "a decision's name (the op is not edit_goal_milestone)",
  ],
  // A PRD's own plan milestones: their own number is their code (b).
  [
    'app/simple/priorities/milestone-codes.ts',
    'm?.name',
    "a PRD's own plan milestone, read by planMilestone's coded (b)",
    3,
  ],
  [
    'components/simple/FitDate.tsx',
    'milestone_name',
    'a PRD plan milestone; nothing imports FitDate',
  ],
  ['components/simple/FitDate.tsx', '{m.name}', 'a PRD plan milestone; nothing imports FitDate'],
  ['components/simple/PrdTimeline.tsx', '.name', "a PRD's own plan milestone, (b)"],
  ['components/review/ItemInspector.tsx', 'm.name', "a PRD version's milestone, (b)"],
  ['components/review/ItemsTable.tsx', 'm.name', "a PRD version's milestone, (b)"],
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (SKIP.test(path)) return [];
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Every line printing a stored milestone name field with no helper and no ALLOWED reason. */
export function rawReaders(): string[] {
  const found: string[] = [];
  const used: number[] = [];
  for (const file of ROOTS.flatMap(files)) {
    const text = readFileSync(file, 'utf8');
    const milestones = READS_MILESTONES.test(text);
    text.split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line) || HELPER.test(line)) return;
      if (!FIELDS.test(line) && !(milestones && NAMES.test(line))) return;
      const allow = ALLOWED.findIndex(([f, s]) => f === file && line.includes(s));
      if (allow >= 0 && (used[allow] = (used[allow] ?? 0) + 1) <= (ALLOWED[allow][3] ?? Infinity))
        return;
      found.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  return found;
}

test('every reader of a stored milestone name prints it through the helper, or is allowed with its reason', () => {
  expect(rawReaders()).toEqual([]);
});

test('every ALLOWED line still exists, so the list never goes stale', () => {
  for (const [f, s] of ALLOWED) expect(readFileSync(f, 'utf8'), `${f}: ${s}`).toContain(s);
});
