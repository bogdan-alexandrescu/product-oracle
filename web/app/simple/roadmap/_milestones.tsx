'use client';
/* build-milestones-on-roadmap (the owner's picks: 'Click the time axis', 'Card, line per goal',
 * 'Edit asks the PRD'): a roadmap's milestones per goal on Simple Roadmap's Timeline, Gantt and
 * Now / Next / Later. Pointing at the time axis shows a hollow diamond and "+ Milestone on <day>";
 * a click opens the card in the chart's top corner (a sheet on a phone), bars tapped while it is
 * open become the items it waits on. A milestone is a diamond on the axis and a line across its own
 * goal's rows; a drag on the diamond moves it, a click opens it to edit or remove; every change has
 * Undo. A PRD's own milestones are hollow and dashed: a change to one asks the PRD's owner. */

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

import { Button, InfoTip } from '@/components/ds';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { addDays, calendarDay } from '@/lib/dates';
import {
  codedName,
  joinedNames,
  joinedWords,
  milestoneName,
  nameBeside,
} from '@/lib/milestone-code';

import {
  closedItem,
  decide as decideChange,
  estimateOnly,
  shortDay,
  type Item,
  type KeyDate,
  type Roadmap,
} from './_lib';
import {
  doneLine,
  isMeasured,
  kindName,
  MK_KINDS,
  MK_STATUS,
  MkIcon,
  MkStatusMark,
  type MkKind,
  type MkStatus,
} from './_mk';
import { msEdge, msFill, msInk } from './_timeline';

export type GoalMilestone = Schemas['SimpleGoalMilestone'];

/** roadmap-milestone-codes (the owner, Nov 9): a milestone's one code across the roadmap (M1, M2 ... by
 * date; the API's roadmap_code), the code every page shows; its own per-goal code outside a roadmap read. */
export const msCode = (m: { code: string; roadmap_code?: string | null }) =>
  m.roadmap_code ?? m.code;
/** The milestone band's height under the date axis (two rows of labels; one on a phone). */
export const msBand = (phone = false): number => (phone ? 30 : 54);
/** The band's height on this chart: none while no milestone is dated. */
export function useMsBand(phone = false): number {
  const ms = useMsCtl();
  return ms && ms.band.length ? msBand(phone) : 0;
}
const BAND_ROW = 24;
/** QA Nov 14 #4: `closed`, a cut or merged item (no milestone flags); `guess`, dates that are only an estimate. */
export type MsRow = {
  id: string;
  title: string;
  lane: string;
  y: number;
  h: number;
  start: string;
  end: string;
  closed?: boolean;
  guess?: boolean;
};
export type MsLane = { key: string; title: string; y0: number; y1: number };

const day = (d: string) => shortDay(d);
/** QA Nov 14 #4: an item that ends after a milestone's day is late, unless it is cut or its dates are only an estimate. */
const endsAfter = (i: Item | undefined, date: string): boolean =>
  !!i && !closedItem(i) && !estimateOnly(i) && i.end.date > date;
const fullDay = (d: string) => calendarDay(d, { month: 'short', day: 'numeric', year: 'numeric' });
const words = (m: { code: string; roadmap_code?: string | null; name: string }) =>
  codedName(msCode(m), m.name);

/** The rules a milestone counts by, offered on the card (its own one kept when it differs). */
const RULES = [
  'Holds 7 days in a row',
  'Holds 14 days in a row',
  'Holds 4 weeks in a row',
  'Holds 7 days in a row on one live team',
  'Holds 14 days in a row on all teams',
];
/** How far (px) past its corner a same-day count may move to keep clear: farther, it reads as another day's. */
const BADGE_NEAR = 24;

/** tb-mk: a milestone's kind and the fields that kind reads (the card's Kind, Status and their fields). */
type KindFields = {
  kind: MkKind;
  status_set: MkStatus | null;
  status_reason: string | null;
  done_when_line: string;
  measure: string | null;
  baseline: number | null;
  target: number | null;
  current: number | null;
  sub_goal_of_id: string | null;
  home_track_id: string | null;
  from_track_id: string | null;
  to_track_id: string | null;
};
const kindFields = (m: GoalMilestone): KindFields => ({
  kind: m.kind ?? 'delivery',
  status_set: m.status_set ?? null,
  // A person's reason for At risk or Missed; never the words Oracle reads out ("Set by ...") for another status.
  status_reason:
    m.status_reason &&
    (m.status_set === 'at_risk' || m.status_set === 'missed') &&
    m.status_reason !== `Set by ${m.status_set_by_name || 'a person'}`
      ? m.status_reason
      : null,
  done_when_line: m.done_when_line ?? '',
  measure: m.measure ?? null,
  baseline: m.baseline ?? null,
  target: m.target ?? null,
  current: m.current ?? null,
  sub_goal_of_id: m.sub_goal_of_id ?? null,
  home_track_id: m.home_track_id ?? null,
  from_track_id: m.from_track_id ?? null,
  to_track_id: m.to_track_id ?? null,
});
const NO_KIND: Omit<KindFields, 'kind'> = {
  status_set: null,
  status_reason: null,
  done_when_line: '',
  measure: null,
  baseline: null,
  target: null,
  current: null,
  sub_goal_of_id: null,
  home_track_id: null,
  from_track_id: null,
  to_track_id: null,
};

/** What a save sends of the kind fields: those the kind shows; a field only another kind shows is
 * cleared, and a reason only goes with a person's At risk or Missed. */
const forKind = (k: KindFields): KindFields => {
  const measured = isMeasured(k.kind);
  const why = k.status_set === 'at_risk' || k.status_set === 'missed';
  return {
    ...k,
    status_reason: why ? k.status_reason : null,
    done_when_line: measured ? '' : k.done_when_line,
    measure: measured ? k.measure : null,
    baseline: measured ? k.baseline : null,
    target: measured ? k.target : null,
    current: measured ? k.current : null,
    sub_goal_of_id: k.kind === 'sub_goal' ? k.sub_goal_of_id : null,
    home_track_id: k.kind === 'handoff' ? null : k.home_track_id,
    from_track_id: k.kind === 'handoff' ? k.from_track_id : null,
    to_track_id: k.kind === 'handoff' ? k.to_track_id : null,
  };
};

/** `only` "name" (home-milestone-rename): the card renames it alone, as a goal's own milestone's does. */
type Draft = {
  id: string | null;
  code: string;
  name: string;
  date: string;
  goal_id: string | null;
  item_ids: string[];
  counts_when: string;
  second: boolean;
  prd: boolean;
  k: KindFields | null;
  only?: 'name';
  /** de-r2: a click on the band opens its name alone, at its day (Enter adds it as a delivery). */
  quick?: boolean;
};
type Toast = { words: string; undo: (() => Promise<unknown>) | null };

export interface MsCtl {
  list: GoalMilestone[];
  /** roadmap-milestone-codes: every dated goal milestone of the roadmap once, by code. */
  band: GoalMilestone[];
  /** Join whenever names match (the owner, Nov 9): each code's longer name and the other names. */
  joined: Map<string, { name: string; also: string[] }>;
  draft: Draft | null;
  hover: string | null;
  moving: { id: string; date: string } | null;
  toast: Toast | null;
  phone: boolean;
  canAdd: boolean;
  goals: { id: string; title: string }[];
  /** tb-mk: the roadmap's tracks, a hand-off's From and To. */
  tracks: { id: string; title: string }[];
  items: Map<string, Item>;
  today: string;
  setHover: (d: string | null) => void;
  setMoving: (m: { id: string; date: string } | null) => void;
  setDraft: (d: Draft | null) => void;
  /** The goal whose rows the pointer was last over. */
  overLane: (goal: string | null) => void;
  /** de-r2: quick, from a click on the band: its name alone at its day (a delivery). */
  begin: (date: string, goal: string | null, quick?: boolean) => void;
  edit: (m: GoalMilestone) => void;
  /** home-milestone-rename: its card for its name alone (Home's plan rows). */
  rename: (m: GoalMilestone) => void;
  /** An item it waits on, opened in the item's own panel (the milestone's card closes). */
  openItem: (itemId: string) => void;
  /** A bar tapped while the card is open: an item it waits on (again: no longer). */
  pick: (itemId: string) => boolean;
  save: (again: boolean) => Promise<void>;
  /** de-r2: the open card's change, saved at once (the card stays open); rolled back with the error if refused. */
  commit: () => Promise<void>;
  /** The open card's milestone, or the one named (de-r2: Delete on its band label). */
  remove: (m?: GoalMilestone) => Promise<void>;
  /** milestone-rights: who may not change it proposes the card's change (or removing it) to the roadmap's decider. */
  propose: (remove: boolean) => Promise<void>;
  move: (m: GoalMilestone, date: string) => Promise<void>;
  /** de-fix: an arrow key's nudge of its day, drawn at once; a burst sends in order and Undo goes back to before it. */
  nudge: (m: GoalMilestone, days: number) => void;
  undo: () => Promise<void>;
  closeToast: () => void;
  /** roadmap-decide: the PRD milestone whose ask is open for its owner's Approve / Decline. */
  asking: string | null;
  setAsking: (id: string | null) => void;
  /** The PRD owner approves or declines a change the roadmap asked of the PRD. */
  decide: (m: GoalMilestone, how: 'accept' | 'decline') => Promise<void>;
}

const Ctx = createContext<MsCtl | null>(null);
export const MsProvider = ({ value, children }: { value: MsCtl; children: ReactNode }) => (
  <Ctx.Provider value={value}>{children}</Ctx.Provider>
);
export const useMsCtl = () => useContext(Ctx);

/** home-milestone-rename: a milestone's rename in place (the card, its name alone), by its id; null where the
 * reader may neither change nor propose it. Home's plan rows and the one-pager's Timeline strip rows. */
export const renameOf = (ms: MsCtl | null) => (id: string) => {
  const m = ms?.list.find((x) => x.id === id);
  return ms && m && (m.can_change || m.can_propose) ? () => ms.rename(m) : null;
};

/** one-pager-milestone-rename: the roadmap milestone a PRD's Timeline strip row draws, by the row's roadmap code
 * (one_pager.roadmap_codes_of): the one of that code holding the row's items, else the PRD's own of that code,
 * else the only one of it. A row with no code is no roadmap milestone (the PRD's written one). Goal milestones
 * only, as Home's rows. */
export function stripMilestone(
  ms: MsCtl | null,
  row: { milestone: boolean; code?: string | null; item_ids?: string[] },
  prdId: string,
): string | undefined {
  if (!ms || !row.milestone || !row.code) return undefined;
  const ids = new Set(row.item_ids ?? []);
  const coded = ms.list.filter((m) => !m.goal_target && msCode(m) === row.code);
  return (
    coded.find((m) => m.item_ids.some((i) => ids.has(i))) ??
    coded.find((m) => m.prd?.id === prdId) ??
    (coded.length === 1 ? coded[0] : undefined)
  )?.id;
}

