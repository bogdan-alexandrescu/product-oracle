import { MOCK_SCENARIO_KEY } from '../lib/api/mock/server';

import { ADMIN, login, openRoadmapItem } from './helpers';
import { expect, test, type Page } from './test';

/*
 * #1894: one milestone, one number, on every page, and the number is that milestone's own roadmap-wide code. The
 * "milestone-one-number" scenario has the live shape (invented names): the PRD's key dates are the roadmap's M3 Alpha,
 * M16 Bravo, M17 Gamma (the PRD numbers them M1, M2, M3); the PRD's plan has its own M1 Zeta, M2 "(Epsilon ...)",
 * M3 "(Delta ...)", which are the roadmap's track milestones M25 Zeta, M24 Epsilon, M23 Delta (the features sit in
 * them). fails_when = a page pairs a plan milestone's name with the number of the PRD key date in its position
 * ("M3 Zeta", "M16 (Epsilon ..."), shows the PRD's own number ("M1 Zeta"), or labels Gamma "M3 · Gamma"; or a page
 * names two milestones by one number. The Goal map's plan milestones are the roadmap's goal milestones of the same codes.
 */

const FEATURES = [
  { key: 'setup-checklist', code: 'F-01', title: 'Setup checklist', want: 'M25', name: 'Zeta' },
  { key: 'plan-f-07', code: 'F-07', title: 'Bulk import', want: 'M24', name: '(Epsilon' },
  { key: 'plan-f-13', code: 'F-13', title: 'Public signup', want: 'M23', name: '(Delta' },
];
/** A feature of the plan's own M4 "Theta", which no roadmap milestone is: its name, never a number (M4 is Growth's). */
const LONE = { key: 'plan-f-14', title: 'Plan limits' };
const NUMBERED_THETA = /\bM\d+ (· )?Theta/;
/** A plan milestone's name beside a number not its own. */
const WRONG = /\bM(1|2|3|16|17) (· )?(Zeta|\(Epsilon|\(Delta)/;

/** A plan milestone's name without its bracket ("Epsilon"). */
const bare = (f: { name: string }) => f.name.replace('(', '');

/** Every "M<n> <name>" a page shows: one number names one milestone (its name's first word). */
function namesByNumber(words: string): Map<string, Set<string>> {
  const named = new Map<string, Set<string>>();
  for (const m of words.matchAll(/\bM(\d{1,2})\b(?: ·)? \(?([A-Z][\w-]*)/g))
    named.set(m[1], (named.get(m[1]) ?? new Set()).add(m[2]));
  return named;
}
function oneNamePerNumber(words: string, where: string) {
  for (const [code, names] of namesByNumber(words))
    expect([...names], `${where}: M${code}`).toHaveLength(1);
}

async function setUp(page: Page) {
  await page.setViewportSize({ width: 1512, height: 900 });
  await page
    .context()
    .addInitScript(([k, v]) => localStorage.setItem(k, v), [
      MOCK_SCENARIO_KEY,
      'milestone-one-number',
    ] as const);
  await login(page, ADMIN.email);
}

const panelMilestone = (page: Page) =>
  page.getByTestId('floating-card').getByTestId('card-milestone');

test('Priorities rows, their panel and the Goal buckets chips read each milestone by its own roadmap code', async ({
  page,
}) => {
  await setUp(page);
  await page.goto('/simple/priorities');
  await expect(page.getByTestId('simple-priorities')).toBeVisible();
  for (const f of FEATURES) {
    const row = page.getByTestId('prio-row').filter({ hasText: f.title }).first();
    await expect(row.getByTestId('prio-milestone')).toContainText(`${f.want} ${f.name}`);
  }
  const words = (await page.getByTestId('prio-milestone').allInnerTexts()).join(' | ');
  expect(words).not.toMatch(WRONG);

  // One number names one milestone on the page.
  oneNamePerNumber(words, 'Priorities rows');
  // The line picker reads the PRD's key dates by their roadmap codes.
  const options = await page
    .getByTestId('line-picker')
    .getByLabel('Line', { exact: true })
    .locator('option')
    .allTextContents();
  for (const kd of [
    'M3 Alpha · Jan 15, 2027',
    'M16 Bravo · Feb 5, 2027',
    'M17 Gamma · Feb 12, 2027',
  ])
    expect(options.join(' | ')).toContain(kd);
  expect(options.join(' | ')).not.toMatch(/\bM[12] (· )?(Alpha|Bravo)|\bM3 (· )?Gamma/);

  // The panel opened from a ranked row.
  for (const f of FEATURES) {
    const row = page.getByTestId('prio-row').filter({ hasText: f.title }).first();
    await row.getByTestId('prio-title').first().click();
    await expect(panelMilestone(page)).toContainText(`${f.want} ${f.name}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('floating-card')).toHaveCount(0);
  }

  // A PRD-only milestone: its name alone, on the row and in its panel.
  const lone = page.getByTestId('prio-row').filter({ hasText: LONE.title }).first();
  await expect(lone.getByTestId('prio-milestone')).toContainText('Theta');
  await expect(lone.getByTestId('prio-milestone')).not.toContainText(NUMBERED_THETA);
  await lone.getByTestId('prio-title').first().click();
  await expect(panelMilestone(page)).toContainText('Theta');
  await expect(panelMilestone(page)).not.toContainText(NUMBERED_THETA);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('floating-card')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Goal buckets' }).click();
  for (const f of FEATURES) {
    const chips = page
      .locator(`[data-testid="plan-feature"][data-code="${f.code}"]`)
      .first()
      .getByTestId('plan-chip');
    await expect(chips.first()).toContainText(`${f.want} ${f.name}`);
  }
  const chipWords = (await page.getByTestId('plan-chip').allInnerTexts()).join(' | ');
  expect(chipWords).not.toMatch(WRONG);
  expect(chipWords).not.toMatch(NUMBERED_THETA);
  oneNamePerNumber(chipWords, 'Goal buckets chips');
});

test('the Roadmap panel, its PRD key dates and Home read the same codes', async ({ page }) => {
  await setUp(page);
  await page.goto('/simple/roadmap');
  for (const f of FEATURES) {
    await openRoadmapItem(page, f.key);
    await expect(panelMilestone(page)).toContainText(`${f.want} ${f.name}`);
    await expect(panelMilestone(page)).not.toContainText(WRONG);
    await page.keyboard.press('Escape');
  }
  await openRoadmapItem(page, LONE.key);
  await expect(panelMilestone(page)).toContainText('Theta');
  await expect(panelMilestone(page)).not.toContainText(NUMBERED_THETA);
  await page.keyboard.press('Escape');
  // Gamma is the roadmap's M17: its key date never reads the PRD's own M3, which is Alpha's code.
  const marks = page.getByTestId('timeline-key-date');
  await expect(marks.filter({ hasText: 'Alpha' }).first()).toBeAttached();
  const names = await marks.evaluateAll((els) => els.map((e) => e.getAttribute('data-name') ?? ''));
  expect(names).toEqual(expect.arrayContaining(['M3 · Alpha', 'M16 · Bravo', 'M17 · Gamma']));
  expect(names.join(' | ')).not.toMatch(/\bM3 · Gamma\b|\bM[12] · (Alpha|Bravo)\b/);

  const roadmapWords = await page.locator('main').innerText();
  expect(roadmapWords).not.toMatch(WRONG);
  oneNamePerNumber(roadmapWords, 'Roadmap');

  await page.goto('/simple');
  const plan = page.getByTestId('home-plan');
  await expect(plan).toContainText('Zeta');
  const home = await plan.innerText();
  for (const f of FEATURES) expect(home).toMatch(new RegExp(`\\b${f.want} (· )?\\(?${bare(f)}`));
  expect(home).not.toMatch(WRONG);
  oneNamePerNumber(await page.locator('main').innerText(), 'Home');
});

test('the Goal map reads the same codes, and its panel too', async ({ page }) => {
  await setUp(page);
  await page.goto('/simple/goals');
  await expect(page.getByTestId('gm-grid')).toBeVisible();
  for (const f of FEATURES) {
    const chip = page.getByTestId('gm-chip').filter({ hasText: f.title }).first();
    await expect(chip.getByTestId('gm-chip-ms')).toHaveText(`${f.want} ${bare(f)}`);
    await chip.getByTestId('gm-chip-name').click();
    await expect(panelMilestone(page)).toContainText(`${f.want} ${f.name}`);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('floating-card')).toHaveCount(0);
  }
  const words = await page.locator('main').innerText();
  expect(words).not.toMatch(WRONG);
  oneNamePerNumber(words, 'Goal map');
});

/*
 * #1960 re-review: the "simple-plan" PRD plan's dated milestones (M1 Prove it, M2 Scale volume, M3 Open to all) hold no
 * roadmap code, and the roadmap's M1 is Beta. fails_when = the Roadmap's milestone marks read "M1 · Prove it" (a number
 * another milestone holds) where Priorities and Home read the plan milestone by its name alone.
 */
test('the Roadmap reads a PRD plan milestone by its name alone where its number is another milestone’s', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 900 });
  await page
    .context()
    .addInitScript(([k, v]) => localStorage.setItem(k, v), [
      MOCK_SCENARIO_KEY,
      'simple-plan',
    ] as const);
  await login(page, ADMIN.email);
  await page.goto('/simple/roadmap');
  await expect(page.getByTestId('simple-roadmap')).toBeVisible();
  const marks = page.getByTestId('timeline-milestone');
  await expect(marks.filter({ hasText: 'Prove it' }).first()).toBeAttached();
  const labels = await marks.evaluateAll((els) =>
    els.map((e) => `${e.textContent ?? ''} ${e.getAttribute('aria-label') ?? ''}`),
  );
  const words = `${await page.locator('main').innerText()} | ${labels.join(' | ')}`;
  expect(words).not.toMatch(/\bM[123] (· )?(Prove it|Scale volume|Open to all)/);
  expect(labels.join(' | ')).toMatch(/◆ Prove it/);
  oneNamePerNumber(words, 'Roadmap (simple-plan)');
});

/** Every word a person can read or hear on the page: the visible text, each aria-label and title, SVG titles and texts, picker options. */
const everyWord = (page: Page) =>
  page.locator('body').evaluate((body) => {
    const out = [(body as HTMLElement).innerText];
    for (const n of body.querySelectorAll('[aria-label],[title]'))
      out.push(n.getAttribute('aria-label') ?? '', n.getAttribute('title') ?? '');
    for (const n of body.querySelectorAll('svg title, svg text, option'))
      out.push(n.textContent ?? '');
    return out.filter(Boolean).join(' | ');
  });

/**
 * #1960 round 4: the words behind every (i) tip and tooltip in `scope` (Oracle's dates, the date fields' hints): each is
 * opened as a person opens it (a click pins it), read, and closed again (a click, the pointer moved off); a lazy tip renders its words only while open.
 */
async function tipWords(page: Page, scope: ReturnType<Page['locator']>): Promise<string> {
  const tips = scope.locator('button[aria-describedby][aria-expanded]');
  const out: string[] = [];
  const n = await tips.count();
  for (let i = 0; i < n; i++) {
    const b = tips.nth(i);
    if (!(await b.isVisible())) continue;
    await b.scrollIntoViewIfNeeded();
    await b.click();
    const tip = page.locator(`[id="${await b.getAttribute('aria-describedby')}"]`);
    await expect(tip).toBeVisible();
    out.push(`${await b.getAttribute('aria-label')} ${await tip.innerText()}`);
    await b.click();
    await page.mouse.move(1, 1);
    await expect(tip).toBeHidden();
  }
  return out.join(' | ');
}

/** The words of the plan milestones of each scenario beside a number another milestone holds. */
const SWEEP = [
  {
    scenario: 'simple-plan',
    wrong: /\bM[123] (· )?(Prove it|Scale volume|Open to all)|\bM[123] ends\b/,
  },
  // Two planned PRDs: Usage alerts' Weekly alert digest sits in the roadmap's M1 Beta, its slice in the plan's Prove it.
  {
    scenario: 'simple-plan-two',
    wrong: /\bM[123] (· )?(Prove it|Scale volume|Open to all)|\bM[123] ends\b/,
  },
  {
    scenario: 'milestone-one-number',
    wrong: new RegExp(`${WRONG.source}|${NUMBERED_THETA.source}`),
  },
];

/*
 * #1960 third re-review: the sweep, not a sample. In each scenario, every Roadmap format the switch offers under every
 * grouping its Group by offers (clicked as found), Home, every Priorities tab, the Goal map and the feature panel of each
 * ranked row: the whole of their words (text, aria-labels, titles). fails_when = a view reads a plan milestone by a
 * number another milestone holds ("M1 ends Nov 27", "F-01 in M1 Prove it" beside the roadmap's M1 Beta), or one number
 * names two milestones.
 */
for (const s of SWEEP)
  test(`every view of the ${s.scenario} scenario reads one name per number`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1512, height: 900 });
    await page
      .context()
      .addInitScript(([k, v]) => localStorage.setItem(k, v), [
        MOCK_SCENARIO_KEY,
        s.scenario,
      ] as const);
    await login(page, ADMIN.email);
    // Every view is read before the one assertion, so a failure lists each view and each wrong word at once.
    const bad: string[] = [];
    let tipsRead = 0;
    const check = async (where: string, tips?: ReturnType<Page['locator']>) => {
      const tipText = tips ? await tipWords(page, tips) : '';
      if (tipText) tipsRead++;
      const words = `${await everyWord(page)} | ${tipText}`;
      for (const m of words.matchAll(new RegExp(s.wrong.source, 'g')))
        bad.push(`${where}: "${words.slice(Math.max(0, m.index - 30), m.index + 40)}"`);
      for (const [code, names] of namesByNumber(words))
        if (names.size > 1) bad.push(`${where}: M${code} names ${[...names].join(', ')}`);
    };

    await page.goto('/simple/roadmap');
    await expect(page.getByTestId('simple-roadmap')).toBeVisible();
    const formats = page.getByTestId('format-switch').locator('[data-testid^="format-"]');
    const formatIds = await formats.evaluateAll((els) =>
      els.map((e) => e.getAttribute('data-testid')!),
    );
    expect(formatIds.length).toBeGreaterThan(1);
    let views = 0;
    for (const fid of formatIds) {
      await page.getByTestId(fid).click();
      await expect(page.getByTestId(fid)).toHaveAttribute('aria-pressed', 'true');
      const groups = page.getByRole('group', { name: 'Group by' }).locator('[data-testid]');
      const groupIds = await groups.evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-testid')!),
      );
      if (!groupIds.length) {
        await check(`Roadmap ${fid}`);
        views++;
      }
      for (const gid of groupIds) {
        await page.getByTestId(gid).click();
        await expect(page.getByTestId(gid)).toHaveAttribute('aria-pressed', 'true');
        await check(`Roadmap ${fid} ${gid}`);
        views++;
      }
    }
    expect(views).toBeGreaterThan(formatIds.length);

    await page.goto('/simple');
    await expect(page.getByTestId('home-plan')).toBeVisible();
    await check('Home');

    await page.goto('/simple/priorities');
    await expect(page.getByTestId('simple-priorities')).toBeVisible();
    const tabs = await page.getByRole('tab').allInnerTexts();
    expect(tabs.length).toBeGreaterThan(1);
    for (const tab of tabs) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      await check(`Priorities ${tab}`);
    }
    await page.getByRole('tab', { name: tabs[0], exact: true }).click();
    const rows = page.getByTestId('prio-row');
    const n = await rows.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      await rows.nth(i).getByTestId('prio-title').first().click();
      await expect(page.getByTestId('floating-card')).toBeVisible();
      await check(`the panel of Priorities row ${i + 1}`, page.getByTestId('floating-card'));
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('floating-card')).toHaveCount(0);
    }

    // Oracle's dates (Placed inside ...) behind the panels' tips were read.
    expect(tipsRead).toBeGreaterThan(0);

    await page.goto('/simple/goals');
    await expect(page.getByTestId('gm-grid')).toBeVisible();
    await check('Goal map');

    // #1960 round 4: the Inbox (each date suggestion's basis, as text and title), Home and Decisions, tips opened.
    for (const [where, path, ready] of [
      ['Inbox', '/simple/inbox', 'main'],
      ['Home', '/simple', 'home-plan'],
      ['Decisions', '/simple/decisions', 'main'],
    ] as const) {
      await page.goto(path);
      await expect(ready === 'main' ? page.locator('main') : page.getByTestId(ready)).toBeVisible();
      await page.waitForLoadState('networkidle');
      if (where === 'Inbox' && s.scenario === 'simple-plan')
        await expect(
          page.getByTestId('date-suggestion-basis').filter({ hasText: 'Placed inside' }).first(),
        ).toBeVisible();
      await check(where, page.locator('main'));
    }
    expect([...new Set(bad)]).toEqual([]);
  });
