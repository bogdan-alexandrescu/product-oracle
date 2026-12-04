/**
 * Mock of the roadmap alignment and product track routes (api/oracle/roadmap/router.py,
 * CR-11) for VITE_API_MOCKS=1: roadmap items traced to their PRD version, the
 * read-only alignment report, verified schedule bases, tracker records, tracks with
 * their overview and monitoring, milestones (a date only with a verified basis that
 * supports it), the tracker plan and the disabled two-way gate.
 *
 * Seeded on the usage-alerts PRD and the usage-alerts-roadmap built from it. Simplified
 * on purpose: health, drift and staleness follow the API's rules, not its every message.
 * Synthetic placeholders only. Reads need a viewer; writes an approver, as in the API.
 */
import type { Schemas } from '@/lib/api/client';
import type {
  AcceptDateOut,
  InboxTrack,
  TrackAlertAction,
  TrackAlertOut,
  TrackerRecordEventOut,
} from '@/lib/api/track-alerts';
import { calendarDay } from '@/lib/dates';
import { milestoneName } from '@/lib/milestone-code';

import { APPROVED_ROADMAP_SCENARIO, TRAILS_BASES, TRAILS_PRD_SLUG } from './approved-roadmap';
import { companyDayIso } from './connections';
import { mockUuid, seeded, stableUuid } from './ids';
import { codedTitle, prdCode } from './item-code';
import { prdRanker } from './prd-rank';
import { diffItems, snapshot } from './roadmap-diff';
import itemsFixture from './roadmap-items.json';
import { reply } from './typed';

import type { PlanEditItem, PlanEditsDb } from './plan-edits';

type Role = 'viewer' | 'commenter' | 'approver' | 'owner';
type Item = Schemas['RoadmapItemOut'];
// tracks-goal: a track holds many PRDs, or none (api/oracle/roadmap/models.py ``track_prds``):
// ``prd_id`` is its first (null: none); ``extra_prd_ids`` any further ones, in the order they joined.
type Track = {
  id: string;
  prd_id: string | null;
  extra_prd_ids?: string[];
  roadmap_id: string | null;
  title: string;
  status: Schemas['TrackOverview']['status'];
  owner_id: string | null;
  started_version: number;
  current_version: number;
  lock_version: number;
  created_at: string;
  monitored_at: string | null;
  monitor: Record<string, unknown>;
  plan?: boolean;
};
type Milestone = Schemas['MilestoneOut'];
type Basis = Schemas['ScheduleBasisOut'];
type TrackerRecord = Schemas['TrackerRecordOut'];
type Change = Schemas['TrackChange'] & { track_id: string };

interface Doc {
  id: string;
  slug: string;
  title: string;
  kind?: string | null;
  status?: string;
  updated_at?: string;
}
interface Version {
  id: string;
  document_id: string;
  number: number;
  approved_at?: string | null;
  created_at?: string;
  source?: Schemas['VersionSource'] | null;
  sections: { section_key: string; heading: string; level: number; content_hash: string }[];
}

export interface RoadmapDb {
  /** Items by roadmap version id. */
  items: Record<string, Item[]>;
  tracks: Track[];
  milestones: Milestone[];
  bases: Basis[];
  records: TrackerRecord[];
  changes: Change[];
  /** F2: track alerts (seeded only in the "track-alerts" scenario, so other specs' Inbox counts stay). */
  alerts?: StoredAlert[];
  /** The freshness of a Plan item the roadmap version has no row for (the alerts scenarios' stale item), by key. */
  freshness?: Record<string, Item['freshness']>;
  /** "stale-rule": the Ground Truth features a Plan item is traced to, by the item's key (their ids). */
  traces?: Record<string, string[]>;
  /** The stale reasons a change of meaning gave a Plan item (markTraced), by key; names: the refs in them. */
  stale?: Record<string, { reasons: string[]; names: Record<string, string> }>;
  /** plan-open-from-simple "plan-same-key": the Annual billing roadmap draft holds a key Usage alerts' roadmap holds too. */
  same_key?: boolean;
  /**
   * "plan-section-code", "plan-section-linked" and "plan-section-feature": the approved plan has an item from the PRD's section f-31
   * (SECTION_CODE_ITEM), "linked" to SECTION_LINK_FEATURE too. The one source the plan and Edit plan's base read.
   */
  section_code?: 'plain' | 'linked';
  /** "plan-two-roadmaps": Edit plan's mock seeds TWO_ROADMAPS (seedTwoRoadmaps). */
  two_roadmaps?: boolean;
  /** F2: tracker record history, one row per changed field. */
  recordEvents?: (TrackerRecordEventOut & { record_id: string })[];
  /** F2: dates accepted from the tracker, by item key, with the reference of the basis they rest on (the Plan row reads them). */
  accepted?: Record<string, { day: string; reference: string }>;
  /** qa5-plan-at-risk: open critical hard blockers on items, by item key (the API's "blocked" reason detail). */
  critical?: Record<string, string>;
}

export interface RoadmapContext {
  userId: string;
  role: Role;
  /** A3: the caller carries the engineering lead flag (they may record and withdraw date bases). */
  engineeringLead?: boolean;
  /** F3: some member carries the flag (an approver's basis then waits as proposed). */
  leadNamed?: boolean;
  /** F2 Ask's pre-fill: the company's engineering lead when exactly one active member carries the flag. */
  onlyLead?: Schemas['PersonOut'] | null;
  /** How the caller is named (F2: "Kept by <name>"). */
  userName?: string;
  documents: Doc[];
  versions: Version[];
  /** The mock approver's id (who proposed the seeded basis). */
  approverId?: string;
  /** E3b: the PRD drafts' items-only roadmaps (./draft-roadmap.ts), for draft refs. */
  drafts?: () => readonly DraftItems[];
  /** H11 Watch the roadmap, read per request: Re-plan from Draft, Accept new date at Recommend. */
  roadmapWatch?: () => 'observe' | 'draft' | 'recommend' | 'act';
}

/** A PRD version's draft roadmap as the diff reads it (./draft-roadmap.ts DraftRow). */
export interface DraftItems {
  document_id: string;
  version: number;
  status: string;
  ready_at: string | null;
  items: Item[];
}

const RANK: Record<Role, number> = { viewer: 0, commenter: 1, approver: 2, owner: 3 };
const AT = '2026-10-19T09:00:00Z';
const OFF_REASON =
  'Two-way tracker sync is off: Oracle makes no tracker writes. Use the read-only alignment report.';
const UNVERIFIED =
  'a dated milestone needs a verified estimate, capacity or commitment (basis_ids); Oracle never invents dates';
// The API's texts for an item's refused date (api/oracle/roadmap/schedule.py).
// #396: where a person records a date basis (api/oracle/wording.py RECORD_DATE_BASIS).
const RECORD_DATE_BASIS = 'add a date source on Plan › Dates (or ask the engineering lead to)';
const DATE_UNVERIFIED = `a date needs a verified estimate, capacity or commitment recorded for this PRD (and item) that supports it (${RECORD_DATE_BASIS}); Oracle never invents dates`;
const OUTSIDE_NOW = 'dated milestones belong only in now; the date was dropped';
/** The mock scenario (MOCK_SCENARIO_KEY) whose roadmap items carry every field the Items tab shows (E2). */
export const ITEMS_SCENARIO = 'roadmap-items';
/** F3 Date bases: commenter@example.com is the engineering lead, a basis waits for them. */
export const DATE_BASES_SCENARIO = 'date-bases';
/**
 * build-review review (Walk 1): "date-bases" with usage-alerts-roadmap v1 not yet approved
 * and its GA date written 03/04/2027, which reads as Mar 4 or Apr 3, 2027: ENG-413 backs
 * Mar 4 only, so the date waits for a source for Apr 3.
 */
export const TWO_WAY_DATES_SCENARIO = 'two-way-dates';
/** date-warnings-honest review: "date-bases" with the unbacked GA date (Dec 15) written for a second item too. */
export const SHARED_DATE_SCENARIO = 'shared-date';
/** date-warnings-honest review: "date-bases" whose summary also writes dates that are not schedule claims. */
export const NOT_CLAIMS_SCENARIO = 'not-claims';
/** The summary line the "not-claims" scenario adds: its own day, a quoted source, a quarter's range. */
export const NOT_CLAIMS_LINE =
  'Updated 2026-11-03. The courier said "pickups start 2027-02-09". Work runs Q1 (2027-01-01 – 2027-03-31).';
/** The GA date as the "two-way-dates" scenario writes it, and the reading ENG-413 backs. */
export const TWO_WAY_GA = { written: '03/04/2027', backed: '2027-03-04' } as const;
/** walkb-roadmap review 5e: a verified basis on the Simple roadmap's "alert-rules" item, as an engineering dates run records one for a roadmap built from a PRD. */
export const SIMPLE_ITEM_BASIS_SCENARIO = 'simple-item-basis';
/** #396: the default company, GA's date with no basis, and usage-alerts-roadmap v1 carrying the API's date and citation warnings. */
export const VERSION_WARNINGS_SCENARIO = 'version-warnings';
/** The mock scenario whose usage-alerts-roadmap v2 moved, added and dropped one item each since the approved v1 (E3). */
export const DIFF_SCENARIO = 'roadmap-diff';
/**
 * The owner's walk (P11): usage-alerts-roadmap was approved a week ago and the PRD has had a
 * new version since; an earlier rule marked every item with no PRD section of its own stale
 * for that ("the PRD has a new version (2)"), and one item's own section changed. Only that one
 * is stale (oracle.roadmap.staleness.is_stale).
 */
export const PLAN_STALE_SCENARIO = 'plan-stale';
/** The mock scenario whose usage-alerts v2 draft moved and added one item against the approved usage-alerts-roadmap v1 (E3b). */
export const APPROVED_PLAN_SCENARIO = 'approved-plan';
/** Only usage-alerts-roadmap v1 approved (it is in review by default): specs on the approved plan. */
export const ALERTS_APPROVED_SCENARIO = 'alerts-approved';
/**
 * Edit plan's codes (codes.clash, section=...): "alerts-approved" with one more approved item,
 * "F-31 Alert routing by team", imported from the PRD's section f-31, and a Ground Truth
 * feature F-31 Alert routing by team to link an added item to.
 */
export const PLAN_SECTION_CODE_SCENARIO = 'plan-section-code';
/** "plan-section-code" with the approved item from section f-31 linked to another Ground Truth feature, Alert routing rules. */
export const PLAN_SECTION_LINKED_SCENARIO = 'plan-section-linked';
/** "plan-section-linked" with no Ground Truth feature F-31: Alert routing rules takes F-31 from its approved item's section. */
export const PLAN_SECTION_FEATURE_SCENARIO = 'plan-section-feature';
/**
 * Edit plan's codes (codes.feature_reads): "alerts-approved" and two more roadmaps, each with a published version whose item of the
 * Ground Truth feature Setup checklist comes from another PRD section: the Billing roadmap's from f-41, then the Invoices roadmap's
 * from f-42 (TWO_ROADMAPS).
 */
export const PLAN_TWO_ROADMAPS_SCENARIO = 'plan-two-roadmaps';
/** qa5-plan-at-risk: "alignment-report" with the Plan's track off track for a critical blocker, nothing slipping. */
export const REPORT_OFF_TRACK_SCENARIO = 'report-off-track';
/** qa5-plan-at-risk review: "alignment-report" with no First release track milestone; the Plan's Now items name it. */
export const REPORT_ITEM_MILESTONE_SCENARIO = 'report-item-milestone';
/** #1960 round 6: First release stored with a number of its own ("M1 First release"), as a PRD's import keeps it; the
 * Simple roadmap read lists it by its id with its roadmap code (another milestone is M1). */
export const PLAN_OWN_NUMBER_SCENARIO = 'plan-own-number';
/** tracks-goal: GET /v1/tracks with the Plan's track holding a second PRD (Annual billing) and a third track with none. */
export const TRACK_PRDS_SCENARIO = 'track-prds';

const now = () => new Date().toISOString();
// The company's day (its time zone), as oracle.company_time.company_today (qa-shell-6).
const today = () => companyDayIso(new Date());
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
const notFound = (what: string) => json(404, { detail: `${what} not found` });

const connector = (): Schemas['TrackerConnectorOut'] => ({
  two_way_enabled: false,
  writes_allowed: false,
  read_only_alignment: true,
  reason: OFF_REASON,
});

function latest(ctx: RoadmapContext, docId: string, approved = false): Version | undefined {
  return ctx.versions
    .filter((v) => v.document_id === docId && (!approved || v.approved_at))
    .sort((a, b) => b.number - a.number)[0];
}

/** O5 "sharing": a version's items, one per level-3 section under Now, Next and Later, on no track. */
export function sectionItems(
  ctx: Pick<RoadmapContext, 'documents' | 'versions'>,
  v: Version,
): Item[] {
  return itemsFor(ctx as RoadmapContext, v, null);
}

/** One item per level-3 section under Now, Next and Later, traced to the PRD section it links. */
function itemsFor(ctx: RoadmapContext, roadmap: Version, trackId: string | null): Item[] {
  const prd = roadmap.source
    ? ctx.versions.find((v) => v.id === roadmap.source!.version_id)
    : undefined;
  const prdDoc = prd && ctx.documents.find((d) => d.id === prd.document_id);
  let horizon: Item['horizon'] | null = null;
  const out: Item[] = [];
  for (const s of roadmap.sections) {
    if (s.level === 2)
      horizon = (['now', 'next', 'later'] as const).find((h) => h === s.section_key) ?? null;
    if (s.level !== 3 || !horizon) continue;
    const prdKey = s.section_key.replace(/^item-/, '');
    const section = prd?.sections.find((x) => x.section_key === prdKey);
    out.push({
      id: mockUuid(),
      item_key: s.section_key,
      position: out.length,
      title: s.heading,
      outcome: null,
      horizon,
      milestone: horizon === 'now' ? { name: 'First release' } : null,
      freshness: 'fresh',
      stale_reasons: [],
      stale_since: null,
      caused_by_change_id: null,
      prd: {
        document: prdDoc
          ? {
              id: prdDoc.id,
              slug: prdDoc.slug,
              title: prdDoc.title,
              version: prd!.number,
              approved: !!prd!.approved_at,
            }
          : null,
        section_key: section ? prdKey : null,
        section_hash: section?.content_hash ?? null,
        link: prdDoc
          ? `/documents/${prdDoc.slug}/v/${prd!.number}${section ? `#${prdKey}` : ''}`
          : null,
      },
      track_id: trackId,
      feature: null,
      requirements: [],
      blockers: [],
      trace: [],
      depends_on: [],
      depends_titles: {},
      validation_gates: [],
      economics: {},
      priority: null,
      confidence: null,
      engineering: [],
      note: null,
    });
  }
  return out;
}

/**
 * The roadmap data. In the "roadmap-items" scenario (E2), usage-alerts-roadmap v1's items are
 * those of ./roadmap-items.json, the fixture api/tests/test_roadmap_items_contract.py checks
 * against the API, with the mock's own ids; the default seed has no dates and nothing stale
 * (lib/api/mock/roadmap.test.ts expects the track on track).
 */
export function seedRoadmap(
  ctx: RoadmapContext,
  scenario?: string | null,
  opts: { plan?: boolean; proposed?: string } = {},
): RoadmapDb {
  const withItems = scenario === ITEMS_SCENARIO;
  const withDiff = scenario === DIFF_SCENARIO;
  const twoWay = scenario === TWO_WAY_DATES_SCENARIO;
  const noGaBasis =
    scenario === DATE_BASES_SCENARIO ||
    scenario === SHARED_DATE_SCENARIO ||
    scenario === NOT_CLAIMS_SCENARIO ||
    scenario === VERSION_WARNINGS_SCENARIO ||
    twoWay;
  const planStale = scenario === PLAN_STALE_SCENARIO;
  const simpleItemBasis = scenario === SIMPLE_ITEM_BASIS_SCENARIO;
  const trails = scenario === APPROVED_ROADMAP_SCENARIO;
  const sameKey = scenario === PLAN_SAME_KEY_SCENARIO;
  const sectionCode =
    scenario === PLAN_SECTION_CODE_SCENARIO || scenario === INBOX_UX_SCENARIO
      ? 'plain'
      : scenario === PLAN_SECTION_LINKED_SCENARIO || scenario === PLAN_SECTION_FEATURE_SCENARIO
        ? 'linked'
        : null;
  const twoRoadmaps = scenario === PLAN_TWO_ROADMAPS_SCENARIO;
  const key =
    withItems ||
    withDiff ||
    noGaBasis ||
    planStale ||
    simpleItemBasis ||
    trails ||
    sameKey ||
    sectionCode ||
    twoRoadmaps
      ? `roadmap:${scenario}`
      : 'roadmap';
  return seeded(key, () => {
    const db: RoadmapDb = {
      items: {},
      tracks: [],
      milestones: [],
      bases: [],
      records: [],
      changes: [],
      ...(sameKey ? { same_key: true } : {}),
      ...(sectionCode ? { section_code: sectionCode } : {}),
      ...(twoRoadmaps ? { two_roadmaps: true } : {}),
    };
    const prd = ctx.documents.find((d) => d.slug === 'usage-alerts');
    const roadmap = ctx.documents.find((d) => d.slug === 'usage-alerts-roadmap');
    const accepted = prd && latest(ctx, prd.id, true);
    if (!prd || !accepted) return db;
    const track: Track = {
      id: mockUuid(),
      prd_id: prd.id,
      roadmap_id: roadmap?.id ?? null,
      title: prd.title,
      status: 'active',
      owner_id: null,
      started_version: accepted.number,
      current_version: accepted.number,
      lock_version: 1,
      created_at: AT,
      monitored_at: null,
      monitor: {},
    };
    // qa-plan-1: in the app (not the roadmap-only scenarios), the track reads the Plan's items.
    const alertsScenario =
      scenario === TRACK_ALERTS_SCENARIO ||
      scenario === TRACK_ALERTS_MANY_SCENARIO ||
      scenario === TRACK_ALERTS_ACTIONS_SCENARIO ||
      scenario === TRACK_ALERTS_HISTORY_SCENARIO ||
      scenario === TRACK_ALERTS_STALE_SCENARIO ||
      scenario === TRACK_ALERTS_STALE_REMOVED_SCENARIO;
    const staleScenario =
      scenario === TRACK_ALERTS_STALE_SCENARIO || scenario === TRACK_ALERTS_STALE_REMOVED_SCENARIO;
    if (opts.plan && !withItems && !withDiff && !planStale && !alertsScenario) track.plan = true;
    db.tracks.push(track);
    // The owner's report (Nov 23): the Plan's Weekly alert digest is flagged (its reasons say it
    // may be out of date) with no stale alert on its track: its panel settles it all the same.
    (db.freshness ??= {})['alert-digest'] = 'potentially_stale';
    if (scenario === STALE_RULE_SCENARIO) {
      db.traces = { 'slack-alerts': opts.proposed ? [opts.proposed] : [] };
      db.alerts = [
        staleAlert(
          track.id,
          'alert-digest',
          'Weekly alert digest',
          'PRD section Digest changed in version 2',
        ),
      ];
    }
    if (scenario === INBOX_UX_SCENARIO)
      db.alerts = [
        staleAlert(
          track.id,
          'alert-routing',
          'F-31 Alert routing by team',
          '5 Ground Truth items changed; PRD section Behaviour changed in version 2',
        ),
        staleAlert(
          track.id,
          'alert-digest',
          'Weekly alert digest',
          'PRD section Digest changed in version 2',
        ),
      ];
    if (scenario === PLAN_APPROVE_STALE_SCENARIO)
      (db.alerts ??= []).push({
        id: stableUuid('track-alert/alert-digest/stale'),
        track_id: track.id,
        item_key: 'alert-digest',
        item_title: 'Weekly alert digest',
        kind: 'stale',
        detail: 'PRD section Digest changed in version 2',
        data: { freshness: 'potentially_stale' },
        state: 'open',
        opened_at: '2026-10-20T15:06:00Z',
        kept_by: null,
        kept_by_name: null,
        kept_at: null,
        note: null,
        resolved_at: null,
      });
    const rv = roadmap && latest(ctx, roadmap.id);
    if (rv) db.items[rv.id] = itemsFor(ctx, rv, track.id);
    // The stale-marks walk: an item depending on one this version has no row for (named, never its key).
    if (staleScenario && rv?.id && db.items[rv.id]?.[0])
      db.items[rv.id]![0]!.depends_on = ['team-budgets'];
    // O4 'document dates': the roadmap's Beta date rests on ENG-412; its GA date's basis
    // (ENG-413) was withdrawn, so the version view marks it "date withdrawn". In the
    // "plan-decider" scenario (#346) and "plan-timeline-edit" it stands, so a version proposed
    // from it can be approved.
    // F3 "date-bases": GA's date has no basis at all (unverified), and an approver's
    // ENG-420 waits for the engineering lead.
    const ga =
      scenario === 'plan-decider' ||
      scenario === 'plan-timeline-edit' ||
      scenario === PLAN_APPROVE_STALE_SCENARIO
        ? 'verified'
        : 'withdrawn';
    const seeds = twoWay
      ? ([
          ['ENG-412', '2026-11-30', 'verified'],
          ['ENG-413', TWO_WAY_GA.backed, 'verified'],
        ] as const)
      : noGaBasis
        ? ([
            ['ENG-412', '2026-11-30', 'verified'],
            ['ENG-420', '2027-01-15', 'proposed'],
          ] as const)
        : ([
            ['ENG-412', '2026-11-30', 'verified'],
            ['ENG-413', '2026-12-15', ga],
          ] as const);
    // qa4-plan-31: the Plan's "Threshold alerts on spend" reads Nov 20 verified from ENG-402, so
    // that basis is on Dates too (for that item), as the API's plan reads it from a verified basis.
    const all: (readonly [
      reference: string,
      day: string,
      status: 'verified' | 'proposed' | 'withdrawn',
      itemKey?: string,
    ])[] = [
      ...seeds,
      ...(track.plan ? ([['ENG-402', '2026-11-20', 'verified', 'threshold-alerts']] as const) : []),
      ...(simpleItemBasis ? ([['ENG-450', '2026-12-04', 'verified', 'alert-rules']] as const) : []),
    ];
    for (const [reference, day, status, itemKey] of all) {
      const proposed = status === 'proposed';
      db.bases.push({
        id: mockUuid(),
        kind: 'estimate',
        reference,
        supports_date: day,
        detail: null,
        prd_document_id: prd.id,
        item_key: itemKey ?? null,
        tracker_key: null,
        tracker_record_id: null,
        status,
        note: null,
        proposed_by: proposed ? (ctx.approverId ?? null) : null,
        proposed_at: proposed ? AT : null,
        verified_by: proposed ? null : ctx.userId,
        verified_at: proposed ? null : AT,
        withdrawn_by: status === 'withdrawn' ? ctx.userId : null,
        withdrawn_at: status === 'withdrawn' ? AT : null,
        withdrawn_reason: status === 'withdrawn' ? 'The team re-estimated' : null,
        rejected_by: null,
        rejected_at: null,
        rejected_reason: null,
        created_at: AT,
      });
    }
    // approved-roadmap-to-simple: Example trails' dates rest on Trail maps' verified estimates.
    const trailPrd = trails ? ctx.documents.find((d) => d.slug === TRAILS_PRD_SLUG) : undefined;
    if (trailPrd) {
      for (const [reference, day] of TRAILS_BASES) {
        db.bases.push({
          id: mockUuid(),
          kind: 'estimate',
          reference,
          supports_date: day,
          detail: null,
          prd_document_id: trailPrd.id,
          item_key: null,
          tracker_key: null,
          tracker_record_id: null,
          status: 'verified',
          note: null,
          proposed_by: null,
          proposed_at: null,
          verified_by: ctx.userId,
          verified_at: AT,
          withdrawn_by: null,
          withdrawn_at: null,
          withdrawn_reason: null,
          rejected_by: null,
          rejected_at: null,
          rejected_reason: null,
          created_at: AT,
        });
      }
    }
    // F3 "date-bases": the tracker record a basis may be recorded from (the GA date's issue).
    if (scenario === DATE_BASES_SCENARIO) {
      db.records.push({
        id: mockUuid(),
        tracker: 'linear',
        external_ref: 'ENG-431',
        title: 'Alerts in the team chat',
        url: 'https://tracker.example.com/ENG-431',
        track_id: track.id,
        item_key: 'slack-alerts',
        state: 'todo',
        raw_status: null,
        estimate: null,
        estimate_unit: null,
        target_date: '2026-12-15',
        observed_at: AT,
        recorded_by: ctx.userId,
        created_at: AT,
        updated_at: AT,
      } as TrackerRecord);
    }
    // qa-plan-32: on the Plan, First release is the Plan's Now items, on Nov 30 as ENG-412 verifies.
    const eng412 = db.bases.find((b) => b.reference === 'ENG-412' && b.status === 'verified');
    const firstDated = track.plan && eng412;
    // "report-item-milestone": no track milestone; the Plan's Now items name First release.
    if (scenario !== REPORT_ITEM_MILESTONE_SCENARIO)
      db.milestones.push({
        id: mockUuid(),
        track_id: track.id,
        name: scenario === PLAN_OWN_NUMBER_SCENARIO ? 'M1 First release' : 'First release',
        horizon: 'now',
        target_date: firstDated ? firstDated.supports_date : null,
        basis_ids: firstDated ? [firstDated.id] : [],
        item_keys: track.plan
          ? ALERTS_APPROVED.filter((i) => i.horizon === 'now').map((i) => i.key)
          : (rv ? db.items[rv.id] : []).filter((i) => i.horizon === 'now').map((i) => i.item_key),
        status: 'planned',
        lock_version: 1,
        created_at: AT,
        updated_at: AT,
      });
    // qa5-plan-at-risk "report-off-track": the digest's slip was accepted at First release's own
    // Nov 30, and the team chat item (Now) has an open critical hard blocker: off track, with
    // no item slipping past the milestone.
    if (scenario === REPORT_OFF_TRACK_SCENARIO && track.plan) {
      db.accepted = { 'alert-digest': { day: '2026-11-30', reference: 'ENG-412' } };
      db.critical = { 'slack-alerts': 'Chat app review takes two weeks (open)' };
    }
    // F7: acme/app#418 is already linked to "Spend forecast for the month" (the move flow).
    db.records.push(issueRecord(SYNCED_ISSUES[1], prd.id, 'spend-forecast', ctx.userId));
    if (withItems && rv) db.items[rv.id] = db.items[rv.id].map((i) => fromFixture(db, i));
    if (planStale && rv) {
      const week = new Date(Date.parse(AT) + 7 * 86_400_000).toISOString();
      db.items[rv.id].forEach((i, n) => {
        const section = i.prd.section_key ?? i.item_key.replace(/^item-/, '');
        Object.assign(i, {
          freshness: 'potentially_stale',
          stale_since: week,
          stale_reasons: [
            n === 0
              ? `PRD section ${section} changed in version 2`
              : 'the PRD has a new version (2)',
          ],
        });
      });
    }
    if (withDiff && roadmap) seedDiff(ctx, db, roadmap.id, track.id);
    if (alertsScenario)
      seedAlerts(
        db,
        track.id,
        scenario === TRACK_ALERTS_MANY_SCENARIO,
        scenario === TRACK_ALERTS_ACTIONS_SCENARIO,
        scenario === TRACK_ALERTS_HISTORY_SCENARIO,
        staleScenario,
        scenario === TRACK_ALERTS_STALE_REMOVED_SCENARIO,
      );
    // #1960 round 8: the slip rests on the Plan's First release, its milestone_name the stored "M1 First release" as the
    // API writes it (alerts.py).
    if (scenario === PLAN_OWN_NUMBER_SCENARIO) {
      seedAlerts(db, track.id);
      db.alerts![0].data = { ...db.alerts![0].data, milestone_name: 'M1 First release' };
      db.alerts![0].detail = 'ENG-405 moved to 2026-12-09; First release rests on 2026-11-30';
    }
    // "launches": a second track, Annual billing PRD, with no roadmap yet (New launch's Track picker).
    // fix4: the alignment report scenarios have it too, so a report's second track is one the mock keeps.
    const secondTrack =
      scenario === 'launches' ||
      scenario === 'alignment-report' ||
      scenario === 'report-prd-moved' ||
      scenario === 'report-draft-item' ||
      scenario === REPORT_OFF_TRACK_SCENARIO ||
      scenario === REPORT_ITEM_MILESTONE_SCENARIO;
    const checkout = secondTrack
      ? ctx.documents.find((d) => d.slug === 'annual-billing')
      : undefined;
    if (checkout) {
      const started = latest(ctx, checkout.id)?.number ?? 1;
      db.tracks.push({
        id: mockUuid(),
        prd_id: checkout.id,
        roadmap_id: null,
        title: checkout.title,
        status: 'active',
        owner_id: null,
        started_version: started,
        current_version: started,
        lock_version: 1,
        created_at: AT,
        monitored_at: null,
        monitor: {},
      });
    }
    // tracks-goal: GET /v1/tracks shows a track with several PRDs (this one, with Checkout
    // redesign too) and one with none, so "prd" (its first, or none) and "prds" (all of them)
    // both show on the route.
    if (scenario === TRACK_PRDS_SCENARIO) {
      const second = ctx.documents.find((d) => d.slug === 'annual-billing');
      if (second) track.extra_prd_ids = [second.id];
      db.tracks.push({
        id: mockUuid(),
        prd_id: null,
        roadmap_id: null,
        title: 'Spend policy',
        status: 'active',
        owner_id: null,
        started_version: 1,
        current_version: 1,
        lock_version: 1,
        created_at: AT,
        monitored_at: null,
        monitor: {},
      });
    }
    return db;
  });
}

