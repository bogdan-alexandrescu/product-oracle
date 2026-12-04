import { THEME_KEY } from '../lib/theme';

import { clearName, login, openRoadmapItem, signOut } from './helpers';
import { expect, test, type Locator, type Page } from './test';

/*
 * fix4, the roadmap's roles and its frame: qa-simple-roadmap-9 (a commenter acts on the version
 * their roadmap shows, not the owner's working draft), 46 (the rail runs the page's height and
 * dims with it), 51 (an email wraps between its parts), 47 (Comment in the opened flow), 48 (the
 * full-screen flow's scrollbar in dark mode) and 53 (storyboard cards as tall as their words).
 * Driven against the mock's default scenario (Weekly alert digest starts before Alert rules
 * engine, which it depends on, ends; Alert history export's first drawing fails, Retry draws it).
 *
 * Card: protects=Roles and frame of the Simple roadmap: an owner's fix is final and seen by
 * readers, a commenter's fix stays a proposal, the rail runs the page's height and a Gantt card
 * leaves it undimmed, a viewer's email wraps before the @, storyboard cards are as tall as their
 * words, Comment opens in the opened flow, and the dark full-screen flow has a dark scrollbar and
 * readable steps; fails_when=a fix button remains after the owner fixed it, a commenter's fix is
 * applied or says Changed since you saw it, the rail is short or dimmed, the email breaks
 * mid-word, a card has slack under its words, Comment is missing, or step text contrast is under
 * 4.5:1; no_claim=how Oracle draws the flow.
 */

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

/** A broken link in the panel above the chart (mk-qa4-roadmap QR3 A). */
const conflict = (page: Page, key: string): Locator =>
  page.locator(`[data-testid="conflict"][data-item="${key}"]`).first();

/** The broken link's fix button for the digest (gone once that link is fixed). */
const moveFix = (page: Page): Locator =>
  page
    .locator('[data-testid="conflict"][data-item="alert-digest"]')
    .getByRole('button', { name: 'Move the dependents' });

async function theme(page: Page, scheme: 'light' | 'dark') {
  await page
    .context()
    .addInitScript(([key, value]) => localStorage.setItem(key, value), [
      THEME_KEY,
      scheme,
    ] as const);
  await page.emulateMedia({ colorScheme: scheme });
}

async function openRoadmap(page: Page, email?: string) {
  await login(page, email);
  await page.goto('/simple/roadmap');
  await expect(page.getByTestId('simple-roadmap')).toBeVisible();
}

async function tap(l: Locator) {
  await l.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await l.click();
}

/** An item's card on the Timeline: its side panel on a desktop, its sheet on a phone. */
async function openItem(page: Page, key: string) {
  await openRoadmapItem(page, key);
  await expect(page.getByTestId('floating-card')).toBeVisible();
}

/** An item's floating card on the Gantt (the one with a backdrop): its bar is focused and
 * opened with Enter, as a keyboard user does. */
async function openGanttItem(page: Page, key: string) {
  await page.getByTestId('format-gantt').click();
  await expect(page.getByTestId('simple-chart')).toHaveAttribute('data-format', 'gantt');
  const bar = page.locator(`g[data-testid="bar"][data-item="${key}"]`);
  await expect(bar).toBeVisible();
  await bar.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('floating-card')).toBeVisible();
}

/** Alert history export's card with its flow drawn (the first drawing fails; Retry draws it). */
async function drawnExport(page: Page): Promise<Locator> {
  await openRoadmap(page);
  await openItem(page, 'alert-export');
  const row = page.getByTestId('floating-card').getByTestId('flow-row');
  await tap(row.getByRole('button', { name: 'Ask Oracle to draw it' }));
  await tap(row.getByRole('button', { name: 'Retry' }));
  await expect(row.getByTestId('flow-drawn')).toContainText('Version 1 · drawn');
  return row;
}

