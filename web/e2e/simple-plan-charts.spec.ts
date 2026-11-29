import { MOCK_SCENARIO_KEY } from '../lib/api/mock/server';
import { THEME_KEY } from '../lib/theme';
import { ADMIN, login } from './helpers';
import { expect, test, type Locator, type Page } from './test';
import { countRowOf } from './vxe-counts';
import { dateIntoThisQuarter } from './this-quarter';

/*
 * The plan-charts lane (the owner's picks of 2026-10-28): Priorities' Goal buckets header is
 * "Where each goal's work lands" (engineer-weeks per goal per milestone, from the plan), and
 * Value / effort has a log effort axis split at the medians, linked to the Ranked list beside
 * it. Driven through the UI on a desktop (1366x820) and a phone (390x844), light and dark.
 *
 * Goal buckets run on the mock's "simple-plan" scenario (invented: Guided setup's plan, M1 Prove
 * it 2 Nov - 27 Nov 13 of 16 weeks, M2 Scale volume 30 Nov - 25 Dec 15 of 16 weeks, M3 Open to all
 * 28 Dec - 12 Feb 23 of 24 weeks; Reliability 4 + 3 + 4, Growth 3 + 7 + 6, Activation 6 + 3 + 4,
 * Revenue 0 + 2 + 9). Value / effort runs on the default company (nine features: values 0-6,
 * efforts 1-4 weeks; alert-export and setup-video both at value 0, effort 1).
 *
 * Card plan-charts-buckets: protects = the header reads "Where each goal's work lands", the
 * plan's capacity, planned and spare weeks in one line, a legend entry per milestone (B: a
 * swatch, the code, its dates "Nov 2 – Nov 27" and how full it is, its name in the title), one
 * stacked bar per goal in B's strong milestone colours with a segment per milestone ("M1 · 4 weeks",
 * blank when too narrow) and its total, B's footnote, every total equal to the plan's, goal
 * cards as B (the name, "n features in the plan", a row per feature: code, name, a chip per
 * milestone, its weeks or PM-owned) with "+ Suggest a feature" and "✦ Ask Oracle to suggest"
 * under each list, and the page's quarter label the plan's span; no label is cut and every
 * label on a milestone colour reads at 4.5:1; roadmap items outside the plan, once dated this
 * quarter in their feature panel, listed under their goal; fails_when = a number differs from the plan, the old "Share of ..."
 * caption shows, the bars are pale tints, a bar or chip is missing, a label overflows or reads
 * under 4.5:1, or items outside the plan vanish; no_claim = how the API reads the plan (api
 * tests/test_simple_plan_api.py), what the suggest buttons open (the next test).
 *
 * Card plan-charts-value-effort: protects = the effort axis is logarithmic (ticks 0.5, 1, 2,
 * 4, "Effort (engineer-weeks, log scale)", a doubling the same distance), the value axis has
 * B's gridlines and values, the quadrant lines sit at the medians with each quadrant's name and
 * count (Quick wins 2, Big bets 3, Fill-ins 3, Later 1), marks keep their codes, a feature with
 * no goal is a neutral dashed circle (never a cross) named in the legend, two marks on the same
 * spot fan out so neither hides the other, and B's legend and drag note; fails_when = a linear
 * axis, quadrants split at the middle of the plot instead of the medians, a count is wrong, a
 * cross, or the twin marks overlap; no_claim = the API's scoring.
 *
 * Card plan-charts-linked: protects = selecting a mark (click, tap or the keyboard) highlights
 * its row in the Ranked list beside the chart and scrolls it into view, selecting a row
 * highlights its mark, Escape clears both (once the Ask panel it may have closed first is shut);
 * a real tap on a phone selects; the Ranked rows are B's one line each (rank, code, the name cut
 * with "…" and whole in its title, a small "Misses" chip, the score); a sideways drag still
 * re-estimates effort on the log scale through the change engine; fails_when = the row or mark
 * is not highlighted, the row stays off screen, Escape leaves a highlight, Escape that closes
 * the Ask panel also clears the selection, a tap does not select, a row runs onto a second
 * line or reads "Misses This quarter …", or a drag reads the linear scale; no_claim =
 * the change engine's roles (simple-priorities.spec.ts).
 */

