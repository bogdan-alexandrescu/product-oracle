"""Track alerts (F2 Track health): each situation the monitor finds on a track, durable,
with a state, so it reaches the person who decides.

An alert is one situation on one track: ``(track, item key or '', kind, fingerprint)``.
:func:`sync` runs from every :func:`oracle.roadmap.views.monitor` (hourly from the ticker,
after a tracker import, after an action here), whether or not the snapshot changed:

- a situation with no alert row of that fingerprint opens one;
- an open or kept alert whose situation is gone is resolved;
- a kept alert stays kept while its fingerprint holds; new facts (a new fingerprint) open
  a new alert and the old one resolves.

The monitoring rules stay where they are (``views.item_risk``, ``tracker.drift_of``):
alerts only read what they found. No model call.

Accepting a slipped date (:func:`accept_date`) is the one write that moves a date: in one
transaction it records a verified basis from the tracker record, moves the planned Now
milestones resting on the old date, withdraws the old bases (O4: a date rests only on a
verified basis) and monitors the track again. An approved roadmap version is never
rewritten: its old date reads as withdrawn.
"""

import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from oracle import audit, autonomy
from oracle.auth.models import User
from oracle.authz import has_role
from oracle.docs import visibility
from oracle.docs.models import Document
from oracle.members.leads import date_rights, engineering_leads
from oracle.members.names import display_name
from oracle.members.schemas import PersonOut
from oracle.roadmap import codes, schedule, staleness, tracker, tracks
from oracle.roadmap.models import (
    ProductTrack,
    RoadmapItem,
    ScheduleBasis,
    TrackAlert,
    TrackerRecord,
    TrackerRecordEvent,
    TrackMilestone,
)
from oracle.roadmap.schemas import (
    InboxTrack,
    InboxTrackCounts,
    TrackAlertOut,
    TrackAlertPrd,
)
from oracle.simple.roadmap_codes import milestone_name
from oracle.tenancy import tenant_session

if TYPE_CHECKING:
    from oracle.auth.deps import Principal
    from oracle.roadmap.views import TrackRead

# Kinds that also reach the engineering leads (A3), and the kinds a re-plan answers.
LEAD_KINDS = ("date_slip", "overdue")
REPLAN_KINDS = ("date_slip", "overdue", "cancelled", "ahead", "prd_moved")
# Ask the engineering lead (C2 Questions to named people); Discuss fits every kind (G1).
ASK_KINDS = ("date_slip", "overdue", "ahead")
# Kept and resolved alerts stay in the Inbox's Done tab this long.
DONE_DAYS = 30
INBOX_CHILDREN = 3


class AlertError(Exception):
    status_code = 422


class NotFound(AlertError):
    status_code = 404


class Conflict(AlertError):
    status_code = 409


class Forbidden(AlertError):
    status_code = 403


@dataclass
class Situation:
    item_key: str
    kind: str
    fingerprint: str
    detail: str
    data: dict[str, Any] = field(default_factory=dict)


def _day(d: date | None) -> str | None:
    return d.isoformat() if d else None


async def _last_target_change(
    db: AsyncSession, record_ids: list[uuid.UUID]
) -> dict[uuid.UUID, TrackerRecordEvent]:
    """Each record's latest ``target_date`` change, from the tracker history."""
    if not record_ids:
        return {}
    out: dict[uuid.UUID, TrackerRecordEvent] = {}
    for e in await db.scalars(
        select(TrackerRecordEvent)
        .where(
            TrackerRecordEvent.record_id.in_(record_ids), TrackerRecordEvent.field == "target_date"
        )
        .order_by(TrackerRecordEvent.observed_at, TrackerRecordEvent.created_at)
    ):
        out[e.record_id] = e
    return out


def _milestone_name(
    item: RoadmapItem, when: date, own: dict[str, Any] | None, milestones: list[TrackMilestone]
) -> str:
    if own and own.get("date") == when.isoformat() and own.get("name"):
        return str(own["name"])
    for m in milestones:
        if m.status == "planned" and m.target_date == when and item.item_key in (m.item_keys or []):
            return m.name
    return "the milestone"


