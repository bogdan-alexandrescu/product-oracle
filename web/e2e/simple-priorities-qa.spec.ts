import { MOCK_SCENARIO_KEY } from '@/lib/api/mock/ids';
import { PRIORITIES_BUCKET_ONLY_SCENARIO } from '@/lib/api/mock/simple-priorities';

import { login } from './helpers';
import { expect, test, type Locator, type Page } from './test';

/**
 * Pre-demo QA on Simple's Priorities, driven through the UI on the mock as a person would, as
 * the owner (admin) and a viewer, light and dark, at 1440 and 390 wide.
 * S-2: a viewer's Ranked list title opens the feature panel, read-only. S-3: every feature in a
 * Goal bucket opens it. P-3: a Value / effort mark names its feature on hover, focus or
 * selection. V-3: the Compare switch's off knob stands out from its track. V-4: Fill-ins and
 * Later sit off the zero line; marks never touch. V-5: the share bar's neighbouring goals differ.
 * Demo 9: the view's explanation is behind an (i).
 */

const OWNER = 'admin@example.com';
const VIEWER = 'viewer@example.com';
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

async function open(
  page: Page,
  email: string,
  theme: 'light' | 'dark',
  tab = '',
  scenario = '',
): Promise<void> {
  await page.context().addInitScript(
    ([t, key, sc]) => {
      localStorage.setItem('oracle-theme', t);
      if (sc) localStorage.setItem(key, sc);
    },
    [theme, MOCK_SCENARIO_KEY, scenario] as const,
  );
  await login(page, email);
  await page.goto(`/simple/priorities${tab ? `?tab=${tab}` : ''}`);
}

/** WCAG contrast of two computed colours ("rgb(r, g, b)"). */
function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = (c.match(/\d+(\.\d+)?/g) ?? [])
      .slice(0, 3)
      .map(Number)
      .map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const bg = (l: Locator) => l.evaluate((e) => getComputedStyle(e).backgroundColor);

