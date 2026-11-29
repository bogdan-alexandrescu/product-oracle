import { MOCK_SCENARIO_KEY } from '../lib/api/mock/server';

import { login, openRoadmapItem } from './helpers';
import { expect, test, type Page } from './test';

/**
 * #1763 (owner, Nov 25): a person shows as their name with their email beside it, "Ana Example
 * (ana@example.com)"; a person with no name reads by the one name rule ("ana.example@example.com"
 * reads "Ana Example"), and one whose email leaves nothing usable ("a1@example.com") shows the
 * email alone. Two people of the same name are told apart by their emails. The mock's
 * "person-label" scenario adds the three invented people to every ritual's attendees.
 */

const LABELS = [
  'Ana Example (ana@example.com)',
  'Ana Example (ana.example@example.com)',
  'a1@example.com',
];

async function open(page: Page, scenario = 'person-label') {
  await page.addInitScript(([key, s]) => localStorage.setItem(key, s), [
    MOCK_SCENARIO_KEY,
    scenario,
  ] as const);
  await login(page);
}

test('the Meetings list and Home name each attendee with their email', async ({ page }) => {
  await open(page);
  await page.goto('/simple/meetings');
  const row = page.getByTestId('meetings-upcoming-row').first();
  await expect(row).toBeVisible();
  const labels = row.locator('[data-person-label]');
  for (const text of LABELS) await expect(labels.filter({ hasText: text })).toHaveCount(1);
  // The email alone, once: no derived name and no second copy in brackets.
  await expect(labels.filter({ hasText: 'a1@example.com' })).toHaveText('a1@example.com');
  // The two Ana Examples differ by their emails only.
  const anas = labels.filter({ hasText: /^Ana Example / });
  await expect(anas).toHaveCount(2);
  await expect(anas.locator('[data-person-email]')).toHaveText([
    '(ana@example.com)',
    '(ana.example@example.com)',
  ]);

  await page.goto('/simple');
  const main = page.locator('main');
  await expect(main.getByText(/\d+ attendees?: /).first()).toBeVisible();
  for (const text of LABELS.slice(0, 2)) await expect(main).toContainText(text);
});

test('at 390 wide an email wraps under its name and nothing is clipped', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.goto('/simple/meetings');
  const row = page.getByTestId('meetings-upcoming-row').first();
  await expect(row.locator('[data-person-email]').first()).toBeVisible();
  const boxes = await row.locator('[data-person-label]').evaluateAll((els) =>
    els
      .filter((el) => el.querySelector('[data-person-email]'))
      .map((el) => {
        const email = el.querySelector('[data-person-email]')!;
        const first = el.getClientRects()[0];
        const box = email.getBoundingClientRect();
        return {
          nameTop: first.top,
          emailTop: box.top,
          right: box.right,
          clipped: email.scrollWidth > Math.ceil(box.width),
        };
      }),
  );
  expect(boxes.length).toBeGreaterThan(0);
  for (const b of boxes) {
    expect(b.right).toBeLessThanOrEqual(390);
    expect(b.clipped).toBe(false);
  }
  // At least one email does not fit beside its name and sits on the line under it.
  expect(boxes.some((b) => b.emailTop > b.nameTop + 4)).toBe(true);
});

test('the feature panel names each decider with their email', async ({ page }) => {
  await open(page, 'panel-words');
  await page.goto('/simple/roadmap');
  await openRoadmapItem(page, 'alert-digest');
  const decider = page.getByTestId('card-decider');
  await expect(decider.locator('[data-person-email]')).toHaveText([
    '(admin@example.com)',
    '(robin.hart@example.com)',
    '(sam.ortiz@example.com)',
  ]);
  await expect(decider).toContainText('Robin Hart (robin.hart@example.com)');
});

test("Home names a proposal's author with their email", async ({ page }) => {
  await open(page, 'simple-home');
  await page.goto('/simple');
  const row = page
    .getByTestId('home-proposal')
    .filter({ hasText: 'Weekly alert digest' })
    .filter({ hasText: 'Theo Brandt' })
    .first();
  await expect(row.locator('[data-person-label]')).toHaveText(
    'Theo Brandt (commenter@example.com)',
  );
});

test("the feature panel's Decided in names who decided with their email", async ({ page }) => {
  await login(page);
  // Simple's Decisions page first: the meetings and their decisions are read there.
  await page.goto('/simple/decisions');
  await expect(page.getByText('Moved Weekly alert digest').first()).toBeVisible();
  await page.goto('/simple/roadmap');
  await openRoadmapItem(page, 'alert-digest');
  const who = page.getByTestId('card-decided-in').getByTestId('decided-who').first();
  await expect(who.locator('[data-person-label]')).toHaveText('Avery Stone (admin@example.com)');
});
