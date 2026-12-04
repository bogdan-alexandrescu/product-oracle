'use client';

import { useEffect, useId, useRef, useState } from 'react';

import {
  Button,
  Chip,
  confirmInPage,
  InfoTip,
  Inspector,
  InspectorSection,
  Notice,
  Panel,
  SegmentedControl,
  type ChipKind,
} from '@/components/ds';
import { peopleByIds, PersonPicker } from '@/components/PersonPicker';
import { FIELD_LABEL, InlineError } from '@/components/review/parts';
import { INPUT, LoadError, Loading } from '@/components/ui';
import { api, unwrap, type Schemas } from '@/lib/api/client';
import { formatShortDate, plural } from '@/lib/format';
import { milestoneName } from '@/lib/milestone-code';
import { errorMessage, useQuery, type Query } from '@/lib/use-query';

import { HORIZON_LABEL, HORIZONS, trackHealth, type Horizon } from './_lib';
import { StartRunDialog } from './_start-run';

export type Track = Schemas['TrackOverview'];
type Milestone = Schemas['MilestoneOut'];
type Status = Track['status'];
type MilestoneStatus = Milestone['status'];

/** Which milestone the inspector edits; `id` null adds a new one to the track. */
export type MilestonePick = { trackId: string; id: string | null };

const STATUS_LABEL: Record<Status, string> = {
  active: 'Active',
  paused: 'Paused',
  closed: 'Closed',
};
const MILESTONE_STATUS: Record<MilestoneStatus, { kind: ChipKind; label: string }> = {
  planned: { kind: 'na', label: 'Planned' },
  done: { kind: 'pass', label: 'Done' },
  dropped: { kind: 'line', label: 'Dropped' },
};

/** Every track with its overview (owner, status, health and milestones). */
export function useTracks(): Query<Track[]> {
  return useQuery('plan|tracks', async () => {
    const rows = await unwrap(api.GET('/v1/tracks'));
    return Promise.all(
      rows.map((t) =>
        unwrap(
          api.GET('/v1/tracks/{track_id}', {
            params: { path: { track_id: t.id } },
          }),
        ),
      ),
    );
  });
}

const day = (d: string) => formatShortDate(d);

/** A date basis's kind in words. */
const BASIS_KIND: Record<'estimate' | 'capacity' | 'commitment', string> = {
  estimate: 'Estimate',
  capacity: 'Capacity',
  commitment: 'Commitment',
};

/**
 * qa-plan-28: what a check found, as the result itself ("Now on track; 1 item at risk"), read
 * from the overview the check returned for each field it says changed; "Nothing changed".
 */
