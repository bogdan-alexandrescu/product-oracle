import {
  bareName,
  codeHeld,
  linkedCodes,
  namedCode,
  oneCode,
  OWN_NUMBER,
} from '@/lib/milestone-link';

/**
 * roadmap-milestone-codes (the owner, Nov 9): a milestone's one code across the roadmap (M1, M2
 * ... by date), computed by the API (oracle.simple.roadmap_codes, `roadmap_code`); every page
 * shows it in place of a goal's or a track's own code.
 */
const CODE = /^(M\d{1,2})(?![\w.])\s*[·:\-–—]?\s*(.*)$/i;

/** roadmap_codes.split's twin: a stored milestone name's own code ("M1") and the rest of it. */
export function splitName(name: string): [string | null, string] {
  const m = CODE.exec(name.trim());
  return m ? [m[1].toUpperCase(), m[2].trim()] : [null, name.trim()];
}

/** A stored milestone name as a person reads it beside (or without) its roadmap code: without its own ("M1 Prove it" -> "Prove it"). */
export const milestoneName = (name: string): string => splitName(name)[1] || name.trim();

/**
 * #1960 round 9: a stored milestone name beside its roadmap code, without a number of its own ("M1 Prove it" of M3 ->
 * "M3 Prove it"); a name that is only a code ("M1" of M3) reads the roadmap code alone; with no code, milestoneName.
 */
export function codedName(code: string | null | undefined, name: string, sep = ' '): string {
  const n = nameBeside(code, name);
  return code ? (n ? `${code}${sep}${n}` : code) : n;
}

/** The name part codedName prints beside `code` (a code printed apart): empty for a name that is only a code. */
export function nameBeside(code: string | null | undefined, name: string): string {
  const rest = splitName(name)[1];
  return code ? rest : rest || name.trim();
}

/** A track milestone's name with its roadmap code in place of its own ("M1 Measured" -> "M3 Measured"). */
export function trackWords(m: { name: string; roadmap_code?: string | null }): string {
  if (!m.roadmap_code) return m.name;
  const rest = CODE.exec(m.name.trim())?.[2] ?? m.name.trim();
  return rest ? `${m.roadmap_code} ${rest}` : m.roadmap_code;
}

/** A PRD milestone's key date ("M1 Prove it") read with the milestone's roadmap code, when the roadmap lists it. */
export function keyDateWords(
  k: { name: string; date: string; prd?: { id: string } | null },
  goalMilestones: readonly {
    code: string;
    roadmap_code?: string | null;
    prd?: { id: string } | null;
  }[],
): string {
  if (!k.prd) return k.name;
  const own = CODE.exec(k.name.trim())?.[1].toUpperCase();
  const m = own
    ? goalMilestones.find((g) => g.prd?.id === k.prd!.id && g.code.toUpperCase() === own)
    : undefined;
  return m ? trackWords({ name: k.name, roadmap_code: m.roadmap_code }) : k.name;
}

type Named = { name: string; roadmap_code?: string | null };
const rest = (name: string) =>
  (CODE.exec(name.trim())?.[2] ?? name).trim().split(/\s+/).filter(Boolean).join(' ');

/**
 * Join whenever names match (the owner, Nov 9): the milestones of one roadmap code are one
 * milestone (the API joins them); it shows the longer name (more words, then more letters; a
 * track's own on a tie) and lists each other name once ("Also: M1 Measured"), so no name is hidden.
 */
export function joinedNames(
  goals: readonly Named[],
  tracks: readonly Named[],
): Map<string, { name: string; also: string[] }> {
  const by = new Map<string, string[]>();
  for (const m of [...tracks, ...goals]) {
    const n = m.roadmap_code ? rest(m.name) : '';
    if (m.roadmap_code && n) by.set(m.roadmap_code, [...(by.get(m.roadmap_code) ?? []), n]);
  }
  const size = (n: string) => n.split(' ').length * 1e4 + n.length;
  return new Map(
    [...by].map(([code, names]) => {
      const name = names.reduce((a, b) => (size(b) > size(a) ? b : a));
      const also = [
        ...new Map(
          names
            .filter((n) => n.toLowerCase() !== name.toLowerCase())
            .map((n) => [n.toLowerCase(), `${code} ${n}`]),
        ).values(),
      ];
      return [code, { name, also }];
    }),
  );
}

