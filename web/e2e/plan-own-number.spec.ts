import { LADDER_SCENARIO } from '../lib/api/mock/goal-ladder';
import { GM_TRACKS_SCENARIO } from '../lib/api/mock/goal-map-tracks';
import { MOCK_SCENARIO_KEY } from '../lib/api/mock/server';

import { login, openRoadmapItem, signOut } from './helpers';
import { expect, test, type Locator, type Page } from './test';

/*
 * #1960 round 6: a track milestone stored with a number of its own ("M1 First release", as a PRD's import keeps it)
 * reads on /plan by its roadmap code alone: "<code> · Oct 19 – Nov 30  First release", never a second number. In
 * "plan-own-number" the one roadmap read lists the Plan's First release by its id with its roadmap code, and M1 is
 * another milestone's (Beta). fails_when = the card, the inspector or the Timeline mark prints "M1 First release",
 * the card has no code, or two milestones read M1.
 */

const SCENARIO = 'plan-own-number';
const CODED = /^M(\d+) · Oct 19 – Nov 30$/;

async function seed(page: Page, scenario: string) {
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [
    MOCK_SCENARIO_KEY,
    scenario,
  ] as const);
}

async function openPlan(page: Page) {
  await seed(page, SCENARIO);
  await login(page);
  await page.goto('/plan');
  await expect(page.getByTestId('plan-table').or(page.getByTestId('plan-timeline'))).toBeVisible();
}

test.use({ viewport: { width: 1440, height: 1000 } });

test('/plan reads a stored "M1 First release" by its roadmap code, with no second number', async ({
  page,
}) => {
  await openPlan(page);
  const card = page
    .getByTestId('track-milestone')
    .filter({ visible: true })
    .filter({ hasText: 'First release' });
  await expect(card.getByTestId('milestone-title')).toHaveText(CODED);
  const code = (await card.getByTestId('milestone-title').textContent())!.split(' ')[0];
  expect(code).not.toBe('M1');
  await expect(card.getByTestId('milestone-name-line')).toHaveText('First release');
  await expect(card).not.toContainText(/M\d+ First release/);

  await card.click();
  const inspector = page.getByTestId('plan-milestone').filter({ visible: true });
  // An owner gets the milestone's form (its Name field edits the stored name as it is); its label reads the name.
  await expect(inspector).toHaveAttribute('aria-label', 'Milestone First release');
  await page.keyboard.press('Escape');

  await page
    .getByRole('group', { name: 'Roadmap view' })
    .getByRole('button', { name: 'Timeline', exact: true })
    .click();
  const timeline = page.getByTestId('plan-timeline');
  await expect(timeline.getByTestId('label-title').first()).toBeVisible();
  const labels = timeline.getByTestId('track-milestone').getByTestId('track-milestone-label');
  await expect(labels.filter({ hasText: 'First release' })).toHaveText([`${code} First release`]);
  await expect(labels.filter({ hasText: /^M1 / })).toHaveText(['M1 Beta']);
  await expect(page.getByTestId('plan-timeline')).not.toContainText('M1 First release');
});

/*
 * #1960 round 7: Home's next milestone names a track milestone by its roadmap code and its name without the stored
 * number ("<code> · First release"). fails_when = Home's rows read "M1 First release", no code, or M1 for it.
 */
test('Home names a stored "M1 First release" by its roadmap code alone', async ({ page }) => {
  await seed(page, SCENARIO);
  // In mid-September the quarter's Beta (M1, Aug 30) is behind, so First release (Nov 30) is the next milestone.
  await page.clock.setSystemTime(new Date('2026-09-15T12:00:00Z'));
  // A reader's Home has the card.
  await login(page, 'viewer@example.com');
  await page.goto('/simple');
  const rows = page.getByTestId('home-next-milestone').getByTestId('home-milestone-row');
  await expect(rows.first()).toContainText(/M\d+ · First release · /);
  const meta = (await rows.first().textContent())!;
  expect(meta).not.toMatch(/M1 · First release|M1 First release/);
  await expect(page.getByTestId('home-next-milestone')).not.toContainText('M1 First release');
  // M1 is Beta's alone, on the roadmap.
  await page.goto('/simple/roadmap');
  await expect(page.locator('main')).toContainText('M1 Beta');
  await expect(page.locator('main')).not.toContainText('M1 First release');
});

