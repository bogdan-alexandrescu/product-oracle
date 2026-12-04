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
 *
 * On a page shorter than the window (no agents' questions, a short table) the bar still sits at
 * the window's foot (on the phone, at the tab bar's top edge), not right under the content, and
 * the page cannot scroll at all.
 */

async function openReview(
  page: Page,
  scenario = 'scope-review-questions',
  doc = 'bulk-import',
  who = 'approver@example.com',
) {
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    MOCK_SCENARIO_KEY,
    scenario,
  ] as const);
  await login(page, who);
  await page.goto('/runs');
  await page
    .locator(`[data-testid="run-row"][data-document="${doc}"]`)
    .filter({ visible: true })
    .getByRole('link')
    .first()
    .click();
  await page
    .getByTestId('segment-feature_set')
    .getByRole('link', { name: 'Review feature set' })
    .click();
  if (scenario !== 'scope-review-questions') return;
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

for (const [device, viewport, who] of [
  // At 820 high an approver's inspector is taller than the window; a viewer's, on the left-out
  // feature, is not: the table, the inspector and the bar all fit.
  ['desktop', { width: 1512, height: 820 }, 'viewer@example.com'],
  // A taller wide window: the table and the inspector both end above the window's foot.
  ['desktop', { width: 1512, height: 1400 }, 'approver@example.com'],
  ['phone', { width: 390, height: 844 }, 'approver@example.com'],
] as const) {
  test(`${device} ${viewport.width}x${viewport.height}: with a short table the decision bar sits at the window's foot and covers nothing`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    // The second attempt: no agents' questions; its left-out features make a short table.
    await openReview(page, 'scope-review', 'bulk-import-next', who);
    await page.getByRole('button', { name: /^Left out/ }).click();
    await expect(page.getByTestId('agent-question')).toHaveCount(0);
    const rows = page.getByTestId('scope-row').filter({ visible: true });
    await expect(rows.first()).toBeVisible();
    if (who === 'viewer@example.com') {
      await rows.first().getByTestId('feature-title').click();
      await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
    }
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    // The page fits the window: it cannot scroll at all.
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
        ),
      )
      .toBeLessThanOrEqual(1);
    // The bar's bottom edge is at the window's foot (on the phone, at the tab bar's top edge),
    // though the table ends well above it.
    const foot =
      device === 'phone' ? (await page.getByTestId('tab-bar').boundingBox())!.y : viewport.height;
    const last = (await rows.last().boundingBox())!;
    expect(last.y + last.height).toBeLessThan(foot - 200);
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    const b = (await bar(page).boundingBox())!;
    expect(Math.abs(b.y + b.height - foot)).toBeLessThanOrEqual(1);
    // Nothing wider than the window.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    );
    if (device === 'desktop') {
      // On a wide window it spans the inspector too.
      const ins = (await page.locator('[data-split-table] + div').boundingBox())!;
      expect(b.x + b.width).toBeGreaterThanOrEqual(ins.x + ins.width);
    }
    if (device === 'desktop' && who === 'approver@example.com') {
      // The note takes typing at once, where a person clicks it.
      const note = bar(page).getByRole('textbox', { name: 'Note to the agents' });
      const n = (await note.boundingBox())!;
      await page.mouse.click(n.x + 20, n.y + n.height / 2);
      await expect(note).toBeFocused();
      await page.keyboard.type('Keep it short');
      await expect(note).toHaveValue('Keep it short');
    }

    // Scrolled to the end, the table's last row and the inspector's last line clear the bar.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect
      .poll(() =>
        page.evaluate(
          () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
        ),
      )
      .toBe(true);
    const top = (await bar(page).boundingBox())!.y;
    const end = (await rows.last().boundingBox())!;
    expect(end.y + end.height).toBeLessThanOrEqual(top);
    if (device === 'desktop') {
      const ins = (await page.locator('[data-split-table] + div').boundingBox())!;
      expect(ins.height).toBeGreaterThan(0);
      expect(ins.y + ins.height).toBeLessThanOrEqual(top);
    }
  });
}