async def situations(db: AsyncSession, track: ProductTrack, found: "TrackRead") -> list[Situation]:
    """What needs attention on the track now, one situation per alert (§1 of F2)."""
    from oracle.roadmap.views import blocker_dependency, dated_items, today

    if track.status != "active":
        return []
    out: list[Situation] = []
    ctx, now = found.ctx, await today(db)
    dated = dated_items(found.milestones)
    slips: list[tuple[RoadmapItem, TrackerRecord, date]] = []
    for item in found.rows:
        risk = found.risks.get(item.id)
        if risk is None:
            continue
        records = ctx.records_of(item)
        by_ref = {r.external_ref: r for r in records}
        own = ctx.milestone_of(item)
        when = tracker.milestone_date(item, dated, own)
        refs = ",".join(sorted(r.external_ref for r in records))
        overdue_on: date | None = None
        for d in risk.drift:
            if d.kind == "date_slip" and when is not None and d.tracker_ref in by_ref:
                slips.append((item, by_ref[d.tracker_ref], when))
            elif d.kind == "overdue":
                overdue_on = when
            elif d.kind == "cancelled":
                out.append(
                    Situation(item.item_key, "cancelled", refs,
                              "Every issue for this item is cancelled", {"tracker_refs": refs})
                )  # fmt: skip
            elif d.kind == "ahead":
                out.append(
                    Situation(
                        item.item_key, "ahead", f"{refs}|{item.horizon}",
                        f"Engineering started work planned for {item.horizon.title()}",
                        {"tracker_refs": refs, "horizon": item.horizon},
                    )
                )  # fmt: skip
        if overdue_on is None and risk.passed:
            passed = [
                m.target_date
                for m in found.milestones
                if m.status == "planned"
                and m.target_date
                and m.target_date < now
                and item.item_key in (m.item_keys or [])
            ]
            overdue_on = min(passed) if passed else None
        if overdue_on is not None:
            out.append(
                Situation(
                    item.item_key, "overdue", overdue_on.isoformat(),
                    f"The {overdue_on.isoformat()} date has passed and the work is not done",
                    {"milestone_date": overdue_on.isoformat()},
                )
            )  # fmt: skip
        for b in (blocker_dependency(e) for e in ctx.blockers.get(item.id, [])):
            if not b.resolved:
                out.append(
                    Situation(
                        item.item_key, "blocked", f"{b.id}|{b.blocker_status}",
                        f"{b.title} ({b.blocker_status})",
                        {"blocker_id": str(b.id), "blocker_status": b.blocker_status},
                    )
                )  # fmt: skip
        if staleness.is_stale(item):
            # Stored as the item's own reasons (refs kept), so each reader's line hides what
            # they may not see before it is put into words (staleness.detail_for_reader).
            # The section by its heading, said once (the stale-marks walk).
            own = staleness.one_count(ctx.readable(item, staleness.own_reasons(item)))
            why = staleness.stored_detail(own or ["Its PRD trace changed"])
            out.append(
                Situation(
                    item.item_key, "stale", str(item.caused_by_change_id or ""), why,
                    {"freshness": item.freshness},
                )
            )  # fmt: skip
    history = await _last_target_change(db, [r.id for _, r, _ in slips])
    for item, r, when in slips:
        name = _milestone_name(item, when, ctx.milestone_of(item), found.milestones)
        last = history.get(r.id)
        out.append(
            Situation(
                item.item_key,
                "date_slip",
                f"{r.external_ref}|{_day(r.target_date)}|{when.isoformat()}",
                f"{r.external_ref} moved to {_day(r.target_date)}; {milestone_name(name)} rests on "
                f"{when.isoformat()}",
                {
                    "record_id": str(r.id),
                    "tracker_ref": r.external_ref,
                    "tracker_date": _day(r.target_date),
                    "milestone_name": name,
                    "milestone_date": when.isoformat(),
                    "slip_days": (r.target_date - when).days if r.target_date else None,
                    "previous_tracker_date": last.before if last else None,
                    "changed_at": last.observed_at.isoformat() if last else None,
                },
            )
        )
    keys = {i.item_key for i in found.rows}
    titles = {r.external_ref: r for r in found.records}
    for d in tracker.unplanned(found.records, keys):
        r = titles.get(d.tracker_ref or "")
        out.append(
            Situation(
                "", "unplanned", d.tracker_ref or "",
                f"{d.tracker_ref} ({(r.title if r else None) or 'untitled'}) is not on the "
                "roadmap",
                {"tracker_ref": d.tracker_ref, "record_id": str(r.id) if r else None},
            )
        )  # fmt: skip
    o = found.overview
    if o.prd_moved:
        n = o.latest_approved_version
        out.append(
            Situation(
                "", "prd_moved", str(n), f"The PRD has a newer approved version (v{n})",
                {"version": n},
            )
        )  # fmt: skip
    return out


