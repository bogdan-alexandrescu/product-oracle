/**
 * #1894 (the owner, Nov 9: "one roadmap-wide M1, M2, M3 by date, never repeated"): the code to show for a milestone is
 * the roadmap-wide code of that very milestone. A PRD's own number (its plan's M1, M2, M3) never stands in for it. A
 * milestone is found by its real link (the roadmap milestone an item is in, as Home places it), else by its exact name;
 * never by position, nor by a number inside its name. Priorities, the Roadmap's PRD key dates and the feature panel read
 * it here.
 */

type GoalMs = {
  id: string;
  code?: string;
  name: string;
  roadmap_code?: string | null;
  item_ids: readonly string[];
  goal_target?: boolean | null;
  prd?: { id: string; slug: string } | null;
};
type TrackMs = {
  id: string;
  name: string;
  roadmap_code?: string | null;
  item_ids: readonly string[];
  status?: string;
};
type LinkedItem = {
  id: string;
  milestone?: { id?: string | null; record_id?: string | null } | null;
};

/** A milestone name's own number ("M1 · Beta", "M2 (60% by Dec)"): the number and the words after it. */
export const OWN_NUMBER = /^(M\d{1,2})(?![\w.])\s*[·:\-–—]?\s*(.*)$/i;

/** A name without its own number, for matching ("M1 · Beta" and "Beta" are one name). */
export const bareName = (name: string): string =>
  (OWN_NUMBER.exec(name.trim())?.[2]?.trim() || name.trim()).replace(/\s+/g, ' ');

/** The one code of a list, else null (none, or two: never a guess). */
export const oneCode = (codes: readonly (string | null | undefined)[]): string | null => {
  const set = new Set(codes.filter((c): c is string => !!c));
  return set.size === 1 ? [...set][0] : null;
};

/**
 * The roadmap codes of the milestones an item is in, as Home places it: the roadmap milestone picked for it (by id),
 * the roadmap milestones holding it, the track milestone of its record.
 */
export function linkedCodes(
  item: LinkedItem | undefined,
  goals: readonly GoalMs[],
  tracks: readonly TrackMs[],
): string[] {
  if (!item) return [];
  const own = item.milestone;
  return [
    ...goals.filter((m) => !m.goal_target && (m.id === own?.id || m.item_ids.includes(item.id))),
    ...tracks.filter(
      (m) => m.status !== 'dropped' && (m.item_ids.includes(item.id) || m.id === own?.record_id),
    ),
  ]
    .map((m) => m.roadmap_code)
    .filter((c): c is string => !!c);
}

/** The roadmap code of a milestone by its exact name (its own number aside): one code, else null. */
export function namedCode(
  name: string,
  goals: readonly GoalMs[],
  tracks: readonly TrackMs[],
  prd?: { id: string; slug: string } | null,
): string | null {
  const want = bareName(name).toLowerCase();
  const same = (m: { name: string }) => bareName(m.name).toLowerCase() === want;
  const fromPrd = prd
    ? goals.filter((m) => (m.prd?.id === prd.id || m.prd?.slug === prd.slug) && same(m))
    : [];
  return oneCode(
    (fromPrd.length
      ? fromPrd
      : [...goals.filter((m) => !m.goal_target && same(m)), ...tracks.filter(same)]
    ).map((m) => m.roadmap_code),
  );
}

/**
 * Whether a milestone of the same PRD (one of its key dates) holds this roadmap code, so the PRD's own number would
 * name two of its milestones ("M3 Delta" beside its key date "M3 Alpha").
 */
export const codeHeld = (
  code: string,
  goals: readonly GoalMs[],
  prd: { id: string; slug: string } | null | undefined,
): boolean =>
  !!prd &&
  goals.some(
    (m) =>
      (m.prd?.id === prd.id || m.prd?.slug === prd.slug) &&
      m.roadmap_code?.toUpperCase() === code.toUpperCase(),
  );

/**
 * The code to show for a PRD's milestone: its roadmap code by its items' link when they all sit in one roadmap
 * milestone, else by its exact name; null when the roadmap has none (the name is shown alone).
 */
export function prdMilestoneCode(
  read: {
    items: readonly (LinkedItem & {
      prd?: { id: string; slug: string } | null;
      slices: readonly { milestone: string }[];
    })[];
    milestones: readonly TrackMs[];
    goal_milestones?: readonly GoalMs[] | null;
  },
  prd: { id: string; slug: string },
  own: string,
  name: string,
): string | null {
  const goals = read.goal_milestones ?? [];
  const items = read.items.filter(
    (i) =>
      (i.prd?.id === prd.id || i.prd?.slug === prd.slug) &&
      i.slices.some((s) => s.milestone.toUpperCase() === own.toUpperCase()),
  );
  // The features in this milestone alone, when there are any (a feature split across two sits in both).
  const only = items.filter((i) =>
    i.slices.every((s) => s.milestone.toUpperCase() === own.toUpperCase()),
  );
  return (
    oneCode((only.length ? only : items).flatMap((i) => linkedCodes(i, goals, read.milestones))) ??
    namedCode(name, goals, read.milestones, prd)
  );
}
