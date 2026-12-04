import { MOCK_SCENARIO_KEY } from '../lib/api/mock/server';

import { ADMIN, login, openRoadmapItem } from './helpers';
import { expect, test, type Page } from './test';

/*
 * STORED NAMES BY FIELD (#1960 rounds 8-9): every web reader (web/app, web/components, web/lib) that prints a stored
 * milestone name, and how. "helper" = milestoneName / codedName / nameBeside / splitName / trackWords / joinedNames /
 * joinedWords / planWords / sliceWords of web/lib/milestone-code.ts, or a twin built on them (wholeName via splitName,
 * codedMilestone, mWords), each of which drops a stored own number; a stored name that is only another milestone's code
 * ("M1" of M3) reads the roadmap code alone (codedName, nameBeside, wholeName, trackWords; unit: lib/milestone-code
 * .test.ts). THE GUARD: web/guards/milestone-stored-names.test.ts fails on a new raw reader of any field below (its
 * ALLOWED list holds each line left as it is, with why); its API twin is api/tests/test_milestone_stored_names.py.
 *
 * 1. A goal milestone's `name` (SimpleRoadmapOut.goal_milestones; the Goal map's milestones):
 *    - lib/simple-home.ts:526-542 wholeName/goalMilestoneName, read by Home's next milestone app/simple/page.tsx:2146
 *      (its rows' meta :2176 prints that mapped name) and Home's plan rows lib/simple-home.ts:687, :773, :786. helper.
 *      Proven: plan-own-number.spec.ts ("M1 Prove it", round 8).
 *    - app/simple/roadmap/_lib.ts:667-678 goalMilestoneWords/codedMilestone (:870 lists; _fields.tsx:395, :1106 the
 *      panel's Milestone field and picker; _board.tsx:617, :623 and codedFlag's goal branch _lib.ts:711). helper.
 *    - _timeline.tsx:598, :738, _zoom.tsx:593, :2107 (ms-quarter-row, round 9), :2144, _milestones.tsx:90, :1345,
 *      :1892 (the band tip's goal fallback, round 9), :2409, :3015-3022 joinedNames/joinedWords/words/nameBeside;
 *      _keydates.tsx:270-272 keyDateWords; priorities/milestone-codes.ts:42, 52. helper.
 *    - app/simple/goals/_map.tsx:254 mWords (codedName), :514, :1124, :1322, :2054-2055 (a proposed milestone's PRD
 *      name and "Reach <name>", round 9); goals/_editors.tsx:179, :205, :298 and :349 (the propose drawer's "Comes
 *      after" and the new PRD's Milestone list, round 9). helper.
 *    - Left as they are (the guard's ALLOWED): _map.tsx title= attributes (the stored name whole, beside the helper's
 *      words), the Rename field's value and its toast (a field a person edits shows what is stored), Undo and change
 *      bodies (_milestones.tsx:544, :707-708).
 * 2. A track milestone's `name` (SimpleRoadmapOut.milestones; /plan's RoadmapOut milestones; a track's next_milestone):
 *    - app/plan/_tracks.tsx:88, :422, :564, :571, :678; app/plan/_timeline.tsx:72; app/simple/page.tsx:2138-2142
 *      (codedName); roadmap/_lanes.tsx:824, :956 and _lib.ts:884 (trackWords); Home's plan rows lib/simple-home.ts:718-
 *      773; _fields.tsx:410-414; codedFlag's track branch _lib.ts:713 (codedName, round 9). helper.
 *    - next_milestone.name: app/plan/_tracks.tsx:88 and the alignment report app/plan/reports/_report.tsx:261 (round
 *      9). helper. The stored alignment snapshots carry it as the API built it and are read only through readers that
 *      print it by the helper: the report page (:261), its headline (views._headline), its Markdown export
 *      (alignment.markdown) and Slack line (slack._track_line), the last three API text through milestone_name (round
 *      9); rituals/blocks.py tracks passes next_milestone through as data, printed nowhere. Proven: plan-own-number
 *      .spec.ts ("M1 First release" in the report, round 9) and api/tests/test_milestone_stored_names.py.
 *    - Left as they are: _tracks.tsx:701 (the Name field's value); components/simple/PrdTimeline.tsx (a PRD's own plan
 *      milestones, (b) below); an item's milestone (`item.milestone.name`): row 7.
 * 3. A plan slice's `milestone_name`: read only through sliceWords (lib/milestone-code.ts, planWords): _card.tsx:1461,
 *    _lanes.tsx:1904, _timeline.tsx:2399, _roadmap.tsx:1330, _fields.tsx:402, _lib.ts:877. helper. Left as they are:
 *    components/simple/FitDate.tsx (nothing imports FitDate). A question's blocks.milestone_name
 *    (components/simple/questions/Questions.tsx:398 plainBlocks): milestoneName (round 9). helper.
 * 4. An alert's `data.milestone_name`: lib/api/track-alerts.ts:76 alertSentence prints milestoneName(...) (round 8),
 *    shown at app/inbox/_track-alert.tsx:56, app/inbox/_needs.tsx:3088-3089, app/plan/_inspector.tsx:529. helper.
 *    Its fallback a.detail is the API's sentence, written through milestone_name (alerts.py, round 9; pytest
 *    test_track_alerts.py::test_a_slips_detail_drops_a_stored_own_number). Proven: plan-own-number.spec.ts.
 * 5. A suggestion's `basis`: app/simple/roadmap/_card.tsx:418, _fields.tsx:337, app/inbox/_proposals.tsx:300-310 print
 *    it as the API wrote it: through roadmap_codes.milestone_words (suggestions.py:403), whose split drops a stored own
 *    number (pytest tests/test_milestone_words.py).
 * 6. A change's `target.name` (an edit_goal_milestone change: the API copies the goal milestone's stored name into it,
 *    goal_milestones.py:797-799 for a PRD's milestone, :976-979 for a roadmap's own):
 *    - app/simple/roadmap/_roadmap.tsx:1359-1361 msName (the review tray's proposal rows, asked() and title()) and Home's
 *      proposal card app/simple/page.tsx:597-608 targetTitle: codedName with the roadmap code (round 9). helper.
 *      Proven: plan-own-number.spec.ts (the tray and Home, "M1 Prove it" of M3).
 *    - The API's sentence change_words.py:193-205 ("changed the milestone <name>", "removed the milestone <name>", in
 *      the Inbox and history) and its mock twin lib/api/mock/simple-change-words.ts: milestone_name (round 9; pytest
 *      tests/test_milestone_stored_names.py). The rename sentence ("renamed the milestone <was> to <new>") echoes the
 *      stored names as typed, as the rename toast does.
 *    - Left as they are (ALLOWED): page.tsx's targetTitle for any other op (a decision's name), showOutdated's name.
 *    - A restore_goal_milestone change's sentence ("restored the milestone <name>", plan_changes.py phrase) and its
 *      mock twin lib/api/mock/simple-removed.ts: milestone_name / milestoneName (round 10; pytest
 *      tests/test_milestone_stored_names.py::test_restore_sentence_drops_a_stored_own_number).
 * 7. A roadmap item's milestone `name` (SimpleRoadmapItem.milestone.name, the roadmap read): for a goal milestone
 *    picked in the feature panel the API writes its roadmap code and stored name through
 *    roadmap_codes.milestone_words (service.py build, round 10: "M1 Prove it" of M3 reads "M3 Prove it", a bare "M1"
 *    of M4 reads "M4"); the mock's read through codedName (lib/api/mock/simple-roadmap.ts roadmapRead). Its readers
 *    print it as written: the Move to Trash details' Milestone row app/simple/roadmap/_card.tsx:864 (pointsAt), the
 *    milestone marker's tip _lanes.tsx:1965 and _timeline.tsx:2215, Home's plan strip lib/simple-home.ts:501
 *    (planInput). Proven: plan-own-number.spec.ts (the details row, round 10) and
 *    api/tests/test_milestone_stored_names_read.py. Left as they are (ALLOWED, both guards): a track milestone's
 *    (service.py:744) or an item-source milestone's name, the stored value a picker takes back (task-edit.tsx). Its
 *    `record_name` (a linked track milestone's stored name) is read only by Home's plan strip, lib/simple-home.ts:504,
 *    through milestoneOf (:352), which splits the stored code off.
 * Left for a later pass: none.
 */