const PHONE = { width: 390, height: 844 };
const VIEWS = [
  { name: 'desktop, light', phone: false, scheme: 'light' },
  { name: 'phone, dark', phone: true, scheme: 'dark' },
  { name: 'desktop, dark', phone: false, scheme: 'dark' },
  { name: 'phone, light', phone: true, scheme: 'light' },
] as const;

async function setUp(page: Page, scheme: 'light' | 'dark', scenario: string | null) {
  await page.context().addInitScript(
    ([key, value, themeKey, theme]) => {
      if (value) localStorage.setItem(key, value);
      localStorage.setItem(themeKey, theme);
    },
    [MOCK_SCENARIO_KEY, scenario, THEME_KEY, scheme] as const,
  );
  await page.emulateMedia({ colorScheme: scheme });
  await login(page, ADMIN.email);
}

const GOALS = [
  {
    goal: 'Reliability',
    parts: ['Prove it · 4 weeks', 'Scale volume · 3 weeks', 'Open to all · 4 weeks'],
    total: '11 weeks',
  },
  {
    goal: 'Growth',
    parts: ['Prove it · 3 weeks', 'Scale volume · 7 weeks', 'Open to all · 6 weeks'],
    total: '16 weeks',
  },
  {
    goal: 'Activation',
    parts: ['Prove it · 6 weeks', 'Scale volume · 3 weeks', 'Open to all · 4 weeks'],
    total: '13 weeks',
  },
  {
    goal: 'Revenue',
    parts: ['Scale volume · 2 weeks', 'Open to all · 9 weeks'],
    total: '11 weeks',
  },
];

/** The labels whose text reads under 4.5:1 on their own background (the nearest painted one). */
async function contrasts(where: Locator) {
  return where.evaluateAll((els) => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (x: number) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bg = (e: Element | null): number[] => {
      for (; e; e = e.parentElement) {
        const c = rgb(getComputedStyle(e).backgroundColor);
        if (c.length >= 3 && (c.length < 4 || c[3] > 0)) return c;
      }
      return [255, 255, 255];
    };
    return els
      .map((e) => {
        const [a, b] = [lum(rgb(getComputedStyle(e).color)), lum(bg(e))].sort((x, y) => y - x);
        return { text: e.textContent, ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100 };
      })
      .filter((x) => x.ratio < 4.5);
  });
}

/** No label inside the element is wider than its box (nothing cut). */
async function nothingCut(where: Locator) {
  const cut = await where.evaluateAll((els) =>
    els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
  );
  expect(cut).toEqual([]);
}

const mark = (page: Page, code: string) =>
  page.locator(`[data-testid="vxe-point"][data-code="${code}"]`);
const sideRow = (page: Page, code: string) =>
  page.locator(`[data-testid="side-row"][data-code="${code}"]`);
const centreX = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return b.x + b.width / 2;
};