for (const [size, viewport] of [
  ['1440', DESKTOP],
  ['390', PHONE],
] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test.describe(`${size} ${theme}`, () => {
      test.use({ viewport });

      for (const email of [OWNER, VIEWER]) {
        test(`S-2, Demo 9: ${email}'s ranked title opens the feature panel; the explanation is behind an (i)`, async ({
          page,
        }) => {
          // protects: on Priorities (owner and viewer, light and dark, 1440 and 390 wide), the explanation sentence is hidden until the (i) is pressed, and the first ranked title opens the feature panel with its name, plus "You can read this feature" for the viewer
          // fails_when: the explanation shows without the (i), the (i) shows nothing, the title does not open the panel, or the viewer's panel lacks the read-only note
          // no_claim: that the viewer cannot edit (only the read note is checked), or any title but the first
          await open(page, email, theme);
          const title = page.getByTestId('prio-title').first();
          await expect(title).toBeVisible();
          // Demo 9: no explanation sentence under the heading; the (i) says it.
          await expect(
            page.getByText('Features that serve a goal first, then by score'),
          ).toBeHidden();
          await page.getByTestId('prio-about').click();
          await expect(
            page.getByText('Features that serve a goal first, then by score'),
          ).toBeVisible();
          await page.keyboard.press('Escape');
          const name = (await title.innerText()).trim();
          await title.click();
          const panel = page.getByTestId('item-panel');
          await expect(panel).toBeVisible();
          await expect(panel).toContainText(name);
          if (email === VIEWER) await expect(panel).toContainText('You can read this feature');
        });

        test(`S-3: ${email}'s Goal bucket features each open the feature panel`, async ({
          page,
        }) => {
          // protects: on Priorities' Goal buckets tab (owner and viewer, light and dark, 1440 and 390 wide), the intro is hidden until the (i) is pressed, every feature row has an open link, and the last one opens the feature panel with its name
          // fails_when: the intro shows without the (i), a feature row has no open link, or the opened panel shows a different feature
          // no_claim: that each row's panel is opened (only the last is clicked), or that the panel's details are right
          await open(page, email, theme, 'buckets');
          const rows = page.getByTestId('plan-feature');
          await expect(rows.first()).toBeVisible();
          // Demo 9: Goal buckets' intro is behind the (i), as Value / effort's is.
          await expect(page.getByTestId('buckets-intro')).toBeHidden();
          await page.getByTestId('prio-about').click();
          await expect(page.getByTestId('buckets-intro')).toBeVisible();
          await page.keyboard.press('Escape');
          const n = await rows.count();
          expect(n).toBeGreaterThan(0);
          await expect(page.getByTestId('plan-feature-open')).toHaveCount(n);
          const last = page.getByTestId('plan-feature-open').last();
          const name = (await last.innerText()).trim();
          await last.click();
          await expect(page.getByTestId('item-panel')).toContainText(name);
        });

        test(`S-3: ${email}'s Goal bucket feature with no ranked row opens the feature panel`, async ({
          page,
        }) => {
          // protects: in the mock's bucket-only plan (owner and viewer, light and dark, 1440 and 390 wide), the first Goal bucket feature, which has no ranked row, still opens a panel with "Depends on" and "Goal" and not "not on a roadmap you can see", and the viewer sees "You can read this feature"
          // fails_when: the row has no open link, or the panel says the feature is not on a roadmap you can see, or lacks its dependencies or goal
          // no_claim: other bucket features, or that the shown dependencies and goal are the right ones
          await open(page, email, theme, 'buckets', PRIORITIES_BUCKET_ONLY_SCENARIO);
          await expect(page.getByTestId('plan-feature').first()).toBeVisible();
          // The first goal's first feature is not among the ranked rows: its row still opens it.
          const first = page
            .getByTestId('bucket-features')
            .first()
            .getByTestId('plan-feature')
            .first();
          const opener = first.getByTestId('plan-feature-open');
          await expect(opener).toBeVisible();
          await opener.click();
          // The panel finds the feature by its key: its details, what it depends on and its goal.
          const panel = page.getByTestId('item-panel');
          await expect(panel).toContainText('Depends on');
          await expect(panel).toContainText('Goal');
          await expect(panel).not.toContainText('not on a roadmap you can see');
          if (email === VIEWER) await expect(panel).toContainText('You can read this feature');
        });

        test(`P-3, V-4: ${email}'s Value / effort marks name their feature and keep apart; bottom names sit off the zero line`, async ({
          page,
        }) => {
          // protects: on Priorities' Value / effort tab (owner and viewer, light and dark, 1440 and 390 wide), the Setup checklist mark has its name as its accessible name and shows "#1 Setup checklist" on hover (desktop) or tap (phone), no two marks or counts touch (4 px gap), the Fill-ins and Later labels sit above the zero line, and the how-to-read text is hidden
          // fails_when: the mark has no name or tag, two marks touch, Fill-ins or Later sits on the zero line, or the how-to-read text shows without the (i)
          // no_claim: that the (i) shows that text, how the marks look, or any mark but Setup checklist's name
          await open(page, email, theme, 'value-effort');
          // PV-1: Setup checklist is its own mark at both widths (Alert history export's is in the count of 15).
          const mark = page.locator('[data-testid="vxe-point"][data-code="setup-checklist"]');
          await expect(mark).toBeVisible();
          await expect(mark).toHaveAccessibleName(/Setup checklist/);
          if (size === '1440') await mark.hover();
          else await mark.click();
          await expect(mark.getByTestId('vxe-name')).toBeVisible();
          // qa-nov17: Setup checklist is the Ground Truth's F-01, so its tag reads its code too.
          await expect(mark.getByTestId('vxe-name')).toHaveText('#1 F-01 · Setup checklist');
          await page.mouse.move(0, 0);
          // V-4: every two marks keep a gap (no touching rings); a count is a mark too.
          const boxes = await page
            .locator('[data-testid="vxe-point"], [data-testid="vxe-crowd"]')
            .evaluateAll((es) =>
              es
                .map((e) => e.querySelector('svg')!.getBoundingClientRect())
                .map((b) => [b.left, b.top, b.right, b.bottom]),
            );
          for (let i = 0; i < boxes.length; i++)
            for (let j = i + 1; j < boxes.length; j++) {
              const [a, b] = [boxes[i], boxes[j]];
              // GAP: 4 px (less a layout rounding hair).
              const gap = 4 - 0.05;
              const apart =
                a[2] + gap <= b[0] ||
                b[2] + gap <= a[0] ||
                a[3] + gap <= b[1] ||
                b[3] + gap <= a[1];
              expect(apart, `marks ${i} and ${j} touch`).toBe(true);
            }
          // The zero line: the value tick "0".
          const zero = await page
            .getByTestId('vxe-value-tick')
            .filter({ hasText: /^0$/ })
            .evaluate((e) => {
              const b = e.getBoundingClientRect();
              return b.top + b.height / 2;
            });
          for (const q of ['Fill-ins', 'Later']) {
            const box = (await page
              .getByTestId('vxe-quadrant')
              .filter({ hasText: q })
              .boundingBox())!;
            expect(box.y + box.height, `${q} sits on the zero line`).toBeLessThanOrEqual(zero - 1);
          }
          // Demo 9: how to read the chart is behind the (i).
          await expect(page.getByText("Each mark shows the feature's code")).toBeHidden();
        });
      }

      if (size === '390')
        test("P-3: a selected mark's name stays on the phone's screen; the page never scrolls sideways", async ({
          page,
        }) => {
          // protects: on a phone (390 wide, light and dark, as the owner), tapping each Value / effort mark in turn shows its name tag fully inside the screen's left and right edges and leaves the page at 390 px wide
          // fails_when: any mark's name runs off the left or right of the screen, or a name makes the page scroll sideways
          // no_claim: the tag's top and foot, desktop, or that the name is the right text
          await open(page, OWNER, theme, 'value-effort');
          const marks = page.getByTestId('vxe-point');
          await expect(marks.first()).toBeVisible();
          const n = await marks.count();
          expect(n).toBeGreaterThan(1);
          for (let k = 0; k < n; k++) {
            const mark = marks.nth(k);
            await mark.scrollIntoViewIfNeeded();
            await mark.click();
            const tag = mark.getByTestId('vxe-name');
            await expect(tag).toBeVisible();
            const b = (await tag.boundingBox())!;
            const code = await mark.getAttribute('data-code');
            expect(b.x, `${code}'s name runs off the left`).toBeGreaterThanOrEqual(0);
            expect(b.x + b.width, `${code}'s name runs off the right`).toBeLessThanOrEqual(
              PHONE.width,
            );
            expect(
              await page.evaluate(() => document.documentElement.scrollWidth),
              `${code}'s name widens the page`,
            ).toBe(PHONE.width);
          }
        });

      if (size === '1440')
        test("P-3: every mark's name tag stays inside the plot and the page is no wider than the window", async ({
          page,
        }) => {
          // protects: at 1440 wide (light and dark, as the owner), hovering each Value / effort mark shows its name tag inside the plot's left and right edges (half a pixel of slack) and the page is no wider than the window
          // fails_when: a name tag does not show on hover, runs off the plot's left or right, or widens the page past 1440 px
          // no_claim: the tag's top and foot, phone width, or that the name is the right text
          await open(page, OWNER, theme, 'value-effort');
          const marks = page.getByTestId('vxe-point');
          await expect(marks.first()).toBeVisible();
          const n = await marks.count();
          expect(n).toBeGreaterThan(1);
          for (let k = 0; k < n; k++) {
            const mark = marks.nth(k);
            const code = await mark.getAttribute('data-code');
            await mark.hover();
            const tag = mark.getByTestId('vxe-name');
            await expect(tag, `${code}'s name shows on hover`).toBeVisible();
            const plot = (await page.getByTestId('vxe-plot').boundingBox())!;
            const b = (await tag.boundingBox())!;
            expect(b.x, `${code}'s name runs off the plot's left`).toBeGreaterThanOrEqual(
              plot.x - 0.5,
            );
            expect(b.x + b.width, `${code}'s name runs off the plot's right`).toBeLessThanOrEqual(
              plot.x + plot.width + 0.5,
            );
            expect(
              await page.evaluate(() => document.documentElement.scrollWidth),
              `${code}'s name widens the page`,
            ).toBeLessThanOrEqual(DESKTOP.width);
          }
        });

      if (size === '1440')
        test("P-3: every mark's name tag stays inside the plot's top and foot", async ({
          page,
        }) => {
          // protects: at 1440 wide (light and dark, as the owner), hovering each Value / effort mark shows its name tag inside the plot's top and foot, including the mark on the zero line, whose name flips above it
          // fails_when: a name tag hangs above the plot's top or below its foot
          // no_claim: the tag's left and right edges (the test above), phone width, or that the name is the right text
          // Alert history export's mark sits on the zero line: its name flips above the mark instead of hanging below the plot.
          await open(page, OWNER, theme, 'value-effort');
          const marks = page.getByTestId('vxe-point');
          await expect(marks.first()).toBeVisible();
          for (let k = 0; k < (await marks.count()); k++) {
            const mark = marks.nth(k);
            const code = await mark.getAttribute('data-code');
            await mark.hover();
            const tag = mark.getByTestId('vxe-name');
            await expect(tag).toBeVisible();
            const plot = (await page.getByTestId('vxe-plot').boundingBox())!;
            const b = (await tag.boundingBox())!;
            expect(b.y, `${code}'s name runs off the plot's top`).toBeGreaterThanOrEqual(
              plot.y - 0.5,
            );
            expect(b.y + b.height, `${code}'s name runs off the plot's foot`).toBeLessThanOrEqual(
              plot.y + plot.height + 0.5,
            );
          }
        });

      if (size === '390')
        test('P-3: a mark with a very long title shows its name cut with an ellipsis, still inside the plot', async ({
          page,
        }) => {
          // protects: on a phone (390 wide, light and dark, as the owner), after Setup checklist is renamed to a very long name in its panel, its Value / effort mark's tag shows the full name cut with an ellipsis, stays inside the plot's left and right edges, and the page stays 390 px wide
          // fails_when: the long name wraps or is not cut with an ellipsis, runs off the plot, or widens the page
          // no_claim: that the rename is kept after a reload (the mock holds it), desktop, or short names
          const long =
            'Setup checklist for every workspace, every team and every project, in every file format, with a copy sent to each admin by email every week';
          await open(page, OWNER, theme);
          // Rename the feature through its panel (More actions, Rename, Save), then read the chart.
          // PV-1: Setup checklist is its own mark on a phone (Alert history export's is in a count).
          await page
            .getByTestId('prio-title')
            .filter({ hasText: 'Setup checklist' })
            .first()
            .click();
          const panel = page.getByTestId('item-panel');
          await expect(panel).toBeVisible();
          await panel.getByRole('button', { name: 'More actions' }).click();
          await panel.getByRole('menuitem', { name: 'Rename' }).click();
          await panel.getByLabel('Name').fill(long);
          await panel.getByRole('button', { name: 'Save' }).click();
          await expect(panel.getByRole('button', { name: 'Save' })).toHaveCount(0);
          await page.keyboard.press('Escape');
          await page.getByRole('tab', { name: 'Value / effort' }).click();
          const mark = page.locator('[data-testid="vxe-point"][data-code="setup-checklist"]');
          await mark.scrollIntoViewIfNeeded();
          await expect(mark).toHaveAccessibleName(new RegExp(long.slice(0, 40)));
          await mark.click();
          const tag = mark.getByTestId('vxe-name');
          await expect(tag).toBeVisible();
          await expect(tag).toContainText(long);
          const cut = await tag.evaluate((el) => {
            const s = getComputedStyle(el);
            return {
              ellipsis:
                s.textOverflow === 'ellipsis' &&
                s.overflow !== 'visible' &&
                s.whiteSpace === 'nowrap',
              wider: el.scrollWidth > el.clientWidth,
            };
          });
          expect(cut, 'the tag is cut with an ellipsis').toEqual({ ellipsis: true, wider: true });
          const plot = (await page.getByTestId('vxe-plot').boundingBox())!;
          const b = (await tag.boundingBox())!;
          expect(b.x, "the name runs off the plot's left").toBeGreaterThanOrEqual(plot.x - 0.5);
          expect(b.x + b.width, "the name runs off the plot's right").toBeLessThanOrEqual(
            plot.x + plot.width + 0.5,
          );
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
            'the name widens the page',
          ).toBe(PHONE.width);
        });

      test("V-3: the Compare switch's off knob stands out from its track", async ({ page }) => {
        // protects: on Priorities (owner, light and dark, 1440 and 390 wide), the "Compare with Oracle" switch starts off, and its knob has a colour contrast of at least 3 to the track both when off and after it is turned on
        // fails_when: the knob is too close in colour to the track (contrast under 3) in either state, or the switch does not turn on
        // no_claim: what Compare shows once on, or contrast of anything but the knob and track
        await open(page, OWNER, theme);
        const sw = page.getByRole('switch', { name: 'Compare with Oracle' });
        await expect(sw).toHaveAttribute('aria-checked', 'false');
        // The knob slides and recolours: read it once it settles.
        await expect
          .poll(async () => contrast(await bg(sw), await bg(page.getByTestId('compare-knob'))))
          .toBeGreaterThanOrEqual(3);
        await sw.click();
        await expect(sw).toHaveAttribute('aria-checked', 'true');
        // The knob slides and recolours: read it once it settles.
        await expect
          .poll(async () => contrast(await bg(sw), await bg(page.getByTestId('compare-knob'))))
          .toBeGreaterThanOrEqual(3);
      });

      if (size === '1440')
        test("V-5: the share bar's neighbouring goals have different fills", async ({ page }) => {
          // protects: at 1440 wide (light and dark, as the owner), on the Goal buckets tab each segment of the share bar has a background colour different from the segment before it
          // fails_when: two neighbouring goals in the share bar have the same fill
          // no_claim: that non-neighbouring segments differ, that segment sizes are right, or phone width
          await open(page, OWNER, theme, 'buckets');
          const segs = page.getByTestId('bucket-segment');
          await expect(segs.nth(1)).toBeVisible();
          const n = await segs.count();
          for (let k = 1; k < n; k++)
            expect(await bg(segs.nth(k)), `segment ${k} reads as its neighbour`).not.toBe(
              await bg(segs.nth(k - 1)),
            );
        });
    });
  }
}
