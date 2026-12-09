import type { Schemas } from '@/lib/api/client';
import { planWords } from '@/lib/milestone-code';

import { MOCK_SCENARIO_KEY, stableUuid } from './ids';

/**
 * #1894, the "milestone-one-number" scenario: "simple-plan" read with the live shape of Nov 29 (invented names). The
 * roadmap numbers its milestones roadmap-wide: three dated ones from the PRD's key dates, M3 Alpha (Jan 15, 2027),
 * M16 Bravo (Feb 5) and M17 Gamma (Feb 12), whose PRD-own codes are M1, M2, M3; three undated track ones, M23 Delta,
 * M24 Epsilon, M25 Zeta, holding the plan's features. The PRD's plan has its own M1, M2, M3 named as Zeta, Epsilon
 * (written longer, starting with a bracket) and Delta (written longer): the same milestones as M25, M24, M23, not M3,
 * M16, M17. Each plan row's milestone carries the PRD's own number ("M1 · Zeta"). On the Goal map, a goal's milestones
 * Zeta, Epsilon, Delta (the roadmap's goal milestones of the same codes, as the API folds them) hold one feature each.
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

/** The Goal map's milestones of the plan (the roadmap's goal milestones of their codes) and the feature each holds. */
const MAP: { key: string; name: string; code: string; item: string; title: string }[] = [
  { key: 'zeta', name: 'Zeta', code: 'M25', item: 'setup-checklist', title: 'Setup checklist' },
  { key: 'epsilon', name: 'Epsilon', code: 'M24', item: 'plan-f-07', title: 'Bulk import' },
  { key: 'delta', name: 'Delta', code: 'M23', item: 'plan-f-13', title: 'Public signup' },
];
const mapMsId = (key: string) => stableUuid(`goal-map/one-number-${key}`);
const itemId = (key: string) => stableUuid(`simple-item/${key}`);
/** The Goal map's first goal (sign-ups), whose milestones the plan's join. */
const MAP_GOAL = stableUuid('goal-map/signups');

/** The Goal map of the scenario: the seeded map plus the plan's three milestones, one plan feature in each. */
export function oneNumberGoalMap<
  M extends {
    milestones: { id: string; goal: string; name: string; depends: string[] }[];
    features: {
      id: string;
      name: string;
      milestones: string[];
      links: { milestone: string }[];
    }[];
  },
>(map: M, scenario: string | null): M {
  if (scenario !== MILESTONE_ONE_NUMBER_SCENARIO) return map;
  const base = map.milestones.find((m) => m.goal === MAP_GOAL) ?? map.milestones[0];
  const feature = map.features[0];
  if (!base || !feature) return map;
  return {
    ...map,
    milestones: [
      ...map.milestones,
      ...MAP.map((x) => ({ ...base, id: mapMsId(x.key), name: x.name, depends: [] })),
    ],
    features: [
      ...map.features,
      ...MAP.map((x) => ({
        ...feature,
        id: itemId(x.item),
        name: x.title,
        milestones: [mapMsId(x.key)],
        links: feature.links.slice(0, 1).map((l) => ({ ...l, milestone: mapMsId(x.key) })),
      })),
    ],
  };
}

/** A PRD-only milestone: the plan's own M4 "Theta", which no roadmap milestone is (the roadmap's M4 is another one). */
const LONE = { code: 'M4', name: 'Theta', title: 'Plan limits', feature: 'F-14' };

/**
 * #1894 leftover (A): an undated milestone of the plan's PRD whose stored name carries its own number ("M5 · Kappa",
 * its code field empty; the roadmap's M5 is another milestone), which the roadmap numbers M26; a goal's milestone of the
 * same name is the roadmap's M27. One plan feature names it by its typed words only (no id, in no milestone's items):
 * Home places it by its words, so Priorities must too.
 */
const KAPPA = { own: 'M5', name: 'Kappa', code: 'M26', twin: 'M27', title: 'Setup error report' };
const KAPPA_WORDS = `${KAPPA.own} · ${KAPPA.name}`;

/**
 * #1894 leftover (C): a plain name two goals' milestones share ("Lambda": the item's goal's is M28, another goal's M29).
 * One feature with a goal names it by its words only: Home places it in its own goal's (M28), so Priorities must too.
 */
const LAMBDA = { name: 'Lambda', code: 'M28', twin: 'M29', title: 'Sample data import' };

/** #1894 leftover (E): a slice whose plan milestone the plan no longer holds (Load test's, M7): no name to show. */
const GONE = { code: 'M7', feature: 'F-19' };

/**
 * #1894 leftover (F), the live shape of Dec 8: a track milestone stored with a PRD's own number and brackets ("M3 (Mu)",
 * the roadmap's M30, holding nothing); one feature names it by its bare name ("Mu") on its row and its item.
 * Home places it in M30 by its words, so its ranked row and its panel must read "M30 Mu" too.
 */
