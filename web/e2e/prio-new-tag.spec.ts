import { login } from './helpers';
import { expect, test } from './test';

import type { Page } from '@playwright/test';

/**
 * prio-new-tag (#1909, the owner's pick Nov 29: drop the tag): Priorities carries no feature status tag
 * ("New", "In progress", "Exists") on any row and no New / In progress / Exists counts, on the Ranked
 * list, Value / effort and Goal buckets, until features have a real status (#1889). The mock's features
 * have each kind of status, so a tag or a count drawn anywhere on the page fails this spec.
 */

// A pill reads its word alone ("New", "Exists · checked Sep 11"), a count chip its word and number ("New 15").
const STATUS_WORDS = /^(New|In progress|Exists)( \d+| · .*)?$/;

async function noStatus(page: Page) {
  const panel = page.locator('#prio-panel');
  await expect(panel.getByTestId('cs-mark')).toHaveCount(0);
  await expect(panel.locator('[data-mark]')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: STATUS_WORDS })).toHaveCount(0);
  await expect(panel.getByText(STATUS_WORDS)).toHaveCount(0);
}

for (const [label, viewport] of [
  ['desktop', { width: 1512, height: 756 }],
  ['phone', { width: 390, height: 844 }],
] as const)
  test(`#1909 no NEW tag and no New / In progress / Exists counts on any Priorities tab (${label})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await login(page);
    await page.goto('/simple/priorities');
    const rows = page.getByTestId('prio-row');
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeGreaterThan(7);
    // The All chip still counts the ranked rows (#1895); it is the Show filter's only chip.
    const legend = page.getByTestId('cs-legend');
    await expect(legend.getByRole('button', { name: /^All / })).toHaveText(
      `All ${await rows.count()}`,
    );
    await expect(legend.getByRole('button')).toHaveCount(1);
    await noStatus(page);

    await page.getByRole('tab', { name: 'Value / effort' }).click();
    await expect(page.getByTestId('vxe-plot')).toBeVisible();
    await noStatus(page);

    await page.getByRole('tab', { name: 'Goal buckets' }).click();
    await expect(page.locator('section[aria-label="Goal buckets"]')).toBeVisible();
    await noStatus(page);
  });
