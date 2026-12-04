import { MOCK_SCENARIO_KEY } from '../lib/api/mock/server';

import { login } from './helpers';
import { expect, test, type Page } from './test';

/*
 * #1960 round 6: a track milestone stored with a number of its own ("M1 First release", as a PRD's import keeps it)
 * reads on /plan by its roadmap code alone: "<code> · Oct 19 – Nov 30  First release", never a second number. In
 * "plan-own-number" the one roadmap read lists the Plan's First release by its id with its roadmap code, and M1 is
 * another milestone's (Beta). fails_when = the card, the inspector or the Timeline mark prints "M1 First release",
 * the card has no code, or two milestones read M1.
 */

const SCENARIO = 'plan-own-number';
const CODED = /^M(\d+) · Oct 19 – Nov 30$/;

async function openPlan(page: Page) {
  await page.addInitScript(([key, v]) => localStorage.setItem(key, v), [
    MOCK_SCENARIO_KEY,
    SCENARIO,
  ] as const);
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