async def sync(
    db: AsyncSession, track: ProductTrack, found: "TrackRead", change_id: uuid.UUID | None
) -> list[TrackAlert]:
    """Open, keep and resolve the track's alerts to match what is true now. Returns the
    alerts opened. The caller commits."""
    now = datetime.now(UTC)
    current = {(s.item_key, s.kind, s.fingerprint): s for s in await situations(db, track, found)}
    rows = {
        (a.item_key, a.kind, a.fingerprint): a
        for a in await db.scalars(
            select(TrackAlert).where(TrackAlert.track_id == track.id).with_for_update()
        )
    }
    opened: list[TrackAlert] = []
    for key, s in current.items():
        a = rows.get(key)
        if a is None:
            a = TrackAlert(
                track_id=track.id, item_key=s.item_key, kind=s.kind, fingerprint=s.fingerprint,
                detail=s.detail, data=s.data, state="open", opened_at=now,
                opened_change_id=change_id,
            )  # fmt: skip
            db.add(a)
            opened.append(a)
            continue
        if a.state == "resolved":
            # The same facts again: the alert opens again.
            a.state, a.resolved_at, a.opened_at = "open", None, now
            a.opened_change_id = change_id
            a.kept_by = a.kept_at = a.note = None
            opened.append(a)
        a.detail, a.data = s.detail, s.data
    for key, a in rows.items():
        if key not in current and a.state != "resolved":
            a.state, a.resolved_at = "resolved", now
    await db.flush()
    return opened


# --- who sees and does what ------------------------------------------------------------


def in_audience(
    principal: "Principal", track: ProductTrack, kind: str, leads: frozenset[uuid.UUID]
) -> bool:
    """The alert's Inbox audience: the track's owner, else every owner; date slips and
    overdue items also the engineering leads (A3). People only: a caller with no person
    (an API token) is nobody's owner, and a track with no owner is owned by nobody."""
    uid = principal.user_id
    if uid is None:
        return False
    if track.owner_id is not None:
        if uid == track.owner_id:
            return True
    elif principal.role == "owner":
        return True
    return kind in LEAD_KINDS and uid in leads


def may_accept(principal: "Principal", leads: frozenset[uuid.UUID]) -> bool:
    """Who verifies a date basis (F3 "Who verifies", decided 2026-10-21): engineering leads
    and owners; approvers while no lead is named."""
    if principal.run_id is not None or principal.run_token_id is not None:
        return False
    if leads:
        return principal.role == "owner" or (
            principal.user_id is not None
            and principal.user_id in leads
            and has_role(principal.role, "commenter")
        )
    return has_role(principal.role, "approver")


def actions(
    a: TrackAlert,
    track: ProductTrack,
    principal: "Principal",
    leads: frozenset[uuid.UUID],
    level: str = "recommend",
) -> list[str]:
    """What the caller may do now. ``level``: H11 ``roadmap_watch``. Oracle's one-step
    fixes follow it: Re-plan (a draft roadmap run for the track's owner) from Draft, Accept
    new date (the date change with the tracker's evidence) at Recommend; at Observe an
    alert only flags."""
    if principal.read_only:
        return ["open_blocker"] if a.kind == "blocked" and a.state != "resolved" else []
    out: list[str] = []
    live = a.state != "resolved"
    approver = has_role(principal.role, "approver") and principal.run_id is None
    proposes, drafts = level == "recommend", level in ("draft", "recommend")
    if proposes and a.kind == "date_slip" and a.state == "open" and may_accept(principal, leads):
        out.append("accept_date")
    if drafts and live and approver and a.kind in REPLAN_KINDS:
        out.append("replan")
    if live and approver and a.kind == "stale":
        out += ["review", "reconcile"]
    if live and a.kind == "blocked":
        out.append("open_blocker")
    if live and a.kind == "unplanned" and date_rights(principal, leads) is not None:
        out.append("link")
    person = principal.run_id is None and principal.run_token_id is None
    if live and person and has_role(principal.role, "commenter"):
        if a.kind in ASK_KINDS:
            out.append("ask")
        out.append("discuss")
    if in_audience(principal, track, a.kind, leads):
        if a.state == "open":
            out.append("keep")
        elif a.state == "kept":
            out.append("reopen")
    return out


@dataclass
class Lookups:
    tracks: dict[uuid.UUID, ProductTrack]
    prds: dict[uuid.UUID, Document]
    titles: dict[tuple[uuid.UUID, str], str]
    names: dict[uuid.UUID, str]
    leads: frozenset[uuid.UUID]
    # Ask's pre-fill: the one active engineering lead, when there is exactly one.
    lead: PersonOut | None = None
    # What the reader may not see (visibility.hidden_for_reader); None: everything.
    hidden: Any = None
    # H11 ``roadmap_watch``, read per request.
    level: str = "recommend"
    # {"type:key": title} of the Ground Truth items stale alerts name by ref.
    ref_names: dict[str, str] = field(default_factory=dict)
    # inbox-ux (#1786): each alert's item code (codes.code_of), keyed as ``titles``.
    codes: dict[tuple[uuid.UUID, str], str] = field(default_factory=dict)