export function checkResult(changed: string[], o: Track): string {
  if (changed.length === 0) return 'Nothing changed since the last check.';
  const parts: string[] = [];
  for (const c of changed) {
    if (c === 'health') parts.push(`now ${trackHealth(o.health).label.toLowerCase()}`);
    else if (c === 'at_risk')
      parts.push(
        o.at_risk.length ? `${plural(o.at_risk.length, 'item')} at risk` : 'no items at risk',
      );
    else if (c === 'next_milestone')
      parts.push(
        o.next_milestone
          ? `next milestone ${milestoneName(o.next_milestone.name)}${o.next_milestone.target_date ? `, ${day(o.next_milestone.target_date)}` : ''}`
          : 'no next milestone',
      );
    else if (c === 'prd_moved')
      parts.push(
        o.prd_moved
          ? 'the PRD has a newer approved version'
          : "the roadmap is on the PRD's latest approved version",
      );
  }
  if (parts.length === 0) return 'Checked.';
  const text = parts.join('; ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/**
 * What closing a track does (qa-plan-31), as the API does it: a closed track is no longer
 * checked hourly and raises no alerts, the weekly alignment report leaves it out, and its PRD
 * leaves the Plan unless a run is working on it. It can be made Active again.
 */
const CLOSE_MESSAGE =
  'Oracle stops checking this track and raising its alerts, the weekly alignment report leaves it out, and its PRD leaves the Plan unless a run is working on it. You can make it Active again later.';

/** A track's milestones in the API's order: dated first by date, then by when they were added. */
export function sortedMilestones(t: Track): Milestone[] {
  return [...t.milestones].sort(
    (a, b) =>
      (a.target_date ? 0 : 1) - (b.target_date ? 0 : 1) ||
      (a.target_date ?? '').localeCompare(b.target_date ?? '') ||
      a.created_at.localeCompare(b.created_at),
  );
}

/**
 * #1960: each track milestone's roadmap-wide code (the one numbering a person reads, as the
 * Roadmap read gives it), by id; a milestone with none is shown without a number.
 */
// `codes`: a read of the codes alone; the API ignores it, the mock makes no suggestions on it (its daily tick).
const CODES_READ = { group: 'goal' as const, codes: '1' };

export function useMilestoneCodes(): Map<string, string> {
  const q = useQuery('plan|milestone-codes', () =>
    unwrap(api.GET('/v1/simple/roadmap', { params: { query: CODES_READ } })),
  );
  const out = new Map<string, string>();
  for (const m of q.data?.milestones ?? []) if (m.roadmap_code) out.set(m.id, m.roadmap_code);
  return out;
}

/**
 * "M1 · Oct 19 – Nov 13" (#306): from the previous dated milestone (or the track's start) to this
 * one's date, after the milestone's roadmap code (``codes``: useMilestoneCodes), never its place in
 * the track (#1960): "Oct 19 – Nov 13" when the roadmap gives it no code.
 */
export function milestoneTitle(t: Track, id: string, codes?: Map<string, string>): string {
  const ms = sortedMilestones(t);
  const at = ms.findIndex((m) => m.id === id);
  const m = ms[at];
  if (!m) return 'New milestone';
  const code = codes?.get(m.id);
  const span = (() => {
    if (!m.target_date) return 'no date';
    const prev = ms
      .slice(0, at)
      .filter((x) => x.target_date)
      .pop()?.target_date;
    return `${prev ? day(prev) : day(t.created_at)} – ${day(m.target_date)}`;
  })();
  return code ? `${code} · ${span}` : span;
}

/** What the viewer's role may do to a track, one flag per operation (#370: `can()`). */
export type TrackRights = {
  edit: boolean;
  addMilestone: boolean;
  check: boolean;
  draftRoadmap: boolean;
  push: boolean;
};

/**
 * A PRD's track (#339): title, owner and status edited in place, its milestones, and its
 * actions. #370 (#505): a control shows only to a role that can use it.
 */
export function TrackPanel({
  track,
  may,
  picked,
  onPick,
  onChange,
}: {
  track: Track;
  may: TrackRights;
  picked: MilestonePick | null;
  onPick: (pick: MilestonePick) => void;
  onChange: (t: Track) => void;
}) {
  const codes = useMilestoneCodes();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(track.title);
  // qa-plan-30: Escape cancels the rename and goes no further. React listens on the document
  // itself, so a React handler's stopPropagation still lets the document's other listeners
  // (InfoTip's, the Ask panel's) see the key: the form stops it natively, before the document.
  const renameForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const form = renameForm.current;
    if (!renaming || !form) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setTitle(track.title);
      setRenaming(false);
    };
    form.addEventListener('keydown', onKey);
    return () => form.removeEventListener('keydown', onKey);
  }, [renaming, track.title]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    tone: 'pass' | 'warn';
    text: string;
  } | null>(null);
  const owner = useQuery(`plan|track-owner|${track.owner_id ?? ''}`, () =>
    peopleByIds([track.owner_id]),
  );
  const ownerName = track.owner_id ? owner.data?.get(track.owner_id) : undefined;
  // qa-plan-8: Push to tracker only does something when two-way tracker sync allows writes.
  const connector = useQuery(`plan|tracker-connector|${may.push ? 'on' : 'off'}`, () =>
    may.push ? unwrap(api.GET('/v1/tracker/connector')) : Promise.resolve(null),
  );
  const pushOff = connector.data && !connector.data.writes_allowed ? connector.data.reason : null;
  const pushWhy = useId();
  const checkWhy = useId();
  const paused = track.status === 'paused';
  const health = trackHealth(track.health);
  const off = busy;
  const actions = may.check || may.draftRoadmap || may.push;
  // QD2 a: Draft roadmap opens a dialog that prices the run before it starts.
  const [starting, setStarting] = useState(false);

  async function act<T>(call: () => Promise<T>, done: (out: T) => void) {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      done(await call());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const patch = (body: Omit<Schemas['TrackPatch'], 'lock_version'>, then?: () => void) =>
    act(
      () =>
        unwrap(
          api.PATCH('/v1/tracks/{track_id}', {
            params: { path: { track_id: track.id } },
            body: { ...body, lock_version: track.lock_version },
          }),
        ),
      (t) => {
        onChange(t);
        then?.();
      },
    );
  const path = { params: { path: { track_id: track.id } } };
  const changeStatus = async (status: Status) => {
    if (status === track.status) return;
    // qa-plan-31: closing asks first, saying what it does.
    if (
      status === 'closed' &&
      !(await confirmInPage({
        action: 'Close track',
        message: `Close ${track.title}? ${CLOSE_MESSAGE}`,
        destructive: true,
      }))
    )
      return;
    await patch({ status });
  };

  return (
    <Panel
      title={
        <span data-testid="track-title" className="break-words">
          {track.title}
        </span>
      }
      testId="plan-track"
      tools={
        <>
          <Chip kind={health.kind} data-testid="track-health">
            {health.label}
          </Chip>
          {may.edit && (
            <Button variant="ghost" disabled={off} onClick={() => setRenaming(true)}>
              Rename
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3 px-4 py-3 text-base max-[600px]:px-3">
        {renaming && may.edit && (
          <form
            ref={renameForm}
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (title.trim()) void patch({ title: title.trim() }, () => setRenaming(false));
            }}
          >
            <label className={`${FIELD_LABEL} min-w-0 flex-1`}>
              Track title
              <input
                className={INPUT}
                value={title}
                maxLength={300}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
              />
            </label>
            <Button type="submit" variant="solid" disabled={off || !title.trim()}>
              Save
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setTitle(track.title);
                setRenaming(false);
              }}
            >
              Cancel
            </Button>
          </form>
        )}
        <p className="text-text2">{track.headline}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="flex min-w-0 items-center gap-2">
            <span className="text-sm font-semibold text-text2">Owner:</span>
            {/* qa-plan-30: no owner reads "not set" in plain grey, and the action is Set owner. */}
            <span
              data-testid="track-owner"
              className={`min-w-0 truncate ${track.owner_id ? 'font-semibold' : 'text-text2'}`}
              title={ownerName ? `${ownerName.name} · ${ownerName.email}` : undefined}
            >
              {ownerName
                ? `${ownerName.name} · ${ownerName.email}`
                : track.owner_id
                  ? '…'
                  : 'not set'}
            </span>
            {may.edit && (
              <Button variant="ghost" disabled={off} onClick={() => setPicking((v) => !v)}>
                {track.owner_id ? 'Change owner' : 'Set owner'}
              </Button>
            )}
          </span>
          {may.edit ? (
            <SegmentedControl<Status>
              label="Track status"
              size="sm"
              value={track.status}
              onChange={(status) => void changeStatus(status)}
              items={(['active', 'paused', 'closed'] as const).map((s) => ({
                value: s,
                label: STATUS_LABEL[s],
                disabled: off,
              }))}
            />
          ) : (
            <span data-testid="track-status" className="text-sm text-text2">
              {STATUS_LABEL[track.status]}
            </span>
          )}
        </div>
        {picking && may.edit && (
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface2 p-2.5">
            <PersonPicker
              writersOnly={false}
              autoFocus
              onPick={(p) => void patch({ owner_id: p.user_id }, () => setPicking(false))}
            />
            {track.owner_id && (
              <Button
                variant="ghost"
                className="self-start"
                onClick={() => void patch({ owner_id: null }, () => setPicking(false))}
              >
                No owner
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="border-t border-line">
        <div className="flex items-center gap-2 px-4 pt-3 pb-1 max-[600px]:px-3">
          <span className="text-sm font-semibold tracking-[0.02em] text-text2">Milestones</span>
          {may.addMilestone && (
            <Button
              variant="ghost"
              icon="plus"
              className="ml-auto"
              disabled={off}
              onClick={() => onPick({ trackId: track.id, id: null })}
            >
              Add milestone
            </Button>
          )}
        </div>
        <ul className="flex flex-col pb-2">
          {sortedMilestones(track).map((m) => {
            const on = picked?.trackId === track.id && picked.id === m.id;
            const st = MILESTONE_STATUS[m.status];
            return (
              <li key={m.id}>
                <button
                  type="button"
                  data-testid="track-milestone"
                  aria-pressed={on}
                  onClick={() => onPick({ trackId: track.id, id: m.id })}
                  className={`flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left hover:bg-surface2 max-[600px]:px-3 ${on ? 'bg-accent-soft' : ''}`}
                >
                  <span data-testid="milestone-title" className="tnum flex-none font-semibold">
                    {milestoneTitle(track, m.id, codes)}
                  </span>
                  {/* qa-plan-8: the whole name, wrapping (under the dates on a phone), never "F…". */}
                  <span
                    data-testid="milestone-name-line"
                    className="min-w-0 flex-1 break-words max-[600px]:basis-full"
                  >
                    {milestoneName(m.name)}
                  </span>
                  <span className="flex-none text-sm text-text2">
                    {HORIZON_LABEL[m.horizon]} · {plural(m.item_keys.length, 'item')}
                  </span>
                  <Chip kind={st.kind} data-testid="milestone-status">
                    {st.label}
                  </Chip>
                </button>
              </li>
            );
          })}
          {track.milestones.length === 0 && <li className="px-4 py-2 text-text2">No milestones</li>}
        </ul>
      </div>
      {(actions || result || error) && (
        <div className="flex flex-col gap-2 border-t border-line px-4 py-3 max-[600px]:px-3">
          {actions && (
            <div className="flex flex-wrap gap-2">
              {/* qa-plan-61: a paused track is not checked (its health stays Paused), so Check now
                  waits for Active and says so. */}
              {may.check && paused && (
                <span className="flex basis-full flex-wrap items-center gap-2">
                  <Button disabled aria-describedby={checkWhy} data-testid="track-check">
                    Check now
                  </Button>
                  <span id={checkWhy} className="text-sm text-text2">
                    Paused tracks are not checked. Set it Active to check it.
                  </span>
                </span>
              )}
              {may.check && !paused && (
                <Button
                  data-testid="track-check"
                  disabled={off}
                  onClick={() =>
                    void act(
                      () => unwrap(api.POST('/v1/tracks/{track_id}/monitor', path)),
                      (out) => {
                        onChange(out.overview);
                        setResult({ tone: 'pass', text: checkResult(out.changed, out.overview) });
                      },
                    )
                  }
                >
                  Check now
                </Button>
              )}
              {may.draftRoadmap && (
                <Button
                  disabled={off}
                  data-testid="track-draft-roadmap"
                  onClick={() => setStarting(true)}
                >
                  Draft roadmap from this track…
                </Button>
              )}
              {starting && (
                <StartRunDialog
                  trackId={track.id}
                  prdTitle={track.title}
                  onClose={() => setStarting(false)}
                />
              )}
              {may.push && pushOff && (
                // B-24: the disabled button keeps its reason in its (i) (one tooltip), not inline.
                <span className="inline-flex items-center gap-1">
                  <Button disabled aria-describedby={pushWhy} data-testid="track-push">
                    Push to tracker
                  </Button>
                  <span id={pushWhy} className="sr-only">
                    {pushOff}
                  </span>
                  <InfoTip label="two-way sync">{pushOff}</InfoTip>
                </span>
              )}
              {may.push && !pushOff && (
                <Button
                  data-testid="track-push"
                  disabled={off || connector.loading}
                  onClick={async () => {
                    setBusy(true);
                    setError(null);
                    setResult(null);
                    try {
                      await unwrap(api.POST('/v1/tracks/{track_id}/tracker-push', path));
                      setResult({ tone: 'pass', text: 'Sent to the tracker.' });
                    } catch (e) {
                      setResult({ tone: 'warn', text: errorMessage(e) });
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Push to tracker
                </Button>
              )}
            </div>
          )}
          {result && (
            <Notice tone={result.tone} testId="track-result">
              {result.text}
            </Notice>
          )}
          {error && <InlineError>{error}</InlineError>}
        </div>
      )}
    </Panel>
  );
}

/**
 * A milestone in the Plan inspector (#339). #370 (#505): a role that can never change it
 * sees it read only; any other role gets the editor.
 */
export function MilestoneEditor({
  track,
  milestoneId,
  canWrite,
  onSaved,
  onCancel,
}: {
  track: Track;
  milestoneId: string | null;
  canWrite: boolean;
  onSaved: (m: Milestone) => void;
  /** Leaves the editor without saving (Cancel, Escape). */
  onCancel?: () => void;
}) {
  const m = track.milestones.find((x) => x.id === milestoneId) ?? null;
  if (!canWrite) return m ? <MilestoneView track={track} m={m} /> : null;
  return <MilestoneForm track={track} m={m} onSaved={onSaved} onCancel={onCancel} />;
}

/** A milestone read only: its name, date and state as text. */
function MilestoneView({ track, m }: { track: Track; m: Milestone }) {
  const codes = useMilestoneCodes();
  const st = MILESTONE_STATUS[m.status];
  return (
    <Inspector
      eyebrow="Milestone"
      title={milestoneTitle(track, m.id, codes)}
      label={`Milestone ${milestoneName(m.name)}`}
      testId="plan-milestone"
      chips={<Chip hero>{track.title}</Chip>}
    >
      <InspectorSection>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-base">
          <dt className="text-text2">Name</dt>
          <dd data-testid="milestone-name">{milestoneName(m.name)}</dd>
          <dt className="text-text2">Horizon</dt>
          <dd>{HORIZON_LABEL[m.horizon]}</dd>
          <dt className="text-text2">Date</dt>
          <dd data-testid="milestone-date">{m.target_date ? day(m.target_date) : 'No date'}</dd>
          <dt className="text-text2">Status</dt>
          <dd>
            <Chip kind={st.kind} data-testid="milestone-state">
              {st.label}
            </Chip>
          </dd>
          <dt className="text-text2">Items</dt>
          <dd>{plural(m.item_keys.length, 'item')}</dd>
        </dl>
      </InspectorSection>
    </Inspector>
  );
}

/** The milestone editor: name, horizon, date with its verified bases, items and status. */
function MilestoneForm({
  track,
  m,
  onSaved,
  onCancel,
}: {
  track: Track;
  m: Milestone | null;
  onSaved: (m: Milestone) => void;
  onCancel?: () => void;
}) {
  const codes = useMilestoneCodes();
  const [name, setName] = useState(m?.name ?? '');
  const [horizon, setHorizon] = useState<Horizon>(m?.horizon ?? 'now');
  const [date, setDate] = useState(m?.target_date ?? '');
  const [basisIds, setBasisIds] = useState<string[]>(m?.basis_ids ?? []);
  const [itemKeys, setItemKeys] = useState<string[]>(m?.item_keys ?? []);
  const [status, setStatus] = useState<MilestoneStatus>(m?.status ?? 'planned');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // tracks-goal: a track with no PRD has no date bases (a basis is a PRD's).
  const prdSlug = track.prd?.slug;
  const bases = useQuery(`plan|bases|${prdSlug ?? ''}`, () =>
    prdSlug
      ? unwrap(
          api.GET('/v1/schedule-bases', {
            params: { query: { prd: prdSlug, status: 'verified' } },
          }),
        )
      : Promise.resolve([]),
  );
  // qa-plan-7: the track's roadmap items by name, as the Plan's table lists them (its approved
  // rows on this track), not the roadmap document's sections.
  const items = useQuery(`plan|track-items|${track.id}`, () =>
    unwrap(api.GET('/v1/plan', { params: { query: { scope: 'approved' } } })).then((p) =>
      p.items
        .filter((i) => i.track_id === track.id)
        .map((i) => ({ item_key: i.key, title: i.title, horizon: i.horizon })),
    ),
  );
  const supporting = (bases.data ?? []).filter((b) => date && b.supports_date === date);
  // A new date picks the verified bases that support exactly it.
  const pickDate = (d: string) => {
    setDate(d);
    setBasisIds((bases.data ?? []).filter((b) => b.supports_date === d).map((b) => b.id));
  };

  const off = busy;
  const toggle = (list: string[], key: string, on: boolean) =>
    on ? [...list, key] : list.filter((k) => k !== key);

  async function save() {
    setBusy(true);
    setError(null);
    const fields = {
      name: name.trim(),
      horizon,
      target_date: date || null,
      basis_ids: date ? basisIds : [],
      item_keys: itemKeys,
    };
    try {
      const out = m
        ? await unwrap(
            api.PATCH('/v1/milestones/{milestone_id}', {
              params: { path: { milestone_id: m.id } },
              body: { ...fields, status, lock_version: m.lock_version },
            }),
          )
        : await unwrap(
            api.POST('/v1/tracks/{track_id}/milestones', {
              params: { path: { track_id: track.id } },
              body: fields,
            }),
          );
      onSaved(out);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Inspector
      eyebrow={m ? 'Milestone' : 'New milestone'}
      title={m ? milestoneTitle(track, m.id, codes) : undefined}
      label={m ? `Milestone ${milestoneName(m.name)}` : 'New milestone'}
      testId="plan-milestone"
      chips={<Chip hero>{track.title}</Chip>}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={(e) => {
          // qa-plan-30: Escape cancels the edit, as Cancel does.
          if (e.key !== 'Escape' || !onCancel) return;
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }}
      >
        <InspectorSection>
          <div className="flex flex-col gap-3">
            <label className={FIELD_LABEL}>
              Name
              <input
                className={INPUT}
                value={name}
                maxLength={200}
                disabled={off}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className={FIELD_LABEL}>
              Horizon
              <SegmentedControl<Horizon>
                label="Horizon"
                size="sm"
                // qa4-plan-18: the segments share the field's width, never bunched left in a wide box.
                fill
                value={horizon}
                onChange={setHorizon}
                items={HORIZONS.map((h) => ({
                  value: h,
                  label: HORIZON_LABEL[h],
                  disabled: off,
                }))}
              />
            </div>
            <label className={FIELD_LABEL}>
              Date
              <input
                type="date"
                className={INPUT}
                value={date}
                disabled={off}
                onChange={(e) => pickDate(e.target.value)}
              />
            </label>
            {/* #1586: bases still loading or failed never read as none. */}
            {date &&
              (bases.error ? (
                <LoadError
                  what="the estimates"
                  error={bases.error}
                  onRetry={() => void bases.reload()}
                />
              ) : !bases.data ? (
                <Loading />
              ) : supporting.length ? (
                <fieldset className="flex flex-col gap-1">
                  <legend className="text-sm font-semibold text-text2">Verified by</legend>
                  {supporting.map((b) => (
                    <label key={b.id} className="flex items-center gap-2 text-base">
                      <input
                        type="checkbox"
                        checked={basisIds.includes(b.id)}
                        disabled={off}
                        onChange={(e) => setBasisIds((ids) => toggle(ids, b.id, e.target.checked))}
                      />
                      {b.reference} · {BASIS_KIND[b.kind]}
                    </label>
                  ))}
                </fieldset>
              ) : (
                <p data-testid="milestone-no-basis" className="text-sm text-warn">
                  No verified basis for this date.{' '}
                  <InfoTip label="the basis" align="start">
                    No verified estimate, capacity or commitment supports this date. Oracle never
                    invents dates.
                  </InfoTip>
                </p>
              ))}
            {m && (
              <div className={FIELD_LABEL}>
                Status
                <SegmentedControl<MilestoneStatus>
                  label="Milestone status"
                  size="sm"
                  // qa4-plan-18: the segments share the field's width, never bunched left in a wide box.
                  fill
                  value={status}
                  onChange={setStatus}
                  items={(['planned', 'done', 'dropped'] as const).map((s) => ({
                    value: s,
                    label: MILESTONE_STATUS[s].label,
                    disabled: off,
                  }))}
                />
              </div>
            )}
          </div>
        </InspectorSection>
        <InspectorSection label="Items">
          <div
            role="group"
            aria-label="Items"
            className="flex max-h-60 flex-col gap-1 overflow-y-auto"
          >
            {items.error && <span className="text-text2">{items.error}</span>}
            {items.data?.length === 0 && <span className="text-text2">No roadmap items yet</span>}
            {items.data?.map((i) => (
              <label key={i.item_key} className="flex min-w-0 items-center gap-2 text-base">
                <input
                  type="checkbox"
                  checked={itemKeys.includes(i.item_key)}
                  disabled={off}
                  onChange={(e) =>
                    setItemKeys((keys) => toggle(keys, i.item_key, e.target.checked))
                  }
                />
                <span className="min-w-0 flex-1 truncate" title={i.title}>
                  {i.title}
                </span>
                <span className="flex-none text-sm text-text2">{HORIZON_LABEL[i.horizon]}</span>
              </label>
            ))}
          </div>
        </InspectorSection>
        <InspectorSection>
          <div className="flex flex-col gap-2">
            {/* qa-plan-34: as every dialog: Cancel on the left, the primary action on the right. */}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onCancel && (
                <Button variant="ghost" disabled={off} onClick={onCancel}>
                  Cancel
                </Button>
              )}
              <Button type="submit" variant="solid" disabled={off || !name.trim()}>
                {m ? 'Save milestone' : 'Add milestone'}
              </Button>
            </div>
            {error && <InlineError>{error}</InlineError>}
          </div>
        </InspectorSection>
      </form>
    </Inspector>
  );
}