/** The milestones' state and their changes for one read of the roadmap (`reload` reads it again). */
export function useMilestones({
  data,
  names,
  phone,
  canChange,
  reload,
  openItem,
}: {
  data: Roadmap | undefined;
  /** The roadmap read without its PRD, goal and track filters: a filter never changes a milestone's joined name or its "Also:". */
  names?: Pick<Roadmap, 'goal_milestones' | 'milestones'> | null;
  phone: boolean;
  canChange: boolean;
  reload: () => Promise<unknown>;
  openItem: (itemId: string) => void;
}): MsCtl | null {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; date: string } | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  // de-r2: added and removed ones show at once, before the API answers.
  const [adding, setAdding] = useState<GoalMilestone[]>([]);
  const [gone, setGone] = useState<string[]>([]);
  const [nudged, setNudged] = useState<Record<string, string>>({});
  const nudges = useRef<
    Record<string, { date: string; from: string; chain: Promise<unknown>; n: number }>
  >({});
  const lastLane = useRef<string | null>(null);
  const live = useRef<Draft | null>(null);
  useLayoutEffect(() => {
    live.current = draft;
  }, [draft]);
  if (!data) return null;
  const list = [
    ...(data.goal_milestones ?? [])
      .filter((m) => !gone.includes(m.id))
      .map((m) => (nudged[m.id] ? { ...m, date: nudged[m.id] } : m)),
    ...adding.filter((a) => !(data.goal_milestones ?? []).some((m) => m.id === a.id)),
  ];
  const num = (m: GoalMilestone) => Number(msCode(m).slice(1)) || 0;
  const band = [
    ...new Map(list.filter((m) => m.date).map((m) => [msCode(m), m] as const)).values(),
  ].sort((a, b) => num(a) - num(b));
  const items = new Map(data.items.map((i) => [i.id, i]));
  const goals = [
    ...new Map(
      data.items.flatMap((i) =>
        i.goal ? [[i.goal.id, { id: i.goal.id, title: i.goal.title }] as const] : [],
      ),
    ).values(),
  ];
  const goalTitle = (id: string | null) => goals.find((g) => g.id === id)?.title ?? 'No goal';
  // roadmap-milestone-codes: a new one takes the code after those dated on or before its day (the tracks' too).
  const coded = [
    ...list.map((m) => ({ date: m.date, code: msCode(m) })),
    ...data.milestones.flatMap((m) =>
      m.roadmap_code ? [{ date: m.date, code: m.roadmap_code }] : [],
    ),
  ];
  const nextCode = (date: string, extra = 0) =>
    `M${new Set(coded.filter((m) => m.date && m.date <= date).map((m) => m.code)).size + 1 + extra}`;
  const roadmapOf = (goal: string | null) =>
    data.roadmap?.id ??
    data.items.find((i) => i.goal?.id === goal)?.roadmap.id ??
    data.items[0]?.roadmap.id;
  // A milestone is added only where the reader's change applies (POST answers 403 elsewhere).
  const applies = new Set(
    (data.key_date_roadmaps ?? []).filter((r) => r.applies).map((r) => r.roadmap.id),
  );
  const canAddTo = (goal: string | null) => applies.has(roadmapOf(goal) ?? '');
  const lateOf = (ids: string[], date: string) =>
    ids.filter((id) => endsAfter(items.get(id), date)).length;
  const fresh = (date: string, goal: string | null, second = false): Draft => ({
    id: null,
    code: nextCode(date, second ? 1 : 0),
    name: '',
    date,
    goal_id: goal,
    item_ids: [],
    counts_when: RULES[0],
    second,
    prd: false,
    k: null,
  });
  const done = async (t: Toast) => {
    await reload();
    setToast(t);
  };
  const draftOf = (m: GoalMilestone): Draft => ({
    id: m.id,
    code: msCode(m),
    name: m.name,
    date: m.pending?.date ?? m.date ?? data.today,
    goal_id: m.goal_id ?? null,
    item_ids: m.item_ids,
    counts_when: m.counts_when,
    second: false,
    prd: !!m.prd,
    k: kindFields(m),
  });
  const patch = (id: string, body: Schemas['SimpleGoalMilestonePatch']) =>
    unwrap(
      api.PATCH('/v1/simple/roadmap/milestones/{milestone_id}', {
        params: { path: { milestone_id: id } },
        body,
      }),
    );
  // de-r2: the open card's change, saved at once (the feature panel's one step, no Save).
  const commit = async () => {
    const d = live.current;
    const was = d?.id ? list.find((x) => x.id === d.id) : undefined;
    if (!d || !was || d.prd || !was.can_change) return;
    const name = d.name.trim() || was.name;
    const body: Schemas['SimpleGoalMilestonePatch'] =
      was.goal_target || d.only === 'name'
        ? { name }
        : {
            name,
            date: d.date,
            goal_id: d.goal_id,
            item_ids: d.item_ids,
            counts_when: d.counts_when,
            ...(d.k ? forKind(d.k) : {}),
          };
    const before = draftOf(was);
    const saved: Record<string, unknown> = {
      name: was.name,
      date: before.date,
      goal_id: before.goal_id,
      item_ids: before.item_ids,
      counts_when: before.counts_when,
      ...forKind(kindFields(was)),
    };
    const same = Object.entries(body).every(
      ([key, v]) => JSON.stringify(v ?? null) === JSON.stringify(saved[key] ?? null),
    );
    if (same) return;
    try {
      await patch(was.id, body);
    } catch (e) {
      // Rolled back: the card shows the saved values again, the toast the API's words.
      setDraft((now) => (now?.id === was.id ? { ...before, only: now.only } : now));
      setToast({
        words: e instanceof Error && e.message ? e.message : 'Oracle could not save it',
        undo: null,
      });
      return;
    }
    await done({
      words: `${words({ code: d.code, name })} saved`,
      undo: () =>
        patch(
          was.id,
          was.goal_target || d.only === 'name'
            ? { name: was.name }
            : {
                name: was.name,
                date: was.date,
                goal_id: was.goal_id,
                item_ids: was.item_ids,
                counts_when: was.counts_when,
                ...kindFields(was),
              },
        ),
    });
  };
  return {
    asking,
    setAsking,
    decide: async (m, how) => {
      const id = m.pending?.change_id;
      if (!id) return;
      setAsking(null);
      try {
        await decideChange(id, how);
      } catch {
        setToast({
          words: `Oracle could not ${how === 'accept' ? 'approve' : 'decline'} the change to ${words(m)}`,
          undo: null,
        });
        return;
      }
      await done({
        words:
          how === 'accept'
            ? `Approved: ${words(m)} moves to ${day(m.pending!.date ?? m.date!)} in the PRD`
            : `Declined: ${words(m)} stays on ${day(m.date!)}`,
        undo: null,
      });
    },
    list,
    band,
    joined: joinedNames(names?.goal_milestones ?? list, names?.milestones ?? data.milestones),
    draft,
    hover,
    moving,
    toast,
    phone,
    canAdd: canChange && [null, ...goals.map((g) => g.id)].some(canAddTo),
    goals,
    tracks: (data.tracks ?? []).map((t) => ({ id: t.id, title: t.title })),
    items,
    today: data.today,
    setHover,
    setMoving,
    setDraft: (d) => {
      live.current = d;
      setDraft(d);
    },
    overLane: (g) => {
      lastLane.current = g;
    },
    begin: (date, goal, quick = false) => {
      setToast(null);
      setDraft((d) =>
        d && !d.id
          ? { ...d, date, code: nextCode(date) }
          : quick
            ? {
                ...fresh(date, goal ?? lastLane.current ?? goals[0]?.id ?? null),
                quick: true,
                k: { kind: 'delivery', ...NO_KIND },
              }
            : fresh(date, goal ?? lastLane.current ?? goals[0]?.id ?? null),
      );
    },
    openItem: (itemId) => {
      setDraft(null);
      openItem(itemId);
    },
    edit: (m) => {
      setToast(null);
      setDraft(draftOf(m));
    },
    rename: (m) => {
      setToast(null);
      setDraft({ ...draftOf(m), only: 'name' });
    },
    pick: (itemId) => {
      if (!draft || draft.prd) return false;
      const m = draft.id ? list.find((x) => x.id === draft.id) : null;
      if (m && !m.can_change && !m.can_propose) return false;
      const next = {
        ...draft,
        item_ids: draft.item_ids.includes(itemId)
          ? draft.item_ids.filter((x) => x !== itemId)
          : [...draft.item_ids, itemId],
      };
      live.current = next;
      setDraft(next);
      // de-r2: a tapped bar is saved at once on a saved one the reader changes.
      if (next.id && m?.can_change && !next.prd) void commit();
      return true;
    },
    save: async (again) => {
      if (!draft) return;
      const d = draft;
      if (d.prd) {
        const m = list.find((x) => x.id === d.id)!;
        // milestone-rename: a new name alone goes straight in for the PRD's owner, else it asks them.
        const name = d.name.trim() && d.name.trim() !== m.name ? d.name.trim() : null;
        const moved = d.date !== (m.pending?.date ?? m.date) || d.counts_when !== m.counts_when;
        const got = await patch(
          d.id!,
          name && !moved
            ? { name }
            : {
                ...(name ? { name } : {}),
                date: d.date,
                counts_when: d.counts_when === m.counts_when ? null : d.counts_when,
              },
        );
        setDraft(null);
        if (name && !got.pending)
          await done({
            words: `${words({ ...m, name })} saved`,
            undo: () => patch(m.id, { name: m.name }),
          });
        else
          await done({
            words:
              name && !moved
                ? `Asked ${m.prd_owner ?? "the PRD's owner"} to rename ${words(m)}`
                : `Asked ${m.prd_owner ?? "the PRD's owner"} to move ${words(m)} to ${day(d.date)} in the PRD`,
            undo: name && !moved ? null : () => patch(m.id, { date: m.date }),
          });
        return;
      }
      if (d.id) {
        const was = list.find((x) => x.id === d.id)!;
        // milestone-rename: a goal's own milestone takes a name alone (the goal keeps its title);
        // home-milestone-rename: so does one renamed from Home.
        if (was.goal_target || d.only === 'name') {
          await patch(d.id, { name: d.name.trim() || was.name });
          setDraft(null);
          await done({
            words: `${words({ code: d.code, name: d.name.trim() || was.name })} saved`,
            undo: () => patch(was.id, { name: was.name }),
          });
          return;
        }
        await patch(d.id, {
          name: d.name,
          date: d.date,
          goal_id: d.goal_id,
          item_ids: d.item_ids,
          counts_when: d.counts_when,
          ...(d.k ? forKind(d.k) : {}),
        });
        setDraft(null);
        await done({
          words: `${words({ code: d.code, name: d.name })} saved`,
          undo: () =>
            patch(was.id, {
              name: was.name,
              date: was.date,
              goal_id: was.goal_id,
              item_ids: was.item_ids,
              counts_when: was.counts_when,
              ...kindFields(was),
            }),
        });
        return;
      }
      // de-r2: the new one is drawn at once, before the API answers; a refusal takes it off with the error.
      const temp = `adding-${Date.now()}`;
      const shownName = d.name.trim() || 'New milestone';
      setAdding((a) => [
        ...a,
        {
          id: temp,
          roadmap_id: roadmapOf(d.goal_id) ?? '',
          code: d.code,
          roadmap_code: d.code,
          name: shownName,
          date: d.date,
          goal_id: d.goal_id,
          item_ids: d.item_ids,
          counts_when: d.counts_when,
          progress: 'not_started',
          can_change: false,
          can_propose: false,
          kind: d.k?.kind ?? 'delivery',
          done_when_line: '',
          status: 'on_track',
          sub_goal_ids: [],
        } as unknown as GoalMilestone,
      ]);
      if (d.quick) setDraft(null);
      const drop = () => setAdding((a) => a.filter((x) => x.id !== temp));
      let made: GoalMilestone;
      try {
        made = await unwrap(
          api.POST('/v1/simple/roadmap/milestones', {
            body: {
              roadmap_id: roadmapOf(d.goal_id)!,
              name: d.name.trim() || 'New milestone',
              date: d.date,
              goal_id: d.goal_id,
              item_ids: d.item_ids,
              counts_when: d.counts_when,
              ...(d.k ? forKind(d.k) : { kind: 'delivery' as const, ...NO_KIND }),
            },
          }),
        );
      } catch (e) {
        drop();
        if (d.quick) {
          setToast({
            words: e instanceof Error && e.message ? e.message : 'Oracle could not add it',
            undo: null,
          });
          return;
        }
        throw e;
      }
      drop();
      const late = lateOf(d.item_ids, d.date);
      setDraft(
        again
          ? {
              ...fresh(addDays(d.date, 28), d.goal_id, true),
              k: d.k ? { ...d.k, ...NO_KIND, home_track_id: d.k.home_track_id } : null,
            }
          : null,
      );
      await done({
        // roadmap-milestone-codes: the code its saved day gives it (the card's day may have changed since it opened).
        words: late
          ? `${words({ ...made, roadmap_code: nextCode(d.date) })} added · ${late} ${late === 1 ? 'item it waits on ends' : 'items it waits on end'} after it`
          : `${words({ ...made, roadmap_code: nextCode(d.date) })} added to ${goalTitle(made.goal_id ?? null)}`,
        undo: () =>
          unwrap(
            api.DELETE('/v1/simple/roadmap/milestones/{milestone_id}', {
              params: { path: { milestone_id: made.id } },
            }),
          ),
      });
    },
    commit,
    remove: async (one) => {
      const m = one ?? (draft?.id ? list.find((x) => x.id === draft.id) : undefined);
      if (!m) return;
      // de-r2: off the chart at once; a refusal puts it back with the error.
      setGone((g) => [...g, m.id]);
      setDraft(null);
      try {
        await unwrap(
          api.DELETE('/v1/simple/roadmap/milestones/{milestone_id}', {
            params: { path: { milestone_id: m.id } },
          }),
        );
      } catch (e) {
        setGone((g) => g.filter((x) => x !== m.id));
        setToast({
          words: e instanceof Error && e.message ? e.message : 'Oracle could not remove it',
          undo: null,
        });
        return;
      }
      await done({
        words: `${words(m)} removed`,
        undo: () =>
          unwrap(
            api.POST('/v1/simple/roadmap/milestones/{milestone_id}/restore', {
              params: { path: { milestone_id: m.id } },
            }),
          ),
      });
    },
    propose: async (remove) => {
      const m = draft?.id ? list.find((x) => x.id === draft.id) : null;
      if (!draft || !m) return;
      if (m.goal_target || draft.only === 'name') {
        await unwrap(
          api.POST('/v1/simple/changes', {
            body: {
              op: 'edit_goal_milestone',
              target: { milestone_id: m.id },
              before: { milestone: { name: m.name } },
              after: { milestone: { name: draft.name.trim() || m.name } },
            },
          }),
        );
        setDraft(null);
        await done({
          words: `Proposed a change to ${words(m)} · it waits in Needs a decision`,
          undo: null,
        });
        return;
      }
      const before = {
        name: m.name,
        date: m.date ?? null,
        goal_id: m.goal_id ?? null,
        item_ids: m.item_ids,
        counts_when: m.counts_when,
        ...kindFields(m),
      };
      const after = remove
        ? null
        : {
            name: draft.name.trim() || m.name,
            date: draft.date,
            goal_id: draft.goal_id,
            item_ids: draft.item_ids,
            counts_when: draft.counts_when,
            ...(draft.k ? forKind(draft.k) : {}),
          };
      await unwrap(
        api.POST('/v1/simple/changes', {
          body: {
            op: 'edit_goal_milestone',
            target: { milestone_id: m.id },
            before: { milestone: before },
            after: { milestone: after },
          },
        }),
      );
      setDraft(null);
      await done({
        words: `${remove ? `Proposed removing ${words(m)}` : `Proposed a change to ${words(m)}`} · it waits in Needs a decision`,
        undo: null,
      });
    },
    move: async (m, date) => {
      if (!m.date || date === m.date) return;
      try {
        await patch(m.id, { date });
      } catch (e) {
        setToast({
          words: e instanceof Error ? e.message : 'Oracle could not move it',
          undo: null,
        });
        return;
      }
      if (m.prd)
        await done({
          words: `Asked ${m.prd_owner ?? "the PRD's owner"} to move ${words(m)} to ${day(date)} in the PRD`,
          undo: () => patch(m.id, { date: m.date }),
        });
      else
        await done({
          words: `${words(m)} moved to ${day(date)}`,
          undo: () => patch(m.id, { date: m.date }),
        });
    },
    nudge: (m, days) => {
      const was = nudges.current[m.id];
      const from = was?.from ?? m.date;
      if (!from) return;
      const date = addDays(was?.date ?? from, days);
      const n = (was?.n ?? 0) + 1;
      const chain = (was?.chain ?? Promise.resolve()).then(() => patch(m.id, { date }));
      nudges.current[m.id] = { date, from, chain, n };
      setNudged((s) => ({ ...s, [m.id]: date }));
      const last = () => nudges.current[m.id]?.n === n;
      const clear = () => {
        delete nudges.current[m.id];
        setNudged((s) => {
          const rest = { ...s };
          delete rest[m.id];
          return rest;
        });
      };
      void chain.then(
        async () => {
          if (!last()) return;
          await done({
            words: `${words(m)} moved to ${day(date)}`,
            undo: () => patch(m.id, { date: from }),
          });
          if (last()) clear();
        },
        async (e: unknown) => {
          if (!last()) return;
          clear();
          setToast({
            words: e instanceof Error ? e.message : 'Oracle could not move it',
            undo: null,
          });
          await reload();
        },
      );
    },
    undo: async () => {
      const u = toast?.undo;
      setToast(null);
      if (u) {
        await u();
        setGone([]);
        await reload();
      }
    },
    closeToast: () => setToast(null),
  };
}

