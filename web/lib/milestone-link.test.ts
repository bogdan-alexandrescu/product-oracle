import { describe, expect, it } from 'vitest';

import { codeHeld, linkedCodes, namedCode, prdMilestoneCode } from './milestone-link';

// #1894: the code to show for a milestone is that milestone's roadmap code. Invented data.
const ONE = { id: 'prd-1', slug: 'guided-setup' };
const TWO = { id: 'prd-2', slug: 'usage-alerts' };
const gm = (id: string, name: string, roadmap_code: string | null, extra = {}) => ({
  id,
  name,
  code: '',
  roadmap_code,
  item_ids: [] as string[],
  ...extra,
});
const tm = (id: string, name: string, roadmap_code: string | null, item_ids: string[] = []) => ({
  id,
  name,
  roadmap_code,
  item_ids,
  status: 'planned',
});
// The PRD's key dates: its own M1, M2, M3 are the roadmap's M3, M16, M17.
const goals = [
  gm('a', 'Alpha', 'M3', { code: 'M1', prd: ONE }),
  gm('b', 'Bravo', 'M16', { code: 'M2', prd: ONE }),
  gm('c', 'Gamma', 'M17', { code: 'M3', prd: ONE }),
];
// The track milestones the plan's features sit in.
const tracks = [
  tm('z', 'Zeta', 'M25', ['i1']),
  tm('e', 'Epsilon', 'M24', ['i2']),
  tm('d', 'Delta', 'M23', ['i3', 'i4']),
];

describe('linkedCodes', () => {
  it('reads the roadmap milestone an item is in, by id, by holding, by its record', () => {
    expect(linkedCodes({ id: 'i1' }, goals, tracks)).toEqual(['M25']);
    expect(linkedCodes({ id: 'x', milestone: { id: 'b' } }, goals, tracks)).toEqual(['M16']);
    expect(linkedCodes({ id: 'x', milestone: { record_id: 'd' } }, goals, tracks)).toEqual(['M23']);
    expect(linkedCodes({ id: 'none' }, goals, tracks)).toEqual([]);
  });
});

describe('namedCode', () => {
  it('reads the same name, its own number aside', () => {
    expect(namedCode('M1 · Zeta', goals, tracks)).toBe('M25');
    expect(namedCode('Gamma', goals, tracks, ONE)).toBe('M17');
  });
  it('never reads a number inside the name, nor a position', () => {
    // "M3 · Zeta": M3 is Alpha's roadmap code; the name says Zeta.
    expect(namedCode('M3 · Zeta', goals, tracks, ONE)).toBe('M25');
    expect(namedCode('M1 · (Epsilon per agent per day)', goals, tracks, ONE)).toBeNull();
  });
  it('gives none when the roadmap has no such milestone', () => {
    expect(namedCode('M2 · Only in the PRD', goals, tracks, ONE)).toBeNull();
  });
  it('keeps two PRDs apart', () => {
    const both = [...goals, gm('t', 'Gamma', 'M30', { code: 'M1', prd: TWO })];
    expect(namedCode('Gamma', both, tracks, ONE)).toBe('M17');
    expect(namedCode('Gamma', both, tracks, TWO)).toBe('M30');
    // Neither PRD named: two codes share the name, so none (never a guess).
    expect(namedCode('Gamma', both, tracks)).toBeNull();
  });
});

describe('prdMilestoneCode', () => {
  const items = [
    { id: 'i1', prd: ONE, slices: [{ milestone: 'M1' }] },
    { id: 'i2', prd: ONE, slices: [{ milestone: 'M2' }] },
    { id: 'i5', prd: ONE, slices: [{ milestone: 'M1' }, { milestone: 'M2' }] },
    { id: 'i3', prd: ONE, slices: [{ milestone: 'M3' }] },
    { id: 'i4', prd: TWO, slices: [{ milestone: 'M1' }] },
  ];
  const read = { items, milestones: tracks, goal_milestones: goals };
  it("reads a plan milestone by the roadmap milestone its features are in, not the PRD's key date of its number", () => {
    expect(prdMilestoneCode(read, ONE, 'M1', 'Zeta')).toBe('M25');
    expect(prdMilestoneCode(read, ONE, 'M2', '(Epsilon per agent per day, held a week)')).toBe(
      'M24',
    );
    expect(prdMilestoneCode(read, ONE, 'M3', '(Delta for every team)')).toBe('M23');
  });
  it("keeps another PRD's plan apart", () => {
    expect(prdMilestoneCode(read, TWO, 'M1', 'Anything')).toBe('M23');
  });
  it('gives none for a PRD milestone the roadmap does not have', () => {
    expect(prdMilestoneCode({ ...read, items: [] }, ONE, 'M4', 'Later')).toBeNull();
  });
});

describe('codeHeld', () => {
  it('says whether any roadmap milestone holds a number', () => {
    expect(codeHeld('M3', goals, tracks)).toBe(true);
    expect(codeHeld('M25', goals, tracks)).toBe(true);
    expect(codeHeld('M2', goals, tracks)).toBe(false);
  });
  it("counts another PRD's milestone, a goal target and a track milestone", () => {
    // PRD Two's own M3 "Foo" has no roadmap milestone; the roadmap's M3 is PRD One's Alpha.
    expect(codeHeld('M3', goals, [])).toBe(true);
    expect(codeHeld('M40', [gm('g', '60% by Dec', 'M40', { goal_target: true })], [])).toBe(true);
    expect(codeHeld('M23', [], tracks)).toBe(true);
  });
});