test.describe('desktop', () => {
  test.use(DESKTOP);

  test("qa-simple-roadmap-9: an owner's fix is final and seen at once; a commenter's fix is a proposal checked against the roadmap they see", async ({
    page,
  }) => {
    // Direct edit (Nov 23): the owner's move from the panel of broken links is final at once.
    await openRoadmap(page);
    await conflict(page, 'alert-digest')
      .getByRole('button', { name: 'Move the dependents' })
      .click();
    await expect(
      page.getByText(/Moved what depends on .Alert rules engine./).first(),
    ).toBeVisible();
    await expect(moveFix(page)).toHaveCount(0);
    await signOut(page);

    // A reader sees that change at once: that link is no longer broken for them.
    await openRoadmap(page, 'viewer@example.com');
    await expect(moveFix(page)).toHaveCount(0);
    await signOut(page);
    await openRoadmap(page, 'commenter@example.com');
    await expect(moveFix(page)).toHaveCount(0);
  });

  test("qa-simple-roadmap-9b: a commenter's fix stays a proposal, checked against the roadmap they see", async ({
    page,
  }) => {
    await openRoadmap(page, 'commenter@example.com');
    const fix = conflict(page, 'alert-digest').getByRole('button', { name: 'Move the dependents' });
    await expect(fix).toBeVisible();
    await fix.click();
    await expect(
      page.getByText(/Moved what depends on .Alert rules engine. proposed: it waits for /),
    ).toBeVisible();
    await expect(page.getByText(/Changed since you saw it/)).toHaveCount(0);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`qa-simple-roadmap-46: the rail runs the page's height and a Gantt card in the side panel leaves it undimmed (${scheme})`, async ({
      page,
    }) => {
      await theme(page, scheme);
      await openRoadmap(page);
      const rail = page.getByTestId('simple-nav');
      const under = page.getByTestId('simple-nav-underlay');
      await expect(under).toBeAttached();
      const sizes = await page.evaluate(() => {
        const u = document.querySelector('[data-testid="simple-nav-underlay"]')!;
        const r = u.getBoundingClientRect();
        return {
          top: r.top + window.scrollY,
          height: r.height,
          page: document.documentElement.scrollHeight,
        };
      });
      expect(Math.round(sizes.top)).toBe(0);
      expect(sizes.height).toBeGreaterThanOrEqual(sizes.page - 1);
      // The same colour as the rail itself.
      const bg = await rail.evaluate((el) => getComputedStyle(el).backgroundColor);
      await expect(under).toHaveCSS('background-color', bg);

      // QA Nov 12 #11 (the owner's pick): the Gantt's card sits in the side panel beside the
      // chart, as the Timeline's does, and dims nothing: no backdrop over the rail.
      await openGanttItem(page, 'alert-rules');
      await expect(page.getByTestId('item-panel')).toContainText('Alert rules engine');
      await expect(page.getByTestId('floating-card-backdrop')).toHaveCount(0);
      const box = (await rail.boundingBox())!;
      const onRail = await page.evaluate(
        ([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="simple-nav"]'),
        [box.x + box.width / 2, box.y + box.height / 2] as const,
      );
      expect(onRail).toBe(true);
    });
  }

  test("qa-simple-roadmap-51: the viewer's email wraps before its @, never mid-word", async ({
    page,
  }) => {
    // A viewer with no name of their own: the owner clears their invented one first.
    await clearName(page, 'viewer@example.com');
    await openRoadmap(page, 'viewer@example.com');
    const name = page.getByTestId('simple-person-name');
    await expect(name).toHaveText('viewer@example.com');
    await expect(name).toHaveAttribute('title', 'viewer@example.com');
    // The text as it is laid out, one entry per line.
    const lines = await name.evaluate((el) => {
      const out: { top: number; text: string }[] = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const t = n.textContent ?? '';
        for (let i = 0; i < t.length; i++) {
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + 1);
          const top = Math.round(r.getBoundingClientRect().top);
          const last = out[out.length - 1];
          if (last && Math.abs(last.top - top) < 4) last.text += t[i];
          else out.push({ top, text: t[i] });
        }
      }
      return out.map((l) => l.text);
    });
    // Train AD's call: the rail's person line breaks before the '@'.
    expect(['viewer@example.com', 'viewer|@example.com']).toContain(lines.join('|'));
  });

  test("qa-simple-roadmap-53: the storyboard's cards are as tall as their words", async ({
    page,
  }) => {
    const row = await drawnExport(page);
    await tap(row.getByRole('button', { name: 'Open the storyboard' }));
    const cards = page.getByTestId('flow-storyboard').getByTestId('story-card');
    await expect(cards).toHaveCount(6);
    // A one-line step is shorter than the decision with its Yes and No.
    const step = (await cards.nth(0).boundingBox())!;
    const decision = (await cards.nth(2).boundingBox())!;
    expect(step.height).toBeLessThan(decision.height - 20);
    // No card has room left under its words.
    const slack = await cards.nth(0).evaluate((el) => {
      const last = el.lastElementChild!.getBoundingClientRect();
      return el.getBoundingClientRect().bottom - last.bottom;
    });
    expect(slack).toBeLessThanOrEqual(16);
  });
});

