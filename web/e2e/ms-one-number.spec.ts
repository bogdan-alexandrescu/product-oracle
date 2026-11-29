import { MOCK_SCENARIO_KEY } from '../lib/api/mock/server';

import { ADMIN, login, openRoadmapItem } from './helpers';
import { expect, test, type Page } from './test';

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

/** Every "M<n> <name>" a page shows: one number names one milestone (its name's first word). */
function oneNamePerNumber(words: string, where: string) {
  const named = new Map<string, Set<string>>();
  for (const m of words.matchAll(/\bM(\d{1,2})\b(?: ·)? \(?([A-Z][\w-]*)/g))
    named.set(m[1], (named.get(m[1]) ?? new Set()).add(m[2]));
  for (const [code, names] of named) expect([...names], `${where}: M${code}`).toHaveLength(1);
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
