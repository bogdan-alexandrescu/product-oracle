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
 * (D) On a cold load with the roadmap read slow, Goal buckets draws no empty chip and no row changes height when the
 * chips arrive; the open feature form's Milestone select is held (disabled, busy) with no blank option till then.
 * fails_when = the row reads "Milestone Kappa" (no number) or another number than Home's; or a row shows "M1 · Zeta"
 * (or any own number) before the roadmap read lands; or Lambda's row reads "Lambda" (no number) or not Home's number;
 * or an empty chip, a moved row, or a blank option shows before the read lands.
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

for (const size of [
  { name: 'desktop', width: 1512, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const)
  test(`on a cold load Goal buckets draws no empty chip and the feature form waits for its milestones (${size.name})`, async ({
    page,
  }) => {
    await setUp(page, true, '6000');
    await page.setViewportSize(size);
    // Every empty chip, and every row's heights with its chips' line height, from first paint, each frame.
    await page.addInitScript(() => {
      type Seen = { chips: string[]; heights: Record<string, [number, number, number][]> };
      const w = window as unknown as Seen;
      w.chips = [];
      w.heights = {};
      const look = () => {
        for (const el of document.querySelectorAll(
          '[data-testid="plan-chip"], [data-testid="task-milestone"]',
        ))
          if (!(el.textContent ?? '').trim()) w.chips.push(el.outerHTML);
        for (const el of document.querySelectorAll<HTMLElement>('[data-testid="plan-feature"]')) {
          const chips = el.querySelector<HTMLElement>('[data-testid="plan-chips"]');
          const now: [number, number, number] = [
            el.offsetHeight,
            chips?.offsetHeight ?? 0,
            el.querySelectorAll('[data-testid="plan-chip"], [data-testid="task-milestone"]').length,
          ];
          const seen = (w.heights[el.dataset.code ?? ''] ??= []);
          if (seen.at(-1)?.join() !== now.join()) seen.push(now);
        }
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
    const { chips, heights } = await page.evaluate(() => {
      const w = window as unknown as {
        chips: string[];
        heights: Record<string, [number, number, number][]>;
      };
      return { chips: w.chips, heights: w.heights };
    });
    expect(chips, 'an empty chip was drawn').toEqual([]);
    // The chips' line is held from first paint: never collapsed while their words are not known.
    expect(
      Object.entries(heights).filter(([, h]) => h.some(([, line]) => line < 20)),
      'a row drew no chip line before its chips arrived',
    ).toEqual([]);
    // On a phone the chips sit on their own line: a row whose chips fill one line keeps its height in the frame they
    // arrive. (On a desktop a row may wrap when long words arrive: their width is not known before the read.)
    if (size.name === 'phone') {
      const moved = Object.entries(heights).filter(([, h]) => {
        const at = h.findIndex(([, , n]) => n > 0);
        // A row whose chips need two lines grows by their second line: their widths are not known before the read.
        return at > 0 && h[at][1] <= 20 && h[at - 1][0] !== h[at][0];
      });
      expect(moved, 'a row changed height when its chips arrived').toEqual([]);
      // Each row was seen before its chips arrived (the slow read is in play).
      expect(Object.values(heights).filter((h) => h[0][2] === 0).length).toBeGreaterThan(0);
    }
  });