/**
 * A milestone's words by its roadmap code and the joined milestone's name ("M1 Measured and mapped"). #1894: one with
 * no roadmap code whose own number another milestone holds (a PRD plan's "M1 · Prove it" beside the roadmap's M1 Beta)
 * reads its name alone ("Prove it"), as Priorities and the panel read it.
 */
export function joinedWords(
  m: Named,
  joined: Map<string, { name: string; also: string[] }>,
): string {
  const j = m.roadmap_code ? joined.get(m.roadmap_code) : undefined;
  if (j && m.roadmap_code) return `${m.roadmap_code} ${j.name}`;
  const own = m.roadmap_code ? undefined : CODE.exec(m.name.trim())?.[1].toUpperCase();
  return own && joined.has(own) ? bareName(m.name) : trackWords(m);
}

type Links = {
  goals: readonly Parameters<typeof namedCode>[1][number][];
  tracks: readonly Parameters<typeof namedCode>[2][number][];
  prd?: { id: string; slug: string } | null;
  /** The roadmap code its items' link gives (as Home places them), when they sit in one roadmap milestone. */
  linked?: string | null;
};
type PlanMs = { name: string; code?: string | null; roadmap_code?: string | null };

/**
 * #1894, #1960: the code to show for a PRD plan's milestone (a plan milestone, a slice's, a PRD key date): the roadmap's
 * code of that very milestone (its own, its items' link, else its exact name); else its own number unless another
 * milestone holds it; null: its name alone ("Prove it" beside the roadmap's M1 Beta). Every page reads it here.
 */
export function planCode(m: PlanMs, links: Links): string | null {
  const code =
    m.roadmap_code ??
    links.linked ??
    namedCode(m.name, links.goals, links.tracks, links.prd ?? undefined);
  if (code) return code;
  const own = (m.code || OWN_NUMBER.exec(m.name.trim())?.[1])?.toUpperCase();
  return own && !codeHeld(own, links.goals, links.tracks) ? own : null;
}

/** A PRD plan milestone's long label: its code (planCode) and its name ("M25 Zeta", "Prove it"), joined by `sep`. */
export function planWords(m: PlanMs, links: Links, sep = ' '): string {
  const code = planCode(m, links);
  const name = bareName(m.name);
  return code ? (name ? `${code}${sep}${name}` : code) : name;
}

/** A PRD plan milestone's short flag word: its code (planCode), else its name ("M25", "Prove it"). */
export const planFlag = (m: PlanMs, links: Links): string => planCode(m, links) ?? bareName(m.name);

/** A slice's milestone: its plan milestone ("M1", "Prove it") read with planWords, by its item's link when one. */
export function sliceWords(
  item: Parameters<typeof linkedCodes>[0] & {
    prd?: { id: string; slug: string } | null;
    slices: readonly { milestone: string }[];
  },
  slice: { milestone: string; milestone_name: string },
  links: Omit<Links, 'prd' | 'linked'>,
  sep = ' ',
): string {
  const one = new Set(item.slices.map((x) => x.milestone)).size === 1;
  // #1960: the code its item's link gives only when that milestone is this one by name (its first word: "Epsilon" and
  // "(Epsilon per agent ...)"), never another's number beside it ("M1 Prove it" for the roadmap's M1 Beta).
  const word = (n: string) => bareName(n).replace(/^\(/, '').split(/\s/)[0].toLowerCase();
  const code = one ? oneCode(linkedCodes(item, links.goals, links.tracks)) : null;
  const linked =
    code &&
    [...links.goals, ...links.tracks].some(
      (m) => m.roadmap_code === code && word(m.name) === word(slice.milestone_name),
    )
      ? code
      : null;
  return planWords(
    { name: slice.milestone_name, code: slice.milestone },
    { ...links, prd: item.prd, linked },
    sep,
  );
}

/** The phrase "<code> in <milestone>" a slice's bar reads ("F-01 in Prove it"). */
export const inMilestone = (
  item: Parameters<typeof sliceWords>[0],
  slice: Parameters<typeof sliceWords>[1] & { code: string },
  links: Parameters<typeof sliceWords>[2],
): string => `${slice.code} in ${sliceWords(item, slice, links)}`;