/** One milestone's mark: a diamond on the time axis. */
function Diamond({
  x,
  y,
  code,
  size = 12,
  hollow = false,
  dashed = false,
  title,
  testid = 'ms-diamond',
  color,
  kind,
  day: on,
  onPointerDown,
  onClick,
}: {
  x: number;
  y: number;
  code: string;
  size?: number;
  hollow?: boolean;
  dashed?: boolean;
  title: string;
  testid?: string;
  color?: string;
  kind?: MkKind | null;
  day?: string;
  onPointerDown?: (e: ReactPointerEvent) => void;
  onClick?: () => void;
}) {
  const edge = color ?? msEdge(code);
  const hit = onClick || onPointerDown;
  return (
    <span
      data-testid={testid}
      data-kind={kind ?? undefined}
      data-day={on}
      title={title}
      aria-label={hit ? title : undefined}
      role={hit ? 'button' : undefined}
      className={`absolute z-[25] ${hit ? 'cursor-grab touch-none' : ''}`}
      style={{
        left: x - size / 2 - (hit ? 4 : 0),
        top: y - size / 2 - (hit ? 4 : 0),
        width: size + (hit ? 8 : 0),
        height: size + (hit ? 8 : 0),
        padding: hit ? 4 : 0,
        pointerEvents: hit ? undefined : 'none',
      }}
      onPointerDown={onPointerDown}
      onClick={onClick}
    >
      <i
        aria-hidden
        className="block h-full w-full rotate-45 rounded-[2px]"
        style={{
          background: hollow ? 'var(--surface)' : edge,
          border: `1.5px ${dashed ? 'dashed' : 'solid'} ${edge}`,
        }}
      />
    </span>
  );
}

/** A label's width at text-xs semibold, near enough to keep labels apart. */
const textW = (t: string) => Math.ceil(t.length * 7.6) + 24;

function Chip({
  children,
  style,
  className = '',
  mx,
  testid,
  title,
  onClick,
  keepIn,
}: {
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
  mx?: number;
  testid?: string;
  title?: string;
  onClick?: () => void;
  keepIn?: { l0: number };
}) {
  return (
    <span
      data-testid={testid}
      title={title}
      data-ms-label={mx != null ? '' : undefined}
      data-ms-keep-in={keepIn ? '' : undefined}
      data-l0={keepIn?.l0}
      data-mx={mx}
      data-t0={mx != null ? style?.top : undefined}
      onClick={onClick}
      className={`absolute z-[14] overflow-hidden text-ellipsis rounded-full px-2 text-xs leading-5 font-semibold whitespace-nowrap ${onClick ? 'cursor-pointer' : ''} ${className}`}
      style={{ ...style, pointerEvents: onClick ? undefined : 'none' }}
    >
      {children}
    </span>
  );
}

export interface MsLayerProps {
  view: 'timeline' | 'gantt';
  x: (d: string) => number;
  /** Where the rows start (the axis' foot) and the axis' mark line. */
  top: number;
  axisY: number;
  height: number;
  width: number;
  rows: MsRow[];
  lanes: MsLane[];
  phone: boolean;
  /** Left inset of the track (the Timeline's names column). */
  left?: number;
  /** Spans of the axis (layer pixels) the "+ Milestone" hint keeps off: the Timeline's roadmap milestone names. */
  keepOff?: [number, number][];
  /** The axis' part in sight (layer pixels): the Timeline's track between the names column and the chart's right edge. */
  span?: [number, number];
  /** The milestone band's top (layer pixels), under the date axis. */
  bandTop?: number;
}

/** The day under a point of the track: x is monotonic, so a halving search over days finds it. */
function dayAt(x: (d: string) => number, px: number, from: string): string {
  let lo = -1500;
  let hi = 1500;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (x(addDays(from, mid)) < px) lo = mid + 1;
    else hi = mid;
  }
  const a = addDays(from, lo - 1);
  const b = addDays(from, lo);
  return Math.abs(x(a) - px) < Math.abs(x(b) - px) ? a : b;
}