/*
 * CENSUS (#1960 round 5): every place in web/ and api/ that prints or builds a milestone number, found by grep
 * (`M${`, `'M' +`, `"M" +`, f"M{, `.code`, `roadmap_code`, `milestone_name`, `index + 1`, `at + 1`, `n + 1` in
 * web/app, web/components, web/lib and api/oracle; SVG path data "M${x}" left out). Three numberings exist:
 * (a) the roadmap-wide code (roadmap_codes.assign), (b) a PRD plan's own number, (c) a position in a track. Only (a)
 * reaches a person; (b) is shown only when no other milestone holds it (milestone_words / planWords), (c) never.
 *
 * Web (each visited by the sweep below, in simple-plan, simple-plan-two and milestone-one-number):
 * - web/lib/milestone-code.ts trackWords, keyDateWords, joinedNames, joinedWords, planCode, planWords, sliceWords,
 *   planFlag: the one rule, (a), else (b) when free. Every web line below goes through them.
 * - web/app/simple/roadmap/_lanes.tsx:824, 956 (trackWords): Roadmap lanes' milestone marks. (a)
 * - web/app/simple/roadmap/_keydates.tsx:270-272 (keyDateWords): Roadmap PRD key dates. (b) re-read as (a)
 * - web/app/simple/roadmap/_card.tsx:36, _fields.tsx:19, 412 (sliceWords, codedMilestone): Roadmap card and panel. (a)/(b)
 * - web/app/simple/roadmap/_lib.ts:660-759, 877, 884 (codedMilestone, planWords, sliceWords, trackWords): Roadmap
 *   lists, groups and Home's plan rows. (a)/(b)
 * - web/app/simple/roadmap/_roadmap.tsx:1330, 3495 (sliceWords, planWords): Oracle's dates hints, rows. (a)/(b);
 *   :1360 msName prints a change's target.name, the stored name: codedName (round 9, STORED NAMES field 6).
 * - web/app/simple/roadmap/_timeline.tsx:606, 744, 1446, 2399 (joinedNames, joinedWords, planWords, sliceWords):
 *   Roadmap Timeline, Gantt and Waterfall marks and bars. (a)/(b)
 * - web/app/simple/roadmap/_zoom.tsx:593, 775, 797 (joinedWords): Roadmap zoom. (a)
 * - web/app/simple/roadmap/_milestones.tsx:54-83, 1345-1409, 3015-3022 (msCode, joinedWords): Roadmap milestones. (a)
 * - web/app/simple/roadmap/_milestones.tsx:328 nextCode `M${...}`: the code a milestone being added will take, the
 *   twin of roadmap_codes.assign (a), in the "added" toast.
 * - web/app/simple/priorities/milestone-codes.ts:42, 52 (roadmap_code ?? the plan's code by planWords' rule):
 *   Priorities rows, panel, Goal buckets and plan buckets. (a)/(b)
 * - web/app/simple/goals/_map.tsx:1765 (roadmap_code): Goal map and its panel. (a)
 * - web/app/plan/_tracks.tsx:121 milestoneTitle: /plan Table and Timeline track milestone cards and the milestone
 *   inspector's title. Was `M${at + 1} · dates`, (c); now the roadmap code from the Roadmap read (useMilestoneCodes),
 *   else no number ("Oct 19 – Nov 30"). (a)
 * - web/app/plan/_timeline.tsx:69 trackMarks: /plan Timeline marks of track milestones the roadmap does not mark. Was
 *   `M${n + 1} name`, (c); now the name alone (the roadmap gives it no code). The roadmap's own marks carry (a).
 * - /plan Table rows and the Plan inspector, /company, /documents: no milestone number (grep: none); visited anyway.
 * - Stored names (#1960 round 6): a track or goal milestone's stored name may carry a number of its own ("M1 Prove
 *   it", "M3 · Prices live"); web/lib/milestone-code.ts splitName/milestoneName (roadmap_codes.split's twin) drop it
 *   wherever the name is printed beside or without a code (round 8: lib/simple-home.ts:526 wholeName for Home's goal
 *   milestones, web/app/simple/page.tsx:2146 and lib/simple-home.ts:786; lib/api/track-alerts.ts:76 alertSentence):
 *   web/app/plan/_tracks.tsx:88 (next milestone), :417 (card
 *   name line), :559, :673 (inspector labels), :566 (inspector Name); web/app/plan/_timeline.tsx:72 (trackMarks);
 *   web/app/simple/page.tsx:2136 (Home's next milestone, a track milestone by its roadmap code); web/app/simple/goals/
 *   _map.tsx:254 (mWords); web/app/simple/roadmap/_milestones.tsx:84 (words), :2402 (PRD milestone heading). Round 7:
 *   web/app/simple/goals/_map.tsx:515 (the strip's date field label), :1125 (the move picker), :1323 (the strip's
 *   name, gm-strip-name); web/app/simple/goals/_editors.tsx:179 (the gate drawer's title), :205 (its "Comes after"
 *   list). Proven by e2e/plan-own-number.spec.ts ("plan-own-number":
 *   the mock's roadmap read lists the Plan's track milestones by id, on their PRD's track, with their items; the Goal
 *   map tests rename a goal milestone "M1 ..." in the UI).
 *   Left as they are: an item's milestone name (`item.milestone.name`) where it is a track milestone's or an
 *   item-source one (priorities/task-edit.tsx:356-377, 690, 769), stored as is (service.py:744): the item's Milestone
 *   field, the value its picker edits and the API takes back (task-edit.tsx:165), so it shows what is stored; a goal
 *   milestone's reads one number since round 10 (STORED NAMES row 7: _card.tsx:864, _lanes.tsx:1965,
 *   _timeline.tsx:2215); Priorities' planMilestone (goal-buckets.tsx:944, plan-buckets.tsx:259, 365-374), already
 *   read through the one rule; the rename fields (_map.tsx:1315 `was`, _tracks.tsx:597), which edit the stored name as
 *   it is, and the title attributes beside them (_map.tsx:1124, :1319), which show it whole; React keys
 *   (task-edit.tsx:165 key/value, the stored name as the API takes it); and a PRD's own plan milestones
 *   (components/simple/PrdTimeline.tsx:657, 1306, 1476, 1563, 1572; components/review/ItemsTable.tsx:81,
 *   ItemInspector.tsx:108, 146: a PRD version's milestone, numbered (b) by the PRD itself).
 *   Round 9 closed every line the census left for a later pass (_lib.ts:713, _zoom.tsx:2107, _editors.tsx:298, :349,
 *   _map.tsx:2054-2055, Questions.tsx:398, _milestones.tsx:1892): see STORED NAMES above. The rename toast ("Renamed
 *   <was> to <name>") echoes the name as typed, as it is stored.
 *   Mock scenarios: the Simple roadmap read lists the Plan's track milestones only in "plan-own-number"; every other
 *   scenario's Simple seed was set without the Plan's dated First release, and listing it moves their codes, groups
 *   and joins (42 tests in 16 of 103 spec files sampled: home-milestone-labels, home-2, ms-one-number,
 *   simple-roadmap-goal-milestones, simple-roadmap-lanes, simple-roadmap-milestone-labels, simple-roadmap-zoom-3m,
 *   simple-walk-plan, roadmap-milestone-codes, prio-milestone-rename, prio-milestone-one-read, plan-tracks,
 *   plan-timeline-reload). The owner's question in the PR: re-seed them in one pass.
 *
 * API:
 * - api/oracle/simple/roadmap_codes.py:245 assign `f"M{n}"`: the source of (a), every roadmap_code.
 * - api/oracle/simple/roadmap_codes.py:53 milestone_words: the API's one rule, (a) else free (b).
 * - api/oracle/simple/suggestions.py _words_of/_planned: a plan suggestion's basis ("Placed inside M71 Rollout ..."),
 *   written by milestone_words with its own roadmap's codes where it is generated; the Roadmap read, the Inbox and
 *   the date-suggestions routes serve it as stored. (a)/(b); pytest tests/test_milestone_words.py.
 * - api/oracle/simple/roadmap_codes.py:83 (item_milestone_words, called at service.py:2097): an item's milestone name, milestone_words(roadmap_code or code) (round 10); service.py:1866 a health line,
 *   roadmap_code or code. (a), (b) only for a milestone outside the roadmap read.
 * - api/oracle/simple/one_pager_text.py:335-411 roadmap_codes_of, :393 and plan_strip.py:71, 90, 112
 *   `{code} · {name}`: the one-pager's rows, re-read through roadmap_codes_of. (a)
 * - api/oracle/simple/key_dates.py:321 `{m.code} · {m.name}`: a PRD key date's name, (b); the web re-reads it by
 *   keyDateWords before a person sees it.
 * - api/oracle/simple/goal_milestones.py:472 _next_code `f"M{n + 1}"`: a stored goal milestone code, (b), shown only
 *   where the read gives no roadmap_code (milestone-codes.ts).
 * - api/oracle/simple/plan.py:191, 233, 278, 371-388, 508: parse a PRD's own M numbers, (b); build no label.
 * - api/oracle/simple/note_codes.py:76: reads "M<n>" written in a note; builds no label.
 * - NOT converted: api/oracle/simple/one_pager_pdf.py:105, 261 milestone_words(code, name): the one-pager PDF's
 *   plan flags, a PRD's own plan alone, (b); and fit_date_router.py:570, 623 `{p.milestone} ...`, (b), read only by
 *   components/simple/FitDate.tsx, which nothing imports: left as they are, (b) is their own code (the guard's ALLOWED).
 */