/**
 * "roadmap-diff" (E3): the approved v1 has Behaviour (Now), Success metrics (Next) and Usage
 * exports (Later); the draft v2 adds Spend limits (Now), moves Behaviour to Next and drops
 * Usage exports.
 */
function seedDiff(ctx: RoadmapContext, db: RoadmapDb, roadmapId: string, trackId: string) {
  const v1 = ctx.versions.find((v) => v.document_id === roadmapId && v.number === 1);
  const v2 = ctx.versions.find((v) => v.document_id === roadmapId && v.number === 2);
  if (!v1 || !v2) return;
  const extra = (like: Item, key: string, title: string, horizon: Item['horizon']): Item => ({
    ...structuredClone(like),
    id: mockUuid(),
    item_key: key,
    title,
    horizon,
    milestone: horizon === 'now' ? { name: 'First release' } : null,
    prd: { ...like.prd, section_key: null, section_hash: null },
  });
  const first = itemsFor(ctx, v1, trackId);
  db.items[v1.id] = [...first, extra(first[0], 'item-exports', 'Usage exports', 'later')].map(
    (i, position) => ({ ...i, position }),
  );
  const second = itemsFor(ctx, v2, trackId).map((i) =>
    i.item_key === 'item-behaviour' ? { ...i, horizon: 'next' as const } : i,
  );
  db.items[v2.id] = [extra(second[0], 'item-limits', 'Spend limits', 'now'), ...second].map(
    (i, position) => ({ ...i, position }),
  );
}

type Side = { doc: Doc; v: Version; kind: Schemas['ItemsRef']['kind']; items: Item[] };

/** A PRD version's ready draft roadmap (E1), if any. */
function readyDraft(ctx: RoadmapContext, doc: Doc, n: number): DraftItems | undefined {
  return ctx
    .drafts?.()
    .find((r) => r.document_id === doc.id && r.version === n && r.status === 'ready');
}

/** Whether a roadmap version's items trace to the PRD. */
const tracesTo = (db: RoadmapDb, v: Version, prdId: string) =>
  (db.items[v.id] ?? []).some((i) => i.prd.document?.id === prdId);

/**
 * E3: GET /v1/roadmap-items/diff, a roadmap version's items or a PRD draft's (E3b) against
 * another's (api/oracle/roadmap/diff_views.py).
 */
function itemsDiff(ctx: RoadmapContext, db: RoadmapDb, q: URLSearchParams): Response {
  const parse = (ref: string | null): Side | Response => {
    const m = /^([^@\s]+)@([1-9][0-9]{0,5})$/.exec(ref ?? '');
    if (!m) return json(422, { detail: `'${ref}' is not a ref: write <slug>@<version>` });
    const doc = ctx.documents.find((d) => d.slug === m[1]);
    const v =
      doc && ctx.versions.find((x) => x.document_id === doc.id && x.number === Number(m[2]));
    if (!doc || !v)
      return notFound(doc ? `version ${m[2]} of '${doc.slug}'` : `document '${m[1]}'`);
    if (doc.kind === 'prd') {
      const draft = readyDraft(ctx, doc, v.number);
      if (!draft) return json(409, { detail: `Roadmap items for v${v.number} are not ready yet` });
      return { doc, v, kind: 'prd_draft', items: draft.items };
    }
    if (doc.kind !== 'roadmap')
      return json(422, { detail: `'${doc.slug}' is a ${doc.kind}: it has no roadmap items` });
    return { doc, v, kind: 'roadmap', items: db.items[v.id] ?? [] };
  };
  const head = parse(q.get('head'));
  if (head instanceof Response) return head;
  const label = (s: Side) => `${s.kind === 'prd_draft' ? 'Draft' : 'Roadmap'} v${s.v.number}`;
  const ref = (s: Side): Schemas['ItemsRef'] => ({
    ref: `${s.doc.slug}@${s.v.number}`,
    kind: s.kind,
    label: label(s),
    document: docRef(s.doc, s.v),
  });
  const roadmapSide = (v: Version): Side => ({
    doc: ctx.documents.find((d) => d.id === v.document_id)!,
    v,
    kind: 'roadmap',
    items: db.items[v.id] ?? [],
  });
  let previous: Side | undefined;
  let approved: Side | undefined;
  if (head.kind === 'prd_draft') {
    const earlier = ctx.versions
      .filter(
        (v) =>
          v.document_id === head.doc.id &&
          v.number < head.v.number &&
          readyDraft(ctx, head.doc, v.number),
      )
      .sort((a, b) => b.number - a.number)[0];
    if (earlier)
      previous = {
        doc: head.doc,
        v: earlier,
        kind: 'prd_draft',
        items: readyDraft(ctx, head.doc, earlier.number)!.items,
      };
    // The approved plan: the latest approved roadmap version tracing to the PRD, its track's roadmap first.
    const own = db.tracks.find((t) => t.prd_id === head.doc.id)?.roadmap_id;
    const plan = ctx.versions
      .filter((v) => v.approved_at && tracesTo(db, v, head.doc.id))
      .sort(
        (a, b) =>
          Number(b.document_id === own) - Number(a.document_id === own) ||
          (b.approved_at ?? '').localeCompare(a.approved_at ?? '') ||
          b.number - a.number,
      )[0];
    if (plan) approved = roadmapSide(plan);
  } else {
    const others = ctx.versions
      .filter((v) => v.document_id === head.doc.id && v.id !== head.v.id && db.items[v.id]?.length)
      .sort((a, b) => b.number - a.number);
    const p = others.find((v) => v.number < head.v.number);
    const a = others.find((v) => v.approved_at);
    previous = p && roadmapSide(p);
    approved = a && roadmapSide(a);
  }
  const base = q.get('base') ?? 'previous';
  let against: Side | undefined;
  if (base === 'previous') against = previous;
  else if (base === 'approved') against = approved;
  else {
    if (!base.includes('@'))
      return json(422, { detail: `base must be previous, approved or a ref, not '${base}'` });
    const other = json(422, { detail: `'${base}' is not a version of '${head.doc.slug}'` });
    const named = parse(base);
    if (named instanceof Response) {
      const sameDraft =
        named.status === 409 && head.kind === 'prd_draft' && base.split('@')[0] === head.doc.slug;
      return named.status === 404 || sameDraft ? named : other;
    }
    const fits =
      named.doc.id === head.doc.id ||
      (head.kind === 'prd_draft' && named.kind === 'roadmap' && tracesTo(db, named.v, head.doc.id));
    if (!fits) return other;
    against = named;
  }
  const option = (s?: Side) => (s ? { ref: ref(s).ref, label: label(s) } : null);
  const out: Schemas['ItemsDiffOut'] = {
    head: ref(head),
    base: null,
    options: { previous: option(previous), approved: option(approved) },
    summary: null,
    items: [],
  };
  if (!against) return reply('/v1/roadmap-items/diff', 'get', out);
  const live = (s: Side) => s.items.map((i) => liveItem(db, i));
  const diff = diffItems(live(against), live(head));
  return reply('/v1/roadmap-items/diff', 'get', {
    ...out,
    base: ref(against),
    summary: diff.summary,
    items: diff.items,
  });
}

/**
 * E3: GET /v1/roadmap-items/history, an item across the PRD's ready drafts (E3b) and the
 * roadmap versions tracing to it, in the order their items were stored.
 */
function itemHistory(ctx: RoadmapContext, db: RoadmapDb, q: URLSearchParams): Response {
  const prd = ctx.documents.find((d) => d.slug === q.get('prd'));
  if (!prd) return notFound(`document '${q.get('prd')}'`);
  const key = q.get('item_key') ?? '';
  type Stored = { kind: Schemas['ItemsRef']['kind']; v: Version; at: string; items: Item[] };
  const stored: Stored[] = [
    ...ctx.versions
      .filter((v) => (db.items[v.id] ?? []).some((i) => i.prd.document?.id === prd.id))
      .map((v): Stored => ({
        kind: 'roadmap',
        v,
        at: v.created_at ?? AT,
        items: db.items[v.id] ?? [],
      })),
    ...(ctx.drafts?.() ?? [])
      .filter((r) => r.document_id === prd.id && r.status === 'ready')
      .flatMap((r): Stored[] => {
        const v = ctx.versions.find((x) => x.document_id === prd.id && x.number === r.version);
        return v ? [{ kind: 'prd_draft', v, at: r.ready_at ?? AT, items: r.items }] : [];
      }),
  ]
    .sort((a, b) => a.at.localeCompare(b.at) || a.v.number - b.v.number)
    .slice(-50);
  const entries: Schemas['RoadmapItemHistoryEntry'][] = [];
  let last: Item | null = null;
  for (const { kind, v, at, items } of stored) {
    const found = items.find((i) => i.item_key === key);
    const item = found ? liveItem(db, found) : null;
    if (!item && !last) continue;
    const doc = ctx.documents.find((d) => d.id === v.document_id)!;
    const label = `${kind === 'prd_draft' ? 'Draft' : 'Roadmap'} v${v.number}`;
    const common = { ref: `${doc.slug}@${v.number}`, kind, label, approved: !!v.approved_at, at };
    if (!item) {
      entries.push({
        ...common,
        present: false,
        title: null,
        horizon: null,
        milestone_name: null,
        milestone_date: null,
        change: 'dropped',
      });
      last = null;
      continue;
    }
    const s = snapshot(item);
    const change = last ? diffItems([last], [item]).items[0].change : 'added';
    entries.push({
      ...common,
      present: true,
      title: s.title,
      horizon: s.horizon,
      milestone_name: s.milestone_name,
      milestone_date: s.milestone_date,
      change,
    });
    last = item;
  }
  return reply('/v1/roadmap-items/history', 'get', {
    prd: { id: prd.id, slug: prd.slug, title: prd.title, version: null, approved: null },
    item_key: key,
    entries,
  });
}

/** The fixture's item in place of `seed`, keeping the mock's ids; its basis named by reference. */
function fromFixture(db: RoadmapDb, seed: Item): Item {
  const f = (itemsFixture.items as unknown as Item[]).find((x) => x.item_key === seed.item_key);
  if (!f) return seed;
  const item = structuredClone(f);
  const ms = item.milestone as { date_source?: string | null; basis_ids?: string[] } | null;
  if (ms?.basis_ids)
    ms.basis_ids = db.bases.filter((b) => b.reference === ms.date_source).map((b) => b.id);
  return {
    ...item,
    id: seed.id,
    track_id: seed.track_id,
    prd: { ...item.prd, document: seed.prd.document, section_hash: seed.prd.section_hash },
  };
}

/**
 * An item's milestone as it stands now, as the API's live_milestones re-check: a date stays
 * only while a verified basis it rests on (basis_ids, or the date_source reference) supports
 * it; one whose basis was withdrawn comes back refused. An item that names no basis the mock
 * knows keeps its date (the default seed has no item dates).
 */
function liveItem(db: RoadmapDb, item: Item): Item {
  const ms = item.milestone as {
    date?: string | null;
    date_source?: string | null;
    basis_ids?: string[];
  } | null;
  if (!ms?.date) return item;
  const named = db.bases.filter(
    (b) => ms.basis_ids?.includes(b.id) || (!!ms.date_source && b.reference === ms.date_source),
  );
  if (
    !named.length ||
    (item.horizon === 'now' &&
      named.some((b) => b.status === 'verified' && b.supports_date === ms.date))
  )
    return item;
  return {
    ...item,
    milestone: {
      ...ms,
      date: null,
      basis_ids: [],
      refused_date: ms.date,
      refused: item.horizon === 'now' ? DATE_UNVERIFIED : OUTSIDE_NOW,
    },
  };
}

function itemsVersion(
  ctx: RoadmapContext,
  db: RoadmapDb,
  doc: Doc,
  n: number | null,
  approvedFirst = false,
): Version | undefined {
  const versions = ctx.versions
    .filter((v) => v.document_id === doc.id)
    .sort((a, b) => b.number - a.number);
  if (n != null) return versions.find((v) => v.number === n);
  const withItems = versions.filter((v) => db.items[v.id]?.length);
  return (approvedFirst && withItems.find((v) => v.approved_at)) || withItems[0] || versions[0];
}

function withEngineering(db: RoadmapDb, item: Item, view: string): Item {
  const engineering = db.records
    .filter((r) => r.track_id === item.track_id && r.item_key === item.item_key)
    .map((r) => ({
      id: r.id,
      tracker: r.tracker,
      external_ref: r.external_ref,
      state: r.state,
      raw_status: r.raw_status,
      target_date: r.target_date,
      estimate: r.estimate,
      url: r.url,
    }));
  if (view === 'brief')
    return {
      ...item,
      feature: null,
      requirements: [],
      blockers: [],
      trace: [],
      depends_on: [],
      depends_titles: {},
      validation_gates: [],
      economics: {},
      priority: null,
      confidence: null,
      engineering: [],
    };
  return { ...item, engineering };
}

/**
 * As oracle.roadmap.views.with_dependency_names: each dependency that is not an item of the
 * version, by its name (another version's item of this roadmap, else another roadmap's: the
 * Plan's seeded items stand for those).
 */
function withDependencyNames(ctx: RoadmapContext, db: RoadmapDb, doc: Doc, items: Item[]): Item[] {
  const here = new Set(items.map((i) => i.item_key));
  const names = new Map<string, string>(ALERTS_APPROVED.map((x) => [x.key, x.title]));
  for (const v of ctx.versions
    .filter((x) => x.document_id === doc.id)
    .sort((a, b) => a.number - b.number))
    for (const i of db.items[v.id] ?? []) if (!here.has(i.item_key)) names.set(i.item_key, i.title);
  return items.map((i) => ({
    ...i,
    depends_titles: Object.fromEntries(
      (i.depends_on ?? [])
        .filter((k) => !here.has(k) && names.has(k))
        .map((k) => [k, names.get(k)!]),
    ),
  }));
}

/** As oracle.roadmap.staleness.refusal: why nothing was done, in plain words. */
function stalenessRefusal(action: string, states: readonly string[]): string {
  const words: Record<string, string> = {
    fresh: 'up to date',
    potentially_stale: 'marked as possibly stale',
    under_review: 'already under review',
    reconciled: 'already marked still valid',
  };
  const verb = action === 'reconcile' ? 'mark still valid' : action;
  const unique = [...new Set(states)].sort();
  if (!unique.length) return `Nothing to ${verb}: no such item`;
  return `Nothing to ${verb}: ${states.length === 1 ? 'this item is' : 'these items are'} ${unique.map((x) => words[x] ?? x.replace(/_/g, ' ')).join(' or ')}`;
}

function docRef(doc: Doc, v?: Version): Schemas['DocumentRef'] {
  return {
    id: doc.id,
    slug: doc.slug,
    title: doc.title,
    version: v?.number ?? null,
    approved: v ? !!v.approved_at : null,
  };
}

/** tracks-goal: a track's PRD ids, first joined first (its ``prd_id``, then ``extra_prd_ids``). */
export function trackPrdIds(t: Track): string[] {
  return [t.prd_id, ...(t.extra_prd_ids ?? [])].filter((id): id is string => !!id);
}