/** The milestone layer drawn over the Timeline or the Gantt. */
export function MsLayer(props: MsLayerProps) {
  const ms = useMsCtl();
  const ref = useRef<HTMLDivElement>(null);
  const [bandTip, setBandTip] = useState<{ id: string; left: number; top: number } | null>(null);
  const [bandMore, setBandMore] = useState<string | null>(null);
  const [dayList, setDayList] = useState<string | null>(null);
  // Escape shuts a "+N" list its hover or focus would still show, until the pointer or focus leaves it.
  const [shut, setShut] = useState(false);
  // The same-day and "+N" lists close on Escape (focus back on their button) and on a click outside them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const at = document.activeElement as HTMLElement | null;
      const pop = at?.closest<HTMLElement>('[data-ms-pop]');
      const hovered = !!ref.current?.querySelector('[data-ms-more]:hover');
      if (!dayList && !bandMore && !pop && !hovered) return;
      setDayList(null);
      setBandMore(null);
      setShut(true);
      (
        pop?.querySelector<HTMLElement>('[data-ms-pop-button]') ??
        (pop
          ? ref.current?.querySelector<HTMLElement>('[data-ms-pop-button][aria-expanded="true"]')
          : null)
      )?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.('[data-ms-pop]')) return;
      setDayList(null);
      setBandMore(null);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [dayList, bandMore]);
  // A label keeps all its words inside the chart's visible part: it sits right of its diamond when it
  // fits there, else left of it, else after the label it meets, on one line (cut short when the row runs
  // out). The names column (the Timeline's sticky one) counts as an edge, and a label whose
  // diamond has scrolled out of sight goes with it.
  useLayoutEffect(() => {
    const layer = ref.current;
    // draw-time (#1870): no labels, nothing to fit; a box's style is read before its width, which
    // lays the whole chart out (500 rows) at every draw.
    if (!layer?.querySelector('[data-ms-label]')) return;
    let sc = layer.parentElement;
    while (
      sc &&
      !(/auto|scroll/.test(getComputedStyle(sc).overflowX) && sc.scrollWidth > sc.clientWidth + 2)
    )
      sc = sc.parentElement;
    if (!sc) return;
    const box = sc;
    const inset = props.view === 'timeline' ? (props.left ?? 0) : 0;
    const fit = () => {
      const b = box.getBoundingClientRect();
      const right = b.right - 6;
      const leftEdge = b.left + inset + 6;
      const lx = layer.getBoundingClientRect().left;
      // roadmap-decide: one line per header row, never stepping down over the item rows' bars and
      // dates: each sits right of its diamond (or left of it near the right edge), and one that would
      // run into the next label is cut short there (its words in its tooltip).
      const labels = [...layer.querySelectorAll<HTMLElement>('[data-ms-label]')].sort(
        (a, b) =>
          (Number(a.dataset.t0) || 0) - (Number(b.dataset.t0) || 0) ||
          Number(a.dataset.mx) - Number(b.dataset.mx),
      );
      const shown = labels.filter((el) => {
        const mx = lx + Number(el.dataset.mx);
        // #1936: a change asked of a PRD stays in sight (at the edge) when its day is out of it.
        const gone = el.dataset.testid !== 'ms-asked' && (mx < leftEdge - 6 || mx > right + 6);
        el.style.visibility = gone ? 'hidden' : '';
        return !gone;
      });
      // Each label's own width, read once for all (one layout for the 500-row chart, not one a label).
      for (const el of shown) {
        el.style.whiteSpace = 'nowrap';
        el.style.width = '';
        el.style.maxWidth = '';
        el.style.top = `${Number(el.dataset.t0) || 0}px`;
      }
      const widths = shown.map((el) => el.scrollWidth + 2);
      let end = -Infinity;
      shown.forEach((el, n) => {
        const t0 = Number(el.dataset.t0) || 0;
        const prev = shown[n - 1];
        if (!prev || (Number(prev.dataset.t0) || 0) !== t0) end = -Infinity;
        const next = shown[n + 1];
        const nextT =
          next && (Number(next.dataset.t0) || 0) === t0
            ? lx + Number(next.dataset.mx) + 6
            : Infinity;
        const w = widths[n];
        const mx = lx + Number(el.dataset.mx);
        // A change asked of a PRD keeps all its words; the labels after it make room.
        const lead = el.dataset.testid === 'ms-asked';
        let l = Math.max(mx + 6, leftEdge, end + 4);
        let cw = w;
        const room = Math.min(lead ? Infinity : nextT - 4, right) - l;
        if (w > room) {
          const roomL = mx - 6 - Math.max(leftEdge, end + 4);
          if ((lead || nextT === Infinity) && w <= roomL) l = mx - 6 - w;
          // A phone's narrow chart: no room right of its diamond, so cut short on its left (still clickable).
          else if (room < 40 && roomL >= 40) {
            cw = Math.min(w, roomL);
            l = mx - 6 - cw;
          } else cw = Math.max(40, Math.min(w, room));
        }
        if (l + cw > right) {
          // No room left in the row: it waits behind the ones before it (its diamond keeps its name).
          if (!lead && l + 40 > right) {
            el.style.visibility = 'hidden';
            return;
          }
          l = Math.max(leftEdge, right - cw);
        }
        el.style.maxWidth = `${cw}px`;
        el.style.width = cw < w ? `${cw}px` : '';
        el.style.left = `${l - lx}px`;
        end = l + cw;
      });
    };
    fit();
    box.addEventListener('scroll', fit);
    return () => box.removeEventListener('scroll', fit);
  });
  // QA Nov 12 #7: a late chip ("Ends after M2 ...") and the Gantt's "+ Milestone" hint stay whole
  // inside the part of the chart in view (the Gantt scrolls sideways): a late chip that is partly in
  // view moves in whole from the edge; the hint takes the free place in view nearest its day,
  // clear of the axis's names (keepOff), else it hides. One wholly out of view stays by its line.
  useLayoutEffect(() => {
    const layer = ref.current;
    const els = layer ? [...layer.querySelectorAll<HTMLElement>('[data-ms-keep-in]')] : [];
    if (!layer || !els.length) return;
    let sc = layer.parentElement;
    while (sc && !/auto|scroll/.test(getComputedStyle(sc).overflowX)) sc = sc.parentElement;
    const box = sc;
    const inset = props.view === 'timeline' ? (props.left ?? 0) : 0;
    const keep = () => {
      const lx = layer.getBoundingClientRect().left;
      const b = box ? box.getBoundingClientRect() : layer.getBoundingClientRect();
      const cl = box ? box.clientLeft : 0;
      const lo = b.left + cl - lx + inset + 4;
      const hi = Math.min(b.left + cl + (box ? box.clientWidth : b.width) - lx, props.width) - 4;
      const widths = els.map((el) => el.offsetWidth);
      els.forEach((el, n) => {
        const at = Number(el.dataset.l0);
        const w = widths[n];
        if (el.dataset.testid === 'ms-add-hint') {
          // qa-nov17 #3/#6: it keeps off the band's chips and counts, the diamonds, the Today pill and
          // the header's names it would sit on, as well as the axis's names (keepOff).
          const hb = el.getBoundingClientRect();
          const chart = layer.closest('[data-testid=simple-chart]') ?? layer;
          const near0 = [
            ...chart.querySelectorAll<Element>(
              '[data-keep-clear], [data-testid=ms-label], [data-testid=ms-prd-label], [data-testid=ms-band-more], [data-testid=ms-same-day], [data-testid=ms-diamond], [data-testid=ms-prd-diamond]',
            ),
          ]
            .filter((o) => o !== el && !el.contains(o))
            .map((o) => o.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.top < hb.bottom + 2 && r.bottom > hb.top - 2)
            .map((r): [number, number] => [r.left - lx, r.right - lx]);
          const spans = [...(props.keepOff ?? []), ...near0];
          const free = (l: number) =>
            l >= lo && l + w <= hi && spans.every(([a, c]) => l >= c + 6 || l + w <= a - 6);
          const near = [
            Math.min(Math.max(at, lo), hi - w),
            ...spans.flatMap(([a, c]) => [c + 8, a - 6 - w]),
          ].filter(free);
          const l = near.length
            ? near.reduce((p, q) => (Math.abs(q - at) < Math.abs(p - at) ? q : p))
            : null;
          el.style.visibility = l == null ? 'hidden' : '';
          el.style.left = `${l ?? at}px`;
          return;
        }
        const seen = at + w > lo && at < hi;
        el.style.left = `${seen ? Math.max(lo, Math.min(at, hi - w)) : at}px`;
      });
    };
    keep();
    box?.addEventListener('scroll', keep);
    return () => box?.removeEventListener('scroll', keep);
  });
  // A same-day count sits on its diamond's top-right corner, else its top-left one, else the
  // nearest place along the axis clear of the other counts, the diamonds and the header's words
  // (the month and week names, the Today pill: data-keep-clear). At 1 year and All 3 years two
  // such days side by side are a few pixels apart, so their counts would draw over each other.
  // It stays within BADGE_NEAR of its diamond (else on its corner) and never under the
  // Timeline's names column: a diamond scrolled under it hides its count too.
  useLayoutEffect(() => {
    const layer = ref.current;
    const badges = layer ? [...layer.querySelectorAll<HTMLElement>('[data-ms-badge]')] : [];
    if (!layer || !badges.length) return;
    const chart = layer.closest('[data-testid=simple-chart]') ?? layer.parentElement ?? layer;
    let sc = layer.parentElement;
    while (sc && !/auto|scroll/.test(getComputedStyle(sc).overflowX)) sc = sc.parentElement;
    type Box = { l: number; t: number; r: number; b: number };
    const meets = (a: Box, o: Box) => a.l < o.r && o.l < a.r && a.t < o.b && o.t < a.b;
    const boxOf = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { l: r.left, t: r.top, r: r.right, b: r.bottom };
    };
    const place = () => {
      const lx = layer.getBoundingClientRect().left;
      // qa-nov17 #3: the header's names (a key date's, a track milestone's, a milestone's end) and
      // the band's chips too, so a count is never drawn on "Board meeting".
      const keep = [
        ...chart.querySelectorAll(
          '[data-keep-clear], [data-testid=key-date-label], [data-testid=track-milestone-label], [data-testid=milestone-end-label], [data-testid=ms-label], [data-testid=ms-prd-label], [data-testid=ms-band-more], [data-testid=ms-diamond], [data-testid=ms-prd-diamond]',
        ),
      ]
        .map(boxOf)
        .filter((o) => o.r > o.l && o.b > o.t);
      const names = chart.querySelector('[data-testid=timeline-names-head]');
      const floor = names ? boxOf(names).r : -Infinity;
      const taken: Box[] = [];
      // Every count back on its corner, then all their boxes read at once (one layout, not one a count).
      const sorted = badges.sort((a, b) => Number(a.dataset.mx) - Number(b.dataset.mx));
      for (const el of sorted) {
        el.style.left = `${Number(el.dataset.mx) + 3}px`;
        el.style.top = `${el.dataset.top}px`;
        el.style.visibility = '';
      }
      const boxes = sorted.map(boxOf);
      for (const [n, el] of sorted.entries()) {
        const at = boxes[n];
        const w = at.r - at.l;
        const mx = lx + Number(el.dataset.mx);
        if (mx + 3 < floor) {
          el.style.visibility = 'hidden';
          continue;
        }
        const h = at.b - at.t;
        const free = (l: number, t = at.t) => {
          const o = { l, r: l + w, t, b: t + h };
          return l >= floor && !keep.some((k) => meets(o, k)) && !taken.some((k) => meets(o, k));
        };
        let l = mx + 3;
        let t = at.t;
        if (!free(l)) {
          const near = [mx - 3 - w];
          for (let d = 1; d <= BADGE_NEAR; d++) near.push(mx + 3 + d, mx - 3 - w - d);
          const found = near.find((c) => free(c));
          // qa-nov17 #3: no room on the header's row (a key date's name fills it on a phone): the
          // count drops onto its diamond's own row (centred on it), just past the diamond.
          const row = at.t + 18;
          const low = found == null ? [mx + 11, mx - 11 - w].find((c) => free(c, row)) : undefined;
          if (found != null) l = found;
          else if (low != null) [l, t] = [low, row];
          // #1903: no clear place near it: next to the count before it, never on it ("2 4").
          else l = Math.max(l, ...taken.filter((k) => k.t < t + h && t < k.b).map((k) => k.r + 2));
        }
        el.style.left = `${l - lx}px`;
        if (t !== at.t) el.style.top = `${Number(el.dataset.top) + t - at.t}px`;
        taken.push({ l, r: l + w, t, b: t + h });
      }
    };
    place();
    // The Timeline's first month name follows its scroll: the counts move off it again.
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    sc?.addEventListener('scroll', later);
    return () => {
      cancelAnimationFrame(frame);
      sc?.removeEventListener('scroll', later);
    };
  });
  if (!ms) return null;
  const { x, axisY, height, rows, lanes, phone, left = 0 } = props;
  const X = (d: string) => left + x(d);
  // tb-mk: the bands are tracks now; a milestone whose goal has no band of its own sits on the first one.
  const laneOf = (g: string | null | undefined) =>
    lanes.find((l) => l.key === (g ?? 'none')) ?? lanes.find((l) => l.key !== 'below') ?? lanes[0];
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const rowOf = (id: string) => rowById.get(id);
  const out: ReactNode[] = [];
  const own = ms.list.filter((m) => !m.prd && m.date);
  const prd = ms.list.filter((m) => m.prd && m.date);
  const shown = own.map((m) => (ms.moving?.id === m.id ? { ...m, date: ms.moving.date } : m));
  // Two on one day share one diamond, with their count on its corner.
  const byDay = new Map<string, number>();
  for (const m of shown) byDay.set(m.date!, (byDay.get(m.date!) ?? 0) + 1);
  const seenDay = new Map<string, number>();

  // Labels in a goal's header row, one line of them (roadmap-decide: never spilling into the item rows
  // below, where they drew over the bars' dates): each starts at its line, or right after the label
  // before it; one near the right edge sits to the left of its line, else is cut short (its full
  // words in its tooltip).
  const ends = new Map<string, number>();
  const labelAt = (band: string, mx: number, y0: number, text: string, cap = phone ? 160 : 320) => {
    let w = Math.min(textW(text), cap);
    const end = ends.get(band) ?? -Infinity;
    let l = Math.max(mx + 6, end + 4);
    if (l + w > props.width - 6) {
      if (mx - 6 - w >= end + 4) l = mx - 6 - w;
      else w = Math.max(48, props.width - 6 - l);
    }
    ends.set(band, l + w);
    return { left: l, top: y0 + 5, maxWidth: w };
  };
  const askWords = (m: GoalMilestone, asked: string, live: boolean) =>
    live
      ? `Moving ${words(m)} to ${day(asked)}`
      : `Asked the PRD: move ${words(m)} to ${day(asked)} · waits for ${m.prd_owner ?? 'its owner'}`;
  type Label = { key: string; date: string; m: GoalMilestone; text: string };
  const labels: Label[] = [
    ...shown.map((m) => ({ key: m.id, date: m.date!, m, text: `${words(m)} · ${day(m.date!)}` })),
    ...prd.map((m) => ({ key: m.id, date: m.date!, m, text: `PRD · ${words(m)}` })),
  ];
  for (const m of prd) {
    const live = ms.moving?.id === m.id ? ms.moving.date : null;
    const asked = live ?? m.pending?.date ?? null;
    if (asked && asked !== m.date)
      labels.push({ key: `ask-${m.id}`, date: asked, m, text: askWords(m, asked, !!live) });
  }
  const at = new Map<string, { left: number; top: number; maxWidth: number }>();
  for (const { key, date, m, text } of labels.sort((a, b) => a.date.localeCompare(b.date))) {
    const lane = laneOf(m.goal_id);
    at.set(key, labelAt(lane?.key ?? '', X(date), lane?.y0 ?? axisY + 6, text));
  }
  // A drag on a diamond moves it; a click (no move) opens it.
  const grab = (m: GoalMilestone) => (e: ReactPointerEvent) => {
    // One that is not the reader's to move (a goal's own target date) still opens on a click, to read.
    if (!m.can_change || m.goal_target) {
      e.stopPropagation();
      const up = () => {
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        ms.edit(m);
      };
      // A cancelled press (a scroll took it) opens nothing and leaves no listener behind.
      const cancel = () => {
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
      };
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const layer = e.currentTarget.closest<HTMLElement>('[data-testid=ms-layer]')!;
    const drag = { x0: e.clientX, moved: false };
    const from = m.pending?.date ?? m.date!;
    const onMove = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - drag.x0) > 3) drag.moved = true;
      if (!drag.moved) return;
      const px = ev.clientX - layer.getBoundingClientRect().left - left;
      ms.setMoving({ id: m.id, date: dayAt(x, px, from) });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (!drag.moved) {
        ms.setMoving(null);
        ms.edit(m);
        return;
      }
      const px = ev.clientX - layer.getBoundingClientRect().left - left;
      const to = dayAt(x, px, from);
      void ms.move(m, to).finally(() => ms.setMoving(null));
    };
    const onCancel = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      ms.setMoving(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };
  // The joined milestone's longer name, as the band and its "+N" list give it.
  const joinedWordsOf = (m: GoalMilestone) =>
    ms.joined.get(msCode(m)) ? `${msCode(m)} ${ms.joined.get(msCode(m))!.name}` : words(m);
  for (const m of shown) {
    const date = m.date!;
    const mx = X(date);
    const n = seenDay.get(date) ?? 0;
    seenDay.set(date, n + 1);
    const many = byDay.get(date) ?? 1;
    // qa-nov17 #7: one scrolled left of the Timeline's track (under its names column) draws no
    // diamond, count or line over the names; its bars' ties still show.
    const off = !!props.span && mx < props.span[0] - 1;
    if (n === 0 && !off) {
      // Their count, a small badge on the diamond's top-right corner: it sits wholly above the
      // diamonds' own boxes, so it never covers the next one at any zoom (its names in its tooltip),
      // and above the Today pill's top too (QA Nov 12 #8: touching it, it found no place off a month's name).
      if (many > 1)
        out.push(
          <button
            type="button"
            key={`c-${m.id}`}
            data-testid="ms-same-day"
            data-ms-badge
            data-mx={mx}
            data-top={axisY - 24}
            aria-expanded={dayList === date}
            data-ms-pop
            data-ms-pop-button
            title={`${many} milestones on ${day(date)}: ${shown
              .filter((o) => o.date === date)
              .map(joinedWordsOf)
              .join(', ')}`}
            onClick={() => setDayList((d) => (d === date ? null : date))}
            // A 12 px count, its tap area 24 px on a phone (an invisible pad round it).
            className="absolute z-[25] h-3 min-w-3 cursor-pointer before:absolute before:inset-0 before:content-[''] max-[600px]:before:-inset-1.5 rounded-full bg-text px-1 text-center text-xs leading-3 font-bold text-surface focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            style={{ left: mx + 3, top: axisY - 24 }}
          >
            {many}
            <span className="sr-only"> on {day(date)}</span>
          </button>,
        );
      // A click on the count lists the day's milestones, each opening its card.
      if (many > 1 && dayList === date)
        out.push(
          <ul
            key={`cl-${m.id}`}
            data-testid="ms-same-day-list"
            data-ms-pop
            aria-label={`Milestones on ${day(date)}`}
            className="absolute z-40 min-w-48 rounded-lg border border-line bg-surface py-1 shadow-lg"
            style={{ left: mx + 3, top: axisY - 8 }}
          >
            {shown
              .filter((o) => o.date === date)
              .map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    data-testid="ms-same-day-entry"
                    onClick={() => {
                      setDayList(null);
                      ms.edit(o);
                    }}
                    className="block w-full px-3 py-1 text-left text-xs whitespace-nowrap text-text hover:bg-surface2 focus-visible:bg-surface2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  >
                    {joinedWordsOf(o)}
                  </button>
                </li>
              ))}
          </ul>,
        );
      out.push(
        <Diamond
          key={`d-${m.id}`}
          x={mx}
          y={axisY}
          code={msCode(m)}
          title={`${words(m)}, ${fullDay(date)}`}
          kind={m.kind ?? 'delivery'}
          day={date}
          onPointerDown={grab(m)}
        />,
      );
    }
    // A line through every group, its words in the band under the date axis.
    if (!off)
      out.push(
        <div
          key={`v-${m.id}`}
          data-testid="ms-line"
          data-day={date}
          aria-hidden
          className="pointer-events-none absolute z-[12]"
          style={{
            left: mx - 0.75,
            top: axisY + 6,
            height: height - axisY - 6,
            borderLeft: `1.5px solid ${msEdge(msCode(m))}`,
          }}
        />,
      );
    // Each item it waits on tied to it by a dotted line; one that ends after it is late (red).
    for (const id of m.item_ids) {
      const r = rowOf(id);
      // QA Nov 14 #4: a cut item's old dates and milestone flags no longer apply; an item with
      // no dates yet is never late from its estimate (its tie is grey).
      if (!r || r.closed) continue;
      const ex = X(r.end);
      const cy = r.y + r.h / 2;
      const late = r.end > date && !r.guess;
      const tie = r.guess ? 'var(--text2)' : msEdge(msCode(m));
      if (!late && ex < mx)
        out.push(
          <div
            key={`g-${m.id}-${id}`}
            aria-hidden
            className="pointer-events-none absolute z-[12]"
            style={{
              left: ex + 2,
              top: cy - 1,
              width: mx - ex - 2,
              borderTop: `2px dotted ${tie}`,
            }}
          />,
        );
      out.push(
        <i
          key={`gd-${m.id}-${id}`}
          aria-hidden
          data-testid={r.guess ? 'ms-tie-guess' : undefined}
          className="pointer-events-none absolute z-[13] h-2 w-2 rounded-full"
          style={{
            left: (late ? mx : Math.min(ex, mx)) - 4,
            top: cy - 4,
            background: late ? 'var(--crit)' : tie,
          }}
        />,
      );
      if (late) {
        const t = `Ends after ${words(m)}`;
        const w = Math.min(textW(t), phone ? 220 : 360);
        // QA Nov 12 #7: never past the chart's right edge (Math.min), and kept inside the part in view
        // as the chart scrolls (data-ms-keep-in, the layout effect above).
        const l0 = Math.max(left + 4, Math.min(mx - 10 - w, props.width - w - 4));
        out.push(
          <Chip
            key={`late-${m.id}-${id}`}
            testid="ms-late"
            keepIn={{ l0 }}
            className="border border-crit bg-crit-bg text-crit"
            style={{ left: l0, top: cy - 10, maxWidth: w }}
          >
            {t}
          </Chip>,
        );
      }
    }
  }

  // A PRD's own milestones, drawn like the others (its tip names its PRD); a change asks its owner (dashed amber till then).
  for (const m of prd) {
    const date = m.date!;
    const mx = X(date);
    const lane = laneOf(m.goal_id);
    const live = ms.moving?.id === m.id ? ms.moving.date : null;
    const asked = live ?? m.pending?.date ?? null;
    const to = asked && asked !== date ? X(asked) : null;
    out.push(
      <div
        key={`pv-${m.id}`}
        data-testid="ms-line"
        data-day={date}
        aria-hidden
        className="pointer-events-none absolute z-[12]"
        style={{
          left: mx - 0.75,
          top: axisY + 6,
          height: height - axisY - 6,
          borderLeft: `1.5px solid ${msEdge(msCode(m))}`,
          opacity: to != null ? 0.4 : 1,
        }}
      />,
    );
    out.push(
      <Diamond
        key={`p-${m.id}`}
        x={mx}
        y={axisY}
        code={msCode(m)}
        title={`${words(m)} (from the PRD ${m.prd!.title})`}
        testid="ms-prd-diamond"
        kind={m.kind ?? 'delivery'}
        day={date}
        onPointerDown={grab(m)}
      />,
    );
    // The asked day's chip sits in the first band; its dashed line runs through every band.
    const y0 = lane?.y0 ?? axisY + 6;
    if (to != null) {
      out.push(
        <Diamond
          key={`pp-${m.id}`}
          x={to}
          y={axisY}
          code={msCode(m)}
          hollow
          dashed
          color="var(--warn)"
          title={`Asked: ${fullDay(asked!)}`}
          testid="ms-proposed"
        />,
      );
      out.push(
        <div
          key={`ppv-${m.id}`}
          aria-hidden
          className="pointer-events-none absolute z-[12]"
          data-testid="ms-asked-line"
          style={{
            left: to - 0.75,
            top: axisY + 6,
            height: height - axisY - 6,
            borderLeft: '1.5px dashed var(--warn)',
          }}
        />,
      );
      // roadmap-decide: the PRD's owner gets the ask as an action: the chip opens Approve / Decline in place.
      const mine = !live && !!m.pending?.can_decide;
      out.push(
        <Chip
          key={`ppc-${m.id}`}
          testid="ms-asked"
          mx={to}
          title={askWords(m, asked!, !!live)}
          className="border border-warn bg-warn-bg text-warn"
          onClick={mine ? () => ms.setAsking(ms.asking === m.id ? null : m.id) : undefined}
          style={{ left: to + 6, top: y0 + 5, ...at.get(`ask-${m.id}`) }}
        >
          {askWords(m, asked!, !!live)}
        </Chip>,
      );
      if (mine && ms.asking === m.id)
        out.push(
          <span
            key={`ppd-${m.id}`}
            role="group"
            aria-label={`Decide the change to ${words(m)}`}
            data-testid="ms-asked-decide"
            className="absolute z-[17] flex gap-1.5 rounded-lg border border-line bg-surface p-1.5 shadow-tip"
            style={{ left: at.get(`ask-${m.id}`)?.left ?? to + 6, top: y0 + 30 }}
          >
            <Button
              variant="solid"
              className="!h-7 !px-2 !text-xs"
              onClick={() => void ms.decide(m, 'accept')}
            >
              Approve
            </Button>
            <Button className="!h-7 !px-2 !text-xs" onClick={() => void ms.decide(m, 'decline')}>
              Decline
            </Button>
          </span>,
        );
    }
  }

  // Moving one of the roadmap's own: a tip says what changes as it goes.
  const mv = ms.moving && own.find((m) => m.id === ms.moving!.id);
  if (mv && ms.moving!.date !== mv.date) {
    const late = mv.item_ids.filter((id) => {
      const r = rowOf(id);
      return !!r && !r.closed && !r.guess && r.end > ms.moving!.date;
    }).length;
    out.push(
      <span
        key="mv"
        data-testid="ms-move-tip"
        className="absolute z-[16] rounded bg-tip px-2 py-0.5 text-xs whitespace-nowrap text-tip-text"
        style={{ left: X(ms.moving!.date) + 16, top: axisY + 8 }}
      >
        {words(mv)} {day(mv.date!)} → {day(ms.moving!.date)}
        {late
          ? ` · ${late} ${late === 1 ? 'item still ends' : 'items still end'} after it`
          : ' · nothing it waits on ends after it'}
      </span>,
    );
  }

  // Adding: the time axis takes a click; pointing at it shows where the milestone lands.
  const d = ms.draft;
  if (ms.canAdd) {
    // The hint steps right past any name it would cover.
    let hintL: number | null = X(addDays(ms.today, 97));
    for (const [a, b] of [...(props.keepOff ?? [])].sort((p, q) => p[0] - q[0]))
      if (hintL < b + 6 && hintL + 92 > a - 6) hintL = b + 8;
    // On the Timeline it stays in sight, right of the names column: the free place nearest its
    // day, past a name or before it; with none, no hint.
    if (props.span) {
      const [lo, hi] = props.span;
      const want = X(addDays(ms.today, 97));
      const spans = props.keepOff ?? [];
      const free = (l: number) =>
        l >= lo + 6 && l + 92 <= hi - 6 && spans.every(([a, b]) => l >= b + 6 || l + 92 <= a - 6);
      const near = [
        Math.min(Math.max(want, lo + 6), hi - 98),
        ...spans.flatMap(([a, b]) => [b + 8, a - 100]),
      ].filter(free);
      hintL = near.length
        ? near.reduce((p, q) => (Math.abs(q - want) < Math.abs(p - want) ? q : p))
        : null;
    }
    if (hintL != null && !ms.hover && !d && !phone)
      out.push(
        <Chip
          key="hint"
          testid="ms-add-hint"
          keepIn={props.span ? undefined : { l0: hintL }}
          className="z-[26] border border-dashed border-line-strong bg-surface text-text2"
          style={{ left: hintL, top: axisY - 10 }}
        >
          + Milestone
        </Chip>,
      );
    out.push(
      <div
        key="axis"
        data-testid="ms-axis"
        aria-label="Add a milestone on the time axis"
        className="absolute z-[24] cursor-crosshair"
        style={{ left, top: axisY - 14, width: props.width - left, height: 26 }}
        onPointerMove={(e) => {
          if (e.pointerType === 'touch') return;
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          ms.setHover(dayAt(x, px, ms.today));
        }}
        onPointerLeave={() => ms.setHover(null)}
        // The chart under it pans on a press: the axis takes its own press (a click or a tap) first.
        onPointerDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          ms.setHover(null);
          ms.begin(dayAt(x, px, ms.today), null, true);
        }}
      />,
    );
    // No "+ Milestone" hint while a milestone is dragged along the axis (ms3-a-mid).
    if (ms.hover && !ms.moving && !(d && !d.id)) {
      const hx = X(ms.hover);
      out.push(
        <Diamond
          key="ghost"
          x={hx}
          y={axisY}
          code="M1"
          hollow
          dashed
          color="var(--accent-ink)"
          title="New milestone here"
          testid="ms-ghost"
        />,
      );
      out.push(
        <div
          key="ghost-l"
          aria-hidden
          className="pointer-events-none absolute z-[12]"
          style={{
            left: hx - 0.5,
            top: axisY + 6,
            height: height - axisY - 6,
            borderLeft: '1px dashed var(--accent-ink)',
          }}
        />,
      );
      out.push(
        <Chip
          key="ghost-c"
          testid="ms-ghost-words"
          className="pointer-events-none z-[26] bg-accent-ink text-on-accent"
          style={{ left: hx + 10, top: axisY - 10 }}
        >
          + Milestone on {fullDay(ms.hover)}
        </Chip>,
      );
    }
  }
  // The day chosen (a dashed diamond and line in its goal); the bars it waits on are outlined.
  if (d && !d.prd) {
    const nx = X(d.date);
    if (!d.id)
      out.push(
        <Diamond
          key="new"
          x={nx}
          y={axisY}
          code={d.code}
          hollow
          dashed
          title="New milestone"
          testid="ms-new"
        />,
      );
    if (!d.id && d.quick && !ms.phone)
      out.push(
        <div key="quick" className="absolute z-[40]" style={{ left: nx - 20, top: axisY + 14 }}>
          <QuickAdd />
        </div>,
      );
    // Its dashed line runs through every band, as a saved one's does.
    if (!d.id)
      out.push(
        <div
          key="new-l"
          data-testid="ms-new-line"
          aria-hidden
          className="pointer-events-none absolute z-[12]"
          style={{
            left: nx - 0.5,
            top: axisY + 6,
            height: height - axisY - 6,
            borderLeft: '1.5px dashed var(--accent-ink)',
          }}
        />,
      );
    for (const id of d.item_ids) {
      const r = rowOf(id);
      if (r)
        out.push(
          <div
            key={`pk-${id}`}
            data-testid="ms-picked"
            aria-hidden
            className="pointer-events-none absolute z-[11]"
            style={{
              left: X(r.start) - 3,
              top: r.y + 3,
              width: Math.max(30, X(r.end) - X(r.start) + 6),
              height: r.h - 6,
              outline: '2px solid var(--accent)',
              borderRadius: 8,
            }}
          />,
        );
    }
  }

  // Every label in one band under the date axis; close ones stack (two rows), then fold into a count.
  const band = ms.band.length ? msBand(phone) : 0;
  if (band && props.bandTop != null) {
    const rows = phone ? 1 : 2;
    const goalOf = (m: GoalMilestone) => lanes.find((l) => l.key === (m.goal_id ?? 'none'));
    // Each milestone once, by its code (two records of one milestone share it).
    const list = ms.band;
    type Placed = { m: GoalMilestone; left: number; w: number; row: number; more: GoalMilestone[] };
    const placed: Placed[] = [];
    const last: (Placed | null)[] = Array(rows).fill(null);
    const MIN = 62;
    for (const m of list) {
      const mx = X(m.date!);
      // tb-mk: room for the kind's icon before the words and the status mark after them.
      const w = Math.min(
        textW(
          ms.joined.get(msCode(m)) ? `${msCode(m)} ${ms.joined.get(msCode(m))!.name}` : words(m),
        ) + 30,
        phone ? 150 : 230,
      );
      let l = mx + 6;
      if (l + MIN > props.width - 4) l = mx - 6 - Math.min(w, MIN + 40);
      // tb-mk: an empty row first, else the row whose last label began farthest left: it keeps the
      // most of its words (at 6 months close labels cut each other to "M…" when all took row one).
      const fits = (p: Placed | null) => !p || p.left + MIN + (p.more.length ? 30 : 0) <= l - 4;
      const row = last.reduce(
        (b, p, n) => (!fits(p) ? b : b < 0 || (last[b] && (!p || p.left < last[b]!.left)) ? n : b),
        -1,
      );
      if (row < 0) {
        const host = last.reduce(
          (a, b) => (b && (!a || b.left > a.left) ? b : a),
          null as Placed | null,
        )!;
        host.more.push(m);
        continue;
      }
      const prev = last[row];
      if (prev) prev.w = Math.min(prev.w, l - 4 - prev.left - (prev.more.length ? 30 : 0));
      const p = { m, left: l, w, row, more: [] };
      placed.push(p);
      last[row] = p;
    }
    // QA Nov 12 #8: a label is drawn at least 40 px wide, its "+N" bubble (~30 px) after it. One that
    // has no such room before the next label or the chart's edge (a phone's narrow chart, All 3 years)
    // drops into the "+N" bubble of the label before it in its row, as the Timeline's axis does, so no
    // two labels or bubbles overlap and none runs off the chart.
    const CHIP = 33;
    const LABEL_MIN = 40;
    for (let row = 0; row < rows; row++) {
      const line = placed.filter((p) => p.row === row);
      for (let n = line.length - 1; n >= 0; n--) {
        const p = line[n];
        const edge = n + 1 < line.length ? line[n + 1].left - 4 : props.width - 4;
        const chip = p.more.length ? CHIP : 0;
        const room = edge - p.left - chip;
        if (room >= LABEL_MIN) {
          p.w = Math.min(p.w, room);
          continue;
        }
        // Moved left to make the room, when the label before it in its row leaves that much.
        const prev = n > 0 ? line[n - 1] : null;
        const want = edge - chip - LABEL_MIN;
        if (!prev || want >= prev.left + LABEL_MIN + (prev.more.length ? CHIP : 0) + 4) {
          p.left = Math.max(left, want);
          p.w = LABEL_MIN;
          continue;
        }
        // Else into the bubble of the one before, which is then fitted (with its bubble) in turn.
        prev.more.push(p.m, ...p.more);
        placed.splice(placed.indexOf(p), 1);
        line.splice(n, 1);
      }
    }
    // #1903: a label across the names column's edge starts at the track's edge (its end stays put).
    const edge0 = props.span ? props.span[0] + 4 : -Infinity;
    for (const p of placed)
      if (p.left < edge0 && p.left + p.w - edge0 >= LABEL_MIN)
        [p.w, p.left] = [p.left + p.w - edge0, edge0];
    out.push(
      <div
        key="band"
        data-testid="ms-band"
        aria-hidden
        className="pointer-events-none absolute z-[11] border-b border-line bg-surface2/60"
        style={{ left, top: props.bandTop, width: props.width - left, height: band }}
      />,
    );
    // The joined milestone's longer name (the owner's "Join whenever names match").
    const bandWords = joinedWordsOf;
    const tipFor = (m: GoalMilestone) => {
      // A goal's own target date builds toward that goal, features on the page or not.
      const g =
        ms.goals.find((o) => o.id === m.goal_id)?.title ??
        goalOf(m)?.title ??
        (m.goal_target ? milestoneName(m.name) : null) ??
        'No goal';
      return {
        head: `${bandWords(m)} · ${fullDay(m.date!)}`,
        also: ms.joined.get(msCode(m))?.also ?? [],
        goal: `Builds toward ${g}`,
        prd: m.prd ? `From the PRD ${m.prd.title}` : null,
      };
    };
    for (const p of placed) {
      const m = p.m;
      const top = props.bandTop + (phone ? 5 : 4 + p.row * BAND_ROW);
      const show = () => setBandTip({ id: m.id, left: p.left, top: top + 24 });
      // A PRD's milestone asked to move (or being dragged) fades where it is, as its diamond does.
      const asked = m.prd
        ? ((ms.moving?.id === m.id ? ms.moving.date : null) ?? m.pending?.date ?? null)
        : null;
      out.push(
        <span
          key={`rb-${m.id}`}
          data-testid={m.prd ? 'ms-prd-label' : 'ms-label'}
          data-day={m.date}
          data-prd={m.prd ? '' : undefined}
          role="button"
          tabIndex={0}
          aria-label={`${tipFor(m).head}. ${tipFor(m).goal}`}
          onPointerEnter={show}
          onFocus={show}
          onPointerLeave={() => setBandTip(null)}
          onBlur={() => setBandTip(null)}
          onClick={() => ms.edit(m)}
          // de-r2: on its focused label, Delete removes it (Undo in the note) and arrows nudge its day (Shift: a week).
          onKeyDown={(e) => {
            if (!m.can_change || m.prd || m.goal_target || !m.date) return;
            if (e.key === 'Delete' || e.key === 'Backspace') {
              e.preventDefault();
              void ms.remove(m);
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              ms.nudge(m, (e.shiftKey ? 7 : 1) * (e.key === 'ArrowLeft' ? -1 : 1));
            }
          }}
          className="absolute z-[14] flex cursor-pointer items-center gap-1 overflow-hidden rounded-full px-1.5 text-xs leading-5 font-semibold whitespace-nowrap"
          style={{
            left: p.left,
            top,
            maxWidth: Math.max(p.w, 40),
            background: msFill(msCode(m)),
            color: msInk(msCode(m)),
            border: `1px solid ${msEdge(msCode(m))}`,
            opacity: asked && asked !== m.date ? 0.5 : 1,
          }}
        >
          <MkIcon kind={m.kind} size={11} color={msEdge(msCode(m))} />
          <span className="min-w-0 overflow-hidden text-ellipsis">{bandWords(m)}</span>
          <span data-testid="ms-status" data-status={m.status} className="flex-none">
            <MkStatusMark status={m.status ?? 'on_track'} size={11} />
          </span>
        </span>,
      );
      // The milestones folded into "+N": its list on hover, focus or a click, each opening its card.
      if (p.more.length)
        out.push(
          <div
            key={`rbm-${m.id}`}
            data-ms-pop
            data-ms-more
            onPointerLeave={() => setShut(false)}
            onBlur={(e) =>
              !e.currentTarget.contains(e.relatedTarget as Node | null) && setShut(false)
            }
            className="group absolute z-[15]"
            style={{ left: p.left + Math.max(p.w, 40) + 3, top }}
          >
            <button
              type="button"
              data-testid="ms-band-more"
              data-ms-pop-button
              data-days={p.more.map((o) => o.date).join(',')}
              aria-label={`${p.more.length} more ${p.more.length === 1 ? 'milestone' : 'milestones'}: ${p.more.map((o) => `${bandWords(o)} · ${fullDay(o.date!)}`).join(', ')}`}
              aria-expanded={bandMore === m.id}
              onClick={() => {
                setShut(false);
                setBandMore((o) => (o === m.id ? null : m.id));
              }}
              className="block h-5 cursor-pointer rounded-full border border-line-strong bg-surface px-1.5 text-xs leading-[18px] font-semibold text-text hover:bg-surface2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              +{p.more.length}
            </button>
            <div
              className={`absolute top-full left-0 z-40 pt-1 ${bandMore === m.id ? 'block' : shut ? 'hidden' : 'hidden group-focus-within:block group-hover:block'}`}
            >
              <ul
                data-testid="ms-band-list"
                aria-label="More milestones here"
                className="min-w-48 rounded-lg border border-line bg-surface py-1 shadow-lg"
              >
                {p.more.map((o) => (
                  <li key={o.id}>
                    <button
                      type="button"
                      data-testid="ms-band-entry"
                      data-prd={o.prd ? '' : undefined}
                      onClick={() => {
                        setBandMore(null);
                        ms.edit(o);
                      }}
                      className="block w-full px-3 py-1 text-left text-xs whitespace-nowrap text-text hover:bg-surface2 focus-visible:bg-surface2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                    >
                      {bandWords(o)} · {day(o.date!)}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>,
        );
    }
    const tm = bandTip && list.find((m) => m.id === bandTip.id);
    if (bandTip && tm) {
      const t = tipFor(tm);
      out.push(
        <span
          key="band-tip"
          data-testid="ms-band-tip"
          role="tooltip"
          className="pointer-events-none absolute z-40 flex max-w-80 flex-col rounded bg-tip px-2 py-1 text-xs text-tip-text"
          style={{ left: Math.min(bandTip.left, props.width - 300), top: bandTip.top }}
        >
          <b>{t.head}</b>
          {t.also.length > 0 && <span data-testid="ms-band-also">Also: {t.also.join(', ')}</span>}
          <span data-testid="ms-tip-kind">
            {kindName(tm.kind)}
            {tm.kind === 'handoff' && tm.from_track_name && tm.to_track_name
              ? ` · ${tm.from_track_name} → ${tm.to_track_name}`
              : ''}{' '}
            · {MK_STATUS[tm.status ?? 'on_track']}
          </span>
          {tm.status_reason && <span data-testid="ms-tip-reason">{tm.status_reason}</span>}
          {doneLine(tm) && <span data-testid="ms-tip-done">{doneLine(tm)}</span>}
          {t.prd && <span>{t.prd}</span>}
          <span>{t.goal}</span>
          <span>
            Served by {tm.item_ids.length} {tm.item_ids.length === 1 ? 'item' : 'items'}
          </span>
        </span>,
      );
    }
  }

  return (
    <div
      ref={ref}
      data-testid="ms-layer"
      className="pointer-events-none absolute inset-0 [&>*:not(.pointer-events-none)]:pointer-events-auto"
      onPointerMoveCapture={(e) => {
        const y = e.clientY - (ref.current?.getBoundingClientRect().top ?? 0);
        const lane = lanes.find((l) => y >= l.y0 && y < l.y1);
        if (lane) ms.overLane(lane.key === 'none' ? null : lane.key);
      }}
    >
      {out}
    </div>
  );
}

function Field({
  label,
  children,
  testid,
  tip,
}: {
  label: string;
  children: ReactNode;
  testid?: string;
  tip?: ReactNode;
}) {
  const box = (
    <span className="relative flex min-h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 text-sm font-normal text-text">
      {children}
    </span>
  );
  // A field with an (i): the (i) beside its name, outside the <label> (a button in a label would take its click).
  if (tip)
    return (
      <div
        className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-text2"
        data-testid={testid}
      >
        <span className="flex h-4 items-center gap-1">
          <span>{label}</span>
          {tip}
        </span>
        <label className="flex min-w-0 flex-col">{box}</label>
      </div>
    );
  return (
    <label className="flex flex-col gap-1 text-xs font-semibold text-text2" data-testid={testid}>
      {label}
      {box}
    </label>
  );
}

const bare = 'min-w-0 flex-1 appearance-none bg-transparent text-sm text-text outline-none';

/** The date field: the day in words, a date picker under it. */
function DateField({ value, onChange }: { value: string; onChange: (d: string) => void }) {
  return (
    <Field label="Date" testid="ms-date">
      <span>{fullDay(value)}</span>
      <input
        aria-label="Date"
        type="date"
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
    </Field>
  );
}

function RuleField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const rules = value && !RULES.includes(value) ? [value, ...RULES] : RULES;
  return (
    <Field label="It counts when">
      <select
        aria-label="It counts when"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={bare}
      >
        {rules.map((r) => (
          <option key={r}>{r}</option>
        ))}
      </select>
    </Field>
  );
}

/** milestone-rights: the reasons, as tooltips (the card adds no sentences). */
/** milestone-rename: a milestone's name with its roadmap-wide code fixed before it (read only for a viewer). */
function NameField({
  code,
  value,
  reads,
  onChange,
  tip,
}: {
  code: string;
  value: string;
  reads: boolean;
  onChange: (v: string) => void;
  tip?: string;
}) {
  return (
    <fieldset disabled={reads} title={reads ? WHO_CHANGES : undefined} className="contents">
      <Field label="Name">
        <span className="font-semibold" style={{ color: msInk(code) }}>
          {code}
        </span>
        <input
          aria-label="Name"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="What is true by then"
          className={bare}
        />
        {tip && (
          <InfoTip label="Name" align="end" testId="ms-name-tip">
            {tip}
          </InfoTip>
        )}
      </Field>
    </fieldset>
  );
}

/** milestone-rename: an open proposal on it: "Proposed · waits for <name>". */
function Asked({ m }: { m: GoalMilestone }) {
  if (!m.pending) return null;
  return (
    <span data-testid="ms-proposed-state" className="-mt-1 text-xs font-semibold text-warn">
      Proposed{m.pending.name ? `: ${m.pending.name}` : ''} · waits for{' '}
      {m.pending.asked_of ?? 'the owner'}
    </span>
  );
}

const WHO_CHANGES =
  "Only an owner or the roadmap's decider (with none, its owner) changes its milestones";
const PROPOSE_WHY = "Goes to the roadmap's decider, who accepts or declines it in Needs a decision";

const Btn = ({
  children,
  onClick,
  primary = false,
  className = '',
  testid,
  title,
}: {
  children: ReactNode;
  onClick: () => void;
  primary?: boolean;
  className?: string;
  testid?: string;
  title?: string;
}) => (
  <button
    type="button"
    data-testid={testid}
    title={title}
    onClick={onClick}
    className={`rounded-lg px-3 text-sm leading-8 font-semibold ${primary ? 'bg-accent text-on-accent' : 'border border-line-strong'} ${className}`}
  >
    {children}
  </button>
);

/** The kinds to pick from: a listbox, one tab stop; the arrow keys, Home and End move along it
 * (two columns: Left and Right step, Up and Down skip a row), Enter or Space picks. */
function KindList({ onPick }: { onPick: (kind: MkKind) => void }) {
  const [at, setAt] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const go = (n: number) => {
    const i = Math.max(0, Math.min(MK_KINDS.length - 1, n));
    setAt(i);
    refs.current[i]?.focus();
  };
  return (
    <div
      role="listbox"
      aria-label="Kind"
      className="grid grid-cols-2 gap-1.5"
      onKeyDown={(e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 }[e.key];
        if (step != null) go(at + step);
        else if (e.key === 'Home') go(0);
        else if (e.key === 'End') go(MK_KINDS.length - 1);
        else return;
        e.preventDefault();
      }}
    >
      {MK_KINDS.map((k, i) => (
        <button
          key={k.kind}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="option"
          aria-selected={i === at}
          tabIndex={i === at ? 0 : -1}
          title={k.tip}
          data-testid="ms-kind-option"
          data-kind={k.kind}
          onFocus={() => setAt(i)}
          onClick={() => onPick(k.kind)}
          className="flex items-center gap-2 rounded-lg border border-line-strong px-2.5 text-left text-sm leading-9 font-semibold hover:border-accent hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
        >
          <MkIcon kind={k.kind} size={14} color="var(--accent-ink)" /> {k.name}
        </button>
      ))}
    </div>
  );
}