/*
 * #1894: one milestone, one number, on every page, and the number is that milestone's own roadmap-wide code. The
 * "milestone-one-number" scenario has the live shape (invented names): the PRD's key dates are the roadmap's M3 Alpha,
 * M16 Bravo, M17 Gamma (the PRD numbers them M1, M2, M3); the PRD's plan has its own M1 Zeta, M2 "(Epsilon ...)",
 * M3 "(Delta ...)", which are the roadmap's track milestones M25 Zeta, M24 Epsilon, M23 Delta (the features sit in
 * them). fails_when = a page pairs a plan milestone's name with the number of the PRD key date in its position
 * ("M3 Zeta", "M16 (Epsilon ..."), shows the PRD's own number ("M1 Zeta"), or labels Gamma "M3 · Gamma"; or a page
 * names two milestones by one number. The Goal map's plan milestones are the roadmap's goal milestones of the same codes.
 */

const FEATURES = [
  { key: 'setup-checklist', code: 'F-01', title: 'Setup checklist', want: 'M25', name: 'Zeta' },
  { key: 'plan-f-07', code: 'F-07', title: 'Bulk import', want: 'M24', name: '(Epsilon' },
  { key: 'plan-f-13', code: 'F-13', title: 'Public signup', want: 'M23', name: '(Delta' },
];
/** A feature of the plan's own M4 "Theta", which no roadmap milestone is: its name, never a number (M4 is Growth's). */
const LONE = { key: 'plan-f-14', title: 'Plan limits' };
const NUMBERED_THETA = /\bM\d+ (· )?Theta/;
/** A plan milestone's name beside a number not its own. */
const WRONG = /\bM(1|2|3|16|17) (· )?(Zeta|\(Epsilon|\(Delta)/;

/** A plan milestone's name without its bracket ("Epsilon"). */
const bare = (f: { name: string }) => f.name.replace('(', '');

/** A date or a span of dates as a page prints it ("Oct 19", "Oct 19 – Nov 30", "Oct 30, 2026", "no date"). */
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const DAY = String.raw`(?:${MONTH} \d{1,2}(?:, \d{4})?|no date)`;
const SPAN = String.raw`(?:${DAY}(?: [–-] ${DAY})?)`;
/**
 * Every "M<n> <name>" a page shows: one number names one milestone (its name's first word). #1960 round 5: a number
 * followed by the '·' separator and a date ("M1 · Oct 19 – Nov 30  First release", the Plan's track milestone card)
 * names the milestone whose name follows the date, so it beside "M1 Beta" names two. A month is never a name ("M25
 * Nov 2 – Nov 27 · 3 weeks", Goal buckets' legend, names its milestone in its title).
 */
function namesByNumber(words: string): Map<string, Set<string>> {
  const named = new Map<string, Set<string>>();
  const re = new RegExp(
    String.raw`\bM(\d{1,2})\b(?:\s*·)?(?:\s*${SPAN})?(?:\s*·)?\s+\(?(?!${MONTH}\b)([A-Z][\w-]*)`,
    'g',
  );
  for (const m of words.matchAll(re)) named.set(m[1], (named.get(m[1]) ?? new Set()).add(m[2]));
  return named;
}
function oneNamePerNumber(words: string, where: string) {
  for (const [code, names] of namesByNumber(words))
    expect([...names], `${where}: M${code}`).toHaveLength(1);
}

async function setUp(page: Page) {
  await page.setViewportSize({ width: 1512, height: 900 });
  await page
    .context()
    .addInitScript(([k, v]) => localStorage.setItem(k, v), [
      MOCK_SCENARIO_KEY,
      'milestone-one-number',
    ] as const);
  await login(page, ADMIN.email);
}

const panelMilestone = (page: Page) =>
  page.getByTestId('floating-card').getByTestId('card-milestone');

test('Priorities rows, their panel and the Goal buckets chips read each milestone by its own roadmap code', async ({
  page,
}) => {
  await setUp(page);
  await page.goto('/simple/priorities');
  await expect(page.getByTestId('simple-priorities')).toBeVisible();
  for (const f of FEATURES) {
    const row = page.getByTestId('prio-row').filter({ hasText: f.title }).first();
    await expect(row.getByTestId('prio-milestone')).toContainText(`${f.want} ${f.name}`);
  }
  const words = (await page.getByTestId('prio-milestone').allInnerTexts()).join(' | ');
  expect(words).not.toMatch(WRONG);

  // One number names one milestone on the page.
  oneNamePerNumber(words, 'Priorities rows');
  // The line picker reads the PRD's key dates by their roadmap codes.
  const options = await page
    .getByTestId('line-picker')
    .getByLabel('Line', { exact: true })
    .locator('option')
    .allTextContents();
  for (const kd of [
    'M3 Alpha · Jan 15, 2027',
    'M16 Bravo · Feb 5, 2027',
    'M17 Gamma · Feb 12, 2027',
  ])
    expect(options.join(' | ')).toContain(kd);
  expect(options.join(' | ')).not.toMatch(/\bM[12] (· )?(Alpha|Bravo)|\bM3 (· )?Gamma/);

  // The panel opened from a ranked row.
  for (const f of FEATURES) {
    const row = page.getByTestId('prio-row').filter({ hasText: f.title }).first();
    await row.getByTestId('prio-title').first().click();
    await expect(panelMilestone(page)).toContainText(`${f.want} ${f.name}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('floating-card')).toHaveCount(0);
  }

  // A PRD-only milestone: its name alone, on the row and in its panel.
  const lone = page.getByTestId('prio-row').filter({ hasText: LONE.title }).first();
  await expect(lone.getByTestId('prio-milestone')).toContainText('Theta');
  await expect(lone.getByTestId('prio-milestone')).not.toContainText(NUMBERED_THETA);
  await lone.getByTestId('prio-title').first().click();
  await expect(panelMilestone(page)).toContainText('Theta');
  await expect(panelMilestone(page)).not.toContainText(NUMBERED_THETA);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('floating-card')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Goal buckets' }).click();
  for (const f of FEATURES) {
    const chips = page
      .locator(`[data-testid="plan-feature"][data-code="${f.code}"]`)
      .first()
      .getByTestId('plan-chip');
    await expect(chips.first()).toContainText(`${f.want} ${f.name}`);
  }
  const chipWords = (await page.getByTestId('plan-chip').allInnerTexts()).join(' | ');
  expect(chipWords).not.toMatch(WRONG);
  expect(chipWords).not.toMatch(NUMBERED_THETA);
  oneNamePerNumber(chipWords, 'Goal buckets chips');
});

test('the Roadmap panel, its PRD key dates and Home read the same codes', async ({ page }) => {
  await setUp(page);
  await page.goto('/simple/roadmap');
  for (const f of FEATURES) {
    await openRoadmapItem(page, f.key);
    await expect(panelMilestone(page)).toContainText(`${f.want} ${f.name}`);
    await expect(panelMilestone(page)).not.toContainText(WRONG);
    await page.keyboard.press('Escape');
  }
  await openRoadmapItem(page, LONE.key);
  await expect(panelMilestone(page)).toContainText('Theta');
  await expect(panelMilestone(page)).not.toContainText(NUMBERED_THETA);
  await page.keyboard.press('Escape');
  // Gamma is the roadmap's M17: its key date never reads the PRD's own M3, which is Alpha's code.
  const marks = page.getByTestId('timeline-key-date');
  await expect(marks.filter({ hasText: 'Alpha' }).first()).toBeAttached();
  const names = await marks.evaluateAll((els) => els.map((e) => e.getAttribute('data-name') ?? ''));
  expect(names).toEqual(expect.arrayContaining(['M3 · Alpha', 'M16 · Bravo', 'M17 · Gamma']));
  expect(names.join(' | ')).not.toMatch(/\bM3 · Gamma\b|\bM[12] · (Alpha|Bravo)\b/);

  const roadmapWords = await page.locator('main').innerText();
  expect(roadmapWords).not.toMatch(WRONG);
  oneNamePerNumber(roadmapWords, 'Roadmap');

  await page.goto('/simple');
  const plan = page.getByTestId('home-plan');
  await expect(plan).toContainText('Zeta');
  const home = await plan.innerText();
  for (const f of FEATURES) expect(home).toMatch(new RegExp(`\\b${f.want} (· )?\\(?${bare(f)}`));
  expect(home).not.toMatch(WRONG);
  oneNamePerNumber(await page.locator('main').innerText(), 'Home');
});

test('the Goal map reads the same codes, and its panel too', async ({ page }) => {
  await setUp(page);
  await page.goto('/simple/goals');
  await expect(page.getByTestId('gm-grid')).toBeVisible();
  for (const f of FEATURES) {
    const chip = page.getByTestId('gm-chip').filter({ hasText: f.title }).first();
    await expect(chip.getByTestId('gm-chip-ms')).toHaveText(`${f.want} ${bare(f)}`);
    await chip.getByTestId('gm-chip-name').click();
    await expect(panelMilestone(page)).toContainText(`${f.want} ${f.name}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('floating-card')).toHaveCount(0);
  }
  const words = await page.locator('main').innerText();
  expect(words).not.toMatch(WRONG);
  oneNamePerNumber(words, 'Goal map');
});

/*
 * #1960 re-review: the "simple-plan" PRD plan's dated milestones (M1 Prove it, M2 Scale volume, M3 Open to all) hold no
 * roadmap code, and the roadmap's M1 is Beta. fails_when = the Roadmap's milestone marks read "M1 · Prove it" (a number
 * another milestone holds) where Priorities and Home read the plan milestone by its name alone.
 */
test('the Roadmap reads a PRD plan milestone by its name alone where its number is another milestone’s', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 900 });
  await page
    .context()
    .addInitScript(([k, v]) => localStorage.setItem(k, v), [
      MOCK_SCENARIO_KEY,
      'simple-plan',
    ] as const);
  await login(page, ADMIN.email);
  await page.goto('/simple/roadmap');
  await expect(page.getByTestId('simple-roadmap')).toBeVisible();
  const marks = page.getByTestId('timeline-milestone');
  await expect(marks.filter({ hasText: 'Prove it' }).first()).toBeAttached();
  const labels = await marks.evaluateAll((els) =>
    els.map((e) => `${e.textContent ?? ''} ${e.getAttribute('aria-label') ?? ''}`),
  );
  const words = `${await page.locator('main').innerText()} | ${labels.join(' | ')}`;
  expect(words).not.toMatch(/\bM[123] (· )?(Prove it|Scale volume|Open to all)/);
  expect(labels.join(' | ')).toMatch(/◆ Prove it/);
  oneNamePerNumber(words, 'Roadmap (simple-plan)');
});

