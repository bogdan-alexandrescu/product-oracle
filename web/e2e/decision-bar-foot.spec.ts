import { MOCK_SCENARIO_KEY } from '../lib/api/mock/server';

import { login } from './helpers';
import { expect, test, type Page } from './test';

/**
 * decision-bar-foot (#1936, "Stick to the page", owner's pick Dec 4): on a run's feature-set
 * review the decision bar sits at the foot of the window, not at the foot of the list column.
 *
 * Test card: protects=with the agents' questions pushing the feature table below the fold, the
 * bar (the note, Send back, Approve) is in the window without scrolling, the note takes typing at
 * once, and scrolled to the end the bar covers neither the table's last row nor the inspector's
 * last line, at 1512x820 and at 390x844; fails_when=the bar sits below the window until the
 * page is scrolled, or hides the end of the list or the inspector; no_claim=the roadmap items
 * review (its table starts at the top).
 */

async function openReview(page: Page) {
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    MOCK_SCENARIO_KEY,
    'scope-review-questions',
  ] as const);
  await login(page, 'approver@example.com');
  await page.goto('/runs');
  await page
    .locator('[data-testid="run-row"][data-document="bulk-import"]')
    .filter({ visible: true })
    .getByRole('link')
    .first()
    .click();
  await page
    .getByTestId('segment-feature_set')
    .getByRole('link', { name: 'Review feature set' })
    .click();
  await expect(page.getByTestId('scope-row').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByTestId('agent-question').first()).toBeVisible();
}

const bar = (page: Page) => page.getByTestId('decision-bar');

for (const [device, viewport] of [
  ['desktop', { width: 1512, height: 820 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`${device}: the decision bar sits at the window's foot with the table below the fold and covers nothing at the end`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openReview(page);
    await page.getByRole('button', { name: /^All/ }).click();
    // Back to the top, as a person scrolls (the click brought the filter into view).
    await page.mouse.move(viewport.width / 2, 200);
    await page.mouse.wheel(0, -20_000);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    // The agents' questions push the table below the fold.
    const firstRow = page.getByTestId('scope-row').filter({ visible: true }).first();
    expect((await firstRow.boundingBox())!.y).toBeGreaterThan(viewport.height);
    // The bar is in the window without scrolling.
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    const b = (await bar(page).boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(viewport.height);
    // Nothing wider than the window.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    );

    if (device === 'desktop') {
      // The note takes typing at once, where a person clicks it.
      const note = bar(page).getByRole('textbox', { name: 'Note to the agents' });
      const n = (await note.boundingBox())!;
      await page.mouse.click(n.x + 20, n.y + n.height / 2);
      await expect(note).toBeFocused();
      await page.keyboard.type('Keep it short');
      await expect(note).toHaveValue('Keep it short');
      await expect(bar(page).getByRole('button', { name: /^Approve/ })).toBeInViewport();
      await expect(bar(page).getByRole('button', { name: 'Send back to agents' })).toBeInViewport();
    }

    // Scrolled to the end, the table's last row and the inspector's last line clear the bar.
    await page.keyboard.press('End');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect
      .poll(() =>
        page.evaluate(
          () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
        ),
      )
      .toBe(true);
    const top = (await bar(page).boundingBox())!.y;
    const lastRow = (await page
      .getByTestId('scope-row')
      .filter({ visible: true })
      .last()
      .boundingBox())!;
    expect(lastRow.y + lastRow.height).toBeLessThanOrEqual(top);
    if (device === 'desktop') {
      const inspector = page.locator('[data-split-table] + div');
      const ins = (await inspector.boundingBox())!;
      expect(ins.height).toBeGreaterThan(0);
      expect(ins.y + ins.height).toBeLessThanOrEqual(top);
    }
  });
}