/** tracks-goal: a track's PRD documents, in the order {@link trackPrdIds} gives (missing ones dropped). */
function trackPrds(ctx: RoadmapContext, t: Track): Doc[] {
  return trackPrdIds(t)
    .map((id) => ctx.documents.find((d) => d.id === id))
    .filter((d): d is Doc => !!d);
}

function itemDate(db: RoadmapDb, item: Item): string | null {
  const days = db.milestones
    .filter(
      (m) =>
        m.track_id === item.track_id &&
        m.status === 'planned' &&
        m.target_date &&
        m.item_keys.includes(item.item_key),
    )
    .map((m) => m.target_date!);
  const own = (item.milestone as { date?: string | null } | null)?.date;
  if (own) days.push(own);
  return days.sort()[0] ?? null;
}

function drift(db: RoadmapDb, item: Item): Schemas['DriftEntry'][] {
  const recs = db.records.filter(
    (r) => r.track_id === item.track_id && r.item_key === item.item_key,
  );
  if (!recs.length) return [];
  const out: Schemas['DriftEntry'][] = [];
  const states = new Set(recs.map((r) => r.state));
  if (item.horizon !== 'now' && (states.has('in_progress') || states.has('done')))
    out.push({
      kind: 'ahead',
      item_key: item.item_key,
      detail: `Engineering has started work planned for ${item.horizon[0].toUpperCase()}${item.horizon.slice(1)}.`,
    });
  if (states.size === 1 && states.has('cancelled'))
    out.push({
      kind: 'cancelled',
      item_key: item.item_key,
      detail: 'Every tracker issue for this item is cancelled.',
    });
  const when = itemDate(db, item);
  if (when) {
    for (const r of recs) {
      if (r.state !== 'done' && r.state !== 'cancelled' && r.target_date && r.target_date > when) {
        out.push({
          kind: 'date_slip',
          item_key: item.item_key,
          tracker_ref: r.external_ref,
          detail: `${r.external_ref} targets ${calendarDay(r.target_date)}, after the milestone date ${calendarDay(when)}.`,
        });
      }
    }
    if (when < today() && [...states].some((s) => s !== 'done' && s !== 'cancelled'))
      out.push({
        kind: 'overdue',
        item_key: item.item_key,
        detail: `The milestone date ${calendarDay(when)} has passed and the work is not done.`,
      });
  }
  return out;
}

function unplanned(db: RoadmapDb, trackId: string, keys: Set<string>): Schemas['DriftEntry'][] {
  return db.records
    .filter(
      (r) =>
        r.track_id === trackId && r.state !== 'cancelled' && (!r.item_key || !keys.has(r.item_key)),
    )
    .map((r) => ({
      kind: 'unplanned',
      tracker_ref: r.external_ref,
      item_key: r.item_key,
      detail: `${r.external_ref} (${r.title ?? 'untitled'}) is not on the roadmap.`,
    }));
}

/**
 * An item's stale reasons as one line, as the API says them (oracle.roadmap.staleness.stale_why,
 * #505): one counted line per verb, the latest, so two bulk writes never read as two counts.
 */
function staleWhy(reasons: readonly string[], fallback: string): string {
  // As the API's staleness._COUNTED: one stored before the rename says "N baseline items".
  const counted = /^(\d+) (?:Ground Truth|baseline) items? (.+)$/;
  const out: string[] = [];
  for (const r of reasons) {
    const verb = counted.exec(r)?.[2];
    if (verb) out.splice(0, out.length, ...out.filter((o) => counted.exec(o)?.[2] !== verb));
    if (!out.includes(r)) out.push(r);
  }
  return inWords(out).join('; ') || fallback;
}

/** oracle.roadmap.staleness.in_words (prod-6): "feature:x changed", "goal:y changed" read "The feature and a goal changed". */
function inWords(reasons: readonly string[]): string[] {
  const ref = /^([a-z][a-z_]*):\S+ (.+)$/;
  const noun = (kind: string, n: number) => {
    const word = kind.replace(/_/g, ' ');
    if (n === 1) return kind === 'feature' || kind === 'product' ? `the ${word}` : `a ${word}`;
    if (/[^aeou]y$/.test(word)) return `${n} ${word.slice(0, -1)}ies`;
    return `${n} ${word}${/(s|x|ch|sh)$/.test(word) ? 'es' : 's'}`;
  };
  const out: (string | { verb: string; kinds: Map<string, number> })[] = [];
  const byVerb = new Map<string, Map<string, number>>();
  for (const r of reasons) {
    const m = ref.exec(r);
    if (!m) {
      if (!out.includes(r)) out.push(r);
      continue;
    }
    const [, kind, verb] = m as unknown as [string, string, string];
    let kinds = byVerb.get(verb);
    if (!kinds) {
      kinds = new Map();
      byVerb.set(verb, kinds);
      out.push({ verb, kinds });
    }
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  const lines: string[] = [];
  for (const e of out) {
    if (typeof e === 'string') {
      lines.push(e);
      continue;
    }
    const nouns = [...e.kinds].map(([k, n]) => noun(k, n));
    const subject =
      nouns.length === 1 ? nouns[0]! : `${nouns.slice(0, -1).join(', ')} and ${nouns.at(-1)}`;
    const many = nouns.length > 1 || [...e.kinds.values()][0]! > 1;
    const line = `${subject} ${many && e.verb.startsWith('was ') ? e.verb.replace('was ', 'were ') : e.verb}`;
    lines.push(lines.length ? line : line[0]!.toUpperCase() + line.slice(1));
  }
  return lines;
}

/**
 * As oracle.roadmap.staleness.own_reasons: without "the PRD has a new version (N)" (P11), and
 * without a confirmation's (meant: the stale rule, a confirmation alone never marks).
 */
const WHOLE_PRD = /^the PRD has a new version \(\d+\)$/;
const CONFIRMED =
  /^(?:[a-z][a-z_]*:\S+|\d+ (?:Ground Truth|baseline) items?) (?:was|were) confirmed$/;
const ownReasons = (i: { stale_reasons?: readonly string[] | null }) =>
  (i.stale_reasons ?? []).filter((r) => !WHOLE_PRD.test(r) && !CONFIRMED.test(r));

/**
 * As oracle.roadmap.staleness.is_stale, the per-item rule every read counts (P11): potentially
 * stale or under review for a reason of the item's own; an item marked only because the PRD got
 * a new version is not stale.
 */
function isStale(i: {
  freshness?: string | null;
  stale_reasons?: readonly string[] | null;
}): boolean {
  if (i.freshness !== 'potentially_stale' && i.freshness !== 'under_review') return false;
  return !(i.stale_reasons ?? []).length || ownReasons(i).length > 0;
}

/** oracle.roadmap.staleness.name_refs: the only ref with its verb, said with its name. */
function nameRefs(reasons: readonly string[], names: Record<string, string>): string[] {
  const ref = /^([a-z][a-z_]*):\S+ (.+)$/;
  const verbs = reasons.map((r) => ref.exec(r)?.[2]);
  return reasons.map((r, n) => {
    const verb = verbs[n];
    if (!verb || verbs.filter((v) => v === verb).length !== 1) return r;
    const name = names[r.slice(0, -(verb.length + 1))];
    return name ? `The ${r.split(':')[0].replace(/_/g, ' ')} "${name}" ${verb}` : r;
  });
}

/** What the stale rule compares: the Ground Truth's content and its links. */
interface TracedGraph {
  entities: { id: string; type: string; key: string; title: string; [field: string]: unknown }[];
  edges: { id: string; type: string; src_id: string; dst_id: string; [field: string]: unknown }[];
}
type Snapshot = Record<string, unknown>;
const ENTITY_FIELDS = ['key', 'title', 'body', 'attrs', 'status', 'parent_id'];
const EDGE_FIELDS = ['type', 'src_id', 'dst_id', 'attrs', 'status'];
/** oracle.baseline.service.DST_DOWNSTREAM_EDGES: the links whose changed end is the one they lead to. */
const DST_DOWNSTREAM = new Set(['affects', 'blocks', 'mitigates']);

/** A copy of what the rule compares, taken before a write. */
function tracedGraph(g: { entities: readonly object[]; edges: readonly object[] }) {
  return JSON.parse(JSON.stringify({ entities: g.entities, edges: g.edges })) as TracedGraph;
}

function changedFields(before: Snapshot, after: Snapshot, fields: string[]): string[] {
  return fields.filter((f) => JSON.stringify(before[f]) !== JSON.stringify(after[f]));
}

/** oracle.baseline.standing: only the standing of the same content rose (proposed to confirmed; a feature's code is its key). */
function raised(before: Snapshot, after: Snapshot, changed: string[], join: string[]): boolean {
  if (!changed.length || changed.some((f) => !join.includes(f))) return false;
  return (
    !changed.includes('status') || (before.status === 'proposed' && after.status === 'confirmed')
  );
}

type Meant = { id: string; verb: string };

/** The verb of a changed entity, as staleness.VERBS; null when only its standing rose. */
function entityVerb(before: Snapshot, after: Snapshot): string | null {
  const changed = changedFields(before, after, ENTITY_FIELDS);
  if (!changed.length || raised(before, after, changed, ['status', 'key'])) return null;
  if (!changed.includes('status')) return 'changed';
  if (after.status === 'rejected') return 'was rejected';
  return before.status === 'rejected' ? 'was restored' : 'changed';
}

function entityChanges(before: TracedGraph, after: TracedGraph): Meant[] {
  const left = new Map(after.entities.map((e) => [e.id, e]));
  return before.entities.flatMap((b) => {
    const e = left.get(b.id);
    const verb = e ? entityVerb(b, e) : 'was deleted';
    return verb ? [{ id: b.id, verb }] : [];
  });
}

type TracedEdge = TracedGraph['edges'][number];
/** The verb of a changed link; null when only its standing rose, or it was never in the trace. */
function edgeVerb(b: TracedEdge | undefined, e: TracedEdge | undefined): string | null {
  if (b?.status !== 'confirmed' && e?.status !== 'confirmed') return null;
  if (!b) return 'gained a link';
  if (!e) return 'lost a link';
  const changed = changedFields(b, e, EDGE_FIELDS);
  return !changed.length || raised(b, e, changed, ['status']) ? null : 'had a link changed';
}

function edgeChanges(before: TracedGraph, after: TracedGraph): Meant[] {
  const was = new Map(before.edges.map((e) => [e.id, e]));
  const now = new Map(after.edges.map((e) => [e.id, e]));
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((id) => {
    const edge = (now.get(id) ?? was.get(id))!;
    const verb = edge.type === 'owned_by' ? null : edgeVerb(was.get(id), now.get(id));
    return verb ? [{ id: DST_DOWNSTREAM.has(edge.type) ? edge.dst_id : edge.src_id, verb }] : [];
  });
}

/** Marks one Plan item for a change of meaning, and opens (or rewords) its stale alert. */
function markItem(
  db: RoadmapDb,
  key: string,
  entity: TracedGraph['entities'][number],
  verb: string,
): void {
  const open = isStale({ freshness: db.freshness?.[key] });
  const stale = (open && db.stale?.[key]) || { reasons: [], names: {} };
  const ref = `${entity.type}:${entity.key}`;
  stale.reasons = [...new Set([...stale.reasons, `${ref} ${verb}`])];
  stale.names[ref] = entity.title;
  (db.stale ??= {})[key] = stale;
  (db.freshness ??= {})[key] = 'potentially_stale';
  const detail = markedReason(db, key)!.detail;
  const alert = db.alerts?.find(
    (a) => a.item_key === key && a.kind === 'stale' && a.state !== 'resolved',
  );
  const title = ALERTS_APPROVED.find((i) => i.key === key)?.title ?? key;
  if (alert) Object.assign(alert, { detail, state: 'open' });
  else (db.alerts ??= []).push(staleAlert(db.tracks[0].id, key, title, detail));
}

/**
 * The stale rule, as the API marks (oracle.roadmap.staleness._by_entities): a write that changed
 * what a traced feature means marks the Plan items on it, with its reason, and opens their stale
 * alert; one that only raised its standing (or its link's) marks nothing.
 */
function markTraced(db: RoadmapDb, before: TracedGraph, after: TracedGraph): void {
  const entities = new Map([...before.entities, ...after.entities].map((e) => [e.id, e]));
  const found = [...entityChanges(before, after), ...edgeChanges(before, after)];
  for (const [key, ids] of Object.entries(db.traces ?? {}))
    for (const { id, verb } of found) {
      const entity = entities.get(id);
      if (entity && ids.includes(id)) markItem(db, key, entity, verb);
    }
}

/** A write's marks: taken before it, applied when it succeeded (only where a Plan item is traced). */
export function tracedWrite(
  db: { roadmap?: RoadmapDb; baseline: Parameters<typeof tracedGraph>[0] },
  req: Request,
): (res: Response) => void {
  const before = req.method !== 'GET' && db.roadmap?.traces ? tracedGraph(db.baseline) : null;
  return (res) => {
    if (before && db.roadmap && res.ok) markTraced(db.roadmap, before, tracedGraph(db.baseline));
  };
}

/** The stale reason a change of meaning gave a Plan item, in words, while the item is stale. */
function markedReason(db: RoadmapDb, key: string): { kind: 'stale'; detail: string } | null {
  const stale = db.stale?.[key];
  const i = { freshness: db.freshness?.[key], stale_reasons: stale?.reasons };
  if (!stale || !isStale(i)) return null;
  return {
    kind: 'stale',
    detail: staleWhy(nameRefs(ownReasons(i), stale.names), 'its PRD trace changed'),
  };
}

/** An open stale alert on a track's item. */
function staleAlert(track: string, key: string, title: string, detail: string): StoredAlert {
  return {
    id: stableUuid(`track-alert/${key}/stale/${detail}`),
    track_id: track,
    item_key: key,
    item_title: title,
    kind: 'stale',
    detail,
    data: { freshness: 'potentially_stale' },
    state: 'open',
    opened_at: '2026-10-20T15:06:00Z',
    kept_by: null,
    kept_by_name: null,
    kept_at: null,
    note: null,
    resolved_at: null,
  };
}

/** As oracle.roadmap.views._headline: one plain sentence, naming only what means something. */
function trackHeadline(
  health: Schemas['TrackOverview']['health'],
  counts: Record<string, number>,
  when: string,
  movedTo: number | null,
): string {
  if (health === 'closed') return 'Closed.';
  if (health === 'paused')
    return 'Paused: not checked hourly and raises no alerts, and updates take no dates from it. Reports still list it.';
  if (health === 'no_roadmap') return 'No roadmap items yet: derive the roadmap from the PRD.';
  const moved = movedTo ? ` The PRD has a newer approved version (v${movedTo}).` : '';
  const n = counts.items;
  if (health === 'on_track') return `On track: ${n} ${n === 1 ? 'item' : 'items'}.${when}`;
  const word = health === 'off_track' ? 'Off track' : 'At risk';
  if (!counts.at_risk) return moved ? `${word}:${moved}${when}` : `${word}.${when}`;
  const reasons = (
    [
      ['blocked', 'blocked'],
      ['stale', 'may be out of date'],
      ['slipping', 'slipping'],
    ] as const
  ).filter(([k]) => counts[k]);
  // qa4-plan-26: one item's reasons without counts, so two reasons never read as two items.
  const one = counts.at_risk === 1;
  const parts = one
    ? reasons.length
      ? [reasons.map(([, label]) => label).join(' and ')]
      : []
    : reasons.map(([k, label]) => `${counts[k]} ${label}`);
  const attention =
    n > 1
      ? `${counts.at_risk} of ${n} items ${one ? 'needs' : 'need'} attention`
      : 'the item needs attention';
  return `${word}: ${attention}${parts.length ? ` (${parts.join(', ')}).` : '.'}${when}${moved}`;
}

type NamedRow = {
  item_key: string;
  horizon: Horizon;
  milestone: { name?: string | null; date?: string | null } | null;
};
const HORIZON_ORDER: Record<Horizon, number> = { now: 0, next: 1, later: 2 };

/**
 * As oracle.roadmap.views.next_milestone with no track milestone: the items' own, earliest
 * horizon first, dated before undated, on the earliest of its items' dates.
 */
function itemNamedMilestone(
  rows: NamedRow[],
): { name: string; horizon: Horizon; date: string | null; keys: string[] } | null {
  const named = new Map<string, NamedRow[]>();
  for (const i of rows)
    if (i.milestone?.name) named.set(i.milestone.name, [...(named.get(i.milestone.name) ?? []), i]);
  const days = (members: NamedRow[]) =>
    members.flatMap((i) => (i.milestone?.date ? [i.milestone.date] : [])).sort();
  const order = ([name, members]: [string, NamedRow[]]) =>
    [
      Math.min(...members.map((i) => HORIZON_ORDER[i.horizon])),
      days(members).length ? 0 : 1,
      days(members)[0] ?? '',
      name,
    ] as const;
  const [first] = [...named].sort((a, b) => {
    const [x, y] = [order(a), order(b)];
    return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]) || x[3].localeCompare(y[3]);
  });
  if (!first) return null;
  const [name, members] = first;
  const horizon = [...members].sort(
    (a, b) => HORIZON_ORDER[a.horizon] - HORIZON_ORDER[b.horizon],
  )[0].horizon;
  return { name, horizon, date: days(members)[0] ?? null, keys: members.map((i) => i.item_key) };
}

/** A Plan item's own milestone: a Now item names First release, on its date once verified (or accepted). */
function planItemMilestone(db: RoadmapDb, s: PlanSeedItem): NamedRow['milestone'] {
  if (s.horizon !== 'now') return null;
  const accepted = db.accepted?.[s.key]?.day;
  return {
    name: 'First release',
    date: accepted ?? (s.dateStatus === 'verified' ? (s.date ?? null) : null),
  };
}

/** The item keys of each overview's next milestone, as oracle.roadmap.views.next_milestone_keys reads them. */
const NEXT_KEYS = new WeakMap<Schemas['TrackOverview'], Set<string>>();

function overview(ctx: RoadmapContext, db: RoadmapDb, t: Track): Schemas['TrackOverview'] {
  // tracks-goal: its PRDs, first joined first ("prd": the first, or none; "prds": all of them).
  const prdDocs = trackPrds(ctx, t);
  const prd = prdDocs[0];
  const roadmap = t.roadmap_id ? ctx.documents.find((d) => d.id === t.roadmap_id) : undefined;
  const rv = roadmap ? itemsVersion(ctx, db, roadmap, null, true) : undefined;
  const items = rv ? (db.items[rv.id] ?? []) : [];
  const latestApproved = prd ? (latest(ctx, prd.id, true)?.number ?? null) : null;
  // qa-plan-1: the Plan's tracked PRD reads the Plan's own items (the rows its table shows), so
  // the track's health, item count and next milestone are the ones the Plan card and table give.
  const own = t.plan ? planTrackItems(db) : null;
  const counts: Record<string, number> = {
    items: own ? own.length : items.length,
    now: 0,
    next: 0,
    later: 0,
    at_risk: 0,
    blocked: 0,
    stale: 0,
    slipping: 0,
    done: 0,
  };
  const atRisk: Schemas['AtRiskItem'][] = [];
  const allDrift: Schemas['DriftEntry'][] = [];
  for (const i of own ?? []) {
    counts[i.horizon] += 1;
    if (!i.reasons.length) continue;
    for (const k of ['blocked', 'stale', 'slipping'])
      if (i.reasons.some((r) => r.kind === k)) counts[k] += 1;
    atRisk.push(i);
  }
  for (const i of own ? [] : items) {
    counts[i.horizon] += 1;
    const reasons: Record<string, string>[] = [];
    if (isStale(i))
      reasons.push({ kind: 'stale', detail: staleWhy(ownReasons(i), 'its PRD trace changed') });
    const d = drift(db, i);
    allDrift.push(...d);
    for (const e of d) if (e.kind !== 'ahead') reasons.push({ kind: 'slipping', detail: e.detail });
    if (reasons.length) {
      for (const k of ['blocked', 'stale', 'slipping'])
        if (reasons.some((r) => r.kind === k)) counts[k] += 1;
      atRisk.push({ item_key: i.item_key, title: i.title, horizon: i.horizon, reasons });
    }
  }
  counts.at_risk = atRisk.length;
  allDrift.push(...unplanned(db, t.id, new Set((own ?? items).map((i) => i.item_key))));
  const milestones = db.milestones.filter((m) => m.track_id === t.id);
  const planned = milestones.filter((m) => m.status === 'planned');
  const next =
    planned
      .filter((m) => m.target_date && m.target_date >= today())
      .sort((a, b) => a.target_date!.localeCompare(b.target_date!))[0] ??
    planned.find((m) => !m.target_date);
  const rows: NamedRow[] = own
    ? ALERTS_APPROVED.map((s) => ({
        item_key: s.key,
        horizon: s.horizon,
        milestone: planItemMilestone(db, s),
      }))
    : items.map((i) => ({
        item_key: i.item_key,
        horizon: i.horizon,
        milestone: i.milestone as NamedRow['milestone'],
      }));
  const named = next ? null : itemNamedMilestone(rows);
  const nextKeys = new Set(next ? next.item_keys : (named?.keys ?? []));
  const nextName = next?.name ?? named?.name;
  const nextDate = next ? next.target_date : named?.date;
  const source = rv?.source?.version ?? null;
  const prdMoved = !!(source && latestApproved && latestApproved > source);
  // The Plan's items carry their own state (at risk, not off track), as its table shows them.
  const slippingNext =
    !own &&
    atRisk.some((a) => nextKeys.has(a.item_key) && a.reasons.some((r) => r.kind === 'slipping'));
  // As the API: an open critical hard blocker on a Now item puts the track off track too.
  const criticalNow = (
    own ?? items.map((i) => ({ item_key: i.item_key, horizon: i.horizon }))
  ).some((i) => i.horizon === 'now' && !!db.critical?.[i.item_key]);
  const health: Schemas['TrackOverview']['health'] =
    t.status !== 'active'
      ? t.status
      : !counts.items
        ? 'no_roadmap'
        : slippingNext || criticalNow
          ? 'off_track'
          : atRisk.length || prdMoved
            ? 'at_risk'
            : 'on_track';
  const when = nextName
    ? ` Next milestone: ${milestoneName(nextName)}${nextDate ? `, ${calendarDay(nextDate)}` : ''}.`
    : '';
  const headline = trackHeadline(health, counts, when, prdMoved ? latestApproved : null);
  const out: Schemas['TrackOverview'] = {
    id: t.id,
    title: t.title,
    status: t.status,
    owner_id: t.owner_id,
    prd: prd ? docRef(prd) : null,
    prds: prdDocs.map((d) => docRef(d)),
    started_version: t.started_version,
    current_version: t.current_version,
    latest_approved_version: latestApproved,
    roadmap: roadmap ? docRef(roadmap, rv) : null,
    lock_version: t.lock_version,
    created_at: t.created_at,
    monitored_at: t.monitored_at,
    health,
    headline,
    counts,
    next_milestone: next
      ? {
          milestone_id: next.id,
          name: next.name,
          horizon: next.horizon,
          target_date: next.target_date,
          dated: !!next.target_date,
          bases: db.bases
            .filter((b) => next.basis_ids.includes(b.id))
            .map((b) => ({ id: b.id, kind: b.kind, reference: b.reference })),
          items: next.item_keys.length,
        }
      : named
        ? {
            milestone_id: null,
            name: named.name,
            horizon: named.horizon,
            target_date: named.date,
            dated: !!named.date,
            bases: [],
            items: named.keys.length,
          }
        : null,
    at_risk: atRisk,
    drift: allDrift,
    engineering_known: db.records.some((r) => r.track_id === t.id),
    prd_moved: prdMoved,
    milestones,
  };
  NEXT_KEYS.set(out, nextKeys);
  return out;
}

