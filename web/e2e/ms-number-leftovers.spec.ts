import { MOCK_SCENARIO_KEY, MOCK_SLOW_KEY, MOCK_SLOW_MS_KEY } from '../lib/api/mock/server';

import { ADMIN, login } from './helpers';
import { expect, test, type Page } from './test';

/*
 * #1894 leftovers on Priorities, in the "milestone-one-number" scenario (invented names).
 * (A) An undated milestone of the plan's PRD is stored as "M5 · Kappa" (the roadmap’s M5 is another milestone) and the
 * roadmap numbers it M26; a goal's milestone of the same name is the roadmap's M27. The feature Setup error report names
 * it by its typed words only. Home's plan strip reads it "M26 · Kappa": the ranked row reads the same number.
 * (B) On a cold load with the roadmap read slow, a ranked row shows no milestone words until the read lands, then its
 * one number: never a PRD's own number ("M1 · Zeta") first.
 * (C) A plain name two goals' milestones share ("Lambda", M28 and M29): Home places the feature Sample data import in
 * its own goal's (M28); its ranked row reads the same number.
 * (D) On a cold load with the roadmap read slow, Goal buckets draws every feature row from first paint and no empty
 * chip; the open feature form's Milestone select is held (disabled, busy) with no blank option till then.
 * (E) On a cold load with the roadmap read slow, a goal's archive dialog names the milestones its features have work in
 * by their plain names, none empty and none numbered, until the read lands (a milestone the plan no longer holds, as
 * Reliability's Load test has work in, is left out); then by the numbers Home shows.
 * (F) A track milestone stored with a PRD's own number and brackets ("M3 (Mu)", the roadmap's M30); the feature Welcome
 * video names it by its bare name ("Mu"). Home's plan strip reads it "M30 · Mu": the ranked row reads the same number.
 * (G) The owner's pick of Dec 8, "The plan's on both": a feature's panel, opened from its ranked row, names the
 * milestone its row names (its item's, by Home's number), never its plan slices' others (Sample data import's row
 * reads "M28 Lambda" and its slices are in M25 Zeta).
 * fails_when = the row reads "Milestone Kappa" (no number) or another number than Home's; or a row shows "M1 · Zeta"
 * (or any own number) before the roadmap read lands; or Lambda's row reads "Lambda" (no number) or not Home's number;
 * or Mu's row reads "Milestone Mu" (no number) or not Home's number;
 * or a panel's Milestone field names another milestone than its row (or no number where the row has one);
 * or a feature row is missing at first paint, an empty chip or a blank option shows before the read lands; or the archive
 * dialog names an empty milestone or a number before the read lands, or not Home's numbers after it.
 */

async function setUp(page: Page, slow = false, ms = '3000') {
  await page.setViewportSize({ width: 1512, height: 900 });
  await page.context().addInitScript(
    ([key, value, slowKey, msKey, isSlow, wait]) => {
      localStorage.setItem(key, value);
      if (isSlow) {
        localStorage.setItem(slowKey, '/v1/simple/roadmap');
        localStorage.setItem(msKey, wait);
      }
    },
    [MOCK_SCENARIO_KEY, 'milestone-one-number', MOCK_SLOW_KEY, MOCK_SLOW_MS_KEY, slow, ms] as const,
  );
  await login(page, ADMIN.email);
}

const row = (page: Page, title: string) =>
  page
    .getByTestId('prio-row')
    .filter({ has: page.getByTestId('prio-title').getByText(title, { exact: true }) })
    .first()
    .getByTestId('prio-milestone');

test('a ranked row reads the number Home’s plan strip gives its undated plan milestone', async ({
  page,
}) => {
  await setUp(page);
  await page.goto('/simple');
  const kappa = page.getByTestId('home-strip-label').filter({ hasText: 'Kappa' });
  await expect(kappa).toHaveCount(1);
  const home = /\b(M\d+) · Kappa\b/.exec(await kappa.innerText());
  expect(home?.[1], 'Home numbers Kappa').toBe('M26');

  await page.goto('/simple/priorities');
  await expect(page.getByTestId('simple-priorities')).toBeVisible();
  await expect(row(page, 'Setup error report')).toHaveText(`${home![1]} Kappa`);

  // Goal buckets: the feature's own milestone beside its plan chips reads the same number.
  await page.getByRole('tab', { name: 'Goal buckets' }).click();
  await expect(
    page
      .locator('[data-testid="plan-feature"][data-code="F-06"]')
      .first()
      .getByTestId('task-milestone'),
  ).toHaveText(`${home![1]} Kappa`);
});