for (const [where, use] of [
  ['desktop', DESKTOP],
  ['phone', PHONE],
] as const) {
  test.describe(where, () => {
    test.use(use);

    test(`qa-simple-roadmap-47: Comment opens the comments in the opened flow too (${where})`, async ({
      page,
    }) => {
      const row = await drawnExport(page);
      await tap(row.getByRole('button', { name: 'Open the flow', exact: true }));
      const opened = page.getByTestId('flow-detail');
      await expect(opened).toBeVisible();
      await tap(opened.getByRole('button', { name: 'Comment', exact: true }));
      await expect(opened.getByLabel('Comment on the flow')).toBeVisible();
      await expect(opened.getByTestId('flow-version')).toHaveText('Version 1 of 1');
      // The full-screen viewer keeps its own Comment.
      await tap(opened.getByRole('button', { name: 'Full screen' }));
      const viewer = page.getByTestId('flow-fullscreen');
      await expect(
        viewer.getByRole('button', { name: 'Comment', exact: true }).first(),
      ).toBeVisible();
    });
  });
}

test.describe('phone, dark', () => {
  test.use(PHONE);

  test('qa-simple-roadmap-48: the full-screen flow scrolls with a dark scrollbar and readable steps', async ({
    page,
  }) => {
    await theme(page, 'dark');
    const row = await drawnExport(page);
    await tap(row.getByRole('button', { name: 'Open the flow', exact: true }));
    await tap(page.getByTestId('flow-detail').getByRole('button', { name: 'Full screen' }));
    const viewer = page.getByTestId('flow-fullscreen');
    await expect(viewer).toBeVisible();
    await tap(viewer.getByRole('tab', { name: 'Steps' }));
    await expect(viewer.getByTestId('flow-steps')).toContainText('the sign-in page opens');
    const look = await viewer.evaluate((root) => {
      const pane = [...root.querySelectorAll<HTMLElement>('div')].find(
        (el) => getComputedStyle(el).overflowY === 'auto',
      )!;
      const surface = getComputedStyle(root).backgroundColor;
      return { scrollbar: getComputedStyle(pane).scrollbarColor, surface };
    });
    // The track is the dark surface, not the browser's light grey.
    expect(look.scrollbar).toContain(look.surface);
    expect(look.surface).toBe('rgb(12, 26, 46)');
    // The steps' words on their boxes: at least 4.5:1.
    const ratios = await viewer.getByTestId('flow-steps').evaluate((ol) => {
      const lum = (c: string) => {
        const [r, g, b] = (c.match(/\d+(\.\d+)?/g) ?? [])
          .slice(0, 3)
          .map(Number)
          .map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      return [...ol.querySelectorAll<HTMLElement>('li > span:last-child')].map((box) => {
        const fg = lum(getComputedStyle(box).color);
        const bg = lum(getComputedStyle(box).backgroundColor);
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      });
    });
    expect(ratios.length).toBeGreaterThan(0);
    for (const r of ratios) expect(r).toBeGreaterThanOrEqual(4.5);
  });
});