async def lookups(db: AsyncSession, alerts: list[TrackAlert]) -> Lookups:
    from oracle.roadmap import views

    track_ids = {a.track_id for a in alerts}
    track_rows = {
        t.id: t
        for t in (
            await db.scalars(select(ProductTrack).where(ProductTrack.id.in_(track_ids)))
            if track_ids
            else []
        )
    }
    prd_ids = {p for t in track_rows.values() for p in t.prd_ids}
    prds = {
        d.id: d
        for d in (
            await db.scalars(select(Document).where(Document.id.in_(prd_ids))) if prd_ids else []
        )
    }
    # Each alert's item title: an item of the track, or of the roadmap the track follows (an
    # item carried onto the company roadmap may name another track or none; the stale-marks
    # walk showed its key).
    titles: dict[tuple[uuid.UUID, str], str] = {}
    item_codes: dict[tuple[uuid.UUID, str], str] = {}
    roadmap_tracks: dict[uuid.UUID, list[uuid.UUID]] = {}
    for t in track_rows.values():
        if t.roadmap_document_id is not None:
            roadmap_tracks.setdefault(t.roadmap_document_id, []).append(t.id)
    keys = {a.item_key for a in alerts if a.item_key}
    if track_ids and keys:
        by_feature = await codes.feature_codes(db)
        for row in await db.execute(
            select(
                RoadmapItem.track_id,
                RoadmapItem.roadmap_document_id,
                RoadmapItem.item_key,
                RoadmapItem.title,
                RoadmapItem.feature_id,
                RoadmapItem.prd_section_key,
            )
            .where(
                RoadmapItem.item_key.in_(keys),
                RoadmapItem.track_id.in_(track_ids)
                | RoadmapItem.roadmap_document_id.in_(list(roadmap_tracks)),
            )
            .order_by(RoadmapItem.created_at)
        ):
            track_id, doc_id, key, title = (
                row.track_id,
                row.roadmap_document_id,
                row.item_key,
                row.title,
            )
            code = codes.code_of(row, by_feature)
            for tid in {*roadmap_tracks.get(doc_id, []), *([track_id] if track_id else [])}:
                titles[(tid, key)] = title
                if code:
                    item_codes[(tid, key)] = code
    kept_by = {a.kept_by for a in alerts if a.kept_by}
    names = {
        u.id: u.email
        for u in (await db.scalars(select(User).where(User.id.in_(kept_by))) if kept_by else [])
    }
    leads = await engineering_leads(db)
    lead = None
    if len(leads) == 1 and (user := await db.get(User, next(iter(leads)))) is not None:
        lead = PersonOut(
            user_id=user.id, name=display_name(user.email, user.name), email=user.email,
            role=user.role, can_write=has_role(user.role, "commenter"),  # type: ignore[arg-type]
        )  # fmt: skip
    level = await autonomy.level(db, "roadmap_watch")
    stored = [
        r
        for a in alerts
        if a.kind == "stale" and a.detail
        for r in (staleness.stored_reasons(a.detail) or a.detail.split("; "))
    ]
    return Lookups(track_rows, prds, titles, names, leads, lead,
                   await visibility.hidden_for_reader(db), level,
                   await views.ref_names(db, stored), item_codes)  # fmt: skip


def shown(alerts: list[TrackAlert], lk: Lookups) -> list[TrackAlert]:
    """The alerts whose track was loaded: a track whose PRD is in Trash is left out of
    every read (oracle.trash.filter) while its alert rows stay, so one such alert never
    fails a whole list (inbox-trashed-track)."""
    return [a for a in alerts if a.track_id in lk.tracks]


def out(
    a: TrackAlert, principal: "Principal", lk: Lookups, inbox_state: str | None = None
) -> TrackAlertOut:
    track = lk.tracks[a.track_id]
    prd = lk.prds.get(track.prd_ids[0]) if track.prd_ids else None
    may = actions(a, track, principal, lk.leads, lk.level)
    ask_lead = "ask" in may and lk.lead is not None and lk.lead.user_id != principal.user_id
    return TrackAlertOut(
        id=a.id,
        track_id=a.track_id,
        prd=TrackAlertPrd(slug=prd.slug if prd else "", title=prd.title if prd else track.title),
        item_key=a.item_key or None,
        item_title=lk.titles.get((a.track_id, a.item_key)) if a.item_key else None,
        item_code=lk.codes.get((a.track_id, a.item_key)) if a.item_key else None,
        kind=a.kind,  # type: ignore[arg-type]
        detail=staleness.detail_for_reader(a.detail, lk.hidden, lk.ref_names)
        if a.kind == "stale"
        else a.detail,
        data=a.data or {},
        state=a.state,  # type: ignore[arg-type]
        inbox_state=inbox_state,  # type: ignore[arg-type]
        opened_at=a.opened_at,
        kept_by=a.kept_by,
        kept_by_name=lk.names.get(a.kept_by) if a.kept_by else None,
        kept_at=a.kept_at,
        note=a.note,
        resolved_at=a.resolved_at,
        actions=may,  # type: ignore[arg-type]
        suggested_assignee=lk.lead if ask_lead else None,
    )