/*
 * #1960 round 7: a goal milestone renamed with a number of its own ("M1 Imports finish without help") reads on the
 * Goal map strip and in the move picker by its roadmap code and the name alone, as its toasts do. fails_when = the
 * strip or the picker prints "M1 Imports finish without help" beside its code.
 */
test('the Goal map reads a goal milestone stored as "M1 ..." without its own number', async ({
  page,
}) => {
  await seed(page, LADDER_SCENARIO);
  await login(page);
  await page.goto('/simple/goals');
  await expect(page.getByTestId('gm-goal').first()).toBeVisible();
  const NAME = 'Imports finish without help';
  const strip = page.getByTestId('gm-strip-milestone').filter({ hasText: NAME });
  await strip.getByTestId('gm-strip-name').dblclick();
  await page.getByTestId('gm-rename').fill(`M1 ${NAME}`);
  await page.getByTestId('gm-rename').press('Enter');
  await expect(page.getByTestId('gm-rename')).toHaveCount(0);
  // The stored name is kept as it is (its title); the strip reads it without its own number.
  await expect(strip.getByTestId('gm-strip-name')).toHaveAttribute('title', `M1 ${NAME}`);
  await expect(strip.getByTestId('gm-strip-name')).toHaveText(NAME);
  const code = (await strip.locator('b').first().textContent())!.trim();
  expect(code).toMatch(/^M\d+$/);
  expect(code).not.toBe('M1');
  await expect(strip).not.toContainText(`M1 ${NAME}`);

  const chip: Locator = page
    .getByTestId('gm-chip')
    .filter({ hasText: /F-03(?!\d)/ })
    .first();
  await chip.hover();
  await chip.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: 'Move to…', exact: true }).click();
  const pick = page.getByTestId('gm-mover').getByRole('button', { name: new RegExp(NAME) });
  await expect(pick).toContainText(`${code}${NAME}`);
  await expect(page.getByTestId('gm-mover')).not.toContainText(`M1 ${NAME}`);
});

/*
 * #1960 round 7: the gate drawer of a goal milestone stored as "M1 Self-serve setup" names it, and lists another
 * stored as "M1 Annual plans live" among those it can come after, without their own numbers. fails_when = "The gate
 * of M1 Self-serve setup" or an "after" option "M1 Annual plans live".
 */
test('the Goal map gate drawer reads a stored "M1 ..." name without its own number', async ({
  page,
}) => {
  await seed(page, GM_TRACKS_SCENARIO);
  await login(page);
  await page.goto('/simple/goals');
  await expect(page.getByTestId('gm-grid')).toBeVisible();
  const NAME = 'Self-serve setup';
  const OTHER = 'Annual plans live';
  const strip = (name: string) => page.getByTestId('gm-strip-milestone').filter({ hasText: name });
  for (const name of [NAME, OTHER]) {
    await strip(name).getByTestId('gm-strip-name').dblclick();
    await page.getByTestId('gm-rename').fill(`M1 ${name}`);
    await page.getByTestId('gm-rename').press('Enter');
    await expect(strip(name).getByTestId('gm-strip-name')).toHaveAttribute('title', `M1 ${name}`);
  }
  await strip(NAME).getByTestId('gm-strip-date').click();
  await expect(page.getByTestId('gm-strip-date-input')).toHaveAttribute(
    'aria-label',
    `Date of ${NAME}`,
  );
  await page.getByTestId('gm-strip-date-input').press('Escape');
  await strip(NAME).getByRole('button', { name: '+ Target' }).click();
  await expect(page.getByText(`The gate of ${NAME}`, { exact: true })).toBeVisible();
  await expect(page.getByText(`The gate of M1 ${NAME}`)).toHaveCount(0);
  const after = page.getByTestId('gm-after');
  await expect(after.locator('option', { hasText: OTHER })).toHaveText([OTHER]);
});

