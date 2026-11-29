import { MOCK_SCENARIO_KEY } from '../lib/api/mock/server';

import { ADMIN, login, openRoadmapItem } from './helpers';
import { expect, test, type Page } from './test';

/*
 * #1894: one milestone, one number, on every page, and the number is that milestone's own roadmap-wide code. The
 * "milestone-one-number" scenario has the live shape (invented names): the PRD's key dates are the roadmap's M3 Alpha,
 * M16 Bravo, M17 Gamma (the PRD numbers them M1, M2, M3); the PRD's plan has its own M1 Zeta, M2 "(Epsilon ...)",
 * M3 "(Delta ...)", which are the roadmap's track milestones M25 Zeta, M24 Epsilon, M23 Delta (the features sit in
 * them). fails_when = a page pairs a plan milestone's name with the number of the PRD key date in its position
 * ("M3 Zeta", "M16 (Epsilon ..."), shows the PRD's own number ("M1 Zeta"), or labels Gamma "M3 · Gamma".
 */

const FEATURES = [
  { key: 'setup-checklist', code: 'F-01', title: 'Setup checklist', want: 'M25', name: 'Zeta' },
  { key: 'plan-f-07', code: 'F-07', title: 'Bulk import', want: 'M24', name: '(Epsilon' },
  { key: 'plan-f-13', code: 'F-13', title: 'Public signup', want: 'M23', name: '(Delta' },
];
/** A plan milestone's name beside a number not its own. */
const WRONG = /\bM(1|2|3|16|17) (· )?(Zeta|\(Epsilon|\(Delta)/;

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
  const named = new Map<string, Set<string>>();
  for (const w of words.split(' | ')) {
    const m = /^(M\d+) (.*)$/.exec(w.trim());
    if (m) named.set(m[1], (named.get(m[1]) ?? new Set()).add(m[2].split(' (')[0]));
  }
  for (const [code, names] of named) expect([...names], code).toHaveLength(1);

  // The panel opened from a ranked row.
  for (const f of FEATURES) {
    const row = page.getByTestId('prio-row').filter({ hasText: f.title }).first();
    await row.getByTestId('prio-title').first().click();
    await expect(panelMilestone(page)).toContainText(`${f.want} ${f.name}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('floating-card')).toHaveCount(0);
  }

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
  // Gamma is the roadmap's M17: its key date never reads the PRD's own M3, which is Alpha's code.
  const marks = page.getByTestId('timeline-key-date');
  await expect(marks.filter({ hasText: 'Alpha' }).first()).toBeAttached();
  const names = await marks.evaluateAll((els) => els.map((e) => e.getAttribute('data-name') ?? ''));
  expect(names).toEqual(expect.arrayContaining(['M3 · Alpha', 'M16 · Bravo', 'M17 · Gamma']));
  expect(names.join(' | ')).not.toMatch(/\bM3 · Gamma\b|\bM[12] · (Alpha|Bravo)\b/);

  await page.goto('/simple');
  const plan = page.getByTestId('home-plan');
  await expect(plan).toContainText('Zeta');
  const home = await plan.innerText();
  expect(home).toMatch(/M25 (· )?Zeta/);
  expect(home).not.toMatch(WRONG);
});
