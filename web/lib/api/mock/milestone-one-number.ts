import type { Schemas } from '@/lib/api/client';

import { MOCK_SCENARIO_KEY, stableUuid } from './ids';

/**
 * #1894, the "milestone-one-number" scenario: "simple-plan" read with the live shape of Nov 29 (invented names). The
 * roadmap numbers its milestones roadmap-wide: three dated ones from the PRD's key dates, M3 Alpha (Jan 15, 2027),
 * M16 Bravo (Feb 5) and M17 Gamma (Feb 12), whose PRD-own codes are M1, M2, M3; three undated track ones, M23 Delta,
 * M24 Epsilon, M25 Zeta, holding the plan's features. The PRD's plan has its own M1, M2, M3 named as Zeta, Epsilon
 * (written longer, starting with a bracket) and Delta (written longer): the same milestones as M25, M24, M23, not M3,
 * M16, M17. Each plan row's milestone carries the PRD's own number ("M1 · Zeta").
 */
export const MILESTONE_ONE_NUMBER_SCENARIO = 'milestone-one-number';

const on = () =>
  typeof localStorage !== 'undefined' &&
  localStorage.getItem(MOCK_SCENARIO_KEY) === MILESTONE_ONE_NUMBER_SCENARIO;

/** The plan's milestones: the PRD's own code, its name in the PRD, the track milestone's name and roadmap code. */
const PLAN: Record<string, { name: string; track: string; code: string }> = {
  M1: { name: 'Zeta', track: 'Zeta', code: 'M25' },
  M2: { name: '(Epsilon per agent per day, held a week)', track: 'Epsilon', code: 'M24' },
  M3: { name: '(Delta for every team, held a month)', track: 'Delta', code: 'M23' },
};
/** The PRD's key dates: its own code, name, day and roadmap code. */
const KEY_DATES: [string, string, string, string][] = [
  ['M1', 'Alpha', '2027-01-15', 'M3'],
  ['M2', 'Bravo', '2027-02-05', 'M16'],
  ['M3', 'Gamma', '2027-02-12', 'M17'],
];
const DAY_WORDS: Record<string, string> = {
  '2027-01-15': 'Jan 15, 2027',
  '2027-02-05': 'Feb 5, 2027',
  '2027-02-12': 'Feb 12, 2027',
};
/** The plan's PRD on the onboarding roadmap. */
const PRD_SLUG = 'guided-setup';
/** The goal targets' roadmap codes that the scenario's codes take (M3): moved past the others, never repeated. */
const FREE: Record<string, string> = { M3: 'M9' };

const rowWords = (code: string) => {
  const p = PLAN[code];
  return p.name.startsWith('(') ? `${code} ${p.name}` : `${code} · ${p.name}`;
};

export function oneNumberRoadmap(out: Schemas['SimpleRoadmapOut']): Schemas['SimpleRoadmapOut'] {
  if (!on()) return out;
  const prd = out.items.find((i) => i.prd?.slug === PRD_SLUG)?.prd;
  const roadmap = out.items.find((i) => i.prd?.slug === PRD_SLUG)?.roadmap;
  if (!prd || !roadmap) return out;
  const milestones = out.milestones.map((m) => {
    const own = /^(M\d) · /.exec(m.name)?.[1];
    const p = own && m.start_date && m.end_date ? PLAN[own] : undefined;
    return p
      ? {
          ...m,
          name: p.track,
          date: null,
          start_date: null,
          end_date: null,
          roadmap_code: p.code,
        }
      : m;
  });
  const goal_milestones = [
    ...(out.goal_milestones ?? []).map((m) =>
      m.roadmap_code && FREE[m.roadmap_code] ? { ...m, roadmap_code: FREE[m.roadmap_code] } : m,
    ),
    ...KEY_DATES.map(([code, name, date, roadmapCode]) => ({
      id: stableUuid(`simple-gm/one-number-${code}`),
      roadmap_id: roadmap.id,
      track_id: null,
      goal_id: null,
      code,
      roadmap_code: roadmapCode,
      name,
      date,
      item_ids: [],
      gates: [],
      counts_when: '',
      progress: 'not_started' as const,
      prd: { id: prd.id, slug: prd.slug, title: prd.title },
      goal_target: false,
      can_change: false,
      can_propose: false,
    })),
  ] as typeof out.goal_milestones;
  const kds = (out.key_dates ?? []).filter((k) => k.prd?.slug === PRD_SLUG);
  const key_dates = [
    ...(out.key_dates ?? []).filter((k) => k.prd?.slug !== PRD_SLUG),
    ...KEY_DATES.map(([code, name, date], n) => ({
      ...kds[n],
      name: `${code} · ${name}`,
      date,
    })),
  ];
  const items = out.items.map((i) =>
    i.prd?.slug === PRD_SLUG
      ? {
          ...i,
          slices: i.slices.map((s) => ({
            ...s,
            milestone_name: PLAN[s.milestone]?.name ?? s.milestone_name,
          })),
        }
      : i,
  );
  return { ...out, milestones, goal_milestones, key_dates, items };
}

export function oneNumberPriorities(
  out: Schemas['SimplePrioritiesOut'],
): Schemas['SimplePrioritiesOut'] {
  const plan = out.plan;
  if (!on() || !plan) return out;
  const first = new Map<string, string>();
  for (const s of plan.slices)
    if (!first.has(s.feature_code)) first.set(s.feature_code, s.milestone);
  const kd = out.lines.filter((l) => l.kind === 'key_date' && l.prd?.slug === PRD_SLUG);
  return {
    ...out,
    lines: [
      ...out.lines.filter((l) => !kd.includes(l)),
      ...KEY_DATES.map(([code, name, date], n) => ({
        ...kd[n],
        label: `${code} · ${name} · ${DAY_WORDS[date]}`,
        date,
      })),
    ],
    rows: out.rows.map((r) => {
      const code = r.own_key ? first.get(r.own_key) : undefined;
      return code && PLAN[code] ? { ...r, milestone: rowWords(code) } : r;
    }),
    plan: {
      ...plan,
      milestones: plan.milestones.map((m) => ({ ...m, name: PLAN[m.code]?.name ?? m.name })),
      slices: plan.slices.map((s) => ({
        ...s,
        milestone_name: PLAN[s.milestone]?.name ?? s.milestone_name,
      })),
    },
  };
}