/*
 * #1960 round 8: Home names a roadmap's own (goal) milestone stored as "M1 Prove it" whose roadmap code is another (M1 is
 * Beta's) by its roadmap code and the name alone, in its next milestone and its plan rows, as the Goal map does.
 * fails_when = Home reads "M1 Prove it" ("<code> · M1 Prove it"), or M1 for it.
 */
test('Home names a goal milestone stored as "M1 Prove it" by its roadmap code alone', async ({
  page,
}) => {
  await seed(page, SCENARIO);
  // In early December First release (Nov 30) is behind, so Prove it (Dec 18) is the next milestone.
  await page.clock.setSystemTime(new Date('2026-12-05T12:00:00Z'));
  await login(page, 'viewer@example.com');
  await page.goto('/simple');
  const next = page.getByTestId('home-next-milestone');
  const rows = next.getByTestId('home-milestone-row');
  await expect(rows.first()).toContainText(/M\d+ · Prove it · /);
  const code = /(M\d+) · Prove it/.exec((await rows.first().textContent())!)![1];
  expect(code).not.toBe('M1');
  await expect(next).not.toContainText('M1 Prove it');
  const plan = page.getByTestId('home-plan');
  await expect(plan).toContainText(`${code} · Prove it`);
  await expect(plan).not.toContainText('M1 Prove it');
});

/*
 * #1960 round 8: a date slip on First release (stored "M1 First release", the API's alert milestone_name as stored)
 * reads in the Inbox and on the Plan's inspector without the stored number: "... First release rests on Nov 30".
 * fails_when = the sentence reads "M1 First release", M1 being Beta's.
 */
test('a date slip on a stored "M1 First release" reads its name without the stored number', async ({
  page,
}) => {
  await seed(page, SCENARIO);
  await login(page);
  await page.goto('/inbox');
  const SENTENCE = 'ENG-405 moved to Dec 9; First release rests on Nov 30';
  const row = page
    .locator('[data-need="Track alert"]')
    .filter({ visible: true })
    .filter({ hasText: 'Weekly alert digest' });
  await expect(row.getByTestId('track-alert-detail')).toHaveText(SENTENCE);
  await page.goto('/plan');
  await page
    .locator('[data-testid="plan-row"][data-item="alert-digest"]')
    .filter({ visible: true })
    .getByTestId('plan-title')
    .click();
  const card = page
    .getByTestId('plan-inspector')
    .filter({ visible: true })
    .getByTestId('plan-alert');
  await expect(card).toContainText(SENTENCE);
  await expect(card).not.toContainText('M1 First release');
});

/*
 * #1960 round 9: a proposed change to the roadmap's own milestone stored "M1 Prove it" (an edit_goal_milestone change's
 * target.name, the stored name as the API copies it) reads in the Roadmap's review tray by its roadmap code and the name
 * alone: "Milestone '<code> Prove it'". fails_when = the row reads "M1 Prove it" (beside its code or alone).
 */
test('the review tray names a proposal on a stored "M1 Prove it" by its roadmap code alone', async ({
  page,
}) => {
  await seed(page, SCENARIO);
  await login(page);
  await page.goto('/simple/roadmap');
  await page.getByTestId('needs-decision').click();
  const tray = page.getByTestId('decision-tray');
  const row = tray.getByTestId('tray-proposal').filter({ hasText: /Prove it/ });
  await expect(row).toContainText(/Milestone 'M\d+ Prove it'/);
  const code = /Milestone '(M\d+) Prove it'/.exec((await row.textContent())!)![1];
  expect(code).not.toBe('M1');
  await expect(tray).not.toContainText('M1 Prove it');
});

