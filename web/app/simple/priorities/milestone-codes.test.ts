import { describe, expect, it } from 'vitest';

import type { Schemas } from '@/lib/api/client';
import { homeMilestoneCode } from '@/lib/simple-home';

import { codedLine, codedMilestone, planMilestone, planMilestoneWords } from './milestone-codes';

// #1894 leftovers: Priorities reads an item's milestone number the way Home's plan strip does. Invented data.
type Read = Schemas['SimpleRoadmapOut'];
const PRD = { id: 'prd-1', slug: 'guided-setup', title: 'Guided setup' };
const ROADMAP = 'rm-1';

const gm = (id: string, name: string, roadmap_code: string, extra = {}) => ({
  id,
  roadmap_id: ROADMAP,
  track_id: null,
  goal_id: null,
  code: '',
  roadmap_code,
  name,
  date: null,
  item_ids: [] as string[],
  prd: null,
  goal_target: false,
  ...extra,
});
const item = (id: string, milestone: string | null) => ({
  id,
  title: `Feature ${id}`,
  status: 'planned',
  estimated: false,
  start: { date: '2026-11-02' },
  end: { date: '2026-11-27' },
  roadmap: { id: ROADMAP, title: 'Onboarding' },
  track: null,
  goal: null,
  prd: PRD,
  slices: [],
  milestone: milestone ? { source: 'item', name: milestone } : null,
});

/**
 * An undated milestone of the plan's PRD stored "M5 · Kappa" (its code field empty), numbered M26 by the roadmap; a
 * goal's "Kappa" is M27; the roadmap's M5 is Beta. Feature x names Kappa by its typed words only.
 */
const read = {
  items: [
    item('x', 'M5 · Kappa'),
    item('y', null),
    { ...item('z', 'Lambda'), goal: { id: 'g-2', title: 'Retention' } },
    item('w', 'Lambda'),
  ],
  milestones: [
    {
      id: 'beta',
      name: 'Beta',
      roadmap_code: 'M5',
      item_ids: ['y'],
      track_id: 't-1',
      status: 'planned',
      date: '2026-12-15',
      start_date: null,
      end_date: null,
    },
  ],
  goal_milestones: [
    gm('kappa', 'M5 · Kappa', 'M26', { prd: PRD }),
    gm('kappa-twin', 'Kappa', 'M27', { goal_id: 'g-1' }),
    gm('lambda', 'Lambda', 'M28', { goal_id: 'g-1' }),
    gm('lambda-twin', 'Lambda', 'M29', { goal_id: 'g-2' }),
  ],
  roadmap: { id: ROADMAP },
} as unknown as Read;

describe('codedMilestone, one number with Home', () => {
  it('reads an undated plan milestone by the number Home gives it', () => {
    expect(homeMilestoneCode(read, 'x')).toBe('M26');
    expect(codedMilestone(read, 'M5 · Kappa', { itemId: 'x', prd: PRD })).toBe('M26 Kappa');
  });

  it('never shows an own number the roadmap gives another milestone', () => {
    // No item to place it by, and two codes share the name: the name alone, never "M5" (Beta's).
    expect(codedMilestone(read, 'M5 · Kappa', { prd: PRD })).toBe('Kappa');
    expect(codedMilestone(read, 'M5 · Kappa', { itemId: 'x', prd: PRD })).not.toMatch(/^M5\b/);
  });

  it('draws nothing while the roadmap read has not landed', () => {
    expect(codedMilestone(undefined, 'M1 · Zeta', { itemId: 'x', prd: PRD })).toBe('');
    expect(codedMilestone(undefined, 'Zeta')).toBe('');
    const pending = (name: string) => codedMilestone(undefined, name);
    expect(
      codedLine(
        pending,
        { key: 'milestone:kappa', kind: 'milestone' },
        'M5 · Kappa · Dec 25, 2026',
      ),
    ).toBe('Dec 25, 2026');
    expect(
      planMilestone(pending, { prd: PRD, milestones: [{ code: 'M1', name: 'Zeta' }] }, 'M1'),
    ).toEqual({ code: null, name: '' });
  });

  it('shows the name without any own number when the read failed', () => {
    expect(codedMilestone(null, 'M1 · Zeta', { itemId: 'x', prd: PRD })).toBe('Zeta');
    expect(codedMilestone(null, 'Zeta')).toBe('Zeta');
  });

  it('reads a plain name two milestones share by the number Home places its item in', () => {
    // z's goal is g-2: Home places it in g-2's Lambda (M29), so the row reads M29 too.
    expect(homeMilestoneCode(read, 'z')).toBe('M29');
    expect(codedMilestone(read, 'Lambda', { itemId: 'z' })).toBe('M29 Lambda');
  });

  it('keeps the plain shared name alone for an item Home does not place, or no item', () => {
    // w has no goal: of two goals' Lambda, Home never guesses.
    expect(homeMilestoneCode(read, 'w') ?? null).toBeNull();
    expect(codedMilestone(read, 'Lambda', { itemId: 'w' })).toBe('Lambda');
    expect(codedMilestone(read, 'Lambda')).toBe('Lambda');
  });
});

