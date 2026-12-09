import { createElement } from 'react';

import { api, type Schemas } from '@/lib/api/client';
import { codeHeld, linkedCodes, oneCode, prdMilestoneCode } from '@/lib/milestone-link';
import { homeMilestoneCode, restOf, sameWords, unwrap } from '@/lib/simple-home';
import { useQuery } from '@/lib/use-query';

export { bareName } from '@/lib/milestone-link';

type Read = Schemas['SimpleRoadmapOut'];
type By = NonNullable<Parameters<typeof codedMilestone>[2]>;

/** A name that already starts with its code ("M6 · Beta", "F-26: Keys"). */
const CODED = /^[A-Z][A-Z0-9]*-?\d+[a-z]?(\s|·|:|$)/;

/** A milestone name's own code ("M1 · Beta": M1, Beta), as the API's roadmap_codes.split reads it. */
const OWN = /^(M\d{1,2})(?![\w.])\s*[·:\-–—]?\s*(.*)$/i;

/** A name without its own code, for matching ("M1 · Beta" and "Beta" are one name). */
const bare = (name: string): string => OWN.exec(name.trim())?.[2]?.trim() || name.trim();

/**
 * qa-nov17 G8: a milestone's code and name as the roadmap reads it ("M6 Beta"), so one milestone has one name on
 * Priorities, the Goal buckets and the Roadmap: by its id (a goal milestone or a dated one), else by its PRD and the
 * PRD's own code (a PRD's key date "M1 · Beta"), else by its name (the one the item is in first). Its name alone when
 * the roadmap gives it no code, or two codes share the name.
 * #1894: a name that carries a PRD's own number ("M1 · Beta") shows the roadmap's one code in its place ("M6 Beta"),
 * never both, so "M1" never names two milestones.
 */
type Known = {
  id: string;
  name: string;
  code: string | null | undefined;
  own: string | null;
  prd: { id: string; slug: string } | null;
  item_ids: string[];
};

/** Every milestone the roadmap's read names, with its roadmap code and (a PRD's) own code. */
function known(read: Read): Known[] {
  return [
    ...read.milestones.map((m) => ({
      id: m.id,
      name: m.name,
      code: m.roadmap_code,
      own: null,
      prd: null,
      item_ids: m.item_ids,
    })),
    ...(read.goal_milestones ?? [])
      .filter((m) => !m.goal_target)
      .map((m) => ({
        id: m.id,
        name: m.name,
        code: m.roadmap_code ?? m.code,
        own: m.code ? m.code.toUpperCase() : null,
        prd: m.prd ?? null,
        item_ids: m.item_ids,
      })),
  ];
}

/** The milestones a name means: by id, else by its PRD and own code, else by its name. */
function matching(all: Known[], name: string, own: RegExpExecArray | null, by: By): Known[] {
  // A PRD plan's own track milestone the roadmap gives no code ("M3 · Open to all") reads its PRD milestone's, by name.
  const byId = by.id ? all.find((m) => m.id === by.id && (m.code || !own)) : undefined;
  if (byId) return [byId];
  const prd = by.prd;
  if (own && prd) {
    // #1894: the PRD's own number and its name, never the number alone (a PRD's M1 is not its plan's M1 by position).
    const byPrd = all.filter(
      (m) =>
        (m.prd?.id === prd.id || m.prd?.slug === prd.slug) &&
        m.own === own[1].toUpperCase() &&
        bare(m.name) === bare(name),
    );
    if (byPrd.length) return byPrd;
  }
  return all.filter((m) => (own ? bare(m.name) === bare(name) : m.name === name));
}

/**
 * #1894: the roadmap code of the milestone a name with a PRD's own number means, by its real link: the roadmap
 * milestone the row's item is in, as Home's plan strip places it (homeMilestoneCode, one rule for both pages), else
 * (the PRD plan's milestone of that number and name) the one its features are in.
 */
