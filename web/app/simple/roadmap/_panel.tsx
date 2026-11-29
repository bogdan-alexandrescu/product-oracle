'use client';
// The Simple item panel outside the roadmap: a page that lists a feature (Priorities' goal
// buckets) opens the same panel the Timeline does, with the same card, so the feature can be
// read and changed where it is listed.

import { useCallback, useEffect, useRef, useState } from 'react';

import { toast as dsToast, type ToastAsk } from '@/components/ds';
import { usePhone } from '@/components/ds/page-info';
import { api, unwrap } from '@/lib/api/client';
import {
  GOAL_OPS,
  ITEM_CHANGED_EVENT,
  sendCardChanged,
  sendGoalChanged,
  sendItemChanged,
} from '@/lib/api/simple-chat';
import { useMe } from '@/lib/me';
import { useSearchParams } from '@/lib/nav';
import { useQuery } from '@/lib/use-query';
import { invalidateWaiting, waitingChanged } from '@/lib/simple-waiting';

import { FloatingCard, type Act } from './_card';
import { DraftDetails, type DraftItem, type DraftPrd } from './_drafts';
import {
  ChangeFailed,
  changedWords,
  decide,
  nearWords,
  propose,
  resultWords,
  setRoadmapToday,
  suggestion,
  undo,
  type Change,
  type Item,
} from './_lib';
import { featureShown, InLinked, namesFeature, onPageOpen, panelWrote } from './_link';

const toast = (ask: ToastAsk) => dsToast({ place: 'corner', ...ask });

/** Which roadmap item is the feature: its code in the plan's PRD, else its code, else its name, else its key. */
export function itemFor(
  items: Item[],
  f: { code: string; name: string; prd?: { id: string; slug: string } | null },
): Item | undefined {
  const same = (i: Item) => !!i.code && i.code.toLowerCase() === f.code.toLowerCase();
  return (
    items.find(
      (i) => same(i) && !!f.prd && (i.prd?.id === f.prd.id || i.prd?.slug === f.prd.slug),
    ) ??
    items.find(same) ??
    items.find((i) => i.title === f.name) ??
    // S-3: a Goal bucket feature with no ranked row is known only by its key.
    items.find((i) => i.key === f.code)
  );
}

/** What opens the panel: a roadmap item's id when the page has it, else its code, PRD and name. */
export type PanelFeature = {
  id?: string | null;
  code: string;
  name: string;
  prd?: { id: string; slug: string } | null;
};

/**
 * The item a panel shows: the one it moved to (a dependency), else the one it showed first (kept
 * after a rename), else the item of the feature's id when its name is the card's, else the item
 * with its code, then its name. Never another feature's item under a wrong id.
 */
export function usePanelItem(
  items: Item[],
  feature: PanelFeature,
  opened: string | null,
): Item | undefined {
  const [pinned, setPinned] = useState<string | null>(null);
  const byId = (id?: string | null) => (id ? items.find((i) => i.id === id) : undefined);
  const own = byId(feature.id);
  const found =
    byId(opened) ??
    byId(pinned) ??
    (own && own.title === feature.name ? own : undefined) ??
    itemFor(items, feature);
  if (found && !opened && !pinned) setPinned(found.id);
  return found;
}

/** roadmap-edit-fixes round 1: `reload` runs whenever a feature panel on the page changes an item. */
export function useItemChanged(reload: () => unknown): void {
  const ref = useRef(reload);
  useEffect(() => {
    ref.current = reload;
  });
  useEffect(() => {
    const on = () => void ref.current();
    window.addEventListener(ITEM_CHANGED_EVENT, on);
    return () => window.removeEventListener(ITEM_CHANGED_EVENT, on);
  }, []);
}