/** Every word a person can read or hear on the page: the visible text, each aria-label and title, SVG titles and texts, picker options. */
const everyWord = (page: Page) =>
  page.locator('body').evaluate((body) => {
    const out = [(body as HTMLElement).innerText];
    for (const n of body.querySelectorAll('[aria-label],[title]'))
      out.push(n.getAttribute('aria-label') ?? '', n.getAttribute('title') ?? '');
    for (const n of body.querySelectorAll('svg title, svg text, option'))
      out.push(n.textContent ?? '');
    return out.filter(Boolean).join(' | ');
  });

/**
 * #1960 round 4: the words behind every (i) tip and tooltip in `scope` (Oracle's dates, the date fields' hints): each is
 * opened as a person opens it (a click pins it), read, and closed again (a click, the pointer moved off); a lazy tip renders its words only while open.
 */
async function tipWords(page: Page, scope: ReturnType<Page['locator']>): Promise<string> {
  const tips = scope.locator('button[aria-describedby][aria-expanded]');
  const out: string[] = [];
  const n = await tips.count();
  for (let i = 0; i < n; i++) {
    const b = tips.nth(i);
    if (!(await b.isVisible())) continue;
    await b.scrollIntoViewIfNeeded();
    await b.click();
    const tip = page.locator(`[id="${await b.getAttribute('aria-describedby')}"]`);
    await expect(tip).toBeVisible();
    out.push(`${await b.getAttribute('aria-label')} ${await tip.innerText()}`);
    await b.click();
    await page.mouse.move(1, 1);
    await expect(tip).toBeHidden();
  }
  return out.join(' | ');
}