/*
 * #1960 round 9: the alignment report's track panel names the Plan's next milestone, stored "M1 First release", without
 * the stored number, in its headline and its "Next milestone" row, as /plan does. fails_when = the panel reads
 * "M1 First release", M1 being Beta's.
 */
test('the alignment report names a next milestone stored "M1 First release" without the stored number', async ({
  page,
}) => {
  await seed(page, SCENARIO);
  // Before Nov 30, First release is the Plan's next milestone.
  await page.clock.setSystemTime(new Date('2026-11-20T12:00:00Z'));
  await login(page);
  await page.goto('/plan/reports');
  await page.getByRole('button', { name: 'Generate now' }).click();
  await page
    .getByRole('dialog', { name: 'Generate a report now' })
    .getByRole('button', { name: 'Generate', exact: true })
    .click();
  const tracks = page.getByTestId('report-track').filter({ visible: true });
  await expect(tracks.filter({ hasText: 'First release' }).first()).toBeVisible();
  await expect(tracks.filter({ hasText: 'First release' }).first()).toContainText(
    /Next milestone\s*First release, Nov 30/,
  );
  for (const t of await tracks.all()) await expect(t).not.toContainText('M1 First release');
});

/*
 * #1960 round 9: Home's proposals card names the same proposal by its roadmap code and the name alone, as the tray does.
 * fails_when = the card reads "M1 Prove it".
 */
test('Home names a proposal on a stored "M1 Prove it" by its roadmap code alone', async ({
  page,
}) => {
  await seed(page, SCENARIO);
  await login(page);
  await page.goto('/simple');
  const card = page.getByTestId('home-proposal').filter({ hasText: /Prove it/ });
  await expect(card.first()).toContainText(/M\d+ Prove it/);
  const code = /(M\d+) Prove it/.exec((await card.first().textContent())!)![1];
  expect(code).not.toBe('M1');
  await expect(page.getByTestId('home-proposals')).not.toContainText('M1 Prove it');
});

/*
 * #1960 round 10: a feature placed in the roadmap's own milestone stored "M1 Prove it" (roadmap code M3, M1 being
 * Beta's) reads one number in its details: the roadmap read's item.milestone.name, which the panel's Move to Trash
 * confirm lists as its Milestone row, is "<code> Prove it". fails_when = the row reads "M3 M1 Prove it" or "M1 Prove it".
 */
test('a feature placed in a milestone stored "M1 Prove it" lists it by one number', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const card = page.getByTestId('floating-card');
  const openFeature = async () => {
    await page.goto('/simple/roadmap');
    await expect(page.getByTestId('simple-roadmap')).toBeVisible();
    await openRoadmapItem(page, 'alert-export');
    await expect(card).toBeVisible();
  };
  await seed(page, SCENARIO);
  await login(page);
  await openFeature();
  await card.getByRole('button', { name: 'Change the milestone' }).click();
  const picker = card.getByLabel('Milestone', { exact: true });
  const label = (await picker.locator('option').allTextContents()).find((t) => /Prove it/.test(t))!;
  await picker.selectOption({ label });
  await expect(card.getByTestId('card-milestone')).toContainText('Prove it');

  await signOut(page);
  await login(page, 'commenter@example.com');
  await openFeature();
  await card.getByRole('button', { name: 'More actions' }).click();
  await card.getByRole('menuitem', { name: 'Propose: move to Trash…' }).click();
  const row = page
    .getByRole('alertdialog')
    .getByTestId('confirm-row')
    .filter({ hasText: 'Milestone' });
  await expect(row).toContainText(/M\d+ Prove it/);
  const code = /(M\d+) Prove it/.exec((await row.textContent())!)![1];
  expect(code).not.toBe('M1');
  await expect(row).not.toContainText('M1 Prove it');
});
