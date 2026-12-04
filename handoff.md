# ms-one-number (#1894): one milestone number everywhere, and it belongs to that milestone: handoff

Base d6e51fc (prio-new-tag head). Commits: 9c034df fixture + red spec; fe7d89d the fix; then spec/lint follow-ups
(see `git log d6e51fc..`).

## The cause (checked against the code now)
- `web/app/simple/priorities/milestone-codes.ts` `matching()`: a name carrying a PRD's own number ("M1 · Zeta") was
  matched to the PRD's goal milestone of the same own code, by the code alone. On live the PRD's key dates (Alpha,
  Bravo, Gamma: own M1-M3, roadmap M3, M16, M17) and its plan's milestones (Zeta, Epsilon, Delta: own M1-M3, roadmap
  M25, M24, M23) share own codes, so the rows and Goal buckets chips read "M3 Zeta", "M16 (Epsilon ...)": position.
- The feature panel's slice branch (`web/app/simple/roadmap/_fields.tsx` milestoneShown) printed the PRD's own
  number ("M1 Zeta") whenever the item had plan slices.
- The Roadmap's PRD key dates (`drawnKeyDates`, `web/app/simple/roadmap/_lib.ts`) printed the key date's raw name,
  "M3 · Gamma", where Gamma is the roadmap's M17 (the timeline label's title is "M3 · Gamma · Feb 12 (...)").
- No API change: the read already carries every milestone's roadmap_code and the items' links.

## The fix: one resolver, `web/lib/milestone-link.ts`
- `linkedCodes` (the roadmap milestone an item is in, as Home's homePlanInputs places it: picked id, holding
  item_ids, record), `namedCode` (exact name, own number aside; a PRD's own milestones first), `prdMilestoneCode`
  (a plan milestone by the roadmap milestone its features are in, the features of that milestone alone when any,
  else by name), `codeHeld` (one of the same PRD's milestones holds the number).
- Now use it: Priorities (codedMilestone: rows, Goal buckets chips and legend, the line picker, Value / effort, all via
  useCodedMilestone/planMilestone), the feature panel's slices (every page's panel: Priorities, Roadmap, Home, Goal
  map), the Roadmap's PRD key dates (drawnKeyDates: Timeline, Gantt, lanes, board, zoom).
- Already right, unchanged: Home's plan rows (homePlanInputs reads the linked milestone's roadmap_code), the
  Roadmap's PRD diamonds and band labels (msCode = roadmap_code), the panel's picked goal milestone.
- Name match never reads a number inside a name or a position; the PRD's own key date code still matches only with
  the same name. A PRD's own number is dropped (name alone) when another milestone of the same PRD holds it.
- Goal buckets legend reads the code by the roadmap's (renamed) name (prio-milestone-one-read kept green).