# A track whose re-check failed on a read waits this long before a read tries it again,
# so a track that keeps raising never reruns on every read and the next one gets its turn.
RECHECK_BACKOFF_SECONDS = 15 * 60


async def recheck_skipped(
    db: AsyncSession, principal: "Principal", track_ids: set[uuid.UUID] | None = None
) -> uuid.UUID | None:
    """Re-check one track whose re-check after an action was skipped (it raised:
    :func:`oracle.roadmap.views.monitor_owners` marks it ``recheck``), on a read of its
    alerts rather than at the hourly pass: one track per read, locked, checked and
    committed in a session of its own, so the read's session is never committed and the
    read never fails. One that raises again stays marked and is stamped
    ``recheck_failed_at``: reads pass it over for :data:`RECHECK_BACKOFF_SECONDS`, and
    the marked track tried longest ago goes first, so every marked track gets its turn.
    ``track_ids``: only these tracks (a read of one track's alerts); None: any of the
    caller's. Only for a reader who sees everything (owners and approvers), so the check
    never runs on a narrowed view. Returns the track re-checked."""
    if principal.user_id is None or visibility.restricted(principal):
        return None
    from oracle.roadmap import views

    try:
        # One cheap look on the read's own session first: nothing marked (the usual case)
        # opens no second connection.
        if not await db.scalar(select(exists(_marked(track_ids)))):
            return None
        async with tenant_session(principal.tenant_id) as own:
            return await _recheck_one(own, principal, track_ids)
    except Exception:  # noqa: BLE001 - logged; the read goes on, the hourly pass tries too
        views.log.exception("a skipped track re-check could not run on a read")
        return None


def _marked(track_ids: set[uuid.UUID] | None):
    """The active tracks marked for a re-check whose back-off has passed."""
    failed_at = ProductTrack.monitor["recheck_failed_at"].as_float()
    query = select(ProductTrack.id).where(
        ProductTrack.status == "active",
        ProductTrack.monitor["recheck"].as_boolean(),
        failed_at.is_(None) | (failed_at < time.time() - RECHECK_BACKOFF_SECONDS),
    )
    if track_ids is not None:
        query = query.where(ProductTrack.id.in_(track_ids))
    return query


async def _recheck_one(
    own: AsyncSession, principal: "Principal", track_ids: set[uuid.UUID] | None
) -> uuid.UUID | None:
    from oracle.roadmap import views

    failed_at = ProductTrack.monitor["recheck_failed_at"].as_float()
    query = (
        select(ProductTrack)
        .where(ProductTrack.id.in_(_marked(track_ids)))
        .order_by(failed_at.asc().nulls_first(), ProductTrack.created_at, ProductTrack.id)
    )
    flagged = list(await own.scalars(query))
    if flagged and track_ids is None:
        leads = await engineering_leads(own)
        # The caller's tracks: any alert of theirs reaches them (a lead's: slips, overdue).
        flagged = [t for t in flagged if in_audience(principal, t, LEAD_KINDS[0], leads)]
    if not flagged:
        return None
    track = await own.scalar(
        select(ProductTrack)
        .where(ProductTrack.id == flagged[0].id)
        .with_for_update(skip_locked=True)
    )
    if track is None:  # another read is re-checking it now
        return None
    track_id = track.id
    try:
        await views.monitor(own, track, "system")
        await own.commit()
    except Exception:  # noqa: BLE001 - logged; the read goes on, the hourly pass tries too
        views.log.exception("track %s could not be re-checked on a read", track_id)
        await own.rollback()
        track = await own.get(ProductTrack, track_id)
        if track is not None:  # still marked (monitor() clears the mark): back off
            track.monitor = {**(track.monitor or {}), "recheck_failed_at": time.time()}
            await own.commit()
        return None
    return track_id


async def list_alerts(
    db: AsyncSession, principal: "Principal", state: str, track_id: uuid.UUID | None
) -> list[TrackAlertOut]:
    query = select(TrackAlert).order_by(TrackAlert.opened_at.desc(), TrackAlert.id)
    if state != "all":
        query = query.where(TrackAlert.state == state)
    if track_id is not None:
        query = query.where(TrackAlert.track_id == track_id)
    await recheck_skipped(db, principal, None if track_id is None else {track_id})
    rows = list(await db.scalars(query))
    lk = await lookups(db, rows)
    return [out(a, principal, lk) for a in shown(rows, lk)]


