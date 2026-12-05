'use client';

import { useId, useState } from 'react';

import { Button, Chip, FilterChips, InfoTip, Panel } from '@/components/ds';
import { ErrorNote, INPUT, LoadError, Loading } from '@/components/ui';
import { api, unwrap } from '@/lib/api/client';
import { useMe } from '@/lib/me';
import { Link } from '@/lib/nav';
import { errorMessage } from '@/lib/use-query';

import { CompanyEmpty } from '../../_empty';

import {
  FINDING_LABEL,
  FINDING_STATES,
  canReopen,
  canWaive,
  shortDate,
  subjectHref,
  subjectLinkLabel,
  subjectName,
  type Finding,
  type FindingState,
  type Stack,
} from './lib';

/** Waive a finding with a reason (the reason is required, as the API); Plan items use it too. */
export function WaiveForm({
  finding,
  onWaived,
  onCancel,
}: {
  finding: Pick<Finding, 'id'>;
  onWaived: (f: Finding) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function waive() {
    setBusy(true);
    setError(null);
    try {
      const out = await unwrap(
        api.POST('/v1/strategy/findings/{finding_id}/waive', {
          params: { path: { finding_id: finding.id } },
          body: { reason: reason.trim() },
        }),
      );
      onWaived(out);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <div
      role="group"
      aria-label="Waive finding"
      className="mt-2 flex flex-col gap-2 rounded-button bg-surface2 p-3"
    >
      <label htmlFor={`${id}-reason`} className="text-sm font-semibold text-text">
        Why waive it?
      </label>
      <textarea
        id={`${id}-reason`}
        data-autofocus
        rows={2}
        className={INPUT}
        value={reason}
        maxLength={2000}
        onChange={(e) => setReason(e.target.value)}
        placeholder="The reason stays with the finding."
      />
      {error && <ErrorNote>{error}</ErrorNote>}
      {/* qa-plan-34: as every dialog: Cancel on the left, the primary action on the right. */}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy || !reason.trim()} onClick={waive}>
          {busy ? 'Waiving…' : 'Waive finding'}
        </Button>
      </div>
    </div>
  );
}

/**
 * One finding: what it is; about what, on its own full line (pass F F-12, F-43); since when,
 * with the link that opens its subject and Waive. Until the stack answers the subject is a
 * placeholder, never its raw reference (F-13).
 */
export function FindingRow({
  finding: f,
  stack,
  onWaived,
  testId = 'finding-row',
}: {
  finding: Finding;
  stack: Stack | undefined;
  onWaived: (f: Finding) => void;
  testId?: string;
}) {
  const { can } = useMe();
  const [waiving, setWaiving] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function reopen() {
    setReopening(true);
    setError(null);
    try {
      onWaived(
        await unwrap(
          api.POST('/v1/strategy/findings/{finding_id}/reopen', {
            params: { path: { finding_id: f.id } },
          }),
        ),
      );
    } catch (e) {
      setError(errorMessage(e));
      setReopening(false);
    }
  }
  const href = subjectHref(f, stack);
  const draft = f.detail?.draft === true;
  return (
    <li
      data-testid={testId}
      data-kind={f.kind}
      data-status={f.status}
      className="border-t border-line px-4 py-3 first:border-t-0 max-[600px]:px-3"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-text">{FINDING_LABEL[f.kind]}</span>
        {f.severity === 'high' && <Chip kind="crit">High</Chip>}
      </div>
      <p className="mt-0.5 min-w-0 text-text2 [overflow-wrap:break-word]">
        {stack ? (
          <>
            <span data-testid="finding-subject" className="block">
              {subjectName(f, stack)}
              {draft && <span className="ml-1.5 text-sm">(draft)</span>}
            </span>
          </>
        ) : (
          <span
            aria-hidden="true"
            className="inline-block h-3.5 w-32 animate-pulse rounded bg-surface2 align-middle"
          />
        )}
      </p>
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="tnum text-sm text-text2">Since {shortDate(f.first_seen_at)}</span>
        {href && stack && (
          <Link href={href} className="text-sm font-medium text-accent-ink hover:underline">
            {subjectLinkLabel(f, stack)}
          </Link>
        )}
        {canWaive(f, can) && !waiving && (
          <Button variant="ghost" onClick={() => setWaiving(true)}>
            Waive
          </Button>
        )}
        {/* pass F F-41: a waiver can be taken back. */}
        {canReopen(f, can) && (
          <Button variant="ghost" disabled={reopening} onClick={reopen}>
            {reopening ? 'Reopening…' : 'Reopen'}
          </Button>
        )}
      </div>
      {f.status === 'waived' && f.waive_reason && (
        <p className="mt-1 text-sm text-text2">
          Waived {shortDate(f.waived_at)}: {f.waive_reason}
        </p>
      )}
      {f.status === 'resolved' && (
        <p className="mt-1 text-sm text-text2">Resolved {shortDate(f.resolved_at)}</p>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      {waiving && <WaiveForm finding={f} onCancel={() => setWaiving(false)} onWaived={onWaived} />}
    </li>
  );
}

/** The drift findings, Open · Waived · Resolved. Drift is advisory: nothing waits on a finding. */
export function DriftList({
  state,
  onState,
  rows,
  loading,
  error,
  onRetry,
  counts,
  stack,
  onWaived,
}: {
  state: FindingState;
  onState: (s: FindingState) => void;
  rows: Finding[] | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** How many findings each state's list holds, so a chip counts what its list shows. */
  counts: Partial<Record<FindingState, number>>;
  stack: Stack | undefined;
  onWaived: (f: Finding) => void;
}) {
  return (
    <Panel
      title="Drift"
      testId="drift-list"
      tools={
        <InfoTip label="strategy drift" align="end">
          Oracle checks every day, and after a strategy, vision, roadmap or goal changes, whether
          the goals follow from the strategy and the roadmap from the goals. Drift is advisory:
          nothing waits on a finding. Waive one with a reason and it stays waived until its subject
          changes again.
        </InfoTip>
      }
    >
      {/* qa-company-52: 8 px between the chips, as elsewhere. */}
      <div className="border-b border-line px-4 py-3 max-[600px]:px-3 [&>[role=group]]:gap-2">
        <FilterChips
          label="Finding state"
          testId="finding-state"
          items={FINDING_STATES.map((s) => ({
            value: s.value,
            label: s.label,
            count: counts[s.value],
          }))}
          value={state}
          onChange={onState}
        />
      </div>
      {/* F-1: a list that did not load says so, with Try again, and nothing under it. */}
      {error ? (
        <div className="px-4 pt-3 max-[600px]:px-3">
          <LoadError what="the drift findings" error={error} onRetry={onRetry} />
        </div>
      ) : !rows && loading ? (
        <div className="px-4 py-3">
          <Loading />
        </div>
      ) : rows && rows.length === 0 ? (
        // qa-company-23: the same empty state as the cards and the stack (bold title, narrow text).
        <CompanyEmpty
          testId="drift-empty"
          title={
            state === 'open'
              ? 'No open findings'
              : state === 'waived'
                ? 'Nothing waived'
                : 'Nothing resolved'
          }
        >
          {/* qa-company-13: an empty list still says what Drift looks for; pass F F-45: in one line, the rest behind the (i). */}
          {state === 'open' ? (
            <span data-testid="drift-what">
              {/* #1590: what shows here sits behind the (i). */}
              <InfoTip label="what shows here" align="end" testId="strategy-drift-tip">
                Goals and items that do not follow the strategy show here.
              </InfoTip>{' '}
              <InfoTip label="drift" align="end">
                Oracle checks every day that each goal follows from the product strategy and each
                roadmap item from a goal, and that the vision and strategy are reviewed on time.
              </InfoTip>
            </span>
          ) : state === 'waived' ? (
            <>
              Waived findings show here.{' '}
              <InfoTip label="waived findings" align="end">
                A finding someone waived with a reason stays here until its subject changes again.
              </InfoTip>
            </>
          ) : (
            <>
              Cleared findings show here.{' '}
              <InfoTip label="resolved findings" align="end">
                A finding clears once its goal or item lines up with the strategy again.
              </InfoTip>
            </>
          )}
        </CompanyEmpty>
      ) : (
        <ul>
          {(rows ?? []).map((f) => (
            <FindingRow key={f.id} finding={f} stack={stack} onWaived={onWaived} />
          ))}
        </ul>
      )}
    </Panel>
  );
}