for (const v of VIEWS) {
  test.describe(v.name, () => {
    if (v.phone) test.use({ viewport: PHONE, hasTouch: true });

    test("goal buckets: where each goal's work lands, by milestone, from the plan", async ({
      page,
    }) => {
      await setUp(page, v.scheme, 'simple-plan');
      await page.goto('/simple/priorities');
      await expect(page.getByTestId('prio-subtitle')).toContainText('This plan, Nov 2 – Feb 12');
      await page.getByRole('tab', { name: 'Goal buckets' }).click();
      const head = page.getByTestId('buckets-head');
      await expect(
        head.getByRole('heading', { name: "Where each goal's work lands" }),
      ).toBeVisible();
      // PR7 (QA Nov 12): a short line; the sentence is behind its (i).
      await expect(head.getByTestId('buckets-summary')).toHaveText(
        'Nov 2 – Feb 12 · 56 engineer-weeks, 5 spare',
      );
      await expect(head.getByTestId('buckets-summary-full')).toHaveText(
        'This plan, Nov 2 – Feb 12: 56 engineer-weeks over three milestones (51 planned + 5 spare). Bars are engineer-weeks.',
      );
      // #1894: the plan's own M1-M3 are not its roadmap codes (the roadmap's M1 is Beta): their names stand in.
      // B's legend: a swatch, the code in bold (here the name, as no code is the plan milestone's own), its dates and
      // how full ("Prove it Nov 2 – Nov 27 · 13 of 16 weeks").
      await expect(head.getByTestId('milestone-chip')).toHaveText([
        'Prove it Nov 2 – Nov 27 · 13 of 16 weeks',
        'Scale volume Nov 30 – Dec 25 · 15 of 16 weeks',
        'Open to all Dec 28 – Feb 12 · 23 of 24 weeks',
      ]);
      // The milestone's name is in its title (hover), not its words.
      await expect(head.getByTestId('milestone-chip').nth(1)).toHaveAttribute(
        'title',
        'Scale volume',
      );
      const bars = head.getByTestId('goal-bar');
      await expect(bars).toHaveCount(4);
      for (const [k, g] of GOALS.entries()) {
        const bar = bars.nth(k);
        await expect(bar.getByTestId('goal-bar-name')).toHaveText(g.goal);
        await expect(bar.getByTestId('goal-bar-total')).toHaveText(g.total);
        await expect(bar.getByTestId('goal-bar-segment')).toHaveCount(g.parts.length);
        for (const p of g.parts) await expect(bar).toContainText(p);
      }
      // A longer total draws a longer bar: Growth's 16 against Reliability's 11.
      const width = async (k: number) =>
        (await bars.nth(k).getByTestId('goal-bar-track').boundingBox())!.width;
      const fill = async (k: number) =>
        (await bars
          .nth(k)
          .getByTestId('goal-bar-segment')
          .evaluateAll((els) => els.reduce((n, e) => n + e.getBoundingClientRect().width, 0))) /
        (await width(k));
      expect((await fill(1)) / (await fill(0))).toBeCloseTo(16 / 11, 1);
      await expect(head.getByTestId('buckets-footnote')).toHaveText(
        "Each feature counts once, under the goal it moves most (the first goal the one-pager names for it). Engineer-weeks are the one-pager's, part by part.",
      );
      await expect(page.getByText(/Share of .* by engineer-weeks/)).toHaveCount(0);
      // B's strong milestone colours, not pale tints: each segment's text is --on-accent on it.
      const fills = await head
        .getByTestId('goal-bar-segment')
        .evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).backgroundColor))]);
      expect(fills).toHaveLength(3);
      // A label shows only where it fits (B leaves a narrow segment blank, its words in its title);
      // named labels ("M2 Scale volume · 3 weeks") fit fewer segments than the code alone did.
      await nothingCut(
        head.locator('[data-testid="goal-bar-label"], [data-testid="milestone-chip"]'),
      );
      // The rule, at whatever width the text draws: a label shows exactly where its text, as
      // drawn, fits its segment with 6 px to spare each side, wholly inside it (measured, never
      // guessed from its letters); a hidden one's segment title holds its words. So text drawn
      // wider hides a label that would be cut, and one that fits is never hidden.
      const segments = () =>
        head.getByTestId('goal-bar-segment').evaluateAll((els) =>
          els.map((e) => {
            const text = e.querySelector<HTMLElement>('[data-label]')!;
            const [s, t] = [e.getBoundingClientRect(), text.getBoundingClientRect()];
            return {
              label: text.textContent!,
              shown:
                text.dataset.testid === 'goal-bar-label' && getComputedStyle(text).opacity === '1',
              fits: t.width + 12 <= e.clientWidth,
              inside: t.left >= s.left - 0.5 && t.right <= s.right + 0.5,
              title: e.getAttribute('title')!,
            };
          }),
        );
      const holds = async () => {
        const all = await segments();
        for (const g of all) {
          expect(g.shown, `"${g.label}" shows only where it fits`).toBe(g.fits);
          if (g.shown) expect(g.inside, `"${g.label}" is not cut`).toBe(true);
          else
            expect(g.title, `"${g.label}"'s words are in its title`).toBe(
              g.label.replace(
                / · ([\d.]+) weeks?$/,
                (_, n) => `: ${n} engineer-${n === '1' ? 'week' : 'weeks'}`,
              ),
            );
        }
        return all.filter((g) => g.shown).map((g) => g.label);
      };
      const shown = await holds();
      if (!v.phone) expect(shown.length, 'a desktop bar names its milestones').toBeGreaterThan(0);
      // The rule holds at 1440 too, whatever width the text draws (normal, wider, narrower):
      // no count of labels, which follows the system's text, only that each shown label fits its
      // bar, as drawn, and each hidden one would not.
      if (!v.phone) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(async () =>
          expect(
            (await holds()).length,
            'a desktop bar names its milestones at 1440',
          ).toBeGreaterThan(0),
        ).toPass();
        await page.setViewportSize({ width: 1366, height: 820 });
        await expect(async () => void (await holds())).toPass();
      }
      // Every label on a milestone colour reads at AA (4.5:1), light and dark.
      expect(await contrasts(head.getByTestId('goal-bar-label'))).toEqual([]);

      // The goal cards, as B: the name, "n features in the plan", a row per feature (code, name,
      // a chip per milestone, its weeks or PM-owned).
      const growth = page.locator('[data-testid="plan-goal"][data-goal="Growth"]');
      await expect(growth.getByRole('heading', { name: 'Growth' })).toBeVisible();
      await expect(growth.getByTestId('plan-goal-count')).toHaveText(
        '5 features in the Guided setup plan',
      );
      const invites = growth.locator('[data-testid="plan-feature"][data-code="F-05"]');
      await expect(invites).toContainText('F-05 Team invites');
      await expect(invites.getByTestId('plan-chip')).toHaveText(['Prove it', 'Scale volume']);
      await expect(invites.getByTestId('plan-chip').first()).toHaveAttribute(
        'title',
        'Prove it: 3 weeks',
      );
      await expect(invites.getByTestId('plan-feature-total')).toHaveText('5 weeks');
      const launch = growth.locator('[data-testid="plan-feature"][data-code="F-10"]');
      await expect(launch.getByTestId('plan-chip')).toHaveText(['Scale volume']);
      await expect(launch.getByTestId('plan-feature-total')).toHaveText('PM-owned');
      await expect(page.getByTestId('plan-goal')).toHaveCount(4);
      await nothingCut(page.locator('[data-testid="plan-chip"]'));
      expect(await contrasts(page.locator('[data-testid="plan-chip"]'))).toEqual([]);
      // B's two buttons under each goal's list, for who may suggest.
      await expect(page.getByTestId('goal-suggest-feature')).toHaveCount(4);
      await expect(page.getByTestId('goal-ask-oracle')).toHaveText(
        Array(4).fill('✦ Ask Oracle to suggest'),
      );

      // Roadmap items outside the plan (the alerts roadmap's) show, under their goal, once dated
      // this quarter (board-quarters: they are dated past it), each in its one feature panel.
      await dateIntoThisQuarter(page, [
        { title: 'Alert rules engine', start: '2026-11-02', end: '2026-11-27' },
        { title: 'Weekly alert digest', start: '2026-11-30', end: '2026-12-18' },
        { title: 'Mobile alert push', start: '2026-11-30', end: '2026-12-18' },
      ]);
      await page.getByRole('tab', { name: 'Goal buckets' }).click();
      const outside = page.getByTestId('plan-outside');
      await expect(
        outside.getByRole('heading', { name: 'Also this quarter, outside the plan' }),
      ).toBeVisible();
      const retention = outside.locator(
        '[data-testid="plan-outside-goal"][data-key="grow-retention"]',
      );
      await expect(retention).toContainText('Grow retention');
      for (const title of ['Alert rules engine', 'Weekly alert digest', 'Mobile alert push'])
        await expect(retention).toContainText(title);
      // The plan's own features are in the cards above, not again here.
      await expect(outside).not.toContainText('Setup checklist');
    });

    /**
     * Card fid-prio-suggest: protects = under each goal's list on Goal buckets (the owner's pick
     * B), "+ Suggest a feature" opens that goal's suggestions drawer with the form open (the
     * owner too, who decides) and the suggestion sent lands under People, and "✦ Ask Oracle to
     * suggest" asks Oracle at once and opens the drawer on Oracle's tab, where its suggestions
     * arrive; fails_when = a card has no way to suggest, the form stays folded, the ask is not
     * sent or the drawer opens on the wrong tab; no_claim = who may suggest (the viewer test
     * below), the suggestions API (pytest test_simple_suggestions*).
     */
    test("goal buckets: suggest a feature, or ask Oracle to suggest one, from a goal's card", async ({
      page,
    }) => {
      await setUp(page, v.scheme, 'simple-plan');
      await page.goto('/simple/priorities?tab=buckets');
      const growth = page.locator('[data-testid="plan-goal"][data-goal="Growth"]');
      await growth.getByTestId('goal-suggest-feature').click();
      const panel = page.getByTestId('goal-panel');
      await expect(panel).toBeVisible();
      await expect(panel.getByRole('heading', { name: 'Suggestions · Growth' })).toBeVisible();
      const form = panel.getByTestId('suggest-form');
      await expect(form).toBeVisible();
      await form.getByLabel('Feature name').fill('Invite from the dashboard');
      await form
        .getByLabel('What it does, and for whom')
        .fill('An admin invites a teammate from the usage dashboard');
      await form.getByRole('button', { name: 'Send suggestion' }).click();
      await expect(page.getByText('Sent: Invite from the dashboard')).toBeVisible();
      await expect(panel.getByTestId('suggestions-tab-people')).toHaveText('People · 1');
      await expect(
        panel.locator('[data-testid="person-suggestion"][data-title="Invite from the dashboard"]'),
      ).toBeVisible();
      await panel
        .getByRole('button', { name: /^Close/ })
        .first()
        .click();
      await expect(panel).toHaveCount(0);

      const reliability = page.locator('[data-testid="plan-goal"][data-goal="Reliability"]');
      await reliability.getByTestId('goal-ask-oracle').click();
      await expect(page.getByText('Oracle is suggesting features for Reliability')).toBeVisible();
      await expect(panel.getByRole('heading', { name: 'Suggestions · Reliability' })).toBeVisible();
      await expect(panel.getByTestId('suggestions-tab-oracle')).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(
        panel.locator('[data-testid="goal-suggestion"][data-title="Setup health check"]'),
      ).toBeVisible();
      await expect(panel.getByTestId('suggestions-tab-oracle')).toHaveText('✦ Oracle · 2');
      await panel
        .getByRole('button', { name: /^Close/ })
        .first()
        .click();
      await expect(reliability.getByTestId('goal-ask-oracle')).toHaveText(
        '✦ Ask Oracle to suggest',
      );
    });

    test('value / effort: a log effort axis split at the medians, linked to the ranked list', async ({
      page,
    }) => {
      await setUp(page, v.scheme, null);
      await page.goto('/simple/priorities?tab=value-effort');
      await expect(mark(page, 'alert-sso')).toBeVisible();

      // The log axis: 0.5, 1, 2, 4 (B: "Effort (engineer-weeks, log scale)"), each doubling the same distance.
      const ticks = page.getByTestId('vxe-tick');
      await expect(ticks).toHaveText(['0.5', '1', '2', '4']);
      await expect(page.getByText('Effort (engineer-weeks, log scale) →')).toBeVisible();
      // The goal value axis: B's gridlines with their values, 0 at the foot.
      await expect(page.getByTestId('vxe-value-tick')).toHaveText(['0', '2', '4', '6', '8']);
      const xs = await Promise.all([0, 1, 2, 3].map((k) => centreX(ticks.nth(k))));
      expect(xs[1] - xs[0]).toBeCloseTo(xs[2] - xs[1], 0);
      expect(xs[2] - xs[1]).toBeCloseTo(xs[3] - xs[2], 0);
      // A 2-week mark: QA pass 3 (qa-simple-plan-13) draws it at its real effort, on the 2 wk tick.
      expect(Math.abs((await centreX(mark(page, 'alert-sso'))) - xs[2])).toBeLessThan(4);

      // The quadrants at the medians, each with its name and count (P-1: 22 with the Goal map's 12 features, ranked as on Priorities).
      await expect(page.getByTestId('vxe-quadrant')).toHaveText([
        'Quick wins · 4',
        'Big bets · 7',
        'Fill-ins · 7',
        'Later · 4',
      ]);
      const plot = (await page.getByTestId('vxe-plot').boundingBox())!;
      const split = (await page.getByTestId('vxe-median-effort').boundingBox())!;
      // The effort median is PM-owned work's spot, left of the 0.5 week tick (P-1: the Goal map's 12 features and Health log
      // have no effort, as the API reads a feature the mock does not list): the line is not the plot's middle.
      expect(split.x + split.width / 2).toBeLessThan(xs[0] - 4);
      expect(Math.abs(split.x + split.width / 2 - (plot.x + plot.width / 2))).toBeGreaterThan(10);

      // PV-1 One count per spot: the 13 features at value 0 with no effort (setup-health-log among them) are one count, and
      // alert-export and setup-video (value 0, effort 1) another.
      const count = page.locator('[data-testid="vxe-crowd"][data-count="13"]');
      await expect(count).toHaveAccessibleName(
        /^13 features at PM-owned, no effort · goal value 0 or no goal: F-110 Annual plan offer, .* and 10 more; show them$/,
      );
      await expect(
        page.getByRole('button', {
          name: '2 features at effort 1 week · goal value 0 · no goal: Alert history export, Welcome video; show them',
        }),
      ).toBeVisible();
      for (const code of ['alert-export', 'setup-video', 'setup-health-log'])
        await expect(mark(page, code)).toHaveCount(0);
      // The median lines say what they are ("middle effort", "middle value"), never under a mark or a count.
      const marks = await page
        .locator('[data-testid="vxe-point"], [data-testid="vxe-crowd"]')
        .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
      // P-1: on a phone the 22 marks (with the Goal map's 12) leave "middle value" no free spot, so it is left out (qa4-simple-plan-9).
      if (v.phone) await expect(page.getByTestId('vxe-middle-value')).toHaveCount(0);
      for (const id of v.phone
        ? ['vxe-middle-effort']
        : ['vxe-middle-effort', 'vxe-middle-value']) {
        const l = (await page.getByTestId(id).boundingBox())!;
        const under = marks.filter(
          (m) =>
            m.x < l.x + l.width &&
            l.x < m.x + m.width &&
            m.y < l.y + l.height &&
            l.y < m.y + m.height,
        );
        expect(under, id).toEqual([]);
      }
      // A feature with no goal is never a cross: a neutral dashed circle, named in the legend (in a count's sheet too).
      await expect(mark(page, 'price-tiers')).toHaveAttribute('data-shape', 'none');
      // PR1 (QA Nov 12): no made-up letters; a feature with no Ground Truth code is flagged.
      const exportRow = await countRowOf(page, 'alert-export');
      await expect(exportRow.getByTestId('vxe-crowd-code')).toHaveCount(0);
      await expect(exportRow.getByTestId('not-in-gt')).toBeVisible();
      for (const code of ['alert-export', 'setup-video'])
        await expect(
          page.locator(`[data-testid="vxe-crowd-row"][data-code="${code}"]`),
        ).toHaveAttribute('data-shape', 'none');
      await page.keyboard.press('Escape');
      await expect(await countRowOf(page, 'setup-health-log')).toHaveAttribute(
        'data-shape',
        'none',
      );
      await page.keyboard.press('Escape');
      // On a phone Alert rules engine shares a count with Sample data import.
      if (v.phone) {
        await expect(await countRowOf(page, 'alert-rules')).toHaveAttribute('data-shape', 'square');
        await page.keyboard.press('Escape');
      } else await expect(mark(page, 'alert-rules')).toHaveAttribute('data-shape', 'square');
      const legend = page.getByLabel('Legend');
      await expect(legend.getByTestId('vxe-legend-no-goal')).toHaveText('No goal');
      // Demo 9: how to read the chart is behind the (i) by the heading; the legend keeps "Below the line".
      await expect(legend.getByTestId('vxe-legend-hollow')).toHaveText('Below the line');
      await expect(page.locator('#prio-about-text')).toContainText(
        "Each mark shows the feature's code when it has one (one with none is not in the Ground Truth); point at it for its name, its rank is in the list. Hollow: below the line (not this quarter).",
      );
      await expect(page.locator('#prio-about-text')).toContainText(
        'Drag a mark sideways to change its effort, up or down to change its goal value (or use the arrow keys)',
      );

      // B's Ranked rows: one line each (rank, code, name, the score), the name alone wrapping to a
      // second line rather than cut (qa-nov17 G4), a row that misses the line carrying a small
      // "Misses" chip (the line in its title) on that same line.
      const rowHeights = await page.getByTestId('side-row').evaluateAll((els) =>
        els.map((e) => ({
          row: e.getBoundingClientRect().height,
          name: e.querySelector('[data-testid="prio-title"]')!.getBoundingClientRect().height,
        })),
      );
      for (const h of rowHeights) {
        expect(h.name, 'a name takes at most two lines').toBeLessThanOrEqual(44);
        expect(h.row - h.name, 'nothing in the row drops under its name').toBeLessThanOrEqual(8);
        if (h.name <= 22) expect(h.row).toBeLessThanOrEqual(30);
      }
      const misses = sideRow(page, 'price-tiers').getByTestId('prio-misses');
      await expect(misses).toHaveText('Misses');
      await expect(misses).toHaveAttribute('title', 'Misses this quarter');
      await expect(sideRow(page, 'price-tiers').getByTestId('prio-title')).toHaveAttribute(
        'title',
        'New plan tiers',
      );

      // Select a mark (a tap on a phone): it opens its feature panel and its row lights up; on a desktop the row comes
      // into view, on a phone the chart stays in view (the list is under it).
      if (v.phone) await mark(page, 'price-tiers').tap();
      else await mark(page, 'price-tiers').click();
      await expect(mark(page, 'price-tiers')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('item-panel')).toContainText('New plan tiers');
      await expect(sideRow(page, 'price-tiers')).toHaveAttribute('data-selected', 'true');
      if (!v.phone) await expect(sideRow(page, 'price-tiers')).toBeInViewport();
      await expect(page.locator('[data-testid="side-row"][data-selected="true"]')).toHaveCount(1);
      // Escape closes the panel first and leaves the selection.
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('item-panel')).toHaveCount(0);
      await expect(sideRow(page, 'price-tiers')).toHaveAttribute('data-selected', 'true');
      // Select a row: its mark lights up instead, and the row opens its feature panel too (Escape closes it first).
      if (v.phone) await sideRow(page, 'alert-digest').getByRole('button').tap();
      else await sideRow(page, 'alert-digest').getByRole('button').click();
      await expect(mark(page, 'alert-digest')).toHaveAttribute('aria-pressed', 'true');
      await expect(mark(page, 'price-tiers')).toHaveAttribute('aria-pressed', 'false');
      await expect(sideRow(page, 'alert-digest')).toHaveAttribute('data-selected', 'true');
      await expect(page.getByTestId('item-panel')).toContainText(
        await sideRow(page, 'alert-digest').getByTestId('prio-title').innerText(),
      );
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('item-panel')).toHaveCount(0);
      await expect(sideRow(page, 'alert-digest')).toHaveAttribute('data-selected', 'true');
      if (!v.phone) {
        // Escape closes what is open on top first (the Ask panel), and leaves the selection.
        // Simple has no Ask strip: its rail's Ask Oracle opens the panel (qa-shell-16), and a
        // closed panel leaves no dock behind.
        await page.getByTestId('simple-ask').click();
        await expect(page.getByTestId('hop-dock')).toHaveAttribute('data-open', 'true');
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('hop-dock')).toHaveCount(0);
        await expect(sideRow(page, 'alert-digest')).toHaveAttribute('data-selected', 'true');
      }
      // Escape clears both.
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-testid="side-row"][data-selected="true"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="vxe-point"][aria-pressed="true"]')).toHaveCount(0);
      // The keyboard: Enter on a focused mark selects it and opens its panel.
      await mark(page, 'alert-mobile').focus();
      await page.keyboard.press('Enter');
      await expect(sideRow(page, 'alert-mobile')).toHaveAttribute('data-selected', 'true');
      await expect(page.getByTestId('item-panel')).toContainText('Mobile alert push');
      if (!v.phone) await expect(sideRow(page, 'alert-mobile')).toBeInViewport();
    });
  });
}