async def get_alert(db: AsyncSession, alert_id: uuid.UUID) -> TrackAlert:
    a = await db.scalar(select(TrackAlert).where(TrackAlert.id == alert_id).with_for_update())
    # An alert of a track in Trash is not found, as its track is not.
    if (
        a is None
        or await db.scalar(select(ProductTrack).where(ProductTrack.id == a.track_id)) is None
    ):
        raise NotFound("Track alert not found")
    return a


async def _audience_or_403(db: AsyncSession, principal: "Principal", a: TrackAlert) -> None:
    from oracle.auth.service import caller_refusal

    if principal.run_id is not None or principal.run_token_id is not None or principal.read_only:
        raise Forbidden("Keeping an alert is for people")
    track = await db.get(ProductTrack, a.track_id)
    if refusal := await caller_refusal(db, principal, "viewer"):
        raise Forbidden(refusal)
    if track is None or not in_audience(principal, track, a.kind, await engineering_leads(db)):
        raise Forbidden("Only the people this alert goes to keep or reopen it")


async def keep(
    db: AsyncSession, principal: "Principal", alert_id: uuid.UUID, note: str | None
) -> TrackAlert:
    """Keep watching: the alert leaves the Inbox until its facts change. The caller
    commits."""
    a = await get_alert(db, alert_id)
    await _audience_or_403(db, principal, a)
    if a.state != "open":
        raise Conflict(f"This alert is {a.state}, not open")
    a.state, a.kept_by, a.kept_at = "kept", principal.user_id, datetime.now(UTC)
    a.note = (note or "").strip() or None
    await db.flush()
    await audit.record(
        db, principal, "track_alert.kept", "track_alert", a.id,
        {"track_id": str(a.track_id), "kind": a.kind, "item_key": a.item_key or None,
         "note": a.note},
    )  # fmt: skip
    return a


async def reopen(db: AsyncSession, principal: "Principal", alert_id: uuid.UUID) -> TrackAlert:
    a = await get_alert(db, alert_id)
    await _audience_or_403(db, principal, a)
    if a.state != "kept":
        raise Conflict(f"This alert is {a.state}, not kept")
    a.state = "open"
    await db.flush()
    await audit.record(
        db, principal, "track_alert.reopened", "track_alert", a.id,
        {"track_id": str(a.track_id), "kind": a.kind, "item_key": a.item_key or None},
    )  # fmt: skip
    return a


@dataclass
class Accepted:
    alert: TrackAlert
    basis: ScheduleBasis
    withdrawn: list[uuid.UUID]
    moved: list[tuple[uuid.UUID, date | None, date]]
    stale: list[uuid.UUID]