/** The feature's item panel (a side panel; a phone's bottom sheet), as the roadmap opens it. */
export function FeaturePanel({
  feature,
  phone,
  canChange,
  onClose,
  draft,
  top,
}: {
  feature: PanelFeature;
  phone: boolean;
  canChange: boolean;
  onClose: () => void;
  /** RP2 'Draft layer on roadmap': a draft PRD's item, on no roadmap yet; its changes go to the run's draft. */
  draft?: { item: DraftItem; prd: DraftPrd; onChanged: (said: string) => Promise<unknown> };
  /** Where the desktop panel starts (px from the top), when not its corner: under the page's toolbar. */
  top?: number;
}) {
  const roadmap = useQuery('simple-roadmap:{}', () =>
    unwrap(api.GET('/v1/simple/roadmap', {})).then((d) => {
      setRoadmapToday(d.today);
      return d;
    }),
  );
  const proposals = useQuery('simple-proposals', () =>
    unwrap(api.GET('/v1/simple/changes', { params: { query: { status: 'proposed' } } })),
  );
  // build-feature-panel (AN PR 1204 review 7): a change made here is said to the whole page
  // (every query reads again, this panel's among them), so the page behind shows it at once;
  // home-waiting-one-list: it may change what waits on me, so the one list is read afresh too.
  const reload = useCallback(async () => {
    invalidateWaiting();
    sendCardChanged();
    waitingChanged();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const data = roadmap.data;
  const items = data?.items ?? [];
  // one-feature-panel: a dependency (or a feature that needs this one) opens in its place.
  const [opened, setOpened] = useState<string | null>(null);
  const item = usePanelItem(items, feature, opened);
  const act: Act = useCallback(
    async (what, body, note) => {
      try {
        const r = await propose(body);
        toast({
          message: resultWords(r, what, item?.deciders, note),
          action:
            r.change.status === 'applied' && r.change.can_undo
              ? {
                  label: 'Undo',
                  onClick: () =>
                    void undo(r.change.id).then(
                      () => {
                        if (GOAL_OPS.includes(body.op)) sendGoalChanged();
                        sendItemChanged();
                        return reload();
                      },
                      (e) => toast({ message: String(e.message) }),
                    ),
                }
              : undefined,
        });
        if (r.change.status === 'applied' && GOAL_OPS.includes(body.op)) sendGoalChanged();
      } catch (e) {
        if (e instanceof ChangeFailed && e.status === 409) {
          const changed = changedWords(e.changed);
          toast({
            message: `${e.message}${changed.length ? ` (its ${changed.join(' and ')})` : ''}. Reload to see the latest, then try again.`,
          });
        } else
          toast({
            message: e instanceof ChangeFailed ? e.message : 'Oracle could not make this change',
          });
      } finally {
        await reload();
        sendItemChanged();
      }
    },
    [item, reload],
  );
  const onSuggestion = async (
    how: 'accept' | 'edit' | 'dismiss',
    dates?: { start_date: string; end_date: string },
  ) => {
    if (!item?.suggestion) return;
    try {
      await suggestion(item.suggestion.id, how, dates);
      toast({
        message:
          how === 'dismiss'
            ? "Dismissed Oracle's dates"
            : item.suggestion.can_decide
              ? 'Dates accepted in your working draft'
              : 'Dates proposed: they wait in Needs a decision',
      });
    } catch (e) {
      toast({ message: e instanceof ChangeFailed ? e.message : 'Oracle could not do that' });
    }
    await reload();
  };
  const onDecide = async (c: Change, how: 'accept' | 'decline') => {
    try {
      await decide(c.id, how);
      toast({ message: how === 'accept' ? 'Accepted: it is in your working draft' : 'Declined' });
      if (how === 'accept' && GOAL_OPS.includes(c.op)) sendGoalChanged();
    } catch (e) {
      toast({ message: e instanceof ChangeFailed ? e.message : 'Oracle could not decide it' });
    }
    await reload();
    sendItemChanged();
  };

  const body = draft ? (
    <DraftDetails
      item={draft.item}
      prd={draft.prd.prd}
      canChange={draft.prd.can_change}
      onChanged={draft.onChanged}
      onClose={onClose}
    />
  ) : !data ? (
    <p className="p-4 text-base text-text2">{roadmap.error ?? 'Loading…'}</p>
  ) : !item ? (
    <div className="p-4">
      <h2 className="text-lg font-[650]">{feature.name}</h2>
      <p className="mt-1 text-base text-text2">This feature is not on a roadmap you can see yet.</p>
      <button
        type="button"
        className="mt-3 text-base font-[650] text-accent-ink underline"
        onClick={onClose}
      >
        Close
      </button>
    </div>
  ) : (
    <FloatingCard
      key={item.id}
      item={item}
      items={new Map(items.map((i) => [i.id, i]))}
      proposals={(proposals.data ?? []).filter((c) => c.target.item_id === item.id)}
      proposalsFailed={
        proposals.error && !proposals.data
          ? { error: proposals.error, retry: () => void proposals.reload() }
          : null
      }
      proposalsLoading={!proposals.data && !proposals.error}
      phone={phone}
      style={
        phone
          ? { height: '52dvh' }
          : { position: 'relative', left: 0, top: 0, width: '100%', border: 0, boxShadow: 'none' }
      }
      act={act}
      canChange={canChange}
      onDecide={(c, how) => void onDecide(c, how)}
      onClose={onClose}
      near={nearWords(item, data.key_dates ?? [])}
      onOpen={setOpened}
      onSuggestion={(how, dates) => void onSuggestion(how, dates)}
      milestones={data.goal_milestones}
      planned={data.milestones}
    />
  );
  if (phone && item && !draft)
    return (
      <div data-testid="item-panel" aria-label={item.title} className="contents">
        {body}
      </div>
    );
  return (
    <aside
      data-testid="item-panel"
      aria-label={draft?.item.title ?? item?.title ?? feature.name}
      className={
        phone
          ? 'fixed inset-x-0 bottom-0 z-40 rounded-t-xl border border-line bg-surface shadow-tip'
          : 'fixed right-3 top-3 z-40 max-h-[calc(100dvh-24px)] w-[400px] overflow-y-auto rounded-xl border border-line bg-surface shadow-tip'
      }
      style={!phone && top ? { top, maxHeight: `calc(100dvh - ${top + 12}px)` } : undefined}
    >
      {body}
    </aside>
  );
}

/** ?feature= on any Simple page: its panel opens, unless the page's own panel already shows it. */
export function LinkedFeature() {
  const param = useSearchParams().get('feature');
  const [open, setOpen] = useState<string | null>(null);
  const closing = useRef<string | null>(null);
  const own = useRef<string | null>(null);
  useEffect(() => {
    if (closing.current !== param) closing.current = null;
    if (own.current !== param) own.current = panelWrote(param) ? param : null;
    // The address (the outside system here) names the feature; the panels shown are read once it does.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!param) return setOpen(null);
    if (open === param || closing.current === param) return;
    if (featureShown(param) || own.current === param) return;
    setOpen(param);
  }, [param, open]);
  // A page's own panel (a bar, a row) takes the link's place: one panel at a time.
  useEffect(
    () =>
      onPageOpen(() => {
        closing.current = param;
        setOpen(null);
      }),
    [param],
  );
  if (!open) return null;
  return (
    <LinkedPanel
      key={open}
      value={open}
      onClose={() => {
        closing.current = open;
        setOpen(null);
      }}
    />
  );
}

function LinkedPanel({ value, onClose }: { value: string; onClose: () => void }) {
  const phone = usePhone();
  const { can } = useMe();
  const roadmap = useQuery('simple-roadmap:{}', () =>
    unwrap(api.GET('/v1/simple/roadmap', {})).then((d) => {
      setRoadmapToday(d.today);
      return d;
    }),
  );
  if (!roadmap.data) return null;
  const item = roadmap.data.items.find((i) => namesFeature(value, i));
  return (
    <InLinked.Provider value>
      <FeaturePanel
        feature={{ id: item?.id ?? null, code: item?.code ?? value, name: item?.title ?? value }}
        phone={phone}
        canChange={can('create_simple_change')}
        onClose={onClose}
      />
    </InLinked.Provider>
  );
}