const MU = { own: 'M3', name: 'Mu', code: 'M30', title: 'Welcome video' };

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
  const lambda = out.items.find((i) => i.prd?.slug === PRD_SLUG && i.title === LAMBDA.title);
  const mu = out.items.find((i) => i.prd?.slug === PRD_SLUG && i.title === MU.title);
  const muTrack = mu?.track;
  const muMilestone =
    mu && muTrack && out.milestones[0]
      ? [
          {
            ...out.milestones[0],
            id: stableUuid('simple-ms/one-number-mu'),
            name: `${MU.own} (${MU.name})`,
            roadmap_code: MU.code,
            track_id: muTrack.id,
            status: 'planned' as const,
            date: null,
            start_date: null,
            end_date: null,
            item_ids: [],
          },
        ]
      : [];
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
    ...MAP.map((x) => ({
      id: mapMsId(x.key),
      roadmap_id: roadmap.id,
      track_id: null,
      goal_id: MAP_GOAL,
      code: '',
      roadmap_code: x.code,
      name: x.name,
      date: null,
      item_ids: [itemId(x.item)],
      gates: [],
      counts_when: '',
      progress: 'not_started' as const,
      prd: null,
      goal_target: false,
      can_change: false,
      can_propose: false,
    })),
    ...[
      { key: 'kappa', name: KAPPA_WORDS, code: KAPPA.code, prd, goal: null },
      { key: 'kappa-twin', name: KAPPA.name, code: KAPPA.twin, prd: null, goal: MAP_GOAL },
      ...(lambda?.goal
        ? [
            {
              key: 'lambda',
              name: LAMBDA.name,
              code: LAMBDA.code,
              prd: null,
              goal: lambda.goal.id,
            },
            { key: 'lambda-twin', name: LAMBDA.name, code: LAMBDA.twin, prd: null, goal: MAP_GOAL },
          ]
        : []),
    ].map((x) => ({
      id: stableUuid(`simple-gm/one-number-${x.key}`),
      roadmap_id: roadmap.id,
      track_id: null,
      goal_id: x.goal,
      code: '',
      roadmap_code: x.code,
      name: x.name,
      date: null,
      item_ids: [],
      gates: [],
      counts_when: '',
      progress: 'not_started' as const,
      prd: x.prd && { id: x.prd.id, slug: x.prd.slug, title: x.prd.title },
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
  const lone = out.items.find((i) => i.prd?.slug === PRD_SLUG && i.title === LONE.title);
  const kappa = out.items.find((i) => i.prd?.slug === PRD_SLUG && i.title === KAPPA.title);
  const freed = [lone?.id, kappa?.id, lambda?.id].filter((x): x is string => !!x);
  const free = <T extends { item_ids: string[] }>(m: T): T =>
    m.item_ids.some((x) => freed.includes(x))
      ? { ...m, item_ids: m.item_ids.filter((x) => !freed.includes(x)) }
      : m;
  const items = out.items.map((i) =>
    i === mu && muMilestone.length
      ? {
          ...i,
          milestone: { source: 'item' as const, id: null, record_id: null, name: MU.name },
        }
      : i === kappa || i === lambda
        ? {
            ...i,
            milestone: {
              source: 'item' as const,
              id: null,
              record_id: null,
              name: i === kappa ? KAPPA_WORDS : LAMBDA.name,
            },
          }
        : i === lone
          ? {
              ...i,
              milestone: null,
              slices: i.slices
                .slice(0, 1)
                .map((s) => ({ ...s, milestone: LONE.code, milestone_name: LONE.name })),
            }
          : i.prd?.slug === PRD_SLUG
            ? {
                ...i,
                slices: i.slices.map((s) => ({
                  ...s,
                  milestone_name: PLAN[s.milestone]?.name ?? s.milestone_name,
                })),
              }
            : i,
  );
  return {
    ...out,
    milestones: [...milestones.map(free), ...muMilestone],
    goal_milestones: goal_milestones?.map(free),
    key_dates,
    items,
  };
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
      if (r.title === KAPPA.title) return { ...r, milestone: KAPPA_WORDS };
      if (r.title === LAMBDA.title) return { ...r, milestone: LAMBDA.name };
      if (r.title === MU.title) return { ...r, milestone: MU.name };
      if (r.own_key === LONE.feature) return { ...r, milestone: `${LONE.code} · ${LONE.name}` };
      const code = r.own_key ? first.get(r.own_key) : undefined;
      return code && PLAN[code] ? { ...r, milestone: rowWords(code) } : r;
    }),
    plan: {
      ...plan,
      milestones: [
        ...plan.milestones.map((m) => ({ ...m, name: PLAN[m.code]?.name ?? m.name })),
        ...plan.milestones.slice(-1).map((m) => ({ ...m, code: LONE.code, name: LONE.name })),
      ],
      slices: plan.slices.map((s) =>
        s.feature_code === LONE.feature
          ? { ...s, milestone: LONE.code, milestone_name: LONE.name }
          : s.feature_code === GONE.feature
            ? { ...s, milestone: GONE.code, milestone_name: '' }
            : { ...s, milestone_name: PLAN[s.milestone]?.name ?? s.milestone_name },
      ),
    },
  };
}

/**
 * #1960 round 5 (suggestions._words_of, the API's twin): a plan milestone's words in a suggestion's basis ("Placed
 * inside M71 Rollout by the PRD's order ..."), by the one rule (planWords) with its own roadmap read's codes, where the
 * basis is generated: its roadmap code, else its own number only when no other milestone holds it, else its name alone.
 */
export function placedWords(
  code: string,
  name: string,
  read: Pick<Schemas['SimpleRoadmapOut'], 'goal_milestones' | 'milestones'>,
  prd: { id: string; slug: string } | null | undefined,
): string {
  return planWords(
    { name, code },
    { goals: read.goal_milestones ?? [], tracks: read.milestones, prd },
  );
}