async def accept_date(
    db: AsyncSession, principal: "Principal", alert_id: uuid.UUID, reason: str | None
) -> Accepted:
    """Accept a slipped date in one transaction (the caller commits; any failure rolls
    all of it back): a verified basis from the tracker record, the planned Now milestones
    that listed the item at the old date moved to the new one on it, the bases the old
    date rested on withdrawn, the track monitored again."""
    from oracle.auth.service import caller_refusal
    from oracle.roadmap import views

    a = await get_alert(db, alert_id)
    # Who may: re-checked at write time, with the leads read now (F3 "Who verifies").
    if refusal := await caller_refusal(db, principal, "commenter"):
        raise Forbidden(refusal)
    if not may_accept(principal, await engineering_leads(db)):
        raise Forbidden(
            "Only an engineering lead or an owner accepts a new date"
            if await engineering_leads(db)
            else "Requires the approver role"
        )
    if a.kind != "date_slip" or a.state != "open":
        raise Conflict("Only an open date slip can be accepted")
    track = await tracks.get_track(db, a.track_id, for_update=True)
    data = a.data or {}
    record = await db.get(TrackerRecord, uuid.UUID(data["record_id"]))
    if record is None or _day(record.target_date) != data.get("tracker_date"):
        # The tracker moved again since the alert opened: re-sync, and say so.
        await views.monitor(db, track, principal)
        raise Conflict("The tracker date changed since this alert opened; look again")
    new_date: date = record.target_date  # type: ignore[assignment]
    old_date = date.fromisoformat(data["milestone_date"])
    who = principal.user_id and await db.get(User, principal.user_id)
    person = who.email if who else "an API token"
    note = f"Moved to {new_date.isoformat()} per {record.external_ref}, accepted by {person}"
    if reason and reason.strip():
        note += f": {reason.strip()}"

    # tracks-goal: a date's basis is a PRD's: the issue's own, else the track's first.
    prd_id = record.prd_document_id or (track.prd_ids[0] if track.prd_ids else None)
    if prd_id is None:
        # A track with no PRD takes its dates on the roadmap.
        raise Conflict(f"{track.title} has no PRD to hold this date; change it on the roadmap")
    basis = ScheduleBasis(
        kind="estimate", reference=record.external_ref, supports_date=new_date,
        detail=note, prd_document_id=prd_id,
        tracker_record_id=record.id, status="verified", verified_by=principal.id,
        verified_at=schedule.now(),
    )  # fmt: skip
    db.add(basis)
    await db.flush()
    prd = await db.get(Document, prd_id)
    await audit.record(
        db, principal, "schedule_basis.verified", "schedule_basis", basis.id,
        {"kind": basis.kind, "reference": basis.reference,
         "supports_date": str(basis.supports_date), "prd": prd.slug if prd else None,
         "item_key": None, "tracker_key": None, "via": "track_alert.date_accepted"},
    )  # fmt: skip

    # The milestones resting on the old date move to the new one, on the new basis.
    old_bases: set[uuid.UUID] = set()
    moved: list[tuple[uuid.UUID, date | None, date]] = []
    for m in await db.scalars(
        select(TrackMilestone)
        .where(
            TrackMilestone.track_id == track.id,
            TrackMilestone.status == "planned",
            TrackMilestone.horizon == "now",
            TrackMilestone.target_date == old_date,
            TrackMilestone.item_keys.contains([a.item_key]),
        )
        .order_by(TrackMilestone.id)
        .with_for_update()
    ):
        ids = await tracks.check_date(db, track, "now", new_date, [basis.id], list(m.item_keys))
        old_bases.update(m.basis_ids or [])
        moved.append((m.id, m.target_date, new_date))
        m.target_date, m.basis_ids = new_date, ids
        await db.flush()
        await audit.record(
            db, principal, "milestone.updated", "track_milestone", m.id,
            {"before": {"target_date": old_date.isoformat(), "horizon": m.horizon,
                        "status": m.status},
             "after": {"target_date": new_date.isoformat(), "horizon": m.horizon,
                       "status": m.status},
             "via": "track_alert.date_accepted"},
        )  # fmt: skip
    # The item's own milestone date (its roadmap version is never rewritten).
    found = await views.read(db, track)
    for item in found.rows:
        if item.item_key == a.item_key:
            own = found.ctx.milestone_of(item) or {}
            if own.get("date") == old_date.isoformat():
                old_bases.update(uuid.UUID(b) for b in own.get("basis_ids") or [])
    withdrawn: list[uuid.UUID] = []
    stale: list[uuid.UUID] = []
    for b in await db.scalars(
        select(ScheduleBasis)
        .where(
            ScheduleBasis.id.in_(old_bases),
            ScheduleBasis.status == "verified",
            ScheduleBasis.supports_date == old_date,
        )
        .order_by(ScheduleBasis.id)
        .with_for_update()
    ):
        _, items = await schedule.withdraw(db, principal, b, note)
        withdrawn.append(b.id)
        stale += [i for i in items if i not in stale]
    a.state, a.resolved_at = "resolved", datetime.now(UTC)
    await db.flush()
    await audit.record(
        db, principal, "track_alert.date_accepted", "track_alert", a.id,
        {"track_id": str(track.id), "item_key": a.item_key, "basis_id": str(basis.id),
         "supports_date": new_date.isoformat(), "from": old_date.isoformat(),
         "withdrawn_basis_ids": [str(i) for i in withdrawn],
         "milestones_moved": [{"id": str(i), "from": _day(f), "to": t.isoformat()}
                              for i, f, t in moved],
         "reason": reason},
    )  # fmt: skip
    await views.monitor(db, track, principal)
    return Accepted(a, basis, withdrawn, moved, stale)


# --- Trash (inbox-trashed-track) ----------------------------------------------------------


async def close_for_trash(
    db: AsyncSession, document_ids: set[uuid.UUID], at: datetime
) -> list[str]:
    """Resolve the open alerts of the tracks whose PRD or roadmap goes to Trash now (call
    it before the documents are marked deleted). Returns their ids: the Trash entry keeps
    them so a restore reopens the same ones (:func:`reopen_after_trash`)."""
    if not document_ids:
        return []
    from oracle.roadmap.tracks import on_prd

    track_ids = select(ProductTrack.id).where(
        on_prd(document_ids) | ProductTrack.roadmap_document_id.in_(document_ids)
    )
    rows = list(
        await db.scalars(
            select(TrackAlert)
            .where(TrackAlert.track_id.in_(track_ids), TrackAlert.state == "open")
            .order_by(TrackAlert.id)
            .with_for_update()
        )
    )
    for a in rows:
        a.state, a.resolved_at = "resolved", at
    await db.flush()
    return [str(a.id) for a in rows]