function checkDate(
  db: RoadmapDb,
  t: Track,
  horizon: string,
  date: string | null | undefined,
  basisIds: string[],
  itemKeys: string[] = [],
): string | null {
  if (!date) return null;
  if (horizon !== 'now') return `dated milestones belong only in now (this one is in ${horizon})`;
  if (!basisIds.length) return UNVERIFIED;
  for (const id of basisIds) {
    const b = db.bases.find((x) => x.id === id);
    if (!b) return `schedule basis ${id} is unknown`;
    if (b.status !== 'verified') return `schedule basis ${b.reference} was withdrawn`;
    // tracks-goal: a basis on any of the track's PRDs supports its milestone, not only the first.
    if (!trackPrdIds(t).includes(b.prd_document_id))
      return `schedule basis ${b.reference} belongs to another PRD`;
    if (b.supports_date !== date)
      return `schedule basis ${b.reference} supports ${b.supports_date}, not ${date}`;
    // O4: a basis limited to one item supports only a milestone of that item. (The mock
    // does not resolve tracker_key scopes; the real API does.)
    if (b.item_key && !(itemKeys.length && itemKeys.every((k) => k === b.item_key)))
      return `schedule basis ${b.reference} supports only ${b.item_key}; list only those items`;
  }
  return null;
}

export async function routeRoadmap(
  ctx: RoadmapContext,
  db: RoadmapDb,
  req: Request,
  p: string[],
  q: URLSearchParams,
): Promise<Response | null> {
  const m = req.method;
  const body = async <T>() => JSON.parse((await req.text()) || 'null') as T;
  const can = (role: Role) => RANK[ctx.role] >= RANK[role];
  const forbidden = () => json(403, { detail: 'Requires the approver role' });
  // F3, as oracle.members.leads.date_rights: leads and owners verify; an approver
  // verifies while no lead is named and proposes once one is.
  const rights = (): 'verify' | 'propose' | null =>
    ctx.role === 'owner' || (!!ctx.engineeringLead && can('commenter'))
      ? 'verify'
      : can('approver')
        ? ctx.leadNamed
          ? 'propose'
          : 'verify'
        : null;
  const notVerifier = () =>
    json(403, { detail: 'Requires the approver role or the engineering lead' });
  const notDecider = () => json(403, { detail: 'Requires the engineering lead or an owner' });
  const findDoc = (ref: string) => ctx.documents.find((d) => d.id === ref || d.slug === ref);
  const findTrack = (id: string) => db.tracks.find((t) => t.id === id);

  // E3: /v1/roadmap-items/diff | /history
  if (p[1] === 'roadmap-items' && m === 'GET') {
    if (p[2] === 'diff' && !p[3]) return itemsDiff(ctx, db, q);
    if (p[2] === 'history' && !p[3]) return itemHistory(ctx, db, q);
    return null;
  }

  // /v1/roadmaps/{doc}/items | /alignment | /items/staleness | /versions/{n}/items
  if (p[1] === 'roadmaps' && p[2]) {
    const doc = findDoc(p[2]);
    if (!doc) return notFound(`document '${p[2]}'`);
    if (doc.kind !== 'roadmap')
      return json(422, { detail: `'${doc.slug}' is a ${doc.kind}, not a roadmap` });
    const n = q.get('version') ? Number(q.get('version')) : null;
    if (p[3] === 'items' && !p[4] && m === 'GET') {
      const v = itemsVersion(ctx, db, doc, n);
      if (n != null && !v) return notFound(`version ${n} of '${doc.slug}'`);
      const view = q.get('view') === 'brief' ? 'brief' : 'full';
      const src = v?.source;
      const out: Schemas['RoadmapItemsOut'] = {
        roadmap: docRef(doc, v),
        source: src
          ? {
              id: src.document_id,
              slug: src.slug,
              title: src.title,
              version: src.version,
              approved: !!src.approved_at,
            }
          : null,
        track_id: db.tracks.find((t) => t.roadmap_id === doc.id)?.id ?? null,
        view,
        items: withDependencyNames(
          ctx,
          db,
          doc,
          (v ? (db.items[v.id] ?? []) : []).map((i) => withEngineering(db, liveItem(db, i), view)),
        ),
      };
      return reply('/v1/roadmaps/{doc}/items', 'get', out);
    }
    if (p[3] === 'alignment' && m === 'GET') {
      const v = itemsVersion(ctx, db, doc, n);
      const items = v ? (db.items[v.id] ?? []) : [];
      const trackId = db.tracks.find((t) => t.roadmap_id === doc.id)?.id ?? null;
      const counts: Record<string, number> = {
        items: items.length,
        aligned: 0,
        drift: 0,
        untracked: 0,
        done: 0,
      };
      const rows = items.map((i) => {
        const recs = db.records.filter(
          (r) => r.track_id === i.track_id && r.item_key === i.item_key,
        );
        const d = drift(db, i);
        const alignment: Schemas['AlignmentItem']['alignment'] = !recs.length
          ? 'untracked'
          : d.length
            ? 'drift'
            : recs.every((r) => r.state === 'done')
              ? 'done'
              : 'aligned';
        counts[alignment] += 1;
        return {
          item_key: i.item_key,
          title: i.title,
          horizon: i.horizon,
          milestone: i.milestone,
          alignment,
          tracker: withEngineering(db, i, 'full').engineering,
          drift: d,
        };
      });
      const extra = trackId ? unplanned(db, trackId, new Set(items.map((i) => i.item_key))) : [];
      counts.unplanned = extra.length;
      const out: Schemas['AlignmentReport'] = {
        mode: 'read_only',
        generated_at: now(),
        roadmap: docRef(doc, v),
        track_id: trackId,
        connector: connector(),
        counts,
        items: rows,
        unplanned: extra,
      };
      return reply('/v1/roadmaps/{doc}/alignment', 'get', out);
    }
    if (p[3] === 'items' && p[4] === 'staleness' && m === 'POST') {
      if (!can('approver')) return forbidden();
      const b = await body<Schemas['ItemStalenessAction']>();
      const v = itemsVersion(ctx, db, doc, b.version ?? null);
      const items = (v ? (db.items[v.id] ?? []) : []).filter(
        (i) => !b.item_keys?.length || b.item_keys.includes(i.item_key),
      );
      if (b.action === 'reconcile' && !b.reason?.trim())
        return json(422, { detail: 'reconciling needs a reason' });
      const from =
        b.action === 'review' ? ['potentially_stale'] : ['potentially_stale', 'under_review'];
      const to: Item['freshness'] = b.action === 'review' ? 'under_review' : 'reconciled';
      // A Plan item the version has no row for (the alerts scenarios): its freshness by key.
      const keyed = (b.item_keys ?? []).filter(
        (k) => !items.some((i) => i.item_key === k) && db.freshness?.[k],
      );
      const states = [...items.map((i) => i.freshness), ...keyed.map((k) => db.freshness![k]!)];
      const targets = items.filter((i) => from.includes(i.freshness));
      const keyedTargets = keyed.filter((k) => from.includes(db.freshness![k]!));
      if (!targets.length && !keyedTargets.length)
        return json(409, { detail: stalenessRefusal(b.action, states) });
      const changed = [
        ...targets.map((i) => {
          const entry = { item: i.item_key, id: i.id, from: i.freshness, to };
          i.freshness = to;
          if (b.reason) i.note = b.reason;
          return entry;
        }),
        ...keyedTargets.map((k) => {
          const entry = {
            item: k,
            id: stableUuid(`roadmap-item/${k}`),
            from: db.freshness![k]!,
            to,
          };
          db.freshness![k] = to;
          return entry;
        }),
      ];
      // As the API: acting monitors the roadmap's tracks at once, so a reconciled item's stale
      // alert resolves and leaves the Inbox and its counts (the stale-marks walk).
      if (to === 'reconciled') {
        const done = new Set(changed.map((c) => c.item));
        const ours = new Set(db.tracks.filter((t) => t.roadmap_id === doc.id).map((t) => t.id));
        for (const a of db.alerts ?? [])
          if (
            a.kind === 'stale' &&
            a.state !== 'resolved' &&
            a.item_key &&
            done.has(a.item_key) &&
            ours.has(a.track_id)
          )
            Object.assign(a, { state: 'resolved', resolved_at: now() });
      }
      return reply('/v1/roadmaps/{doc}/items/staleness', 'post', {
        changed,
        items: (v ? (db.items[v.id] ?? []) : []).map((i) =>
          withEngineering(db, liveItem(db, i), 'full'),
        ),
      });
    }
    if (p[3] === 'versions' && p[5] === 'items' && m === 'PUT') {
      if (!can('approver')) return forbidden();
      return json(422, {
        detail: {
          message: 'roadmap_items.yaml was refused',
          problems: [
            {
              code: 'mock',
              message: 'The mock does not parse roadmap_items.yaml; use the real API.',
            },
          ],
        },
      });
    }
    return null;
  }

  // F2: /v1/track-alerts[/{id}/keep|reopen|accept-date]
  if (p[1] === 'track-alerts') return trackAlerts(ctx, db, m, p, q, body);

  // /v1/schedule-bases[/{id}/withdraw]
  if (p[1] === 'schedule-bases') {
    if (!p[2] && m === 'GET') {
      const prd = q.get('prd') ? findDoc(q.get('prd')!) : undefined;
      if (q.get('prd') && !prd) return notFound(`document '${q.get('prd')}'`);
      const item = q.get('item_key');
      return reply(
        '/v1/schedule-bases',
        'get',
        db.bases
          .filter(
            (b) =>
              (!prd || b.prd_document_id === prd.id) &&
              (!q.get('status') || b.status === q.get('status')) &&
              (!item || b.item_key === item),
          )
          // #1717: as the API, in date order: the day it supports, then reference, then id.
          .sort(
            (a, b) =>
              a.supports_date.localeCompare(b.supports_date) ||
              a.reference.localeCompare(b.reference) ||
              a.id.localeCompare(b.id),
          ),
      );
    }
    if (p[2] === 'rights' && m === 'GET')
      return reply('/v1/schedule-bases/rights', 'get', {
        rights: rights(),
        lead_named: !!ctx.leadNamed,
      });
    if (!p[2] && m === 'POST') {
      const may = rights();
      if (!may) return notVerifier();
      const b = await body<Schemas['ScheduleBasisCreate']>();
      // O4: a basis is recorded for one PRD, optionally one item or one tracker issue.
      if (!b.prd) return json(422, { detail: 'prd: a schedule basis is recorded for one PRD' });
      if (b.item_key && b.tracker_key)
        return json(422, { detail: 'name an item_key or a tracker_key, not both' });
      const prd = findDoc(b.prd);
      if (!prd) return notFound(`document '${b.prd}'`);
      // From a tracker record: the record's own target date must be that date.
      if (b.tracker_record_id) {
        const rec = db.records.find((r) => r.id === b.tracker_record_id);
        if (!rec) return notFound('Tracker record');
        if (rec.target_date !== b.supports_date)
          return json(422, {
            detail: `tracker record ${rec.external_ref} targets ${rec.target_date}, not ${b.supports_date}`,
          });
      }
      const verified = may === 'verify';
      const row: Basis = {
        id: mockUuid(),
        kind: b.kind,
        reference: b.reference.trim(),
        supports_date: b.supports_date,
        detail: b.detail ?? null,
        prd_document_id: prd.id,
        item_key: b.item_key ?? null,
        tracker_key: b.tracker_key ?? null,
        tracker_record_id: b.tracker_record_id ?? null,
        status: verified ? 'verified' : 'proposed',
        note: b.note ?? null,
        proposed_by: verified ? null : ctx.userId,
        proposed_at: verified ? null : now(),
        verified_by: verified ? ctx.userId : null,
        verified_at: verified ? now() : null,
        withdrawn_by: null,
        withdrawn_at: null,
        withdrawn_reason: null,
        rejected_by: null,
        rejected_at: null,
        rejected_reason: null,
        created_at: now(),
      };
      db.bases.push(row);
      return reply('/v1/schedule-bases', 'post', row, 201);
    }
    const row = p[2] ? db.bases.find((b) => b.id === p[2]) : undefined;
    // F3: what withdrawing would change, writing nothing.
    if (p[2] && p[3] === 'impact' && m === 'GET') {
      if (!row) return notFound('Schedule basis');
      const milestones = db.milestones
        .filter((x) => x.basis_ids.includes(row.id))
        .map((x) => ({
          id: x.id,
          track_id: x.track_id,
          name: x.name,
          target_date: x.target_date,
          keeps_date: x.basis_ids.some(
            (id) => id !== row.id && db.bases.find((b) => b.id === id)?.status === 'verified',
          ),
        }));
      const items: Schemas['ImpactItem'][] = [];
      const documents: Schemas['ImpactDocument'][] = [];
      if (row.status === 'verified') {
        for (const v of ctx.versions) {
          const doc = ctx.documents.find((d) => d.id === v.document_id);
          if (
            !doc ||
            doc.kind !== 'roadmap' ||
            v.source?.document_id !== row.prd_document_id ||
            latest(ctx, doc.id)?.id !== v.id
          )
            continue;
          for (const i of db.items[v.id] ?? []) {
            const ms = liveItem(db, i).milestone;
            if (
              ms?.date === row.supports_date &&
              ((ms?.basis_ids ?? []) as string[]).includes(row.id)
            ) {
              items.push({ id: i.id, roadmap: doc.slug, version: v.number, item_key: i.item_key });
            }
          }
          const sections = v.sections as unknown as Parameters<typeof dateMarks>[2];
          const marks = dateMarks(db, row.prd_document_id, sections).filter(
            (mk) =>
              mk.status === 'verified' &&
              mk.date === row.supports_date &&
              mk.bases.length === 1 &&
              mk.bases[0] === row.reference,
          ).length;
          if (marks) documents.push({ slug: doc.slug, version: v.number, marks });
        }
      }
      return reply('/v1/schedule-bases/{basis_id}/impact', 'get', {
        basis_id: row.id,
        milestones,
        items,
        documents,
      });
    }
    if (p[2] && (p[3] === 'verify' || p[3] === 'reject') && m === 'POST') {
      if (rights() !== 'verify') return notDecider();
      if (!row) return notFound('Schedule basis');
      if (row.status !== 'proposed')
        return json(409, { detail: `Only a proposed basis is decided; this one is ${row.status}` });
      const b = await body<{ note?: string | null; reason?: string }>();
      if (p[3] === 'verify') {
        Object.assign(row, {
          status: 'verified',
          verified_by: ctx.userId,
          verified_at: now(),
          note: b?.note ?? row.note,
        });
        return reply('/v1/schedule-bases/{basis_id}/verify', 'post', row);
      }
      if (!b?.reason?.trim()) return json(422, { detail: 'reason: a rejection needs a reason' });
      Object.assign(row, {
        status: 'rejected',
        rejected_by: ctx.userId,
        rejected_at: now(),
        rejected_reason: b.reason,
      });
      return reply('/v1/schedule-bases/{basis_id}/reject', 'post', row);
    }
    if (p[2] && p[3] === 'withdraw' && m === 'POST') {
      if (rights() !== 'verify') return notDecider();
      if (!row) return notFound('Schedule basis');
      if (row.status === 'withdrawn')
        return json(409, { detail: 'This schedule basis is already withdrawn' });
      if (row.status !== 'verified')
        return json(409, {
          detail: `Only a verified basis is withdrawn; this one is ${row.status}`,
        });
      const b = await body<{ reason?: string }>();
      if (!b?.reason?.trim()) return json(422, { detail: 'reason: a withdrawal needs a reason' });
      Object.assign(row, {
        status: 'withdrawn',
        withdrawn_by: ctx.userId,
        withdrawn_at: now(),
        withdrawn_reason: b.reason,
      });
      const undated: string[] = [];
      for (const ms of db.milestones.filter((x) => x.basis_ids.includes(row.id))) {
        ms.basis_ids = ms.basis_ids.filter(
          (id) => id !== row.id && db.bases.find((b) => b.id === id)?.status === 'verified',
        );
        if (!ms.basis_ids.length && ms.target_date) {
          ms.target_date = null;
          undated.push(ms.id);
        }
      }
      return reply('/v1/schedule-bases/{basis_id}/withdraw', 'post', {
        basis: row,
        undated_milestones: undated,
        stale_items: [],
      });
    }
    return null;
  }

  // /v1/tracker/connector | /v1/tracker/records | /v1/tracker/issues | /v1/tracker/links (F7)
  if (p[1] === 'tracker') {
    if (p[2] === 'issues' || p[2] === 'links') {
      if (rights() === null) return notVerifier();
      return trackerLinks(ctx, db, m, p, q, body);
    }
    if (p[2] === 'connector' && m === 'GET')
      return reply('/v1/tracker/connector', 'get', connector());
    // F2: a tracker record's history.
    if (p[2] === 'records' && p[3] && p[4] === 'events' && !p[5] && m === 'GET') {
      if (
        !db.records.some((r) => r.id === p[3]) &&
        !(db.recordEvents ?? []).some((e) => e.record_id === p[3])
      )
        return notFound('Tracker record');
      return reply(
        '/v1/tracker/records/{record_id}/events',
        'get',
        (db.recordEvents ?? [])
          .filter((e) => e.record_id === p[3])
          .map(({ observed_at, field, before, after }) => ({ observed_at, field, before, after })),
      );
    }
    if (p[2] === 'records' && m === 'GET')
      return reply(
        '/v1/tracker/records',
        'get',
        db.records.filter((r) => !q.get('track_id') || r.track_id === q.get('track_id')),
      );
    if (p[2] === 'records' && m === 'POST') {
      if (!can('approver')) return forbidden();
      const b = await body<Schemas['TrackerRecordsImport']>();
      if (b.records.some((r) => r.track_id && !findTrack(r.track_id)))
        return json(422, { detail: 'unknown track' });
      let created = 0;
      let updated = 0;
      const rows = b.records.map((r) => {
        let row = db.records.find(
          (x) => x.tracker === b.tracker && x.external_ref === r.external_ref,
        );
        const values = {
          title: r.title ?? null,
          url: r.url ?? null,
          track_id: r.track_id ?? null,
          item_key: r.item_key ?? null,
          state: r.state,
          raw_status: r.raw_status ?? null,
          estimate: r.estimate ?? null,
          estimate_unit: r.estimate_unit ?? null,
          target_date: r.target_date ?? null,
          observed_at: r.observed_at ?? now(),
          recorded_by: ctx.userId,
          updated_at: now(),
        };
        if (row) {
          Object.assign(row, values);
          updated += 1;
        } else {
          row = {
            id: mockUuid(),
            tracker: b.tracker,
            external_ref: r.external_ref,
            created_at: now(),
            ...values,
          } as TrackerRecord;
          db.records.push(row);
          created += 1;
        }
        return row;
      });
      return reply('/v1/tracker/records', 'post', { created, updated, records: rows });
    }
    return null;
  }

  // /v1/milestones/{id}
  if (p[1] === 'milestones' && p[2] && m === 'PATCH') {
    if (!can('approver')) return forbidden();
    const row = db.milestones.find((x) => x.id === p[2]);
    if (!row) return notFound('Milestone');
    const b = await body<Schemas['MilestonePatch']>();
    if (b.lock_version !== row.lock_version)
      return json(409, { detail: 'The milestone changed since it was loaded' });
    const horizon = b.horizon ?? row.horizon;
    const date = 'target_date' in b ? (b.target_date ?? null) : row.target_date;
    const basisIds = b.basis_ids ?? row.basis_ids;
    const problem = checkDate(
      db,
      findTrack(row.track_id)!,
      horizon,
      date,
      basisIds,
      b.item_keys ?? row.item_keys,
    );
    if (problem) return json(422, { detail: problem });
    Object.assign(row, {
      horizon,
      target_date: date,
      basis_ids: basisIds,
      name: b.name ?? row.name,
      item_keys: b.item_keys ?? row.item_keys,
      status: b.status ?? row.status,
      lock_version: row.lock_version + 1,
      updated_at: now(),
    });
    return reply('/v1/milestones/{milestone_id}', 'patch', row);
  }

  if (p[1] !== 'tracks') return null;
  // /v1/tracks
  if (!p[2]) {
    if (m === 'GET') {
      const status = q.get('status');
      const SUMMARY: (keyof Schemas['TrackSummary'])[] = [
        'id',
        'title',
        'status',
        'owner_id',
        'prd',
        'prds',
        'started_version',
        'current_version',
        'latest_approved_version',
        'roadmap',
        'lock_version',
        'created_at',
        'monitored_at',
        'health',
        'headline',
      ];
      return reply(
        '/v1/tracks',
        'get',
        db.tracks
          .filter((t) => !status || t.status === status)
          .map((t) => {
            const o = overview(ctx, db, t);
            return Object.fromEntries(SUMMARY.map((k) => [k, o[k]])) as Schemas['TrackSummary'];
          }),
      );
    }
    if (m === 'POST') {
      if (!can('approver')) return forbidden();
      const b = await body<Schemas['TrackCreate']>();
      const prd = findDoc(b.prd);
      if (!prd) return notFound(`document '${b.prd}'`);
      if (db.tracks.some((t) => trackPrdIds(t).includes(prd.id)))
        return json(409, { detail: `'${prd.slug}' already has a track` });
      const accepted = latest(ctx, prd.id, true);
      if (!accepted)
        return json(422, {
          detail: `'${prd.slug}' has no approved version: a track starts from an accepted PRD`,
        });
      const roadmap = ctx.versions.find((v) => v.source?.document_id === prd.id);
      const t: Track = {
        id: mockUuid(),
        prd_id: prd.id,
        roadmap_id: roadmap?.document_id ?? null,
        title: b.title ?? prd.title,
        status: 'active',
        owner_id: null,
        started_version: accepted.number,
        current_version: accepted.number,
        lock_version: 1,
        created_at: now(),
        monitored_at: null,
        monitor: {},
      };
      db.tracks.push(t);
      return reply('/v1/tracks', 'post', overview(ctx, db, t), 201);
    }
    return null;
  }
  const t = findTrack(p[2]);
  if (!t) return notFound('Track');
  if (!p[3]) {
    if (m === 'GET') return reply('/v1/tracks/{track_id}', 'get', overview(ctx, db, t));
    if (m === 'PATCH') {
      if (!can('approver')) return forbidden();
      const b = await body<Schemas['TrackPatch']>();
      if (b.lock_version !== t.lock_version)
        return json(409, { detail: 'The track changed since it was loaded' });
      Object.assign(t, {
        title: b.title ?? t.title,
        status: b.status ?? t.status,
        owner_id: 'owner_id' in b ? (b.owner_id ?? null) : t.owner_id,
        lock_version: t.lock_version + 1,
      });
      return reply('/v1/tracks/{track_id}', 'patch', overview(ctx, db, t));
    }
    return null;
  }
  if (p[3] === 'monitor' && m === 'POST') {
    if (!can('approver')) return forbidden();
    const o = overview(ctx, db, t);
    const after = {
      health: o.health,
      at_risk: o.at_risk.map((a) => a.item_key).sort(),
      next_milestone: o.next_milestone
        ? { name: o.next_milestone.name, date: o.next_milestone.target_date }
        : null,
      prd_moved: o.prd_moved,
    };
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter(
      (k) => JSON.stringify(t.monitor[k]) !== JSON.stringify(after[k]),
    );
    let eventId: string | null = null;
    if (changed.length) {
      eventId = mockUuid();
      db.changes.unshift({
        id: eventId,
        track_id: t.id,
        cause: 'track_monitored',
        actor: `user:${ctx.userId}`,
        data: { before: Object.keys(t.monitor).length ? t.monitor : null, after, changed },
        created_at: now(),
      });
    }
    t.monitor = after;
    t.monitored_at = now();
    return reply('/v1/tracks/{track_id}/monitor', 'post', {
      overview: { ...o, monitored_at: t.monitored_at },
      change_event_id: eventId,
      changed,
    });
  }
  if (p[3] === 'changes' && m === 'GET') {
    return reply(
      '/v1/tracks/{track_id}/changes',
      'get',
      db.changes
        .filter((c) => c.track_id === t.id)
        .map((c) => ({
          id: c.id,
          cause: c.cause,
          actor: c.actor,
          data: c.data,
          created_at: c.created_at,
        })),
    );
  }
  if (p[3] === 'tracker-plan' && m === 'GET') {
    const o = overview(ctx, db, t);
    const roadmap = t.roadmap_id ? ctx.documents.find((d) => d.id === t.roadmap_id) : undefined;
    const rv = roadmap ? itemsVersion(ctx, db, roadmap, null, true) : undefined;
    const epics = (rv ? (db.items[rv.id] ?? []) : [])
      .filter((i) => i.horizon !== 'later')
      .map((i) => ({
        item_key: i.item_key,
        title: i.title,
        horizon: i.horizon,
        description: i.outcome,
        prd_link: i.prd.link,
        issues: i.requirements.map((r) => ({ title: r.title, requirement_key: r.key })),
      }));
    return reply('/v1/tracks/{track_id}/tracker-plan', 'get', {
      track_id: o.id,
      would_write: false,
      connector: connector(),
      epics,
    });
  }
  if (p[3] === 'tracker-push' && m === 'POST') {
    if (!can('approver')) return forbidden();
    return json(409, { detail: OFF_REASON });
  }
  if (p[3] === 'milestones') {
    if (m === 'GET')
      return reply(
        '/v1/tracks/{track_id}/milestones',
        'get',
        db.milestones.filter((x) => x.track_id === t.id),
      );
    if (m === 'POST') {
      if (!can('approver')) return forbidden();
      const b = await body<Schemas['MilestoneCreate']>();
      const horizon = b.horizon ?? 'now';
      const problem = checkDate(
        db,
        t,
        horizon,
        b.target_date,
        b.basis_ids ?? [],
        b.item_keys ?? [],
      );
      if (problem) return json(422, { detail: problem });
      if (db.milestones.some((x) => x.track_id === t.id && x.name === b.name))
        return json(409, { detail: `the track already has a milestone '${b.name}'` });
      const row: Milestone = {
        id: mockUuid(),
        track_id: t.id,
        name: b.name,
        horizon,
        target_date: b.target_date ?? null,
        basis_ids: b.basis_ids ?? [],
        item_keys: b.item_keys ?? [],
        status: 'planned',
        lock_version: 1,
        created_at: now(),
        updated_at: now(),
      };
      db.milestones.push(row);
      return reply('/v1/tracks/{track_id}/milestones', 'post', row, 201);
    }
  }
  // /v1/tracks/{id}/roadmap-run is answered by the runs mock (server.ts forwards it).
  return null;
}