## Review round 2 (verdict NOT_YET, two majors): fixed
- Major 1: `codeHeld` (web/lib/milestone-link.ts) is now roadmap-wide: a PRD's own number is dropped when ANY roadmap
  milestone (goal milestones, goal targets, track milestones) holds it. Callers pass the read's track milestones:
  milestone-codes.ts (Priorities), _fields.tsx milestoneShown (every page's panel), _lib.ts prdKeyDateName (Roadmap).
  The panel and Priorities now drop the held number alike.
- The reviewer's "give the mock's track milestones roadmap codes as the API does" rests on a premise that does not
  hold: api/oracle/simple/roadmap_codes.py `assign` codes no dated PRD-plan track milestone
  (`not (m.start_date and m.end_date)`), and web/lib/api/mock/roadmap-codes.ts does the same. So the mock already
  equals the API, and the default plan's own "M1 Prove it" etc. (roadmap M1 is Beta, M2 Activation, M3 Reliability)
  now read "Prove it", "Scale volume", "Open to all". 8 older specs expected the PRD's own number there; their
  expectations now name the milestone without it, still exact (Jev: update_specs 0.92). Files: prio-line-once,
  priorities-keydates, goal-buckets-editing, goal-buckets-tasks, qa3-simple-plan, simple-plan-charts,
  simple-roadmap-gantt (panel slices).
- Major 2: the scenario now also has (a) the Goal map: Zeta/Epsilon/Delta (the roadmap's goal milestones M25/M24/M23,
  as the API folds them) holding F-01/F-07/F-13; (b) a PRD-only plan milestone M4 "Theta" (F-14 Plan limits, no
  roadmap milestone) while the roadmap's M4 is Growth. The spec asserts the same code on the Priorities row, chip,
  panel from Priorities, panel from the Roadmap, Home (M25, M24, M23), the Goal map chips and the panel from the Goal
  map; the line picker's M3 Alpha / M16 Bravo / M17 Gamma; "one number names one milestone" and the WRONG pairs on
  Priorities, Goal buckets, Roadmap, Home and the Goal map; Theta with no number on the row, chips and both panels.
- Red: with the old (same-PRD) codeHeld the spec fails: panel "M4 Theta" from Priorities and from the Roadmap
  (artifact red-before-fix.txt). The Goal map test passes on the old code too: the Goal map already read
  roadmap_code (proven, not changed).
- Follow-up for the owner (questions.json): the Roadmap Timeline's labels for the plan's dated milestones still read
  the PRD's own "M1 · Prove it" (a separate code path, outside this finding); Priorities and the panel now read
  "Prove it".
- Minors not done (out of scope: majors only): one exported codeFor(); linkedCode name agreement; Bravo vs Beta.

## Proof
- Mock scenario `milestone-one-number` (`web/lib/api/mock/milestone-one-number.ts`, invented names): the live shape.
- `web/e2e/ms-one-number.spec.ts`: for F-01 / F-07 / F-13 (one per PRD milestone) the same code M25 / M24 / M23 on
  the Priorities row, the panel from Priorities, the Goal buckets chip, the panel from the Roadmap, Home's plan
  rows; no "M3 Zeta"-like pair on Priorities rows, chips, panels, Home; one name per number on the rows; key dates
  read M3 Alpha, M16 Bravo, M17 Gamma, never "M3 · Gamma". RED before the fix (Priorities "M3 Zeta", Roadmap panel
  "M1 Zeta"), green after.
- Goal map: its grid shows goal milestones (roadmap_code already); in this scenario it has no plan features, so the
  spec does not walk it; its chips open the same panel, which is covered.
- Unit: `web/lib/milestone-link.test.ts` (linked, same name, number in the name, no roadmap milestone, two PRDs).

## Gates
- Round 2: tsc 0; full `npm run lint` exit 0; format:check ok; vitest milestone-link 10/10, _panel-words 5/5.
  Playwright --retries=0, 2 workers, prebuilt mock: the 29 specs reading prio-milestone, card-milestone, plan-chip,
  key dates or the line picker ran (386 tests; the 29 failures, all in the 8 specs that expected the held number, are fixed); the 8 updated specs + ms-one-number 152 passed; simple-goal-map,
  goal-map-code-once, home-milestone-labels 39 passed. Not run: prose guard (no visible words added), API suite
  (no API change), whole mock suite (CI).
- Round 1:
- tsc 0; full `npm run lint` exit 0; format:check ok; vitest milestone-link 9/9.
- Playwright --retries=0, 2 workers, prebuilt mock: all 47 specs that read milestone codes on Priorities, Roadmap,
  Home, panel (milestone-chip, prio-milestone, plan-chip, card-milestone, key dates, home-plan, line picker): every
  failure seen was from the broad held-number check; after narrowing, the failing ones and the last chunk reran
  green (157 + 142 passed); the other chunks passed before the narrowing (which only reverts changes).
  fix2-simple-plan "phone marks do not collide" timed out once under load and passed alone and in a rerun.
- Not run: whole mock suite (CI), prose guard (no visible words added), API suite/pyright (no API change).

## Other lane
- Person label: no person name touched.