async def reopen_after_trash(db: AsyncSession, alert_ids: list[str]) -> None:
    """Reopen the alerts a delete closed, those still resolved (the monitor may have
    opened a newer one meanwhile)."""
    if not alert_ids:
        return
    for a in await db.scalars(
        select(TrackAlert)
        .where(TrackAlert.id.in_([uuid.UUID(i) for i in alert_ids]), TrackAlert.state == "resolved")
        .with_for_update()
    ):
        a.state, a.resolved_at = "open", None
    await db.flush()


# --- Inbox (F2 §4) -----------------------------------------------------------------------


async def inbox_rows(
    db: AsyncSession, principal: "Principal", seen: datetime | None
) -> list[InboxTrack]:
    """The caller's track rows: their audience's open alerts (New since the last visit,
    else Open), and kept and resolved ones of the last 30 days (Done)."""
    if principal.run_id is not None or principal.run_token_id is not None:
        return []
    await recheck_skipped(db, principal)
    since = datetime.now(UTC) - timedelta(days=DONE_DAYS)
    rows = list(
        await db.scalars(
            select(TrackAlert)
            .where(
                (TrackAlert.state == "open")
                | ((TrackAlert.state == "kept") & (TrackAlert.kept_at >= since))
                | ((TrackAlert.state == "resolved") & (TrackAlert.resolved_at >= since))
            )
            .order_by(TrackAlert.opened_at.desc(), TrackAlert.id)
        )
    )
    # replaced-prd-history: a replaced PRD's tracks are history, in no Inbox row or count.
    from oracle.roadmap import company

    if rows and (history := await company.history_track_ids(db)):
        rows = [a for a in rows if a.track_id not in history]
    if not rows:
        return []
    # The caller's alerts first, from the tracks alone; the rest is read for what is shown.
    track_rows = {
        t.id: t
        for t in await db.scalars(
            select(ProductTrack).where(ProductTrack.id.in_({a.track_id for a in rows}))
        )
    }
    leads = await engineering_leads(db)
    mine = [
        a
        for a in rows
        if (t := track_rows.get(a.track_id)) and in_audience(principal, t, a.kind, leads)
    ]
    groups: dict[uuid.UUID, list[TrackAlert]] = {}
    for a in mine:
        groups.setdefault(a.track_id, []).append(a)
    lk = await lookups(
        db,
        [
            a
            for alerts in groups.values()
            for a in [
                *[a for a in alerts if a.state == "open"][:INBOX_CHILDREN],
                *[a for a in alerts if a.state != "open"][:20],
            ]
        ],
    )
    result: list[InboxTrack] = []
    for track_id, alerts in groups.items():
        track = track_rows[track_id]
        prd = lk.prds.get(track.prd_ids[0]) if track.prd_ids else None
        live = [a for a in alerts if a.state == "open"]
        counts = InboxTrackCounts(
            new=sum(1 for a in live if seen is None or a.opened_at > seen),
            kept=sum(1 for a in alerts if a.state == "kept"),
        )
        counts.open = len(live) - counts.new

        def state(a: TrackAlert) -> str:
            if a.state != "open":
                return "done"
            return "new" if seen is None or a.opened_at > seen else "open"

        result.append(
            InboxTrack(
                track_id=track_id,
                prd=TrackAlertPrd(
                    slug=prd.slug if prd else "", title=prd.title if prd else track.title
                ),
                health=(track.monitor or {}).get("health"),
                counts=counts,
                newest_at=max((a.opened_at for a in live), default=None),
                alerts=[out(a, principal, lk, state(a)) for a in live[:INBOX_CHILDREN]],
                more=max(0, len(live) - INBOX_CHILDREN),
                done=[out(a, principal, lk, "done") for a in alerts if a.state != "open"][:20],
            )
        )
    result.sort(key=lambda t: t.newest_at or datetime.min.replace(tzinfo=UTC), reverse=True)
    return result


async def record_events(db: AsyncSession, record_id: uuid.UUID) -> list[TrackerRecordEvent]:
    if await db.get(TrackerRecord, record_id) is None:
        raise NotFound("Tracker record not found")
    return list(
        await db.scalars(
            select(TrackerRecordEvent)
            .where(TrackerRecordEvent.record_id == record_id)
            .order_by(TrackerRecordEvent.observed_at, TrackerRecordEvent.created_at)
        )
    )