/** The body of the prd_to_roadmap run a track's roadmap-run route drafts. */
export function trackRunBody(
  ctx: RoadmapContext,
  db: RoadmapDb,
  trackId: string,
): Schemas['RunCreate'] | null {
  const t = db.tracks.find((x) => x.id === trackId);
  // tracks-goal: a track with no PRD has nothing to run a roadmap from.
  if (!t || !t.prd_id) return null;
  const prd = ctx.documents.find((d) => d.id === t.prd_id)!;
  const roadmap = t.roadmap_id ? ctx.documents.find((d) => d.id === t.roadmap_id) : undefined;
  return {
    flow: 'prd_to_roadmap',
    source: prd.slug,
    document: roadmap?.slug ?? null,
    knobs: { depth: 'standard', roles: {}, checkpoints: {} },
  };
}

// --- O4 'document dates' ---------------------------------------------------------------

const ISO_DATE = /(?<![0-9])(\d{4})-(\d{2})-(\d{2})(?![0-9])/g;
// A numeric day/month date (oracle.roadmap.doc_dates "dmy", slashes only here): 03/04/2027.
const NUMERIC_DATE = /(?<![0-9./-])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![0-9])/g;

/** Each date written in `text`, where, and the day(s) it reads as, sorted (a numeric one may read two ways). */
function datesIn(text: string): [number, string, string[]][] {
  const out: [number, string, string[]][] = [...text.matchAll(ISO_DATE)].map((m) => [
    m.index,
    m[0],
    [m[0]],
  ]);
  const day = (y: string, m: number, d: number) => {
    const at = new Date(Date.UTC(Number(y), m - 1, d));
    return at.getUTCMonth() === m - 1 && at.getUTCDate() === d
      ? at.toISOString().slice(0, 10)
      : null;
  };
  for (const m of text.matchAll(NUMERIC_DATE)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const days = [
      ...new Set([day(m[3], b, a), day(m[3], a, b)].filter((d): d is string => !!d)),
    ].sort();
    if (days.length) out.push([m.index, m[0], days]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}
const MARK_RANK = { withdrawn: 0, unverified: 1, verified: 2 } as const;
const ITEM_ANCHOR = /^(?:now|next|later)-(.+)$/;
/** walkb-roadmap, as doc_dates: not schedule dates (the "As of" line, Changes since last version). */
const AS_OF = /\bas of\s*$/i;
const HISTORY = /\b(?:history|changes|change[ -]?log|revisions?|what changed)\b/i;
/** As doc_dates._OWN_DAY: the document's own day, today. */
const OWN_DAY =
  /\b(?:today(?:\s+is)?|updated|last updated|dated|written|published|as at)\s*[:,]?\s*(?:on\s+)?\(?$/i;
/** As doc_dates._quoted: inside quotation marks. */
const quoted = (before: string) =>
  before.split('"').length % 2 === 0 || before.lastIndexOf('\u201c') > before.lastIndexOf('\u201d');
const RANGE = /^\s*(?:-|\u2013|\u2014|to|through|thru|until)\s*$/i;
/** As doc_dates._quarter_ranges: the dates that only restate a quarter ("2027-01-01 – 2027-03-31", both ends). */
function quarterRanges(text: string, hits: [number, string, string[]][]): Set<number> {
  const skip = new Set<number>();
  for (let i = 0; i + 1 < hits.length; i++) {
    const [[a1, w1, d1], [a2, , d2]] = [hits[i], hits[i + 1]];
    if (d1.length !== 1 || d2.length !== 1 || !RANGE.test(text.slice(a1 + w1.length, a2))) continue;
    const [y, m, d] = d1[0].split('-').map(Number);
    const end = new Date(Date.UTC(y, m + 2, 0)).toISOString().slice(0, 10);
    if (d === 1 && [1, 4, 7, 10].includes(m) && d2[0] === end) skip.add(a1).add(a2);
  }
  return skip;
}
const DECISION =
  /\b(?:needed|decide[sd]?|decisions?|answers?|answered|reply|input|sign-?off)\b(?:(?!\bthen\b)[^.;!?,]){0,40}?\b(?:by|before|due|on)\s*$/i;
/** The roadmap's own sections, which no item owns: an item's verified basis backs a date there. */
const NOT_ITEMS = new Set([
  'title',
  'roadmap',
  'summary',
  'goals',
  'problems',
  'brief-items',
  'brief-roadmap',
  'not-doing',
  'top-risks',
  'decisions',
  'full',
  'layout',
  'now',
  'next',
  'later',
  'risks',
]);

/**
 * The dates a roadmap version's text writes, each checked against its PRD's schedule
 * bases now (oracle.roadmap.doc_dates, simplified: ISO dates in headings and bodies; a
 * basis with an item key counts in that item's own section and, when the item is one of
 * this roadmap's, in the roadmap's own sections). One mark per date and section, worst status; Sources and data points and
 * Changes since last version (and their sub-sections), and an "As of" date, are not read.
 */
export function dateMarks(
  db: RoadmapDb,
  prdId: string | undefined,
  sections: { section_key: string; level: number; heading: string; body_md: string }[],
): Schemas['DateMarkOut'][] {
  const out = new Map<string, Schemas['DateMarkOut']>();
  // walkb-roadmap review: this roadmap's own items; only their bases back a date outside every item.
  const own = new Set(
    sections
      .map((s) => ITEM_ANCHOR.exec(s.section_key)?.[1] ?? s.section_key)
      .filter((k) => !NOT_ITEMS.has(k)),
  );
  let sourcesLevel: number | null = null;
  for (const s of sections) {
    // date-warnings-honest: a history or changes section records what moved, not a schedule.
    const history =
      !ITEM_ANCHOR.test(s.section_key) &&
      HISTORY.test(`${s.section_key.replace(/-/g, ' ')} ${s.heading}`);
    if (s.section_key === 'sources' || s.section_key === 'changes' || history) {
      sourcesLevel = s.level;
      continue;
    }
    if (sourcesLevel != null && s.level > sourcesLevel) continue;
    sourcesLevel = null;
    // The mock keys an item by its section (item-<key>); a draft anchors it <horizon>-<key>.
    const owner = ITEM_ANCHOR.exec(s.section_key)?.[1] ?? s.section_key;
    const places: [Schemas['DateMarkOut']['where'], string][] = [
      ['heading', s.heading],
      ['body', s.body_md.replace(/\]\([^)\s]*\)/g, ']()')],
    ];
    for (const [where, text] of places) {
      const hits = datesIn(text);
      const restated = quarterRanges(text, hits);
      for (const [at, written, days] of hits) {
        if (AS_OF.test(text.slice(Math.max(0, at - 12), at)) || restated.has(at)) continue;
        // date-warnings-honest: a decision's due date and a quoted source's words are not schedule claims.
        const lineStart = text.lastIndexOf('\n', at) + 1;
        if (
          DECISION.test(text.slice(Math.max(lineStart, at - 60), at)) ||
          text.slice(lineStart).startsWith('>')
        )
          continue;
        // As the API's: the document's own day or today, and a date inside quotation marks.
        if (
          OWN_DAY.test(text.slice(Math.max(lineStart, at - 30), at)) ||
          quoted(text.slice(lineStart, at))
        )
          continue;
        const day = days[0];
        // date-warnings-honest: the items the date's line links, and a commitment its line names (as the API's).
        const raw =
          where === 'body'
            ? (s.body_md.split('\n')[text.slice(0, at).split('\n').length - 1] ?? '')
            : s.heading;
        const linked = new Set(
          [...raw.matchAll(/\]\(#(?:now|next|later)-([^)\s]+)\)/g)].map((x) => x[1]),
        );
        const lineText = text.slice(lineStart, (text.indexOf('\n', at) + 1 || text.length + 1) - 1);
        const covers = (b: Basis, d: string) =>
          b.prd_document_id === prdId &&
          b.supports_date === d &&
          (!b.item_key ||
            b.item_key === owner ||
            linked.has(b.item_key) ||
            (b.kind === 'commitment' && lineText.includes(b.reference)) ||
            (NOT_ITEMS.has(s.section_key) && own.has(b.item_key)));
        // O4: a date that reads two ways (03/04/2027) is backed only when each reading is.
        const backedBy = (status: Basis['status']) => {
          const per = days.map((d) => db.bases.filter((b) => b.status === status && covers(b, d)));
          return per.every((x) => x.length) ? per.flat() : [];
        };
        const verified = backedBy('verified');
        const withdrawn = verified.length ? [] : backedBy('withdrawn');
        const status = verified.length ? 'verified' : withdrawn.length ? 'withdrawn' : 'unverified';
        const mark: Schemas['DateMarkOut'] = {
          section_key: s.section_key,
          text: written,
          date: day,
          status,
          label:
            status === 'verified' ? null : status === 'withdrawn' ? 'date withdrawn' : 'unverified',
          bases: [...new Set((verified.length ? verified : withdrawn).map((b) => b.reference))],
          where,
          days,
          missing: verified.length
            ? []
            : days.filter((d) => !db.bases.some((b) => b.status === 'verified' && covers(b, d))),
        };
        const key = `${s.section_key}|${written}`;
        const had = out.get(key);
        if (!had || MARK_RANK[status] < MARK_RANK[had.status]) out.set(key, mark);
      }
    }
  }
  return [...out.values()];
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
/** A day as the API's shown_day writes it: "Dec 15, 2026". */
const shownDay = (iso: string) =>
  `${MONTH_SHORT[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;

/**
 * date-warnings-honest: a roadmap version's warnings with its date warnings re-checked
 * against the bases as they stand (as api/oracle/docs/service.py date_warnings): one
 * unverified_date warning per distinct date and item that lacks a basis, never one per
 * mention, worded as doc_dates.problem_message.
 */
export function dateWarnings(
  stored: Schemas['VersionWarning'][],
  marks: Schemas['DateMarkOut'][],
  sections: { section_key: string; heading: string; body_md: string }[],
  prd: { title: string; slug: string } | null,
): Schemas['VersionWarning'][] {
  const kept = stored.filter((w) => w.code !== 'unverified_date');
  const groups = new Map<
    string,
    { mark: Schemas['DateMarkOut']; item: string | null; times: number }
  >();
  for (const m of marks) {
    if (m.status === 'verified') continue;
    // The item that owns the date's section, as dateMarks reads it (the API's row or line owner).
    const item =
      ITEM_ANCHOR.exec(m.section_key)?.[1] ?? (NOT_ITEMS.has(m.section_key) ? null : m.section_key);
    const key = `${(m.days ?? [m.date]).join('|')}|${item ?? ''}`;
    const had = groups.get(key);
    if (!had) groups.set(key, { mark: m, item, times: 1 });
    else {
      had.times += 1;
      if (MARK_RANK[m.status] < MARK_RANK[had.mark.status]) had.mark = m;
    }
  }
  const of = prd ? `the PRD "${prd.title}"` : "the roadmap's PRD (none is known)";
  const fresh = [...groups.values()].map(({ mark: m, item, times }) => {
    const s = sections.find((x) => x.section_key === m.section_key);
    const heading = `"${s?.heading ?? 'an untitled section'}"`;
    const line = (s?.body_md ?? '').split('\n').findIndex((l) => l.includes(m.text)) + 1;
    const where =
      m.where === 'title'
        ? 'the title'
        : m.where === 'heading' || line < 1
          ? `the heading ${heading}`
          : `${heading}, line ${line}`;
    const shown = (m.days?.length ?? 1) > 1 ? m.text : shownDay(m.date);
    const message =
      m.status === 'withdrawn'
        ? `the date ${shown} (${where}) was backed by ${m.bases.join(', ')}, which was withdrawn; drop the date or ${RECORD_DATE_BASIS}`
        : `the date ${shown} (${where}) is not backed by a confirmed schedule: no verified estimate, capacity or commitment of ${of} for this item; ${RECORD_DATE_BASIS} or drop the date. Oracle never invents dates`;
    const refs: Record<string, string> = { date: m.text, shown, day: m.date };
    if (item) refs.item = item;
    if (prd) refs.prd = prd.slug;
    if (times > 1) refs.mentions = String(times);
    return {
      code: 'unverified_date',
      message,
      section_keys: [m.section_key].filter(Boolean),
      refs,
    };
  });
  return [...kept, ...fresh];
}

// --- F1 Plan screen: GET /v1/plan, GET /v1/plan/items/history -----------------------------

type PlanItem = Schemas['PlanItem'];
type PlanPrd = Schemas['PlanPrd'];
type Who = Schemas['PlanWho'];
type Horizon = PlanItem['horizon'];

export interface PlanContext extends RoadmapContext {
  /** The baseline's goals (id and key), for the items' goal ids. */
  goals: { id: string; key: string }[];
  /** #346: the versions change sets proposed (./plan-edits.ts); an approved one is the live plan. */
  edits?: PlanEditsDb;
  /** H4 §5: each item's strategy drift (./strategy.ts planDrift). */
  drift?: (key: string, origin: PlanItem['origin']) => Schemas['PlanDrift'][];
  /** walkc-roadmap-tasks: the decided decisions about an item (by key, as Simple's item reads them). */
  decided?: (key: string) => Schemas['SimpleDecidedRef'][];
  /** outcomes-code (plan.service): an item's code by its id (codes.code_of). */
  code?: (id: string) => string | null;
}

/** One item of the mock plan: an approved row, its draft twin (when the roadmap draft changes it), or a new draft row. */
type PlanSeedItem = {
  key: string;
  title: string;
  horizon: Horizon;
  goals?: string[];
  state?: PlanItem['state'];
  records?: { ref: string; state: 'todo' | 'in_progress' | 'done'; target?: string }[];
  date?: string;
  dateStatus?: 'verified' | 'unverified' | 'withdrawn';
  /** The milestone's date_source: the text that names the basis references the date rests on. */
  dateSource?: string;
  slipDays?: number;
  reasons?: { kind: string; detail: string }[];
  next?: { action: NonNullable<Schemas['PlanNext']['action']>; who: Who['role'] };
  section: string;
  /** F5 lane 3: the item's trace (its baseline feature and requirements), by key and title. */
  feature?: [string, string];
  requirements?: [string, string][];
};

/** A baseline entity of the mock plan's traces, with a stable id (the mock tech briefs name it). */
const entityRef = (
  type: 'feature' | 'requirement',
  [key, title]: [string, string],
): Schemas['EntityRef'] => ({
  id: stableUuid(`${type}/${key}`),
  type,
  key,
  title,
  status: 'confirmed',
});

export const ALERTS_ROADMAP_SLUG = 'usage-alerts-roadmap';
const CHECKOUT_ROADMAP_SLUG = 'annual-billing-roadmap';
const NEXT_LABEL: Record<NonNullable<Schemas['PlanNext']['action']>, string> = {
  review_prd: 'PRD review',
  verify_date: 'Verify date',
  reverify_date: 'Re-verify date',
  decide_slip: 'Decide on slip',
  resolve_blocker: 'Resolve blocker',
  reconcile: 'Reconcile',
  link_issue: 'Link issue',
};

/** The tracked PRD's approved roadmap (usage-alerts-roadmap v1, from Usage alerts PRD v1). */
const ALERTS_APPROVED: PlanSeedItem[] = [
  {
    key: 'threshold-alerts',
    title: 'Threshold alerts on spend',
    horizon: 'now',
    goals: ['g.activation'],
    state: 'on_track',
    section: 'behaviour',
    feature: ['threshold-alerts', 'Threshold alerts'],
    requirements: [
      ['req-alert-threshold', 'Alert when spend crosses a threshold'],
      ['req-alert-email', 'Alerts reach the team by email'],
    ],
    records: [{ ref: 'ENG-402', state: 'in_progress' }],
    date: '2026-11-20',
    dateStatus: 'verified',
    dateSource: 'ENG-402',
  },
  {
    key: 'alert-digest',
    title: 'Weekly alert digest',
    horizon: 'now',
    goals: ['g.paid-conversion'],
    state: 'at_risk',
    section: 'behaviour',
    records: [{ ref: 'ENG-405', state: 'in_progress', target: '2026-12-09' }],
    date: '2026-11-30',
    dateStatus: 'verified',
    dateSource: 'ENG-412',
    slipDays: 9,
    reasons: [
      // #505: two bulk baseline writes marked it stale, as the API's stale reasons read; prod-6:
      // changes to its feature, goals and product, named by ref, read in words.
      {
        kind: 'stale',
        detail: staleWhy(
          ownReasons({
            stale_reasons: [
              'feature:alert-digest changed',
              'goal:g-paid-conversion changed',
              'goal:g-activation changed',
              // Stored before the stale rule: no read says it.
              'product:usage was confirmed',
              '42 Ground Truth items changed',
              '11 Ground Truth items changed',
            ],
          }),
          'its PRD trace changed',
        ),
      },
      { kind: 'slipping', detail: 'ENG-405 targets Dec 9, after the milestone date Nov 30.' },
    ],
    next: { action: 'decide_slip', who: 'owner' },
  },
  {
    key: 'alert-rules-api',
    title: 'Alert rules API',
    horizon: 'now',
    goals: ['g.activation'],
    state: 'done',
    section: 'behaviour',
    records: [{ ref: 'ENG-398', state: 'done' }],
  },
  {
    key: 'slack-alerts',
    title: 'Alerts in the team chat',
    horizon: 'now',
    goals: ['g.activation'],
    state: 'on_track',
    section: 'behaviour',
    records: [{ ref: 'ENG-431', state: 'todo' }],
    date: '2026-12-15',
    dateStatus: 'unverified',
    dateSource: 'ENG-431',
    next: { action: 'verify_date', who: 'approver' },
  },
  {
    key: 'usage-dashboard',
    title: 'Usage dashboard',
    horizon: 'now',
    goals: ['g.activation', 'g.paid-conversion', 'g.early-churn'],
    state: 'planned',
    section: 'behaviour',
    next: { action: 'link_issue', who: 'approver' },
  },
  {
    key: 'spend-forecast',
    title: 'Spend forecast for the month',
    horizon: 'next',
    state: 'planned',
    section: 'behaviour',
    next: { action: 'link_issue', who: 'approver' },
  },
  {
    key: 'team-budgets',
    title: 'Budgets per team',
    horizon: 'later',
    goals: ['g.early-churn'],
    state: 'planned',
    section: 'behaviour',
  },
];
/** "plan-section-code": an approved item whose code is its PRD section's (f-31), its title leading with it. */
const SECTION_CODE_ITEM: PlanSeedItem = {
  key: 'alert-routing',
  title: 'F-31 Alert routing by team',
  horizon: 'next',
  state: 'planned',
  section: 'f-31',
};

/** "plan-section-linked": the Ground Truth feature SECTION_CODE_ITEM is linked to, with no code of its own. */
export const SECTION_LINK_FEATURE = entityRef('feature', [
  'alert-routing-rules',
  'Alert routing rules',
]);

/** The approved plan's items: SECTION_CODE_ITEM too in "plan-section-code", linked to SECTION_LINK_FEATURE in "plan-section-linked". */
function alertsApproved(sectionCode?: RoadmapDb['section_code']): PlanSeedItem[] {
  if (!sectionCode) return ALERTS_APPROVED;
  const linked: Partial<PlanSeedItem> =
    sectionCode === 'linked'
      ? { feature: [SECTION_LINK_FEATURE.key, SECTION_LINK_FEATURE.title] }
      : {};
  return [...ALERTS_APPROVED, { ...SECTION_CODE_ITEM, ...linked }];
}

/**
 * Running today: the baseline features the Plan's items trace (as GET /v1/feature-states lists
 * every confirmed feature, each with its roadmap items), so the Plan's item names carry their
 * pills. Their items are the approved version's rows (the Plan finds a pill by the feature's id).
 */
export function planFeatureRows(): {
  feature_id: string;
  item_id: string;
  code: string;
  title: string;
}[] {
  return ALERTS_APPROVED.flatMap((s) =>
    s.feature
      ? [
          {
            feature_id: entityRef('feature', s.feature).id,
            item_id: seeded(`plan:${ALERTS_ROADMAP_SLUG}:1:${s.key}`, mockUuid),
            code: s.feature[0],
            title: s.feature[1],
          },
        ]
      : [],
  );
}

/**
 * qa-plan-1: the tracked PRD's items as its track reads them: the Plan's approved rows, each with
 * the reasons it needs attention (none once its slip was accepted from the alert).
 */
function planTrackItems(db: RoadmapDb): Schemas['AtRiskItem'][] {
  return ALERTS_APPROVED.map((s) => ({
    item_key: s.key,
    title: s.title,
    horizon: s.horizon,
    reasons: [
      ...(db.critical?.[s.key] ? [{ kind: 'blocked', detail: db.critical[s.key] }] : []),
      ...(db.accepted?.[s.key] ? [] : (s.reasons ?? []).map((r) => ({ ...r }))),
      ...[markedReason(db, s.key) ?? []].flat(),
    ],
  }));
}

const PLAN_REPORT_DRIFT: Schemas['DriftEntry'][] = [
  {
    kind: 'ahead',
    item_key: 'spend-forecast',
    tracker_ref: null,
    detail: 'Engineering has started work planned for Next.',
  },
  {
    kind: 'unplanned',
    item_key: null,
    tracker_ref: 'ENG-433',
    detail: 'ENG-433 (Alert storage cleanup) is not on the roadmap.',
  },
];

/**
 * fix4 qa-plan-1, qa-plan-2: each active or paused track's part of an alignment report, as
 * oracle.reports.alignment._track_content builds it: read off the track's own overview (the
 * one the Plan reads), so the report's headline, item count and approved version are the Plan's.
 * `calm` gives the part an earlier, quiet week had: on track, nothing needing attention.
 */
export function reportTracks(
  ctx: RoadmapContext,
  db: RoadmapDb,
  calm = false,
): (Schemas['ReportTrack'] & { untracked_now: number })[] {
  return db.tracks
    .filter((t) => t.status === 'active' || t.status === 'paused')
    .map((t) => {
      const o = overview(ctx, db, t);
      const prd = ctx.documents.find((d) => d.id === t.prd_id)!;
      const link = (key?: string | null) => `/plan?item=${prd.slug}${key ? `:${key}` : ''}`;
      // The roadmap's alignment counts: the Plan's own rows for the Plan's track.
      const counts = { aligned: 0, drift: 0, untracked: 0, done: 0 };
      const titles = new Map<string, string>();
      let untrackedNow = 0;
      // The Plan's track keeps no tracker drift of its own in the mock: this week's stand-in
      // (#418 picked up early, and an issue on no item), named as the Plan names the items.
      const driftIn: Schemas['DriftEntry'][] = t.plan
        ? [...PLAN_REPORT_DRIFT, ...o.drift]
        : o.drift;
      const driftKeys = new Set(
        driftIn
          .filter((d) => d.kind === 'ahead')
          .map((d) => d.item_key)
          .filter(Boolean),
      );
      const rows = t.plan
        ? ALERTS_APPROVED.map((s) => ({
            key: s.key,
            title: s.title,
            horizon: s.horizon as string,
            states: [
              ...(s.records ?? []).map((r) => r.state as string),
              ...(db.records as LinkedRecord[])
                .filter((r) => r.prd_document_id === prd.id && r.item_key === s.key)
                .map((r) => r.state as string),
            ],
            drifting:
              !calm &&
              (o.at_risk.some(
                (a) => a.item_key === s.key && a.reasons.some((r) => r.kind === 'slipping'),
              ) ||
                driftKeys.has(s.key)),
          }))
        : (() => {
            const roadmap = t.roadmap_id
              ? ctx.documents.find((d) => d.id === t.roadmap_id)
              : undefined;
            const rv = roadmap ? itemsVersion(ctx, db, roadmap, null, true) : undefined;
            return (rv ? (db.items[rv.id] ?? []) : []).map((i) => ({
              key: i.item_key,
              title: i.title,
              horizon: i.horizon as string,
              states: db.records
                .filter((r) => r.track_id === i.track_id && r.item_key === i.item_key)
                .map((r) => r.state as string),
              drifting: !calm && drift(db, i).length > 0,
            }));
          })();
      for (const r of rows) {
        titles.set(r.key, r.title);
        const a = !r.states.length
          ? 'untracked'
          : r.drifting
            ? 'drift'
            : r.states.every((s) => s === 'done')
              ? 'done'
              : 'aligned';
        counts[a] += 1;
        if (a === 'untracked' && r.horizon === 'now') untrackedNow += 1;
      }
      const nxt = o.next_milestone;
      const n = o.counts.items;
      const when = nxt
        ? ` Next milestone: ${milestoneName(nxt.name)}${nxt.target_date ? `, ${calendarDay(nxt.target_date)}` : ''}.`
        : '';
      const quiet = calm && o.health !== 'paused' && o.health !== 'no_roadmap';
      const bases = (status: string) =>
        calm
          ? []
          : db.bases
              .filter((b) => b.prd_document_id === prd.id && b.status === status)
              .map((b) => ({
                reference: b.reference,
                supports_date: b.supports_date,
                reason: status === 'withdrawn' ? (b.withdrawn_reason ?? null) : null,
              }));
      return {
        track_id: t.id,
        status: t.status,
        prd: { slug: prd.slug, title: prd.title },
        link: link(),
        health: quiet ? 'on_track' : o.health,
        // As the monitor last recorded it: the Plan's track was on track before this week.
        health_before: t.plan || quiet ? 'on_track' : o.health,
        headline: quiet ? `On track: ${n} ${n === 1 ? 'item' : 'items'}.${when}` : o.headline,
        next_milestone: nxt
          ? {
              name: nxt.name,
              date: nxt.target_date ?? null,
              verified: nxt.dated,
              at_risk: !calm && milestoneAtRisk(o),
            }
          : null,
        alignment: counts,
        needs_attention: calm
          ? []
          : o.at_risk.flatMap((a) =>
              a.reasons.map((r) => ({
                item_key: a.item_key,
                title: a.title,
                horizon: a.horizon,
                kind: r.kind,
                detail: r.detail,
                alert_id: null,
                link: link(a.item_key),
              })),
            ),
        drift: calm
          ? []
          : driftIn
              .filter((d) => d.kind === 'ahead' || d.kind === 'unplanned')
              .map((d) => ({
                kind: d.kind,
                item_key: d.item_key ?? null,
                tracker_ref: d.tracker_ref ?? null,
                detail: d.detail,
                title: (d.item_key && titles.get(d.item_key)) || null,
                link: d.item_key ? link(d.item_key) : null,
              })),
        dates: { verified: bases('verified'), withdrawn: bases('withdrawn') },
        prd_moved: !calm && o.prd_moved,
        prd_moved_to: !calm && o.prd_moved ? o.latest_approved_version : null,
        // The report's figures count these (summaryOf): a Now item with no tracker issue.
        untracked_now: untrackedNow,
      } as Schemas['ReportTrack'] & { untracked_now: number };
    });
}

/**
 * As oracle.reports.alignment.milestone_at_risk (qa4-plan-7, qa5-plan-at-risk): the next milestone
 * has a date and an item of it slips past it. Off track alone (a critical blocker) is not enough.
 * Its items are a track milestone's own list, or the items an item-named milestone names.
 */
function milestoneAtRisk(o: Schemas['TrackOverview']): boolean {
  if (!o.next_milestone?.target_date) return false;
  const keys = NEXT_KEYS.get(o) ?? new Set<string>();
  return o.at_risk.some(
    (a) => keys.has(a.item_key) && a.reasons.some((r) => r.kind === 'slipping'),
  );
}

/** F5 lane 3: the title of a feature or requirement the mock plan's items trace, by its id. */
export function planEntityTitle(id: string): string | null {
  for (const i of ALERTS_APPROVED) {
    if (i.feature && entityRef('feature', i.feature).id === id) return i.feature[1];
    for (const r of i.requirements ?? []) if (entityRef('requirement', r).id === id) return r[1];
  }
  return null;
}

/**
 * The seeded approved plan's items (usage-alerts-roadmap v1), for a change set's base (#346), each with its PRD section and
 * its Ground Truth feature; ``sectionCode``: the roadmap mock's RoadmapDb.section_code.
 */
export function seededPlanItems(
  slug: string,
  version: number,
  sectionCode?: RoadmapDb['section_code'],
): PlanEditItem[] | null {
  if (slug !== ALERTS_ROADMAP_SLUG || version !== 1) return null;
  return alertsApproved(sectionCode).map((i) => ({
    key: i.key,
    title: i.title,
    horizon: i.horizon,
    section: i.section,
    feature_id: i.feature ? entityRef('feature', i.feature).id : null,
  }));
}

/**
 * "plan-two-roadmaps": two roadmaps' published versions, stored in the order listed (Invoices first) but made the other way round,
 * each with an item of Setup checklist from its own PRD section.
 */
const TWO_ROADMAPS = [
  {
    slug: 'invoices-roadmap',
    title: 'Invoices roadmap',
    created_at: '2026-10-12T09:00:00Z',
    section: 'f-42',
  },
  {
    slug: 'billing-roadmap',
    title: 'Billing roadmap',
    created_at: '2026-10-11T09:00:00Z',
    section: 'f-41',
  },
];

/**
 * "plan-two-roadmaps": usage-alerts-roadmap v1 approved, and the roadmaps of TWO_ROADMAPS, copied from it, each with version 1
 * published (``edits``), its item linked to ``feature`` (Setup checklist's id).
 */
export function seedTwoRoadmaps<D extends Doc, V extends Version>(
  ctx: { documents: D[]; versions: V[] },
  edits: PlanEditsDb,
  feature: string,
) {
  const doc = ctx.documents.find((d) => d.slug === ALERTS_ROADMAP_SLUG);
  const v1 = doc && ctx.versions.find((v) => v.document_id === doc.id && v.number === 1);
  if (!doc || !v1 || ctx.documents.some((d) => d.slug === TWO_ROADMAPS[0].slug)) return;
  // The approved plan, as "alerts-approved".
  v1.approved_at = '2026-10-05T09:00:00Z';
  doc.status = 'approved';
  for (const r of TWO_ROADMAPS) {
    const id = stableUuid(`doc:${r.slug}`);
    ctx.documents.push({ ...structuredClone(doc), id, slug: r.slug, title: r.title });
    ctx.versions.push({
      ...structuredClone(v1),
      id: stableUuid(`version:${r.slug}:1`),
      document_id: id,
      created_at: r.created_at,
      approved_at: null,
    });
    edits.versions[r.slug] = {
      1: [
        {
          key: 'setup-checklist',
          title: 'Setup checklist',
          horizon: 'now',
          feature_id: feature,
          section: r.section,
        },
      ],
    };
  }
}

const FEATURE_CODE = /^[A-Z]{1,3}-\d+[a-j]?$/;

/**
 * Each Ground Truth feature's code by its id, as codes._by_feature reads it: in the features' creation order, its key when that
 * is a code (F-12), else the PRD code of the section its first published item came from (codes.prd_by_key: an item of
 * usage-alerts-roadmap v1 or of a version a change set proposed, across roadmaps); a key whose code an older feature has reads it
 * with a digit (F-31.2), a PRD code taken already gives none. codes.feature_reads orders published items by RoadmapItem.created_at;
 * the mock stores no item rows, so it orders them by their version row's created_at as a stand-in. The two agree because a
 * proposed version's copied items keep their base's section and its added items carry none, so a later version never first gives
 * a feature a section. ``sectionCode``: the roadmap mock's RoadmapDb.section_code; ``ctx``: the versions' rows, for when each was made.
 */
export function featureCodes(
  features: { id: string; key: string; created_at: string }[],
  sectionCode?: RoadmapDb['section_code'],
  edits?: PlanEditsDb,
  ctx?: Pick<RoadmapContext, 'documents' | 'versions'>,
): Record<string, string> {
  const stored = [
    {
      slug: ALERTS_ROADMAP_SLUG,
      number: 1,
      items: seededPlanItems(ALERTS_ROADMAP_SLUG, 1, sectionCode) ?? [],
    },
    ...Object.entries(edits?.versions ?? {}).flatMap(([slug, by]) =>
      Object.keys(by)
        .map(Number)
        .map((number) => ({ slug, number, items: by[number] })),
    ),
  ];
  // A version's row: when it was made, then its place among the rows (made in that order); a version with no row (or no
  // created_at) sorts last, and those keep their place: a row's index, past the rows the stored version's own index.
  const rows = ctx?.versions ?? [];
  const made = (
    { slug, number }: { slug: string; number: number },
    i: number,
  ): [string | null, number] => {
    const doc = ctx?.documents.find((d) => d.slug === slug);
    const at = rows.findIndex((v) => v.document_id === doc?.id && v.number === number);
    return at < 0 ? [null, rows.length + i] : [rows[at].created_at ?? null, at];
  };
  const published = stored
    .map((v, i) => ({ ...v, made: made(v, i) }))
    .sort((a, b) => {
      const [x, y] = [a.made[0], b.made[0]];
      return (
        (x === y ? 0 : x === null ? 1 : y === null ? -1 : x.localeCompare(y)) ||
        a.made[1] - b.made[1]
      );
    })
    .flatMap((v) => v.items);
  const prd = new Map<string, string>();
  for (const i of published) {
    const code = prdCode(i.section);
    if (i.feature_id && code && !prd.has(i.feature_id)) prd.set(i.feature_id, code);
  }
  const out: Record<string, string> = {};
  const taken = new Set<string>();
  const order = [...features].sort(
    (a, b) =>
      a.created_at.localeCompare(b.created_at) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  for (const f of order) {
    const own = FEATURE_CODE.test(f.key) ? f.key : prd.get(f.id);
    if (!own || (taken.has(own) && !FEATURE_CODE.test(f.key))) continue;
    let code = own;
    for (let n = 2; taken.has(code); n += 1) code = `${own}.${n}`;
    taken.add(code);
    out[f.id] = code;
  }
  return out;
}

/** The latest approved version a change set proposed, with its items (#346). */
function editedPlan(
  ctx: PlanContext,
  slug: string,
): { version: number; items: PlanEditItem[] } | null {
  const doc = ctx.documents.find((d) => d.slug === slug);
  const proposed = ctx.edits?.versions[slug];
  if (!doc || !proposed) return null;
  const approved = ctx.versions
    .filter((v) => v.document_id === doc.id && v.approved_at && proposed[v.number])
    .map((v) => v.number);
  if (!approved.length) return null;
  const version = Math.max(...approved);
  return { version, items: proposed[version] };
}

/** usage-alerts-roadmap draft 2: twins of approved items (E3: only plan changes count). */
const ALERTS_DRAFT: Record<string, { horizon?: Horizon; change: Schemas['ItemChange'] }> = {
  'alert-rules-api': { change: { kind: 'unchanged', fields: [], notes: ['confidence'] } },
  'usage-dashboard': { change: { kind: 'changed', fields: ['outcome'], notes: [] } },
  'spend-forecast': {
    horizon: 'now',
    change: {
      kind: 'moved',
      from_horizon: 'next',
      to_horizon: 'now',
      fields: ['horizon'],
      notes: [],
    },
  },
  'team-budgets': { change: { kind: 'dropped', draft_version: 2, fields: [], notes: [] } },
};
/** annual-billing-roadmap draft 2, from Annual billing PRD v2 (never approved): every item new. */
const CHECKOUT_DRAFT: PlanSeedItem[] = [
  {
    key: 'one-page-checkout',
    title: 'Self-serve checkout',
    horizon: 'now',
    goals: ['g.paid-conversion'],
    section: 'problem',
  },
  {
    key: 'bulk-import',
    title: 'Bulk import of people',
    horizon: 'next',
    goals: ['g.paid-conversion'],
    section: 's-5-3',
  },
  {
    key: 'shipping-choices',
    title: 'Three clear shipping choices',
    horizon: 'later',
    section: 's-5-2',
  },
];

/**
 * plan-open-from-simple "plan-same-key": the default company plus the Annual billing roadmap
 * (server.ts), whose draft 2 also holds threshold-alerts, a key Usage alerts' roadmap holds for
 * another item (keys are unique only per roadmap version). Simple shows the Checkout one.
 */
export const PLAN_SAME_KEY_SCENARIO = 'plan-same-key';
export const SAME_KEY_ITEM: PlanSeedItem = {
  key: 'threshold-alerts',
  title: 'Free shipping threshold alert',
  horizon: 'now',
  goals: ['g.paid-conversion'],
  section: 's-5-2',
};
const checkoutDraft = (db: RoadmapDb): PlanSeedItem[] =>
  db.same_key ? [...CHECKOUT_DRAFT, SAME_KEY_ITEM] : CHECKOUT_DRAFT;

/**
 * The Plan's mock (api/oracle/plan): a tracked PRD (Usage alerts, with a roadmap draft 2 that
 * moves, changes and drops items), a PRD waiting at the feature set checkpoint (Referral link),
 * a PRD at the engineering check with a lead named (Clinic outreach), and a never-approved PRD
 * with a roadmap draft (Annual billing); the other PRDs by their versions. Simplified on
 * purpose: the rows are seeded with the state, engineering and next decision the API's rules
 * give them, not computed from the other mocks.
 */
export function routePlan(
  ctx: PlanContext,
  db: RoadmapDb,
  req: Request,
  p: string[],
  q: URLSearchParams,
): Response | null {
  if (p[1] !== 'plan' || req.method !== 'GET') return null;
  if (p[2] === 'items' && p[3] === 'history') return planHistory(ctx, db, q);
  if (p[2]) return null;
  const scope = q.get('scope') ?? 'all';
  if (scope !== 'all' && scope !== 'approved')
    return json(422, { detail: 'scope: all or approved' });
  const out = planOut(ctx, db, scope);
  return reply('/v1/plan', 'get', {
    ...out,
    items: out.items.map((i) => ({ ...i, code: ctx.code?.(i.id) ?? null })),
  });
}

/**
 * Whether `text` names `reference` as an exact token, case-insensitively, as the API's
 * schedule._names: not inside a longer key (ENG-41 is not named by ENG-41-2, ENG-41.2,
 * A-ENG-41 or ENG-412); trailing punctuation (ENG-41.) is not part of it.
 */
function namesReference(reference: string, text: string): boolean {
  const ref = reference.trim();
  if (!ref) return false;
  const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `(?<![A-Za-z0-9_])(?<![A-Za-z0-9][-./])${escaped}(?![A-Za-z0-9_])(?![-./][A-Za-z0-9])`,
    'i',
  ).test(text);
}

/**
 * F3: the seeded date status as the bases now stand, and the bases the date rests on (verified) or
 * lost (withdrawn), as the API's plan reads them (schedule.supporting, then plan._engineering):
 * verified while, in Now, a verified basis of the PRD supports exactly the date, covers this item
 * (the whole PRD, this item, or a tracker issue matched to it) and is named in the date's source,
 * and those are its basis_ids; otherwise withdrawn when a withdrawn basis of the PRD is named
 * there, with the named withdrawn ones that supported the date for this item; else unverified. A
 * date whose source names no basis the mock knows keeps its seeded status and lists no basis.
 */
function dateStatus(
  db: RoadmapDb,
  prdId: string,
  s: PlanSeedItem,
): { date_status: NonNullable<PlanSeedItem['dateStatus']> | null; basis_ids: string[] } {
  const seeded = { date_status: s.dateStatus ?? null, basis_ids: [] };
  if (!s.date) return seeded;
  const source = s.dateSource ?? '';
  const named = db.bases.filter(
    (b) => b.prd_document_id === prdId && namesReference(b.reference, source),
  );
  if (!named.length) return seeded;
  const covers = (b: Basis) =>
    b.item_key
      ? b.item_key === s.key
      : b.tracker_key
        ? db.records.some(
            (r) =>
              r.external_ref === b.tracker_key &&
              r.item_key === s.key &&
              db.tracks.find((t) => t.id === r.track_id)?.prd_id === prdId,
          )
        : true;
  const supporting = (status: Basis['status']) =>
    named
      .filter((b) => b.status === status && b.supports_date === s.date && covers(b))
      .map((b) => b.id)
      .sort();
  const verified = s.horizon === 'now' ? supporting('verified') : [];
  if (verified.length) return { date_status: 'verified', basis_ids: verified };
  if (named.some((b) => b.status === 'withdrawn'))
    return { date_status: 'withdrawn', basis_ids: supporting('withdrawn') };
  return { date_status: 'unverified', basis_ids: [] };
}

/** As oracle.plan.service: the item history's newest imports, and the fields it names, in order. */
const TRACKER_HISTORY_LIMIT = 20;
const SHOWN_FIELDS: Schemas['TrackerFieldChange']['field'][] = ['state', 'target_date', 'estimate'];

function planHistory(ctx: PlanContext, db: RoadmapDb, q: URLSearchParams): Response {
  const roadmap = q.get('roadmap') ?? '';
  const key = q.get('item') ?? '';
  // F2 §2: the tracker history of the item's issues (the Plan's seeded records), as
  // oracle.plan.service._tracker_events: one entry per import of an issue (its events share the
  // observed time), the tracker's own status name left out, the newest TRACKER_HISTORY_LIMIT
  // oldest first, and how many older ones are left out.
  const refs = new Map(
    (roadmap === ALERTS_ROADMAP_SLUG
      ? (ALERTS_APPROVED.find((i) => i.key === key)?.records ?? [])
      : []
    ).map((r) => [stableUuid(`plan:record:${r.ref}#0`), r.ref]),
  );
  const imports = new Map<string, Schemas['ItemTrackerEvent']>();
  for (const e of db.recordEvents ?? []) {
    if (!refs.has(e.record_id) || e.field === 'raw_status') continue;
    const id = `${e.record_id}|${e.observed_at}`;
    if (!imports.has(id))
      imports.set(id, {
        record_id: e.record_id,
        tracker: 'linear',
        external_ref: refs.get(e.record_id)!,
        observed_at: e.observed_at,
        changes: [],
      });
    imports
      .get(id)!
      .changes.push({ field: e.field, before: e.before ?? null, after: e.after ?? null });
  }
  const all = [...imports.values()].sort((a, b) => a.observed_at.localeCompare(b.observed_at));
  for (const i of all)
    i.changes.sort((a, b) => SHOWN_FIELDS.indexOf(a.field) - SHOWN_FIELDS.indexOf(b.field));
  const tracker_events = all.slice(-TRACKER_HISTORY_LIMIT);
  const out = (versions: Schemas['ItemVersion'][]): Response =>
    reply('/v1/plan/items/history', 'get', {
      roadmap,
      item: key,
      versions,
      tracker_events,
      tracker_events_older: all.length - tracker_events.length,
    });
  if (roadmap === ALERTS_ROADMAP_SLUG) {
    const a = ALERTS_APPROVED.find((i) => i.key === key);
    if (!a) return out([]);
    // qa-plan-17: v1's own approval reads the roadmap document's real versions, so this
    // agrees with the Documents tab (never approved by default; approved once a scenario
    // approves it) instead of a date hardcoded here regardless of that.
    const state = alertsRoadmapState(ctx);
    const versions: Schemas['ItemVersion'][] = [
      { version: 1, prd_version: 1, horizon: a.horizon, approved_at: state.approvedAt },
    ];
    // qa4-plan-3: a version 2 only when the roadmap document has one (and the Plan shows its rows).
    const d = ALERTS_DRAFT[key];
    if (state.approved && state.draft2 && (!d || d.change.kind !== 'dropped'))
      versions.push({
        version: 2,
        prd_version: 1,
        horizon: d?.horizon ?? a.horizon,
        approved_at: null,
      });
    return out(versions);
  }
  if (roadmap === CHECKOUT_ROADMAP_SLUG) {
    const d = checkoutDraft(db).find((i) => i.key === key);
    return out(d ? [{ version: 2, prd_version: 2, horizon: d.horizon, approved_at: null }] : []);
  }
  return notFound(`document '${roadmap}'`);
}

/**
 * qa4-plan-3: usage-alerts-roadmap as its document stands (the Documents tab's state): whether
 * v1 is approved (and when), and whether an unapproved version 2 follows it. The Plan reads
 * this, as the API reads the roadmap's versions, instead of taking v1 as approved.
 */
function alertsRoadmapState(ctx: RoadmapContext): {
  approved: boolean;
  approvedAt: string | null;
  draft2: boolean;
} {
  const doc = ctx.documents.find((d) => d.slug === ALERTS_ROADMAP_SLUG);
  const versions = doc ? ctx.versions.filter((v) => v.document_id === doc.id) : [];
  const approvedAt = versions.find((v) => v.number === 1)?.approved_at ?? null;
  return {
    approved: approvedAt != null,
    approvedAt,
    draft2: versions.some((v) => v.number === 2 && !v.approved_at),
  };
}

/** As oracle.plan.service.HEALTH_WORD: a card's word for its track's health. */
const HEALTH_WORD: Partial<Record<Schemas['TrackOverview']['health'], string>> = {
  on_track: 'On track',
  at_risk: 'At risk',
  off_track: 'Off track',
};

function planOut(ctx: PlanContext, db: RoadmapDb, scope: string): Schemas['PlanOut'] {
  const may = (role: Who['role']) =>
    RANK[ctx.role] >=
    RANK[(role === 'engineering_lead' || role === 'track_owner' ? 'approver' : role) as Role];
  const doc = (slug: string) => ctx.documents.find((d) => d.slug === slug);
  const goalIds = (keys: string[] = []) =>
    keys.map((k) => ctx.goals.find((g) => g.key === k)?.id).filter((id): id is string => !!id);
  const alerts = doc('usage-alerts');
  const checkout = doc('annual-billing');
  const track = alerts ? db.tracks.find((t) => t.prd_id === alerts.id) : undefined;

  const row = (
    s: PlanSeedItem,
    prd: Doc,
    prdVersion: number,
    roadmap: { slug: string; version: number },
    origin: PlanItem['origin'],
    change: Schemas['ItemChange'] | null,
    horizon: Horizon = s.horizon,
  ): PlanItem => {
    const records = [
      ...(s.records ?? []).map((r) => ({
        id: seeded(`plan:record:${r.ref}`, mockUuid),
        tracker: 'linear' as const,
        external_ref: r.ref,
        state: r.state,
        raw_status: null,
        target_date: r.target ?? null,
        estimate: null,
        url: `https://tracker.example.com/${r.ref}`,
      })),
      // F7: issues linked to this item (matched by PRD and item key; the mock's rows carry no track).
      ...(db.records as LinkedRecord[])
        .filter((r) => r.prd_document_id === prd.id && r.item_key === s.key)
        .map((r) => ({
          id: r.id,
          tracker: r.tracker,
          external_ref: r.external_ref,
          state: r.state,
          raw_status: r.raw_status,
          target_date: r.target_date,
          estimate: r.estimate,
          url: r.url,
        })),
    ];
    const href = `/documents/${prd.slug}/v/${prdVersion}`;
    // F2: a slip accepted from its alert: the item rests on the tracker's date now.
    // Its date source names the new basis (the API moves the milestone onto it), so F3's
    // dateStatus reads it verified rather than the withdrawn basis of the old date.
    const accepted =
      origin === 'approved' && prd.slug === 'usage-alerts' ? db.accepted?.[s.key] : undefined;
    if (accepted)
      s = {
        ...s,
        date: accepted.day,
        dateSource: accepted.reference,
        dateStatus: 'verified',
        slipDays: undefined,
        state: 'on_track',
        reasons: [],
        next: undefined,
      };
    const next: Schemas['PlanNext'] =
      origin === 'draft'
        ? {
            action: 'review_prd',
            label: 'PRD review',
            who: { role: 'approver', user_id: null },
            href,
            viewer_may: may('approver'),
          }
        : s.next && !(s.next.action === 'link_issue' && records.length)
          ? {
              action: s.next.action,
              label: NEXT_LABEL[s.next.action],
              who: { role: s.next.who, user_id: null },
              href: null,
              viewer_may: may(s.next.who),
            }
          : { action: null, label: '—', who: null, href: null, viewer_may: false };
    return {
      id: seeded(`plan:${roadmap.slug}:${roadmap.version}:${s.key}`, mockUuid),
      key: s.key,
      title: s.title,
      outcome: null,
      horizon,
      position: 0,
      origin,
      change,
      prd: {
        id: prd.id,
        slug: prd.slug,
        title: prd.title,
        version: prdVersion,
        approved: origin === 'approved' || prd.slug === 'usage-alerts',
        link: `${href}#${s.section}`,
      },
      roadmap: { slug: roadmap.slug, version: roadmap.version, anchor: `${horizon}-${s.key}` },
      track_id: prd.slug === 'usage-alerts' ? (track?.id ?? null) : null,
      goal_ids: goalIds(s.goals),
      feature: s.feature ? entityRef('feature', s.feature) : null,
      requirements: (s.requirements ?? []).map((r) => entityRef('requirement', r)),
      // As oracle.plan.service.item_state: an item with a reason is at risk.
      state:
        origin === 'draft'
          ? 'proposed'
          : markedReason(db, s.key) && !['done', 'slipped'].includes(s.state ?? 'planned')
            ? 'at_risk'
            : (s.state ?? 'planned'),
      // As the API: a reconciled item is not stale (staleness.is_stale).
      reasons:
        origin === 'draft'
          ? []
          : [
              ...(s.reasons ?? []).filter(
                (r) => r.kind !== 'stale' || db.freshness?.[s.key] !== 'reconciled',
              ),
              ...[markedReason(db, s.key) ?? []].flat(),
            ],
      drift: ctx.drift?.(s.key, origin) ?? [],
      decisions: ctx.decided?.(s.key) ?? [],
      engineering: {
        records,
        date: s.date ?? null,
        ...dateStatus(db, prd.id, s),
        slip_days: s.slipDays ?? null,
        tracked: records.length > 0,
      },
      next,
    };
  };

  const items: PlanItem[] = [];
  const roadmapDoc = (slug: string) =>
    ctx.documents.find((d) => d.slug === slug && d.kind === 'roadmap');
  const roadmapState = alertsRoadmapState(ctx);
  const edited = alerts ? editedPlan(ctx, ALERTS_ROADMAP_SLUG) : null;
  if (alerts && edited) {
    // #346: a proposed version the decider approved is the live plan (draft 2 is superseded).
    for (const e of edited.items) {
      const s: PlanSeedItem = {
        ...(alertsApproved(db.section_code).find((a) => a.key === e.key) ?? {
          section: e.section ?? 'behaviour',
        }),
        key: e.key,
        title: e.title,
        horizon: e.horizon,
      };
      items.push(
        row(s, alerts, 1, { slug: ALERTS_ROADMAP_SLUG, version: edited.version }, 'approved', null),
      );
    }
  } else if (alerts && roadmapState.approved) {
    for (const s of alertsApproved(db.section_code)) {
      // Draft 2's twins only while the roadmap document has an unapproved version 2.
      const d = scope === 'all' && roadmapState.draft2 ? ALERTS_DRAFT[s.key] : undefined;
      if (d && d.change.kind !== 'dropped')
        items.push(
          row(
            s,
            alerts,
            1,
            { slug: ALERTS_ROADMAP_SLUG, version: 2 },
            'draft',
            d.change,
            d.horizon,
          ),
        );
      else
        items.push(
          row(
            s,
            alerts,
            1,
            { slug: ALERTS_ROADMAP_SLUG, version: 1 },
            'approved',
            d?.change ?? null,
          ),
        );
    }
  } else if (alerts && scope === 'all') {
    // qa4-plan-3: as oracle.plan.service.build, a roadmap with no approved version has no
    // approved rows: its latest version's items are a draft's (new, proposed), and Approved
    // only lists none of them, as the Documents tab, Launches and Edit plan say.
    for (const s of ALERTS_APPROVED)
      items.push(
        row(s, alerts, 1, { slug: ALERTS_ROADMAP_SLUG, version: 1 }, 'draft', {
          kind: 'new',
          fields: [],
          notes: [],
        }),
      );
  }
  // qa4-plan-4: the Annual billing PRD has no roadmap document, so (as the API lists only
  // roadmap documents' versions) it has no roadmap rows and its card names no roadmap draft.
  if (checkout && scope === 'all' && roadmapDoc(CHECKOUT_ROADMAP_SLUG)) {
    for (const s of checkoutDraft(db))
      items.push(
        row(s, checkout, 2, { slug: CHECKOUT_ROADMAP_SLUG, version: 2 }, 'draft', {
          kind: 'new',
          fields: [],
          notes: [],
        }),
      );
  }

  // As oracle.plan.service: the card's word and health are the track's own health (qa-plan-1).
  const health = track ? overview(ctx, db, track).health : null;
  const prds: PlanPrd[] = [];
  for (const d of ctx.documents) {
    if ((d.kind ?? 'prd') !== 'prd') continue;
    const versions = ctx.versions
      .filter((v) => v.document_id === d.id)
      .sort((a, b) => a.number - b.number);
    const latest = versions.at(-1)?.number ?? null;
    const approved = versions.filter((v) => v.approved_at).at(-1)?.number ?? null;
    const base = {
      document: { id: d.id, slug: d.slug, title: d.title },
      latest_version: latest,
      approved_version: approved,
      run: null,
      track: null,
      figure: null,
      waiting_for_viewer: false,
      updated_at: d.updated_at ?? AT,
    } satisfies Partial<PlanPrd>;
    let card: PlanPrd;
    if (d.slug === 'usage-alerts' && track) {
      card = {
        ...base,
        stage: 'approved',
        stage_label: `Approved v${approved}`,
        journey_step: 9,
        figure: HEALTH_WORD[health!] ?? null,
        track: { id: track.id, status: track.status, health: health!, owner_id: track.owner_id },
      };
    } else if (d.slug === 'referral-link') {
      const mine = may('approver');
      card = {
        ...base,
        stage: 'waiting',
        stage_label: `Feature set · waiting for ${mine ? 'you' : 'approver'}`,
        journey_step: 7,
        figure: '9 features',
        waiting_for_viewer: mine,
        run: {
          id: seeded('plan:run:referral-link', mockUuid),
          status: 'awaiting_checkpoint',
          checkpoint: 'feature_set',
          checkpoint_role: 'approver',
          segment: null,
        },
      };
    } else if (d.slug === 'clinic-outreach') {
      // A lead is named (A3): the engineering check waits for them, whoever looks. The run
      // imported the PRD's draft on Oct 20, which updated the document.
      card = {
        ...base,
        updated_at: '2026-10-20T08:00:00Z',
        stage: 'waiting',
        stage_label: 'Engineering check · waiting for the engineering lead',
        journey_step: 7,
        run: {
          id: seeded('plan:run:clinic-outreach', mockUuid),
          status: 'awaiting_checkpoint',
          checkpoint: 'eng_review',
          checkpoint_role: 'approver',
          segment: null,
        },
      };
    } else if (approved != null && latest === approved) {
      continue;
    } else if (latest == null) {
      card = { ...base, stage: 'idea', stage_label: 'Brief', journey_step: 1 };
    } else {
      const review = d.status === 'in_review';
      const draft =
        d.slug === 'annual-billing' && roadmapDoc(CHECKOUT_ROADMAP_SLUG)
          ? ' · roadmap draft 2'
          : '';
      const label =
        approved != null ? `Approved v${approved} · draft ${latest}` : `Draft ${latest}`;
      card = {
        ...base,
        stage: review ? 'in_review' : 'draft',
        stage_label: review ? `${label} in review${draft}` : label,
        journey_step: 8,
      };
      if (d.slug === 'annual-billing' && scope === 'all' && draft)
        card.figure = `${checkoutDraft(db).length} items`;
    }
    prds.push(card);
  }
  // prd-order (as oracle.plan.service): the cards, and Group by PRD's lanes, in the company PRD order.
  const rank = prdRanker();
  prds.sort(
    (a, b) => rank(a.document) - rank(b.document) || a.document.slug.localeCompare(b.document.slug),
  );
  return {
    scope: scope as Schemas['PlanOut']['scope'],
    generated_at: now(),
    counts: {
      prds: prds.length,
      at_risk: items.filter((i) => i.state === 'at_risk' || i.state === 'slipped').length,
      proposed: items.filter((i) => i.origin === 'draft').length,
      items: items.length,
    },
    prds,
    items,
  };
}

// --- F7 Link tracker issues: GET /v1/tracker/issues, POST /v1/tracker/links, DELETE /v1/tracker/links/{id}

/** A tracker record with F7's link columns (TrackerRecordOut gains them with the API). */
type LinkedRecord = TrackerRecord & {
  prd_document_id?: string | null;
  source_item_id?: string | null;
  linked_by?: string | null;
  linked_at?: string | null;
  refresh_lost_at?: string | null;
};
/** One of the signed-in person's synced GitHub issues (a source item of kind issue), as its text reads. */
type SyncedIssue = {
  id: string;
  repo: string;
  number: number;
  title: string;
  raw: string;
  milestone: { title: string; due: string | null } | null;
  updated_at: string;
};

/** The signed-in person's synced GitHub issues (mock rows: GitHub is never called). */
const SYNCED_ISSUES: SyncedIssue[] = [
  {
    id: stableUuid('tracker-issue/acme/app#412'),
    repo: 'acme/app',
    number: 412,
    title: 'Plan limits',
    raw: 'open',
    milestone: { title: 'Beta', due: '2026-11-30' },
    updated_at: '2026-10-20T15:00:00Z',
  },
  {
    id: stableUuid('tracker-issue/acme/app#418'),
    repo: 'acme/app',
    number: 418,
    title: 'Monthly spend forecast',
    raw: 'open',
    milestone: { title: 'Beta', due: '2026-11-30' },
    updated_at: '2026-10-19T11:00:00Z',
  },
  {
    id: stableUuid('tracker-issue/acme/app#425'),
    repo: 'acme/app',
    number: 425,
    title: 'Usage dashboard charts',
    raw: 'open',
    milestone: null,
    updated_at: '2026-10-18T09:30:00Z',
  },
  {
    id: stableUuid('tracker-issue/acme/app#397'),
    repo: 'acme/app',
    number: 397,
    title: 'Alert rules endpoint',
    raw: 'closed (completed)',
    milestone: { title: 'Alpha', due: '2026-10-15' },
    updated_at: '2026-10-15T17:00:00Z',
  },
];

const issueRef = (i: SyncedIssue) => `${i.repo}#${i.number}`;
const issueUrl = (i: SyncedIssue) => `https://github.com/${i.repo}/issues/${i.number}`;
/** The API's github_issue_facts mapping of the "- State:" line. */
function issueState(raw: string): TrackerRecord['state'] {
  if (raw === 'open') return 'todo';
  if (raw === 'closed' || raw === 'closed (completed)') return 'done';
  if (raw === 'closed (not planned)') return 'cancelled';
  return 'unknown';
}

/** The plan item a PRD's key names (the mock's Plan rows), with its title. */
function planItem(prdSlug: string, key: string): PlanSeedItem | undefined {
  if (prdSlug === 'usage-alerts') return ALERTS_APPROVED.find((i) => i.key === key);
  if (prdSlug === 'annual-billing') return CHECKOUT_DRAFT.find((i) => i.key === key);
  return undefined;
}

/** The Plan item's title, by its PRD's slug and key (a question about it, C2). */
export const planItemTitle = (prdSlug: string, key: string): string | null =>
  planItem(prdSlug, key)?.title ?? null;

function issueRecord(
  i: SyncedIssue,
  prdId: string,
  itemKey: string,
  by: string,
  at = AT,
): LinkedRecord {
  return {
    id: mockUuid(),
    tracker: 'github',
    external_ref: issueRef(i),
    title: i.title,
    url: issueUrl(i),
    track_id: null,
    item_key: itemKey,
    state: issueState(i.raw),
    raw_status: i.raw,
    estimate: null,
    estimate_unit: null,
    target_date: i.milestone?.due ?? null,
    observed_at: i.updated_at,
    recorded_by: by,
    created_at: at,
    updated_at: at,
    prd_document_id: prdId,
    source_item_id: i.id,
    linked_by: by,
    linked_at: at,
    refresh_lost_at: null,
  };
}

/** True when `q` names the issue: "#412", "acme/app#412", its URL, or words of its title. */
function issueMatches(i: SyncedIssue, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const url = /github\.com\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)/.exec(t);
  if (url) return i.repo === url[1] && i.number === Number(url[2]);
  const ref = /^(?:([\w.-]+\/[\w.-]+))?#?(\d+)$/.exec(t);
  if (ref) return i.number === Number(ref[2]) && (!ref[1] || ref[1] === i.repo);
  const title = i.title.toLowerCase();
  return t.split(/\s+/).every((w) => title.includes(w));
}

function trackerLinks(
  ctx: RoadmapContext,
  db: RoadmapDb,
  m: string,
  p: string[],
  q: URLSearchParams,
  body: <T>() => Promise<T>,
): Promise<Response | null> | Response | null {
  const records = db.records as LinkedRecord[];
  const linkedOf = (i: SyncedIssue) =>
    records.find((r) => r.source_item_id === i.id && r.item_key && r.prd_document_id);
  const linkOut = (r: LinkedRecord) => {
    const doc = ctx.documents.find((d) => d.id === r.prd_document_id);
    return {
      prd: doc?.slug ?? '',
      item_key: r.item_key!,
      record_id: r.id,
      item_title: (doc && planItem(doc.slug, r.item_key!)?.title) ?? null,
    };
  };
  if (p[2] === 'issues' && !p[3] && m === 'GET') {
    const limit = Math.min(Number(q.get('limit') ?? 20) || 20, 50);
    const out = SYNCED_ISSUES.filter((i) => issueMatches(i, q.get('q') ?? ''))
      .slice(0, limit)
      .map((i) => {
        const r = linkedOf(i);
        return {
          source_item_id: i.id,
          external_ref: issueRef(i),
          title: i.title,
          url: issueUrl(i),
          state: issueState(i.raw),
          raw_status: i.raw,
          milestone: i.milestone && { title: i.milestone.title, due: i.milestone.due },
          linked: r ? linkOut(r) : null,
        };
      });
    return reply('/v1/tracker/issues', 'get', out);
  }
  if (p[2] === 'links' && !p[3] && m === 'POST') {
    return (async () => {
      const b = await body<{
        prd: string;
        item_key: string;
        source_item_id?: string | null;
        url?: string | null;
        move?: boolean;
      }>();
      const doc = ctx.documents.find((d) => d.slug === b.prd || d.id === b.prd);
      if (!doc) return notFound(`document '${b.prd}'`);
      if (!planItem(doc.slug, b.item_key))
        return json(422, { detail: `'${b.item_key}' is not an item of '${doc.slug}'` });
      const issue = b.source_item_id
        ? SYNCED_ISSUES.find((i) => i.id === b.source_item_id)
        : b.url
          ? SYNCED_ISSUES.find((i) => issueMatches(i, b.url!))
          : undefined;
      if (!issue) return notFound('source item');
      const had =
        records.find((r) => r.source_item_id === issue.id) ??
        records.find((r) => r.tracker === 'github' && r.external_ref === issueRef(issue));
      const elsewhere =
        had?.item_key &&
        had.prd_document_id &&
        !(had.prd_document_id === doc.id && had.item_key === b.item_key);
      if (had && elsewhere && !b.move) {
        const l = linkOut(had);
        return json(409, {
          detail: {
            message: `${issueRef(issue)} is linked to ${l.item_title ?? l.item_key}`,
            linked: { prd: l.prd, item_key: l.item_key, item_title: l.item_title },
          },
        });
      }
      const fresh = issueRecord(issue, doc.id, b.item_key, ctx.userId, now());
      if (had) {
        Object.assign(had, { ...fresh, id: had.id, created_at: had.created_at });
        return reply('/v1/tracker/links', 'post', had, 201);
      }
      records.push(fresh);
      return reply('/v1/tracker/links', 'post', fresh, 201);
    })();
  }
  if (p[2] === 'links' && p[3] && !p[4] && m === 'DELETE') {
    const r = records.find((x) => x.id === p[3]);
    if (!r) return notFound('tracker record');
    Object.assign(r, { item_key: null, track_id: null, prd_document_id: null, updated_at: now() });
    return reply('/v1/tracker/links/{record_id}', 'delete', undefined, 204);
  }
  return null;
}

// --- F2 Track health: track alerts, their actions and the Inbox's track group -------------

/** The mock scenario (MOCK_SCENARIO_KEY) with one open date slip on Usage alerts (F2). */
export const TRACK_ALERTS_SCENARIO = 'track-alerts';
/** "track-alerts" plus two tracker issues not on the roadmap: one track row, three open alerts (#514). */
export const TRACK_ALERTS_MANY_SCENARIO = 'track-alerts-many';
/**
 * "track-alerts" plus an open blocker on "Alerts in the team chat" and a synced GitHub issue on
 * the track that no item names (acme/app#425): Open blocker and Link to item.
 */
export const TRACK_ALERTS_ACTIONS_SCENARIO = 'track-alerts-actions';
/**
 * "track-alerts" plus ENG-405's earlier imports: one a day from Sep 28 to Oct 19, each raising
 * its estimate by one, and the slip's import (Oct 20) also moving it from todo to in_progress:
 * 23 imports, more than the item history lists.
 */
export const TRACK_ALERTS_HISTORY_SCENARIO = 'track-alerts-history';
/**
 * The stale-marks walk: "track-alerts" plus "Budgets per team" may be stale (its PRD section
 * changed): Review in the Inbox opens the Plan's Still valid…, and reconciling resolves it.
 */
export const TRACK_ALERTS_STALE_SCENARIO = 'track-alerts-stale';
/**
 * The stale rule (the owner, Nov 23): the approved item Alerts in the team chat is on the Ground Truth's
 * proposed feature Usage export (confirming it marks nothing; renaming it does), and the track has
 * one stale alert already, on the Weekly alert digest.
 */
export const STALE_RULE_SCENARIO = 'stale-rule';
/**
 * inbox-ux (#1786): the approved plan with its coded item (as "plan-section-code") and two stale
 * alerts: F-31 Alert routing by team, with two reasons, and the Weekly alert digest, which has no code.
 */
export const INBOX_UX_SCENARIO = 'inbox-ux';
/** As "track-alerts-stale", the PRD section Behaviour removed in version 2 (not changed). */
export const TRACK_ALERTS_STALE_REMOVED_SCENARIO = 'track-alerts-stale-removed';
/**
 * The owner's decision (Nov 23): as "plan-decider" with no decider, the Weekly alert digest's
 * stale alert open on its track; approving a version that keeps it settles it.
 */
export const PLAN_APPROVE_STALE_SCENARIO = 'plan-approve-stale';
const ACTIONS_BLOCKER_ID = stableUuid('track-alert/slack-alerts/blocker');
type StoredAlert = Omit<TrackAlertOut, 'prd' | 'actions' | 'inbox_state'>;
/** The Plan's ENG-405 record (routePlan seeds it as plan:record:ENG-405). */
const SLIP_RECORD_ID = stableUuid('plan:record:ENG-405#0');
const DONE_DAYS = 30;

/**
 * One open date slip: ENG-405 (Weekly alert digest) moved from Nov 30 to Dec 9; Beta rests
 * on Nov 30. `many` adds two open "not on the roadmap" alerts on the same track.
 */
function seedAlerts(
  db: RoadmapDb,
  trackId: string,
  many = false,
  actions = false,
  history = false,
  stale = false,
  removed = false,
) {
  db.alerts = [
    {
      id: stableUuid('track-alert/alert-digest/date_slip'),
      track_id: trackId,
      item_key: 'alert-digest',
      item_title: 'Weekly alert digest',
      kind: 'date_slip',
      detail: 'ENG-405 moved to 2026-12-09; Beta rests on 2026-11-30',
      data: {
        tracker_ref: 'ENG-405',
        tracker_date: '2026-12-09',
        milestone_date: '2026-11-30',
        milestone_name: 'Beta',
        slip_days: 9,
        previous_tracker_date: '2026-11-30',
        changed_at: '2026-10-20T15:00:00Z',
        record_id: SLIP_RECORD_ID,
      },
      state: 'open',
      opened_at: '2026-10-20T15:02:00Z',
      kept_by: null,
      kept_by_name: null,
      kept_at: null,
      note: null,
      resolved_at: null,
    },
  ];
  if (many) {
    for (const [ref, title] of [
      ['ENG-501', 'Export retries'],
      ['ENG-502', 'Alert sounds'],
    ]) {
      db.alerts.push({
        id: stableUuid(`track-alert/${ref}/unplanned`),
        track_id: trackId,
        item_key: null,
        item_title: null,
        kind: 'unplanned',
        detail: `${ref} (${title}) is not on the roadmap.`,
        data: { tracker_ref: ref },
        state: 'open',
        opened_at: '2026-10-20T15:05:00Z',
        kept_by: null,
        kept_by_name: null,
        kept_at: null,
        note: null,
        resolved_at: null,
      });
    }
  }
  if (actions) {
    const open = {
      state: 'open' as const,
      opened_at: '2026-10-20T15:05:00Z',
      kept_by: null,
      kept_by_name: null,
      kept_at: null,
      note: null,
      resolved_at: null,
    };
    db.alerts.push(
      {
        id: stableUuid('track-alert/slack-alerts/blocked'),
        track_id: trackId,
        item_key: 'slack-alerts',
        item_title: 'Alerts in the team chat',
        kind: 'blocked',
        detail: 'Chat app review takes two weeks (open)',
        data: { blocker_id: ACTIONS_BLOCKER_ID, blocker_status: 'open' },
        ...open,
      },
      {
        id: stableUuid('track-alert/acme/app#425/unplanned'),
        track_id: trackId,
        item_key: null,
        item_title: null,
        kind: 'unplanned',
        detail: 'acme/app#425 (Usage dashboard charts) is not on the roadmap',
        data: { tracker_ref: 'acme/app#425' },
        ...open,
      },
    );
  }
  if (stale) {
    // As the API words it (staleness.with_heading, one_count): the section by its heading, once;
    // a section gone from the version "removed", as the rest of the Inbox says it.
    db.alerts.push({
      id: stableUuid('track-alert/team-budgets/stale'),
      track_id: trackId,
      item_key: 'team-budgets',
      item_title: 'Budgets per team',
      kind: 'stale',
      detail: `PRD section Behaviour ${removed ? 'removed' : 'changed'} in version 2`,
      data: { freshness: 'potentially_stale' },
      state: 'open',
      opened_at: '2026-10-20T15:06:00Z',
      kept_by: null,
      kept_by_name: null,
      kept_at: null,
      note: null,
      resolved_at: null,
    });
    (db.freshness ??= {})['team-budgets'] = 'potentially_stale';
  }
  db.recordEvents = [
    {
      record_id: SLIP_RECORD_ID,
      observed_at: '2026-10-20T15:00:00Z',
      field: 'target_date',
      before: '2026-11-30',
      after: '2026-12-09',
    },
  ];
  if (history) {
    const earlier = Array.from({ length: 22 }, (_, n) => ({
      record_id: SLIP_RECORD_ID,
      observed_at: new Date(Date.UTC(2026, 8, 28 + n, 15)).toISOString(),
      field: 'estimate' as const,
      before: String(n + 1),
      after: String(n + 2),
    }));
    db.recordEvents = [
      ...earlier,
      {
        record_id: SLIP_RECORD_ID,
        observed_at: '2026-10-20T15:00:00Z',
        field: 'state',
        before: 'todo',
        after: 'in_progress',
      },
      {
        record_id: SLIP_RECORD_ID,
        observed_at: '2026-10-20T15:00:00Z',
        field: 'raw_status',
        before: 'Todo',
        after: 'In Progress',
      },
      ...db.recordEvents,
    ];
  }
}

/** Ask fits a slip, an overdue item and work started early (F2 §3); Discuss fits every kind. */
const ASK_KINDS: StoredAlert['kind'][] = ['date_slip', 'overdue', 'ahead'];
/** As oracle.roadmap.alerts: the kinds that also reach the engineering leads, and those a re-plan answers. */
const LEAD_KINDS: StoredAlert['kind'][] = ['date_slip', 'overdue'];
const REPLAN_KINDS: StoredAlert['kind'][] = [
  'date_slip',
  'overdue',
  'cancelled',
  'ahead',
  'prd_moved',
];

/** oracle.roadmap.alerts.in_audience: the track's owner, else every owner; slips and overdue items also the leads. */
function inAlertAudience(ctx: RoadmapContext, db: RoadmapDb, a: StoredAlert): boolean {
  const t = db.tracks.find((x) => x.id === a.track_id);
  if (t?.owner_id ? t.owner_id === ctx.userId : ctx.role === 'owner') return true;
  return LEAD_KINDS.includes(a.kind) && !!ctx.engineeringLead;
}

/**
 * What the caller may do on the alert now, as oracle.roadmap.alerts.actions: approvers re-plan;
 * leads and owners (approvers while no lead is named) accept a slip's date and link an issue;
 * commenters ask and discuss; everyone may open a blocker; the alert's audience keeps and reopens.
 */
function alertActions(ctx: RoadmapContext, db: RoadmapDb, a: StoredAlert): TrackAlertAction[] {
  if (a.state === 'resolved') return [];
  const approver = RANK[ctx.role] >= RANK.approver;
  const lead = !!ctx.engineeringLead && RANK[ctx.role] >= RANK.commenter;
  // oracle.members.leads.date_rights (verify or propose) and may_accept (verify only).
  const verifies = ctx.role === 'owner' || lead || (approver && !ctx.leadNamed);
  const out: TrackAlertAction[] = [];
  // H11 Watch the roadmap, as the API: Accept new date at Recommend, Re-plan from Draft; at Observe an alert only flags.
  const level = ctx.roadmapWatch?.() ?? 'recommend';
  const proposes = level === 'recommend';
  const drafts = level === 'draft' || level === 'recommend';
  if (proposes && a.kind === 'date_slip' && a.state === 'open' && verifies) out.push('accept_date');
  if (drafts && approver && REPLAN_KINDS.includes(a.kind)) out.push('replan');
  if (approver && a.kind === 'stale') out.push('review', 'reconcile');
  if (a.kind === 'blocked') out.push('open_blocker');
  if (a.kind === 'unplanned' && (verifies || approver)) out.push('link');
  if (RANK[ctx.role] >= RANK.commenter) {
    if (ASK_KINDS.includes(a.kind)) out.push('ask');
    out.push('discuss');
  }
  if (inAlertAudience(ctx, db, a)) out.push(a.state === 'open' ? 'keep' : 'reopen');
  return out;
}

function alertOut(
  ctx: RoadmapContext,
  db: RoadmapDb,
  a: StoredAlert,
  seen?: string | null,
): TrackAlertOut {
  const t = db.tracks.find((x) => x.id === a.track_id);
  const prd = t && ctx.documents.find((d) => d.id === t.prd_id);
  const inbox: TrackAlertOut['inbox_state'] =
    seen === undefined
      ? null
      : a.state !== 'open'
        ? 'done'
        : seen === null || a.opened_at > seen
          ? 'new'
          : 'open';
  const actions = alertActions(ctx, db, a);
  // As oracle.roadmap.alerts.out: the one lead, where the caller (not that lead) may Ask.
  const lead =
    ctx.onlyLead && actions.includes('ask') && ctx.onlyLead.user_id !== ctx.userId
      ? ctx.onlyLead
      : null;
  // inbox-ux (#1786): as alerts.out, the item's code (codes.code_of: its title's, else its PRD section's).
  const item = a.item_key
    ? alertsApproved(db.section_code).find((i) => i.key === a.item_key)
    : null;
  return {
    ...a,
    item_code: item ? codedTitle(item.title, prdCode(item.section))[0] : null,
    prd: { slug: prd?.slug ?? '', title: prd?.title ?? '' },
    actions,
    inbox_state: inbox,
    suggested_assignee: lead,
  };
}

function trackAlerts(
  ctx: RoadmapContext,
  db: RoadmapDb,
  m: string,
  p: string[],
  q: URLSearchParams,
  body: <T>() => Promise<T>,
): Response | Promise<Response> | null {
  const alerts = (db.alerts ??= []);
  if (!p[2] && m === 'GET') {
    const state = q.get('state') ?? 'open';
    if (!['open', 'kept', 'resolved', 'all'].includes(state))
      return json(422, { detail: 'state: open, kept, resolved or all' });
    const track = q.get('track_id');
    if (track && !db.tracks.some((t) => t.id === track)) return notFound('Track');
    return reply(
      '/v1/track-alerts',
      'get',
      alerts
        .filter((a) => (state === 'all' || a.state === state) && (!track || a.track_id === track))
        .sort((a, b) => b.opened_at.localeCompare(a.opened_at))
        .map((a) => alertOut(ctx, db, a)),
    );
  }
  if (!p[2] || !p[3] || p[4] || m !== 'POST') return null;
  const a = alerts.find((x) => x.id === p[2]);
  if (!a) return notFound('Track alert');
  const verb = p[3];
  if (verb === 'keep') {
    if (!inAlertAudience(ctx, db, a))
      return json(403, { detail: 'Only the people this alert goes to keep or reopen it' });
    if (a.state !== 'open') return json(409, { detail: 'Only an open alert can be kept' });
    return body<{ note?: string | null } | null>().then((b) => {
      const note = b?.note?.trim() || null;
      if (note && note.length > 500) return json(422, { detail: 'note: at most 500 characters' });
      Object.assign(a, {
        state: 'kept',
        kept_by: ctx.userId,
        kept_by_name: ctx.userName ?? null,
        kept_at: now(),
        note,
      });
      return reply('/v1/track-alerts/{alert_id}/keep', 'post', alertOut(ctx, db, a));
    });
  }
  if (verb === 'reopen') {
    if (!inAlertAudience(ctx, db, a))
      return json(403, { detail: 'Only the people this alert goes to keep or reopen it' });
    if (a.state !== 'kept') return json(409, { detail: 'Only a kept alert can be reopened' });
    Object.assign(a, {
      state: 'open',
      kept_by: null,
      kept_by_name: null,
      kept_at: null,
      note: null,
    });
    return reply('/v1/track-alerts/{alert_id}/reopen', 'post', alertOut(ctx, db, a));
  }
  if (verb === 'accept-date') {
    const verifies =
      RANK[ctx.role] >= RANK.approver ||
      (!!ctx.engineeringLead && RANK[ctx.role] >= RANK.commenter);
    if (!verifies)
      return json(403, { detail: 'Requires the approver role or the engineering lead' });
    if (a.state !== 'open' || a.kind !== 'date_slip')
      return json(409, { detail: 'Only an open date slip can take its new date' });
    return body<{ reason?: string | null } | null>().then(() => {
      const t = db.tracks.find((x) => x.id === a.track_id)!;
      const day = String(a.data.tracker_date);
      const from = String(a.data.milestone_date);
      const ref = String(a.data.tracker_ref);
      const basis: Basis = {
        // tracks-goal: an alert is only ever opened on a track that has its (first) PRD.
        id: mockUuid(),
        kind: 'estimate',
        reference: ref,
        supports_date: day,
        detail: null,
        prd_document_id: t.prd_id!,
        item_key: a.item_key,
        tracker_key: null,
        tracker_record_id: String(a.data.record_id ?? '') || null,
        status: 'verified',
        verified_by: ctx.userId,
        verified_at: now(),
        withdrawn_by: null,
        withdrawn_at: null,
        created_at: now(),
      };
      // The bases the old date rested on are withdrawn; the new one supports the tracker's date.
      const withdrawn = db.bases.filter(
        (b) =>
          b.prd_document_id === t.prd_id && b.status === 'verified' && b.supports_date === from,
      );
      for (const b of withdrawn)
        Object.assign(b, { status: 'withdrawn', withdrawn_by: ctx.userId, withdrawn_at: now() });
      db.bases.push(basis);
      const moved: AcceptDateOut['milestones_moved'] = [];
      for (const ms of db.milestones.filter(
        (x) =>
          x.track_id === t.id &&
          x.status === 'planned' &&
          x.target_date === from &&
          a.item_key &&
          x.item_keys.includes(a.item_key),
      )) {
        moved.push({ id: ms.id, from, to: day });
        Object.assign(ms, {
          target_date: day,
          basis_ids: [basis.id],
          lock_version: ms.lock_version + 1,
          updated_at: now(),
        });
      }
      if (a.item_key) (db.accepted ??= {})[a.item_key] = { day, reference: ref };
      Object.assign(a, { state: 'resolved', resolved_at: now() });
      const out: AcceptDateOut = {
        alert: alertOut(ctx, db, a),
        basis,
        withdrawn_basis_ids: withdrawn.map((b) => b.id),
        milestones_moved: moved,
        stale_item_ids: [],
      };
      return reply('/v1/track-alerts/{alert_id}/accept-date', 'post', out);
    });
  }
  return null;
}

/**
 * The Inbox's track group (F2 §4): for the track's owner, else every owner, one entry per
 * track with open alerts or alerts done in the last 30 days. `total` counts each track with new
 * or open alerts once: its alerts are the row's children (#514, as the API counts).
 */
export function inboxTracks(
  ctx: RoadmapContext,
  db: RoadmapDb,
  seen: string | null,
): { tracks: InboxTrack[]; total: number } {
  const tracks: InboxTrack[] = [];
  let total = 0;
  const since = new Date(Date.now() - DONE_DAYS * 86_400_000).toISOString();
  for (const t of db.tracks) {
    const audience = t.owner_id ? t.owner_id === ctx.userId : ctx.role === 'owner';
    if (!audience) continue;
    const mine = (db.alerts ?? [])
      .filter((a) => a.track_id === t.id)
      .map((a) => alertOut(ctx, db, a, seen));
    const open = mine
      .filter((a) => a.state === 'open')
      .sort((a, b) => b.opened_at.localeCompare(a.opened_at));
    const done = mine.filter(
      (a) => a.state !== 'open' && (a.kept_at ?? a.resolved_at ?? a.opened_at) >= since,
    );
    if (!open.length && !done.length) continue;
    const fresh = open.filter((a) => a.inbox_state === 'new').length;
    const health = overview(ctx, db, t).health;
    tracks.push({
      track_id: t.id,
      prd: open[0]?.prd ?? done[0].prd,
      // An open alert puts an on-track track at risk.
      health: open.length && health === 'on_track' ? 'at_risk' : health,
      counts: {
        open: open.length - fresh,
        new: fresh,
        kept: mine.filter((a) => a.state === 'kept').length,
      },
      newest_at: open[0]?.opened_at ?? null,
      alerts: open.slice(0, 3),
      more: Math.max(0, open.length - 3),
      done,
    });
    if (open.length) total += 1;
  }
  return { tracks, total };
}

/**
 * #396: the warnings the API stores on a roadmap version for GA's date with no basis, a
 * citation whose source item Oracle no longer has and the feedback an agent's draft left open,
 * worded as api/oracle/roadmap/doc_dates.py problem_message and api/oracle/wording.py
 * unknown_source_item and feedback_left_open write them; the ids in refs.
 */
export function versionWarnings(prdTitle: string, prdSlug: string): Schemas['VersionWarning'][] {
  return [
    {
      code: 'unverified_date',
      message: `the date Dec 15, 2026 ("Behaviour", line 1) is not backed by a confirmed schedule: no verified estimate, capacity or commitment of the PRD "${prdTitle}" for this item; ${RECORD_DATE_BASIS} or drop the date. Oracle never invents dates`,
      section_keys: ['item-behaviour'],
      refs: { date: '2026-12-15', prd: prdSlug },
    },
    {
      code: 'unknown_citation_item',
      message:
        'a citation in "Summary" names a source item Oracle no longer has; the citation is kept without it',
      section_keys: ['summary'],
      refs: { cite_key: 'c-usage', source_item: '00000000-0000-4000-8000-000000000396' },
    },
    {
      code: 'resolution_not_applied',
      message:
        'an agent\'s draft closes feedback only as addressed, and only on a section whose text or evidence it changed in this version; 2 feedback items stay open: on "Summary" and "Behaviour"',
      section_keys: ['item-behaviour', 'summary'],
      refs: {
        feedback_items: [
          '00000000-0000-4000-8000-000000000397',
          '00000000-0000-4000-8000-000000000398',
        ],
      },
    },
  ];
}