/** The milestone's card: in the chart's top corner (a sheet on a phone). */
/** de-r2 (re1-a-ms): a click on the band adds one there: its name, Enter adds it (a delivery), Esc cancels;
 * "⋯" opens its kind and the rest. */
function QuickAdd() {
  const ms = useMsCtl();
  const d = ms?.draft;
  if (!ms || !d) return null;
  return (
    <div
      data-testid="ms-quick"
      data-ms-quick
      role="dialog"
      aria-label="New milestone"
      className="flex items-center gap-2 rounded-xl border border-line bg-surface p-2 shadow-xl"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <input
        autoFocus
        aria-label="Name"
        data-testid="ms-quick-name"
        value={d.name}
        placeholder={d.code}
        onChange={(e) => ms.setDraft({ ...d, name: e.target.value })}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          void ms.save(false);
        }}
        className="h-8 w-[190px] min-w-0 rounded-lg border border-line-strong bg-surface px-2 text-base text-text"
      />
      <span className="text-sm whitespace-nowrap text-text2 tnum">{day(d.date)}</span>
      <Button
        variant="ghost"
        aria-label="Kind and more"
        data-testid="ms-quick-more"
        onClick={() => ms.setDraft({ ...d, quick: false, k: null })}
      >
        ⋯
      </Button>
    </div>
  );
}