test('on a cold load no ranked row shows a PRD’s own number before the roadmap read lands', async ({
  page,
}) => {
  await setUp(page, true);
  // Every milestone text a ranked row shows, from first paint, each frame.
  await page.addInitScript(() => {
    const seen = new Set<string>();
    (window as unknown as { msSeen: Set<string> }).msSeen = seen;
    const look = () => {
      for (const el of document.querySelectorAll('[data-testid="prio-milestone"]'))
        seen.add(el.textContent ?? '');
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto('/simple/priorities');
  await expect(page.getByTestId('prio-row').first()).toBeVisible();
  await expect(row(page, 'Setup checklist')).toHaveText('M25 Zeta', { timeout: 15_000 });
  const seen = await page.evaluate(() => [
    ...(window as unknown as { msSeen: Set<string> }).msSeen,
  ]);
  // A row's milestone words are drawn once: nothing before the read lands, then its one number, never another first.
  const drawn = await page.getByTestId('prio-milestone').allTextContents();
  expect(
    seen.filter((t) => t && !drawn.includes(t)),
    seen.join(' | '),
  ).toEqual([]);
  expect(seen.filter((t) => /\bM[1-5] ·/.test(t))).toEqual([]);
});

test('a plain name two milestones share reads the number Home gives its feature', async ({
  page,
}) => {
  await setUp(page);
  await page.goto('/simple');
  const lambda = page.getByTestId('home-strip-label').filter({ hasText: 'Lambda' });
  await expect(lambda).toHaveCount(1);
  const home = /\b(M\d+) · Lambda\b/.exec(await lambda.innerText());
  expect(home?.[1], 'Home numbers Lambda').toBe('M28');

  await page.goto('/simple/priorities');
  await expect(page.getByTestId('simple-priorities')).toBeVisible();
  await expect(row(page, 'Sample data import')).toHaveText(`${home![1]} Lambda`);
});

test('a bare name of a milestone stored with its own number reads the number Home gives it', async ({
  page,
}) => {
  await setUp(page);
  await page.goto('/simple');
  const mu = page.getByTestId('home-strip-label').filter({ hasText: 'Mu' });
  await expect(mu).toHaveCount(1);
  const home = /\b(M\d+) · Mu\b/.exec(await mu.innerText());
  expect(home?.[1], 'Home numbers Mu').toBe('M30');

  await page.goto('/simple/priorities');
  await expect(page.getByTestId('simple-priorities')).toBeVisible();
  await expect(row(page, 'Welcome video')).toHaveText(`${home![1]} Mu`);
});

test('a feature’s panel names the milestone its ranked row names', async ({ page }) => {
  await setUp(page);
  await page.goto('/simple/priorities');
  await expect(page.getByTestId('simple-priorities')).toBeVisible();
  for (const [title, words] of [
    ['Sample data import', 'M28 Lambda'],
    ['Setup error report', 'M26 Kappa'],
    ['Welcome video', 'M30 Mu'],
  ] as const) {
    await expect(row(page, title)).toHaveText(words);
    await page
      .getByTestId('prio-row')
      .filter({ has: page.getByTestId('prio-title').getByText(title, { exact: true }) })
      .first()
      .getByTestId('prio-title')
      .first()
      .click();
    await expect(page.getByTestId('floating-card').getByTestId('card-milestone')).toHaveText(words);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('floating-card')).toHaveCount(0);
  }
});

for (const size of [
  { name: 'desktop', width: 1512, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const)
  test(`on a cold load Goal buckets draws every row, no empty chip, and the feature form waits for its milestones (${size.name})`, async ({
    page,
  }) => {
    await setUp(page, true, '6000');
    await page.setViewportSize(size);
    // Every empty chip from first paint, and how many feature rows the first painted bucket card holds, each frame.
    await page.addInitScript(() => {
      type Seen = { chips: string[]; first: [number, number] | null };
      const w = window as unknown as Seen;
      w.chips = [];
      w.first = null;
      const look = () => {
        for (const el of document.querySelectorAll(
          '[data-testid="plan-chip"], [data-testid="task-milestone"]',
        ))
          if (!(el.textContent ?? '').trim()) w.chips.push(el.outerHTML);
        // First paint of the cards: their rows, and how many chips read a word (none: the read has not landed).
        if (!w.first && document.querySelector('[data-testid="buckets-head"]'))
          w.first = [
            document.querySelectorAll('[data-testid="plan-feature"]').length,
            [...document.querySelectorAll('[data-testid="plan-chip"]')].filter((c) =>
              (c.textContent ?? '').trim(),
            ).length,
          ];
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.goto('/simple/priorities?tab=buckets');
    await expect(page.getByTestId('buckets-head')).toBeVisible();
    // The read has not landed: the form's Milestone select is held, with no blank option.
    await page.getByRole('button', { name: '+ Add a feature' }).first().click();
    const select = page.getByTestId('task-form').getByRole('combobox');
    await expect(select).toBeDisabled();
    await expect(select).toHaveAttribute('aria-busy', 'true');
    const pending = await select.locator('option').allTextContents();
    expect(
      pending.filter((t) => !t.trim()),
      pending.join(' | '),
    ).toEqual([]);
    // Then it lists each milestone by its one number.
    await expect(select).toBeEnabled({ timeout: 15_000 });
    await expect(select).not.toHaveAttribute('aria-busy');
    await expect(select.locator('option', { hasText: 'M25 Zeta' })).toHaveCount(1);
    const listed = await select.locator('option').allTextContents();
    expect(
      listed.filter((t) => !t.trim()),
      listed.join(' | '),
    ).toEqual([]);
    await expect(
      page
        .locator('[data-testid="plan-feature"][data-code="F-06"]')
        .first()
        .getByTestId('task-milestone'),
    ).toHaveText('M26 Kappa');
    const { chips, first } = await page.evaluate(() => {
      const w = window as unknown as { chips: string[]; first: [number, number] | null };
      return { chips: w.chips, first: w.first };
    });
    expect(chips, 'an empty chip was drawn').toEqual([]);
    // Every feature row is there from first paint, before the read lands: as many as after it.
    expect(first?.[1], 'the first paint came before the roadmap read landed').toBe(0);
    const rows = await page.getByTestId('plan-feature').count();
    expect(rows).toBeGreaterThan(0);
    expect(first?.[0], 'feature rows at first paint').toBe(rows);
  });

test('on a cold load a goal’s archive dialog names its milestones plainly, then by Home’s numbers', async ({
  page,
}) => {
  await setUp(page, true, '6000');
  await page.goto('/simple/priorities?tab=buckets');
  const revenue = page.locator('[data-testid="plan-goal"][data-goal="Revenue"]');
  await expect(revenue).toBeVisible();
  const words = async (goal = 'Revenue') => {
    await page
      .locator(`[data-testid="plan-goal"][data-goal="${goal}"]`)
      .getByRole('button', { name: `More for ${goal}` })
      .click();
    await page.getByRole('menuitem', { name: 'Archive goal' }).click();
    const dialog = page.getByRole('dialog', { name: `Archive ${goal}` });
    const text = await dialog.getByText(/^It holds /).innerText();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    return text;
  };
  const kappa = page
    .locator('[data-testid="plan-feature"][data-code="F-06"]')
    .first()
    .getByTestId('task-milestone');
  // The read has not landed: the feature's milestone is not drawn yet.
  await expect(kappa).toHaveCount(0);
  const before = await words();
  await expect(kappa).toHaveCount(0);
  expect(before).toBe(
    'It holds 5 features with work in Zeta, (Epsilon per agent per day, held a week), ' +
      '(Delta for every team, held a month) and Theta. The milestones stay as planned; their work moves with the features.',
  );
  expect(before).not.toMatch(/, ,| and \.| {2}|\bin \.|\bM\d+\b/);
  // Reliability's Load test has work in a plan milestone the plan no longer holds: it is left out, never an empty name.
  const lone = await words('Reliability');
  await expect(kappa).toHaveCount(0);
  expect(lone).toBe(
    'It holds 5 features with work in Zeta, (Epsilon per agent per day, held a week) and ' +
      '(Delta for every team, held a month). The milestones stay as planned; their work moves with the features.',
  );
  expect(lone).not.toMatch(/, ,| and \.| {2}|\bin \.|\bM\d+\b/);

  await expect(kappa).toHaveText('M26 Kappa', { timeout: 15_000 });
  const after = await words();

  await page.goto('/simple');
  const home: Record<string, string> = {};
  for (const name of ['Zeta', 'Epsilon', 'Delta']) {
    const label = page.getByTestId('home-strip-label').filter({ hasText: ` · ${name} · ` });
    await expect(label).toHaveCount(1, { timeout: 15_000 });
    home[name] = /\b(M\d+) · /.exec(await label.innerText())![1];
  }
  expect(home).toEqual({ Zeta: 'M25', Epsilon: 'M24', Delta: 'M23' });
  expect(after).toBe(
    `It holds 5 features with work in ${home.Zeta} Zeta, ${home.Epsilon} (Epsilon per agent per day, held a week), ` +
      `${home.Delta} (Delta for every team, held a month) and Theta. The milestones stay as planned; their work moves with the features.`,
  );
});
