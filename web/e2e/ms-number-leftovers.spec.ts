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
 * fails_when = the row reads "Milestone Kappa" (no number) or another number than Home's; or a row shows "M1 · Zeta"
 * (or any own number) before the roadmap read lands.
 */

async function setUp(page: Page, slow = false) {
  await page.setViewportSize({ width: 1512, height: 900 });
  await page.context().addInitScript(
    ([key, value, slowKey, msKey, isSlow]) => {
      localStorage.setItem(key, value);
      if (isSlow) {
        localStorage.setItem(slowKey, '/v1/simple/roadmap');
        localStorage.setItem(msKey, '3000');
      }
    },
    [MOCK_SCENARIO_KEY, 'milestone-one-number', MOCK_SLOW_KEY, MOCK_SLOW_MS_KEY, slow] as const,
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