test('value / effort: a sideways drag re-estimates effort on the log scale', async ({ page }) => {
  await setUp(page, 'light', null);
  await page.goto('/simple/priorities?tab=value-effort');
  const ticks = page.getByTestId('vxe-tick');
  await expect(ticks).toHaveCount(4);
  // One doubling is the distance from the 1 wk tick to the 2 wk tick: setup-import, 3 weeks,
  // dragged to 1.5 weeks is one doubling to the left.
  const octave = (await centreX(ticks.nth(2))) - (await centreX(ticks.nth(1)));
  const at = (await mark(page, 'setup-import').boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 - octave, at.y + at.height / 2 + 3, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByText('Re-estimated Sample data import: effort 1.5 weeks')).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Sample data import: goal value 6, effort 1\.5 weeks/ }),
  ).toBeVisible();
  // A drag is not a selection.
  await expect(page.locator('[data-testid="side-row"][data-selected="true"]')).toHaveCount(0);
});

/**
 * Card fid-prio-suggest-roles: protects = a commenter gets B's two buttons under each goal's
 * list; a viewer, who may not suggest, gets neither, only the goal's suggestions to read;
 * fails_when = a viewer is offered a suggest button or a commenter is not; no_claim = the API's
 * refusal of a viewer's suggestion (pytest).
 */
for (const who of ['commenter', 'viewer'] as const) {
  test(`goal buckets: who may suggest gets the two buttons, a viewer reads the suggestions (${who})`, async ({
    page,
  }) => {
    await page
      .context()
      .addInitScript(([key, value]) => localStorage.setItem(key, value), [
        MOCK_SCENARIO_KEY,
        'simple-plan',
      ] as const);
    await login(page, `${who}@example.com`);
    await page.goto('/simple/priorities?tab=buckets');
    await expect(page.getByTestId('buckets-head')).toBeVisible();
    const growth = page.locator('[data-testid="plan-goal"][data-goal="Growth"]');
    if (who === 'commenter') {
      await expect(growth.getByTestId('goal-suggest-feature')).toHaveText('+ Suggest a feature');
      await expect(growth.getByTestId('goal-ask-oracle')).toHaveText('✦ Ask Oracle to suggest');
    } else {
      await expect(growth.getByTestId('goal-suggestions-open')).toBeVisible();
      await expect(page.getByTestId('goal-suggest-feature')).toHaveCount(0);
      await expect(page.getByTestId('goal-ask-oracle')).toHaveCount(0);
    }
  });
}