function linkedCode(read: Read, name: string, own: RegExpExecArray, by: By): string | null {
  const item = by.itemId ? read.items.find((i) => i.id === by.itemId) : undefined;
  const home = item ? homeMilestoneCode(read, item.id) : undefined;
  const mine =
    home ??
    (home === undefined
      ? oneCode(linkedCodes(item, read.goal_milestones ?? [], read.milestones))
      : null);
  if (mine) return mine;
  const planned = by.plan?.find((m) => m.code.toUpperCase() === own[1].toUpperCase());
  if (!by.prd || !planned || bare(planned.name) !== bare(own[2] || name)) return null;
  return prdMilestoneCode(read, by.prd, own[1], planned.name);
}

/**
 * #1894: a PRD's own number the roadmap does not give is never shown: the PRD milestone's name ("M2 (60% by Dec)"
 * reads "Scale volume (60% by Dec)", by its roadmap code when it has one), else the words after the number.
 */
function withoutOwnNumber(read: Read, name: string, own: RegExpExecArray, by: By): string {
  const tail = own[2].trim();
  const mine = by.plan?.find((m) => m.code.toUpperCase() === own[1].toUpperCase());
  if (mine && bare(mine.name) !== bare(tail)) {
    const head = codedMilestone(read, `${own[1]} · ${bare(mine.name)}`, { prd: by.prd });
    return tail.startsWith('(') ? `${head} ${tail}` : head;
  }
  return tail || name;
}

/**
 * #1894: a plain name (two milestones may share it) reads the number Home's plan strip places its item in, when a
 * milestone of that number carries the name (Dec 8: or carries it once its own number and one pair of wrapping
 * brackets are removed, "M3 (Mu)", as Home reads it); else null (today's reading by name).
 */
function homeCode(
  read: Read,
  name: string,
  own: RegExpExecArray | null,
  named: Known[],
  itemId: string | null | undefined,
): string | null {
  const home = !own && itemId ? homeMilestoneCode(read, itemId) : null;
  if (!home) return null;
  if (named.some((m) => m.code === home)) return home;
  return known(read).some((m) => m.code === home && sameWords(unwrap(restOf(m.name)), name))
    ? home
    : null;
}

/** #1894: the read not landed: nothing (never a number that will change); failed: the name without its own number. */
const unread = (read: null | undefined, name: string): string =>
  read === undefined ? '' : (OWN.exec(name.trim())?.[2].trim() ?? name);

/**
 * qa-nov17 G8: a milestone's code and name as the roadmap reads it ("M6 Beta"), so one milestone has one name on
 * Priorities, the Goal buckets and the Roadmap: by its id (a goal milestone or a dated one), else by its PRD and the
 * PRD's own code (a PRD's key date "M1 · Beta"), else by its name (the one the item is in first). Its name alone when
 * the roadmap gives it no code, or two codes share the name.
 * #1894: a name that carries a PRD's own number ("M1 · Beta") shows the roadmap's one code in its place ("M6 Beta"),
 * never both, so "M1" never names two milestones. `read` undefined: not landed yet, nothing is drawn (never a number
 * that will change); null: it failed, the name without its own number.
 */
export function codedMilestone(
  read: Read | null | undefined,
  name: string,
  by: {
    id?: string | null;
    itemId?: string | null;
    prd?: { id: string; slug: string } | null;
    /** The PRD's own plan milestones (SimplePlanOut.milestones), whose numbers are the PRD's, not the roadmap's. */
    plan?: readonly { code: string; name: string }[];
  } = {},
): string {
  if (!read) return unread(read, name);
  const own = OWN.exec(name.trim());
  if (!own && CODED.test(name)) return name;
  const linked = own ? linkedCode(read, name, own, by) : null;
  if (linked) return `${linked} ${own![2].trim() || own![1].toUpperCase()}`;
  const named = matching(known(read), name, own, by);
  const home = homeCode(read, name, own, named, by.itemId);
  if (home) return `${home} ${name}`;
  const held = by.itemId ? named.filter((m) => m.item_ids.includes(by.itemId!)) : [];
  const codes = [
    ...new Set((held.length ? held : named).map((m) => m.code).filter((c): c is string => !!c)),
  ];
  if (codes.length === 1)
    return own ? `${codes[0]} ${own[2].trim() || own[1].toUpperCase()}` : `${codes[0]} ${name}`;
  if (!own) return name;
  // The roadmap shows it by the number its own name carries ("M1 · Prove it", no roadmap-wide code): as it is.
  // #1894: never a number the roadmap gives another milestone.
  if (
    named.some((m) => OWN.exec(m.name.trim())?.[1]?.toUpperCase() === own[1].toUpperCase()) &&
    !codeHeld(own[1], read.goal_milestones ?? [], read.milestones)
  )
    return name;
  return withoutOwnNumber(read, name, own, by);
}