/** The words of the plan milestones of each scenario beside a number another milestone holds. */
const SWEEP = [
  {
    scenario: 'simple-plan',
    wrong: /\bM[123] (· )?(Prove it|Scale volume|Open to all)|\bM[123] ends\b/,
  },
  // Two planned PRDs: Usage alerts' Weekly alert digest sits in the roadmap's M1 Beta, its slice in the plan's Prove it.
  {
    scenario: 'simple-plan-two',
    wrong: /\bM[123] (· )?(Prove it|Scale volume|Open to all)|\bM[123] ends\b/,
  },
  {
    scenario: 'milestone-one-number',
    wrong: new RegExp(`${WRONG.source}|${NUMBERED_THETA.source}`),
  },
];

/*
 * #1960 third re-review: the sweep, not a sample. In each scenario, every Roadmap format the switch offers under every
 * grouping its Group by offers (clicked as found), Home, every Priorities tab, the Goal map and the feature panel of each
 * ranked row: the whole of their words (text, aria-labels, titles). fails_when = a view reads a plan milestone by a
 * number another milestone holds ("M1 ends Nov 27", "F-01 in M1 Prove it" beside the roadmap's M1 Beta), or one number
 * names two milestones.
 */
for (const s of SWEEP)
  test(`every view of the ${s.scenario} scenario reads one name per number`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1512, height: 900 });
    await page
      .context()
      .addInitScript(([k, v]) => localStorage.setItem(k, v), [
        MOCK_SCENARIO_KEY,
        s.scenario,
      ] as const);
    await login(page, ADMIN.email);
    // Every view is read before the one assertion, so a failure lists each view and each wrong word at once.
    const bad: string[] = [];
    let tipsRead = 0;
    const check = async (where: string, tips?: ReturnType<Page['locator']>) => {
      const tipText = tips ? await tipWords(page, tips) : '';
      if (tipText) tipsRead++;
      const words = `${await everyWord(page)} | ${tipText}`;
      for (const m of words.matchAll(new RegExp(s.wrong.source, 'g')))
        bad.push(`${where}: "${words.slice(Math.max(0, m.index - 30), m.index + 40)}"`);
      for (const [code, names] of namesByNumber(words))
        if (names.size > 1) bad.push(`${where}: M${code} names ${[...names].join(', ')}`);
    };

    await page.goto('/simple/roadmap');
    await expect(page.getByTestId('simple-roadmap')).toBeVisible();
    const formats = page.getByTestId('format-switch').locator('[data-testid^="format-"]');
    const formatIds = await formats.evaluateAll((els) =>
      els.map((e) => e.getAttribute('data-testid')!),
    );
    expect(formatIds.length).toBeGreaterThan(1);
    let views = 0;
    for (const fid of formatIds) {
      await page.getByTestId(fid).click();
      await expect(page.getByTestId(fid)).toHaveAttribute('aria-pressed', 'true');
      const groups = page.getByRole('group', { name: 'Group by' }).locator('[data-testid]');
      const groupIds = await groups.evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-testid')!),
      );
      if (!groupIds.length) {
        await check(`Roadmap ${fid}`);
        views++;
      }
      for (const gid of groupIds) {
        await page.getByTestId(gid).click();
        await expect(page.getByTestId(gid)).toHaveAttribute('aria-pressed', 'true');
        await check(`Roadmap ${fid} ${gid}`);
        views++;
      }
    }
    expect(views).toBeGreaterThan(formatIds.length);

    await page.goto('/simple');
    await expect(page.getByTestId('home-plan')).toBeVisible();
    await check('Home');

    await page.goto('/simple/priorities');
    await expect(page.getByTestId('simple-priorities')).toBeVisible();
    const tabs = await page.getByRole('tab').allInnerTexts();
    expect(tabs.length).toBeGreaterThan(1);
    for (const tab of tabs) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      await check(`Priorities ${tab}`);
    }
    await page.getByRole('tab', { name: tabs[0], exact: true }).click();
    const rows = page.getByTestId('prio-row');
    const n = await rows.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      await rows.nth(i).getByTestId('prio-title').first().click();
      await expect(page.getByTestId('floating-card')).toBeVisible();
      await check(`the panel of Priorities row ${i + 1}`, page.getByTestId('floating-card'));
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('floating-card')).toHaveCount(0);
    }

    // Oracle's dates (Placed inside ...) behind the panels' tips were read.
    expect(tipsRead).toBeGreaterThan(0);

    await page.goto('/simple/goals');
    await expect(page.getByTestId('gm-grid')).toBeVisible();
    await check('Goal map');

    // #1960 round 5: the Detailed pages. The Plan in Table (its track milestones' cards, a row's inspector, a track
    // milestone's inspector) and in Timeline, Company and Documents.
    await page.goto('/plan');
    await expect(page.getByTestId('plan-table')).toBeVisible();
    await expect(page.getByTestId('track-milestone').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await check('Plan Table');
    await page.getByTestId('plan-row').first().click();
    await page.waitForLoadState('networkidle');
    await check('Plan Table, a row inspector');
    const cards = page.getByTestId('track-milestone');
    for (let i = 0; i < (await cards.count()); i++) {
      await cards.nth(i).click();
      await expect(page.getByTestId('plan-milestone')).toBeVisible();
      await check(`Plan Table, track milestone ${i + 1} inspector`);
    }
    await page
      .getByRole('group', { name: 'Roadmap view' })
      .getByRole('button', { name: 'Timeline', exact: true })
      .click();
    await expect(
      page.getByTestId('plan-timeline').getByTestId('label-title').first(),
    ).toBeVisible();
    await check('Plan Timeline');
    for (const [where, path] of [
      ['Company', '/company'],
      ['Documents', '/documents'],
    ] as const) {
      await page.goto(path);
      await expect(page.locator('main')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await check(where);
    }

    // #1960 round 4: the Inbox (each date suggestion's basis, as text and title), Home and Decisions, tips opened.
    for (const [where, path, ready] of [
      ['Inbox', '/simple/inbox', 'main'],
      ['Home', '/simple', 'home-plan'],
      ['Decisions', '/simple/decisions', 'main'],
    ] as const) {
      await page.goto(path);
      await expect(ready === 'main' ? page.locator('main') : page.getByTestId(ready)).toBeVisible();
      await page.waitForLoadState('networkidle');
      if (where === 'Inbox' && s.scenario === 'simple-plan')
        await expect(
          page.getByTestId('date-suggestion-basis').filter({ hasText: 'Placed inside' }).first(),
        ).toBeVisible();
      await check(where, page.locator('main'));
    }
    expect([...new Set(bad)]).toEqual([]);
  });