describe('planMilestoneWords, a goal dialog’s milestones', () => {
  const pending = Object.assign((name: string) => codedMilestone(undefined, name), {
    ready: false,
  });
  const plan = {
    prd: PRD,
    milestones: [
      { code: 'M1', name: 'Zeta' },
      { code: 'M5', name: 'M5 · Kappa' },
      { code: 'M6', name: '' },
    ],
  };

  it('names each by its plain name before the read lands, never its stored own number', () => {
    expect(planMilestoneWords(pending, plan, ['M1', 'M5'])).toEqual(['Zeta', 'Kappa']);
  });

  it('never names an empty one before the read lands', () => {
    expect(planMilestoneWords(pending, plan, ['M1', 'M6', 'M9'])).toEqual(['Zeta']);
  });
});

describe('codedMilestone, a name stored with a PRD’s own number', () => {
  // Dec 8 (live shape, invented names): a track milestone stored with a PRD's own number ("M3 (Mu)", "M3 · Nu"),
  // numbered M30 / M31 by the roadmap; the item names it by its bare name. Home places it there by its words.
  const track = (id: string, name: string, roadmap_code: string, track_id = 't-b') => ({
    id,
    name,
    roadmap_code,
    item_ids: [] as string[],
    track_id,
    status: 'planned',
    date: null,
    start_date: null,
    end_date: null,
  });
  const stored = {
    ...read,
    items: [
      { ...item('a', 'Mu'), track: { id: 't-a', title: 'Setup' } },
      { ...item('b', null), track: { id: 't-b', title: 'Growth' } },
      { ...item('c', 'Nu'), track: { id: 't-b', title: 'Growth' } },
      item('d', 'Xi'),
    ],
    milestones: [
      track('mu', 'M3 (Mu)', 'M30'),
      track('nu', 'M3 · Nu', 'M31'),
      track('xi', 'M3 (Xi)', 'M32', 't-c'),
    ],
    goal_milestones: [],
  } as unknown as Read;

  it('reads a bare name by Home’s number when the milestone is stored with its own number in brackets', () => {
    expect(homeMilestoneCode(stored, 'a')).toBe('M30');
    expect(codedMilestone(stored, 'Mu', { itemId: 'a' })).toBe('M30 Mu');
  });

  it('reads a bare name by Home’s number when the milestone is stored with its own number unbracketed', () => {
    expect(homeMilestoneCode(stored, 'c')).toBe('M31');
    expect(codedMilestone(stored, 'Nu', { itemId: 'c' })).toBe('M31 Nu');
  });

  it('keeps today’s reading for an item Home does not place', () => {
    // No item is on Xi's track, so it is on no roadmap: Home places d nowhere.
    expect(homeMilestoneCode(stored, 'd') ?? null).toBeNull();
    expect(codedMilestone(stored, 'Xi', { itemId: 'd' })).toBe('Xi');
  });
});