/**
 * The page's coder: the roadmap's read (the one the buckets' tasks read, task-edit's useRoadmapItems) gives each
 * milestone its code. ``ready``: the read has landed (or failed), so a milestone is drawn once, with its code (#1882);
 * until then it reads '' (#1894).
 */
export function useCodedMilestone(): ((name: string, by?: By) => string) & { ready: boolean } {
  const q = useQuery('simple-roadmap:{}', async () => {
    const { data } = await api.GET('/v1/simple/roadmap', {});
    if (!data) throw new Error('Could not read the roadmap');
    return data;
  });
  const read = q.data ?? (q.error ? null : undefined);
  return Object.assign((name: string, by?: By) => codedMilestone(read, name, by), {
    ready: !!read || !!q.error,
  });
}

/**
 * #1894: a line's words with its milestone by the roadmap's one code: a milestone's line, or a PRD's key date
 * ("M2 · Scale volume · Dec 25, 2026" reads "M3 Scale volume · Dec 25, 2026"), in the picker and in the rows' heads.
 */
export function codedLine(
  coded: (
    name: string,
    by?: { id?: string | null; prd?: { id: string; slug: string } | null },
  ) => string,
  l: { key: string; kind: string; prd?: { id: string; slug: string } | null },
  words: string,
): string {
  if (l.kind !== 'milestone' && !(l.kind === 'key_date' && l.prd)) return words;
  const at = words.lastIndexOf(' · ');
  if (at < 0) return words;
  const id = l.key.startsWith('milestone:') ? l.key.slice('milestone:'.length) : null;
  const head = coded(words.slice(0, at), { id, prd: l.kind === 'key_date' ? l.prd : null });
  // Not landed yet: its date alone, never a number that will change.
  return head ? `${head}${words.slice(at)}` : words.slice(at + ' · '.length);
}

/**
 * #1894: a plan milestone as a person reads it: the roadmap's one code and its name ("M23 Prove it"), else its name
 * alone, never the PRD's own number.
 */
export function planMilestone(
  coded: (name: string, by?: By) => string,
  plan: {
    prd: { id: string; slug: string };
    milestones: readonly { code: string; name: string }[];
  },
  code: string,
): { code: string | null; name: string } {
  const m = plan.milestones.find((x) => x.code === code);
  const words = coded(`${code} · ${m?.name || code}`, { prd: plan.prd, plan: plan.milestones });
  if (!words) return { code: null, name: '' };
  const own = OWN.exec(words);
  return own
    ? { code: own[1].toUpperCase(), name: own[2] || m?.name || '' }
    : { code: null, name: m?.name || words };
}

/**
 * #1894: the plan milestones a goal's features have work in, as its delete or archive dialog names them: the roadmap's
 * one code and the name, else the name alone. Until the read lands: the milestones' names without numbers, never an
 * empty one.
 */
export function planMilestoneWords(
  coded: ((name: string, by?: By) => string) & { ready: boolean },
  plan: Parameters<typeof planMilestone>[1] | null | undefined,
  codes: readonly string[],
): string[] {
  const label = (code: string) => {
    const m = !plan
      ? { code, name: '' }
      : coded.ready
        ? planMilestone(coded, plan, code)
        : { code: null, name: ownName(plan.milestones.find((x) => x.code === code)?.name ?? '') };
    return [m.code, m.name].filter(Boolean).join(' ');
  };
  return codes.map(label).filter(Boolean);
}

/** #1894: a chip's place while its words are not known: nothing drawn, the empty pill's own size held (no row moves). */
export const ChipSlot = ({ className = '' }: { className?: string }) =>
  createElement('span', {
    'aria-hidden': true,
    className: `invisible inline-flex h-5 items-center whitespace-nowrap ${className}`,
  });

/** #1894: a milestone's name without its own number ("M5 · Kappa" reads "Kappa"), while the roadmap read loads. */
export const ownName = (name: string): string => OWN.exec(name.trim())?.[2].trim() || name;