export function MsCard() {
  const ms = useMsCtl();
  const [busy, setBusy] = useState(false);
  // milestone-rights: the API's refusal, on the card it came from (the person's input stays).
  const [failed, setFailed] = useState<{ on: string; words: string } | null>(null);
  // roadmap-milestone-panel-close: Escape closes the card, as it does the Roadmap's other panels;
  // an Escape a dialog over it, or a "+N" / same-day list, already took is theirs alone.
  const open = !!ms?.draft;
  const close = ms?.setDraft;
  const latest = useRef(ms);
  useEffect(() => {
    latest.current = ms;
  });
  // de-r2: the open milestone Delete removes, where the reader changes it (not a PRD's, a goal's own, or a rename).
  const removable = () => {
    const c = latest.current;
    const dd = c?.draft;
    const own = dd?.id ? c?.list.find((x) => x.id === dd.id) : undefined;
    return c && dd && own?.can_change && !dd.prd && !dd.only && !own.goal_target ? c : null;
  };
  useEffect(() => {
    if (!open || !close) return;
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as Element | null;
      // de-r2: Delete removes the open milestone at once (Undo in the note), outside its fields.
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !e.defaultPrevented &&
        !at?.closest?.('input, textarea, select, [contenteditable="true"]') &&
        removable()
      ) {
        e.preventDefault();
        void removable()!.remove();
        return;
      }
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const over = at?.closest?.('[role="dialog"], [role="alertdialog"]');
      if (
        over &&
        !['ms-card', 'ms-prd-card', 'ms-kind-picker', 'ms-quick'].includes(
          over.getAttribute('data-testid') ?? '',
        )
      )
        return;
      if (at?.closest?.('[data-ms-pop]')) return;
      close(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);
  if (!ms?.draft) return null;
  const d = ms.draft;
  const on = d.id ?? 'new';
  const set = (p: Partial<typeof d>) => {
    setFailed(null);
    ms.setDraft({ ...d, ...p });
  };
  const run = (f: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    void f()
      .catch((e: unknown) =>
        setFailed({
          on,
          words: e instanceof Error && e.message ? e.message : 'Oracle could not save it',
        }),
      )
      .finally(() => setBusy(false));
  };
  const error = failed?.on === on && (
    <p role="alert" data-testid="ms-error" className="text-sm text-crit">
      {failed.words}
    </p>
  );
  const phone = ms.phone;
  const cls = phone
    ? 'fixed right-0 bottom-0 left-0 z-[60] max-h-[70vh] overflow-y-auto rounded-t-2xl border-t border-line'
    : 'fixed top-4 right-6 z-[60] w-[360px] rounded-xl border border-line';
  const goalTitle = ms.goals.find((g) => g.id === d.goal_id)?.title ?? 'No goal';
  // Join whenever names match (the owner, Nov 9): the joined milestone's other names, each once.
  const joined = d.id ? ms.joined.get(d.code) : undefined;
  const others = joined
    ? [`${d.code} ${joined.name}`, ...joined.also].filter(
        (n) => n.toLowerCase() !== `${d.code} ${d.name.trim()}`.toLowerCase(),
      )
    : [];
  const also = others.length > 0 && (
    <span data-testid="ms-card-also" className="-mt-1.5 text-xs text-text2">
      Also: {others.join(', ')}
    </span>
  );
  if (d.prd) {
    const m = ms.list.find((x) => x.id === d.id)!;
    return (
      <div
        data-testid="ms-prd-card"
        role="dialog"
        aria-label={words(m)}
        className={`${cls} flex flex-col gap-2.5 bg-surface p-4 shadow-xl`}
      >
        {phone && (
          <i aria-hidden className="mx-auto mb-1 block h-1 w-10 rounded-full bg-line-strong" />
        )}
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">
            <span style={{ color: msInk(msCode(m)) }}>{msCode(m)}</span>{' '}
            {nameBeside(msCode(m), m.name)}
          </h2>
          <span className="rounded-full bg-na-bg px-2 text-xs leading-5 text-na">From the PRD</span>
        </div>
        {also}
        <p className="text-sm text-text2">
          From the PRD{' '}
          <a
            href={`/simple/one-pagers/${m.prd!.slug}`}
            className="font-semibold text-accent-ink underline"
          >
            {m.prd!.title}
          </a>
          {m.prd_owner && <> · owned by {m.prd_owner}</>}
        </p>
        <NameField
          code={msCode(m)}
          value={d.name}
          reads={!m.can_change}
          onChange={(name) => set({ name })}
        />
        <Asked m={m} />
        <DateField value={d.date} onChange={(date) => set({ date })} />
        <RuleField value={d.counts_when} onChange={(counts_when) => set({ counts_when })} />
        <p className="text-xs text-text2">
          A change here goes to {m.prd_owner ?? "the PRD's owner"} as a change to the PRD. It shows
          dashed until they say yes.
        </p>
        {error}
        <div className="flex gap-2">
          <Btn primary onClick={() => run(ms.save.bind(null, false))}>
            Ask to change it
          </Btn>
          <button
            type="button"
            className="px-1 text-sm leading-8 text-text2"
            onClick={() => ms.setDraft(null)}
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }
  const own = d.id ? ms.list.find((x) => x.id === d.id) : undefined;
  // milestone-rights: who changes it saves; who may only propose proposes; anyone else reads.
  const rights = !own || own.can_change ? 'change' : own.can_propose ? 'propose' : 'read';
  const reads = rights === 'read';
  // de-r2: a saved one the reader changes takes each field at once: a pick on change, typing on Enter or leaving it.
  const liveOn = !!d.id && rights === 'change' && !d.prd;
  const typed = (t: EventTarget) =>
    t instanceof HTMLTextAreaElement ||
    (t instanceof HTMLInputElement && ['text', 'search', 'number'].includes(t.type));
  const liveProps = liveOn
    ? {
        onChange: (e: { target: EventTarget }) => {
          if (!typed(e.target)) setTimeout(() => void ms.commit(), 0);
        },
        onBlur: (e: { target: EventTarget }) => {
          if (typed(e.target)) void ms.commit();
        },
        onKeyDown: (e: ReactKeyboardEvent) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement && typed(e.target)) {
            e.preventDefault();
            void ms.commit();
          }
        },
      }
    : {};
  // Close takes what is still typed (saved at once), then closes.
  const shut = async () => {
    await ms.commit();
    ms.setDraft(null);
  };
  const head = !d.id
    ? d.second
      ? 'Next milestone'
      : 'New milestone'
    : reads
      ? `${d.code} ${d.name}`
      : `Edit ${d.code}`;
  if (!d.id && d.quick)
    return phone ? (
      <div className={`${cls} bg-surface p-3 shadow-xl`}>
        <QuickAdd />
      </div>
    ) : null;
  const late = (id: string) => endsAfter(ms.items.get(id), d.date);
  // milestone-rename: a goal's own milestone: its name, in place (its date and measure are the goal's);
  // home-milestone-rename: any milestone renamed from Home, the same card.
  if (own?.goal_target || (own && d.only === 'name'))
    return (
      <div
        data-testid="ms-card"
        data-rights={rights}
        role="dialog"
        aria-label={head}
        className={`${cls} flex flex-col gap-2.5 bg-surface p-4 shadow-xl`}
        {...liveProps}
      >
        {phone && (
          <i aria-hidden className="mx-auto mb-1 block h-1 w-10 rounded-full bg-line-strong" />
        )}
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{head}</h2>
          <span className="text-xs text-text2">{`${goalTitle} · ${day(d.date)}`}</span>
        </div>
        <NameField
          code={d.code}
          value={d.name}
          reads={reads}
          onChange={(name) => set({ name })}
          tip={
            own.goal_target
              ? 'The goal keeps its own name; its date and measure change on the goal.'
              : undefined
          }
        />
        <Asked m={own} />
        {error}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {rights === 'change' && !liveOn && (
            <Btn primary testid="ms-save" onClick={() => run(() => ms.save(false))}>
              Save
            </Btn>
          )}
          {liveOn && (
            <Btn testid="ms-save" onClick={() => run(shut)}>
              Close
            </Btn>
          )}
          {rights === 'propose' && (
            <Btn
              primary
              testid="ms-propose"
              title={PROPOSE_WHY}
              onClick={() => run(() => ms.propose(false))}
            >
              Propose
            </Btn>
          )}
          {!liveOn && (
            <button
              type="button"
              className="px-1 text-sm leading-8 text-text2"
              onClick={() => ms.setDraft(null)}
            >
              {reads ? 'Close' : 'Cancel'}
            </button>
          )}
        </div>
      </div>
    );
  // tb-mk: "+ Milestone" asks for the kind first.
  if (!d.id && !d.k)
    return (
      <div
        data-testid="ms-kind-picker"
        role="dialog"
        aria-label={head}
        className={`${cls} flex flex-col gap-2.5 bg-surface p-4 shadow-xl`}
      >
        {phone && (
          <i aria-hidden className="mx-auto mb-1 block h-1 w-10 rounded-full bg-line-strong" />
        )}
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{head}</h2>
          <span className="text-xs text-text2">{fullDay(d.date)}</span>
        </div>
        <span className="flex items-center gap-1 text-xs font-semibold text-text2">
          Kind
          {/* Each kind's meaning, on a tap as well as a hover. */}
          <InfoTip label="Kind" align="start" side="bottom" testId="ms-kind-tip">
            <span className="flex flex-col gap-1" data-testid="ms-kind-tips">
              {MK_KINDS.map((k) => (
                <span key={k.kind}>
                  <b>{k.name}</b>: {k.tip}
                </span>
              ))}
            </span>
          </InfoTip>
        </span>
        <KindList
          onPick={(kind) =>
            set({
              k: {
                kind,
                ...NO_KIND,
                from_track_id: kind === 'handoff' ? (ms.tracks[0]?.id ?? null) : null,
                to_track_id: kind === 'handoff' ? (ms.tracks[1]?.id ?? null) : null,
              },
            })
          }
        />
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            className="px-1 text-sm leading-8 text-text2"
            onClick={() => ms.setDraft(null)}
          >
            Cancel
          </button>
        </div>
      </div>
    );
  const k = d.k;
  const setK = (p: Partial<KindFields>) =>
    set({ k: { ...(k ?? { kind: 'delivery', ...NO_KIND }), ...p } });
  const num = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const text = (
    label: string,
    value: string | number | null | undefined,
    on: (v: string) => void,
    ph = '',
  ) => (
    <Field label={label}>
      {/* QA Nov 12 #3: a percent width, so a narrow column (Start, Target) holds the box whole. */}
      <input
        aria-label={label}
        value={value ?? ''}
        placeholder={ph}
        onChange={(e) => on(e.target.value)}
        className={`${bare} w-full min-w-0`}
      />
    </Field>
  );
  const trackSel = (label: string, value: string | null, on: (t: string | null) => void) => (
    <Field label={label}>
      <select
        aria-label={label}
        value={value ?? ''}
        onChange={(e) => on(e.target.value || null)}
        className={bare}
      >
        <option value="">No track</option>
        {ms.tracks.map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
          </option>
        ))}
      </select>
    </Field>
  );
  // A measured goal's milestones a sub-goal may sit under (a goal's own target is not one).
  const parents = ms.list.filter((m) => m.kind === 'goal' && !m.goal_target && m.id !== d.id);
  const subs = own ? ms.list.filter((m) => m.sub_goal_of_id === own.id) : [];
  const status = k?.status_set ?? own?.status ?? 'on_track';
  return (
    <div
      data-testid="ms-card"
      data-rights={rights}
      role="dialog"
      aria-label={head}
      className={`${cls} flex flex-col gap-2.5 bg-surface p-4 shadow-xl`}
      {...liveProps}
    >
      {phone && (
        <i aria-hidden className="mx-auto mb-1 block h-1 w-10 rounded-full bg-line-strong" />
      )}
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">{head}</h2>
        <span className="text-xs text-text2">{`${goalTitle} · ${day(d.date)}`}</span>
      </div>
      {also}
      <fieldset disabled={reads} title={reads ? WHO_CHANGES : undefined} className="contents">
        <Field label="Name">
          <span className="font-semibold" style={{ color: msInk(d.code) }}>
            {d.code}
          </span>
          <input
            aria-label="Name"
            autoFocus={!phone && !reads}
            value={d.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder="What is true by then"
            className={bare}
          />
        </Field>
        {own && <Asked m={own} />}
        {k && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Kind" testid="ms-kind">
              <MkIcon kind={k.kind} size={13} color="var(--accent-ink)" />
              <select
                aria-label="Kind"
                value={k.kind}
                onChange={(e) => setK({ kind: e.target.value as MkKind })}
                className={bare}
              >
                {MK_KINDS.map((o) => (
                  <option key={o.kind} value={o.kind}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
            {/* Oracle's reason for the status it decided, on a tap or focus as well as a hover. QA Nov 12
                #17: its (i) sits beside the field's name, outside the box, so "Oracle decides" reads whole. */}
            <Field
              label="Status"
              testid="ms-status-field"
              tip={
                !k.status_set && own?.status_reason ? (
                  <InfoTip
                    label="Oracle's reason"
                    align="start"
                    side="bottom"
                    testId="ms-status-why"
                  >
                    {own.status_reason}
                  </InfoTip>
                ) : null
              }
            >
              <MkStatusMark status={status} size={12} />
              <select
                aria-label="Status"
                value={k.status_set ?? ''}
                onChange={(e) => setK({ status_set: (e.target.value || null) as MkStatus | null })}
                className={bare}
              >
                <option value="">Oracle decides</option>
                {(Object.keys(MK_STATUS) as MkStatus[]).map((o) => (
                  <option key={o} value={o}>
                    {MK_STATUS[o]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
        {k?.status_set &&
          (k.status_set === 'at_risk' || k.status_set === 'missed') &&
          text('Why', k.status_reason, (v) => setK({ status_reason: v || null }))}
        {k?.kind === 'handoff' && (
          <div className="grid grid-cols-2 gap-2">
            {trackSel('From track', k.from_track_id, (from_track_id) => setK({ from_track_id }))}
            {trackSel('To track', k.to_track_id, (to_track_id) => setK({ to_track_id }))}
          </div>
        )}
        {/* tb-mk (the pick): Date and Track on one row (a hand-off's tracks are its From and To above). */}
        <div className="grid grid-cols-2 gap-2" data-testid="ms-date-row">
          <DateField value={d.date} onChange={(date) => set({ date })} />
          {k?.kind !== 'handoff' &&
            trackSel('Track', k?.home_track_id ?? null, (home_track_id) => setK({ home_track_id }))}
        </div>
        {k && isMeasured(k.kind) && (
          <div className="grid grid-cols-[minmax(0,1fr)_72px_72px] gap-2" data-testid="ms-measure">
            {text('Measure', k.measure, (v) => setK({ measure: v || null }), 'What is counted')}
            {text('Start', k.baseline, (v) => setK({ baseline: num(v) }))}
            {text('Target', k.target, (v) => setK({ target: num(v) }))}
          </div>
        )}
        {k &&
          !isMeasured(k.kind) &&
          text(
            'Done when',
            k.done_when_line,
            (v) => setK({ done_when_line: v }),
            'What is true then',
          )}
        {/* tb-mk (the pick): Builds toward and, for a sub-goal, Sub-goal of beside it. */}
        <div
          className={k?.kind === 'sub_goal' ? 'grid grid-cols-2 gap-2' : ''}
          data-testid="ms-toward-row"
        >
          <Field label="Builds toward">
            <select
              aria-label="Builds toward"
              value={d.goal_id ?? ''}
              onChange={(e) => set({ goal_id: e.target.value || null })}
              className={bare}
            >
              {ms.goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </select>
          </Field>
          {k?.kind === 'sub_goal' && (
            <Field label="Sub-goal of">
              <select
                aria-label="Sub-goal of"
                value={k.sub_goal_of_id ?? ''}
                onChange={(e) => setK({ sub_goal_of_id: e.target.value || null })}
                className={bare}
              >
                <option value="">None</option>
                {parents.map((g) => (
                  <option key={g.id} value={g.id}>
                    {words(g)}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        {k?.kind === 'goal' && subs.length > 0 && (
          <div className="flex flex-col gap-1" data-testid="ms-subs">
            <span className="text-xs font-semibold text-text2">Sub-goals</span>
            <div className="flex flex-wrap gap-1.5">
              {subs.map((sm) => (
                <span
                  key={sm.id}
                  title={sm.date ? fullDay(sm.date) : undefined}
                  className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-surface2 px-2 text-xs leading-6"
                >
                  <MkIcon kind="sub_goal" size={10} color={msEdge(msCode(sm))} /> {words(sm)}
                </span>
              ))}
            </div>
          </div>
        )}
      </fieldset>
      <div className="flex flex-col gap-1" data-testid="ms-waits-on">
        <span className="flex items-center gap-1 text-xs font-semibold text-text2">
          Work that serves it
          {/* tb-mk (owner Nov 10): the hint is visible text, the owner's picked copy (data-owner-copy). */}
          {!reads && ' '}
          {!reads && (
            <span className="font-normal" data-owner-copy data-testid="ms-waits-hint">
              · tap bars on the chart to add
            </span>
          )}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {d.item_ids.map((id) => {
            const it = ms.items.get(id);
            return (
              <span
                key={id}
                data-testid="ms-waits-chip"
                className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-surface2 px-2 text-xs leading-6"
              >
                {it ? (
                  <button
                    type="button"
                    data-testid="ms-waits-open"
                    className="underline-offset-2 hover:underline"
                    onClick={() => ms.openItem(id)}
                  >
                    {it.title}
                  </button>
                ) : (
                  'An item'
                )}
                {it && late(id) && (
                  <span className="font-semibold text-crit">
                    · ends {day(it.end.date)}, after it
                  </span>
                )}
                {!reads && (
                  <button
                    type="button"
                    aria-label={`Take ${it?.title ?? 'it'} off`}
                    className="text-text2"
                    onClick={() => {
                      set({ item_ids: d.item_ids.filter((x) => x !== id) });
                      if (liveOn) setTimeout(() => void ms.commit(), 0);
                    }}
                  >
                    ×
                  </button>
                )}
              </span>
            );
          })}
          {d.item_ids.length === 0 && <span className="text-xs text-text2">None yet</span>}
        </div>
      </div>
      {(!k || isMeasured(k.kind)) && (
        <fieldset disabled={reads} title={reads ? WHO_CHANGES : undefined} className="contents">
          <RuleField value={d.counts_when} onChange={(counts_when) => set({ counts_when })} />
        </fieldset>
      )}
      {error}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {rights === 'change' && !liveOn && (
          <Btn primary testid="ms-save" onClick={() => run(() => ms.save(false))}>
            {d.id ? 'Save' : 'Add'}
          </Btn>
        )}
        {liveOn && (
          <Btn testid="ms-save" onClick={() => run(shut)}>
            Close
          </Btn>
        )}
        {rights === 'propose' && (
          <Btn
            primary
            testid="ms-propose"
            title={PROPOSE_WHY}
            onClick={() => run(() => ms.propose(false))}
          >
            Propose
          </Btn>
        )}
        {!d.id && (
          <Btn testid="ms-add-another" onClick={() => run(() => ms.save(true))}>
            Add and place another
          </Btn>
        )}
        {d.id && rights === 'change' && (
          <Btn className="text-crit" testid="ms-remove" onClick={() => run(ms.remove)}>
            Remove
          </Btn>
        )}
        {rights === 'propose' && (
          <Btn
            className="text-crit"
            testid="ms-propose-remove"
            title={PROPOSE_WHY}
            onClick={() => run(() => ms.propose(true))}
          >
            Propose removing it
          </Btn>
        )}
        {!liveOn && (
          <button
            type="button"
            className="px-1 text-sm text-text2"
            onClick={() => ms.setDraft(null)}
          >
            {reads ? 'Close' : 'Cancel'}
          </button>
        )}
      </div>
    </div>
  );
}

/** What was just done, with Undo. */
export function MsToast() {
  const ms = useMsCtl();
  // de-r2: Cmd/Ctrl+Z undoes what the note names, outside a field.
  const undo = ms?.toast?.undo ? ms.undo : null;
  useEffect(() => {
    if (!undo) return;
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as Element | null;
      if (e.key.toLowerCase() !== 'z' || !(e.metaKey || e.ctrlKey) || e.shiftKey) return;
      if (at?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      void undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo]);
  if (!ms?.toast) return null;
  return (
    <div
      data-testid="ms-toast"
      role="status"
      className={`fixed z-[70] flex items-center gap-3 rounded-lg bg-tip px-4 py-3 text-sm text-tip-text shadow-xl ${ms.phone ? 'top-3 right-3 left-3' : 'top-4 right-6'}`}
    >
      <span>{ms.toast.words}</span>
      {ms.toast.undo && (
        <button type="button" className="font-semibold underline" onClick={() => void ms.undo()}>
          Undo
        </button>
      )}
    </div>
  );
}

/** The key for a PRD's milestones, in a row of its own above the chart so it never covers the time
 * axis; one with no date anywhere is counted here, not drawn. */
export function MsKey() {
  const ms = useMsCtl();
  if (!ms || ms.phone) return null;
  const prds = [...new Map(ms.list.filter((m) => m.prd).map((m) => [m.prd!.id, m.prd!])).values()];
  if (!prds.length) return null;
  const undated = ms.list.filter((m) => m.prd && !m.date).length;
  return (
    <div data-testid="ms3-key-row" className="flex flex-wrap items-center gap-2">
      <span
        data-testid="ms3-key"
        className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-xs leading-6 whitespace-nowrap text-text2"
      >
        <i
          aria-hidden
          className="inline-block h-2.5 w-2.5 rotate-45 border-[1.5px] border-dashed"
          style={{ borderColor: msEdge('M1') }}
        />{' '}
        Hollow, dashed: from the PRD {prds.map((p) => p.title).join(', ')} · a change asks its owner
        {undated > 0 && ` · ${undated} with no date yet`}
      </span>
    </div>
  );
}

/** Now / Next / Later: the milestones in each horizon, as a row above its cards. */
export function MsBoardRow({
  horizon,
  windows,
  milestones = [],
  keyDates = [],
}: {
  horizon: string;
  windows: Roadmap['windows'];
  milestones?: Roadmap['milestones'];
  keyDates?: KeyDate[];
}) {
  const ms = useMsCtl();
  if (!ms) return null;
  const h = (d: string) =>
    d <= windows.now.end ? 'now' : d <= windows.next.end ? 'next' : 'later';
  const here = ms.list
    .filter((m) => m.date && h(m.date) === horizon)
    .sort((a, b) => a.date!.localeCompare(b.date!));
  // QA Nov 14 #3: the roadmap's track milestones ("M1 Beta"), as the Timeline's header names them,
  // each once (one the goal milestones above already show on its day is not repeated).
  const joined = joinedNames(ms.list, milestones);
  const shown = new Set(here.map((m) => `${msCode(m)}|${m.date}`));
  const tracks = milestones
    .filter(
      (m) =>
        m.date && !(m.start_date && m.end_date) && m.status !== 'dropped' && h(m.date) === horizon,
    )
    .map((m) => ({ m, words: joinedWords(m, joined) }))
    .filter(({ m, words: w }) => !shown.has(`${w.split(' ')[0]}|${m.date}`));
  // QA Nov 14 #2: the key dates in this column's window, as the charts draw them.
  const keys = keyDates.filter((k) => h(k.date) === horizon);
  const dated = [
    ...here.map((m) => ({ day: m.date!, el: null as ReactNode, m })),
    ...tracks.map(({ m, words: w }) => ({
      day: m.date!,
      m: null,
      el: (
        <span
          key={`t-${m.id}`}
          data-testid="ms-board-track"
          data-track-milestone={m.id}
          tabIndex={-1}
          title={`${w} · ${fullDay(m.date!)}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-warn bg-warn-bg px-2 text-xs leading-6 font-semibold text-warn"
        >
          <i aria-hidden className="inline-block h-2 w-2 rotate-45 bg-warn" />
          {w} · {day(m.date!)}
        </span>
      ),
    })),
    ...keys.map((k) => ({
      day: k.date,
      m: null,
      el: (
        <span
          key={`k-${k.id}`}
          data-testid="ms-board-key"
          data-name={k.name}
          title={`${k.name} · ${fullDay(k.date)}${k.note ? ` · ${k.note}` : ''} (${k.roadmap.title})`}
          className={`inline-flex items-center gap-1.5 rounded-full border border-accent-ink px-2 text-xs leading-6 font-semibold text-accent-ink ${k.in_draft ? 'border-dashed' : ''}`}
        >
          <i aria-hidden className="inline-block h-2 w-2 rotate-45 bg-accent-ink" />
          {k.name} · {day(k.date)}
        </span>
      ),
    })),
  ].sort((a, b) => a.day.localeCompare(b.day));
  const w = windows[horizon as 'now' | 'next' | 'later'];
  return (
    <div data-testid="ms-board-row" className="flex flex-wrap gap-1.5 px-1 pb-2">
      {dated.map(({ m, el }) =>
        !m ? (
          el
        ) : (
          <button
            type="button"
            key={m.id}
            data-testid="ms-board-chip"
            onClick={() => ms.edit(m)}
            className="inline-flex items-center gap-1.5 rounded-full border px-2 text-xs leading-6 font-semibold"
            style={{
              background: m.prd ? 'var(--surface)' : msFill(msCode(m)),
              color: msInk(msCode(m)),
              borderColor: msEdge(msCode(m)),
              borderStyle: m.prd ? 'dashed' : 'solid',
            }}
          >
            <i
              aria-hidden
              className="inline-block h-2 w-2 rotate-45"
              style={{
                background: m.prd ? 'var(--surface)' : msEdge(msCode(m)),
                border: m.prd ? `1px dashed ${msEdge(msCode(m))}` : undefined,
              }}
            />
            {m.prd ? 'PRD · ' : ''}
            {words(m)} · {day(m.date!)}
          </button>
        ),
      )}
      {ms.canAdd && (
        <button
          type="button"
          data-testid="ms-board-add"
          onClick={() => ms.begin(w.end < ms.today ? ms.today : w.end, null)}
          className="inline-flex items-center rounded-full border border-dashed border-line-strong px-2 text-xs leading-6 text-text2"
        >
          + Milestone
        </button>
      )}
    </div>
  );
}
