"""Read views: a roadmap's items (brief and full), the read-only alignment report, and a
track's overview (one calm view: health, the next milestone, what needs attention).

Views only read. :func:`monitor` is the one write: it stores the overview's snapshot on
the track and records a ``product_track`` change event (oracle.changes) when the track's
health, its at-risk items or its next milestone changed. It is deterministic (no model
call); model work for a track (re-deriving its roadmap) is a ``prd_to_roadmap`` run in
SwarmCloud (V2c, V2d).
"""

import logging
import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from oracle import changes, company_time
from oracle.baseline.models import Entity
from oracle.docs import visibility
from oracle.docs.models import Document, DocumentVersion, Section
from oracle.roadmap import items as items_mod
from oracle.roadmap import staleness, tracker
from oracle.roadmap.models import (
    ProductTrack,
    RoadmapItem,
    ScheduleBasis,
    TrackerRecord,
    TrackMilestone,
)
from oracle.roadmap.schemas import (
    AlignmentItem,
    AlignmentReport,
    AtRiskItem,
    BlockerDependency,
    DocumentRef,
    DriftEntry,
    EntityRef,
    MilestoneOut,
    NextMilestone,
    PrdAnchor,
    RoadmapItemOut,
    RoadmapItemsOut,
    TraceLink,
    TrackOut,
    TrackOverview,
    TrackSummary,
)
from oracle.runs.flows import prd_link
from oracle.simple.roadmap_codes import milestone_name

log = logging.getLogger(__name__)

RESOLVED = ("resolved", "accepted_risk", "feasibility_only")
HORIZON_ORDER = {"now": 0, "next": 1, "later": 2}
# Monitoring at most this often per track from the ticker.
MONITOR_EVERY_SECONDS = 3600


async def today(db: AsyncSession) -> date:
    """The company's day now (the Company time zone), which the track's dates read."""
    return await company_time.company_today(db)


# --- documents and versions --------------------------------------------------------------


async def _doc_ref(
    db: AsyncSession, document: Document | None, version: DocumentVersion | None = None
) -> DocumentRef | None:
    if document is None:
        return None
    return DocumentRef(
        id=document.id,
        slug=document.slug,
        title=document.title,
        version=version.number if version else None,
        approved=(version.approved_at is not None) if version else None,
    )


async def items_version(
    db: AsyncSession, document: Document, number: int | None = None, *, approved_first: bool = False
) -> DocumentVersion | None:
    """The roadmap version to show: ``number``, else the latest with items (the latest
    approved one first, for monitoring), else the latest. Read once per list of tracks
    (oracle.runs.batch): every track of one roadmap asks for the same version."""
    from oracle.runs import batch

    return await batch.once(
        ("roadmap_items_version", document.id, number, approved_first),
        lambda: _items_version(db, document, number, approved_first=approved_first),
    )


async def _items_version(
    db: AsyncSession, document: Document, number: int | None = None, *, approved_first: bool = False
) -> DocumentVersion | None:
    if number is not None:
        return await db.scalar(
            select(DocumentVersion).where(
                DocumentVersion.document_id == document.id, DocumentVersion.number == number
            )
        )
    with_items = (
        select(DocumentVersion)
        .where(
            DocumentVersion.document_id == document.id,
            select(RoadmapItem.id)
            .where(RoadmapItem.roadmap_version_id == DocumentVersion.id)
            .exists(),
        )
        .order_by(DocumentVersion.number.desc())
        .limit(1)
    )
    if approved_first:
        found = await db.scalar(with_items.where(DocumentVersion.approved_at.is_not(None)))
        if found is not None:
            return found
    found = await db.scalar(with_items)
    if found is not None:
        return found
    return await db.scalar(
        select(DocumentVersion)
        .where(DocumentVersion.document_id == document.id)
        .order_by(DocumentVersion.number.desc())
        .limit(1)
    )


async def version_items(db: AsyncSession, version: DocumentVersion | None) -> list[RoadmapItem]:
    """The version's items, in order. Read once per list of tracks (oracle.runs.batch); each
    caller gets its own list."""
    if version is None:
        return []
    from oracle.runs import batch

    async def load() -> list[RoadmapItem]:
        rows = await db.scalars(
            select(RoadmapItem)
            .where(RoadmapItem.roadmap_version_id == version.id)
            .order_by(RoadmapItem.position)
        )
        return list(rows)

    return list(await batch.once(("roadmap_version_items", version.id), load))


# --- items -------------------------------------------------------------------------------


def entity_ref(e: Entity) -> EntityRef:
    return EntityRef(id=e.id, type=e.type, key=e.key, title=e.title, status=e.status)


def blocker_dependency(e: Entity) -> BlockerDependency:
    spec = (e.attrs or {}).get("blocker")
    if not isinstance(spec, dict):
        # A plain constraint, with no blocker strategy: shown, but it blocks nothing.
        return BlockerDependency(
            **entity_ref(e).model_dump(), blocker_status="constraint", resolved=True,
            critical=False,
        )  # fmt: skip
    status = str(spec.get("status") or "open")
    resolved = status in RESOLVED or e.status == "rejected"
    return BlockerDependency(
        **entity_ref(e).model_dump(),
        blocker_status=status,
        severity=spec.get("severity"),
        blocker_type=spec.get("type"),
        resolved=resolved,
        critical=not resolved and spec.get("severity") == "critical" and spec.get("type") == "hard",
    )


class ItemContext:
    """Entities, live blockers, PRD documents and tracker records for a set of items."""

    def __init__(self) -> None:
        self.entities: dict[uuid.UUID, Entity] = {}
        self.blockers: dict[uuid.UUID, list[Entity]] = {}
        self.docs: dict[uuid.UUID, Document] = {}
        self.versions: dict[uuid.UUID, DocumentVersion] = {}
        self.records: dict[tuple[uuid.UUID | None, str], list[TrackerRecord]] = {}
        # Records on no track, by (PRD, item key).
        self.prd_records: dict[tuple[uuid.UUID | None, str], list[TrackerRecord]] = {}
        # Each item's milestone with its date re-checked now (items.live_milestones).
        self.milestones: dict[uuid.UUID, Any] = {}
        # What the reader may not see (visibility.hidden_for_reader); None: everything.
        self.hidden: visibility.Hidden | None = None
        # The items' PRD section headings by (PRD version, section key), and the names of
        # the Ground Truth items their stale reasons name by ref ("goal:g-1": its title):
        # a reason says names, never keys (the stale-marks walk).
        self.headings: dict[tuple[uuid.UUID, str], str] = {}
        self.ref_names: dict[str, str] = {}

    @classmethod
    async def load(cls, db: AsyncSession, rows: list[RoadmapItem]) -> "ItemContext":
        ctx = cls()
        ctx.hidden = await visibility.hidden_for_reader(db)
        ids: set[uuid.UUID] = set()
        for i in rows:
            ids.update(i.requirement_ids or [])
            ids.update(i.blocker_ids or [])
            if i.feature_id:
                ids.add(i.feature_id)
        if ids:
            ctx.entities = {
                e.id: e for e in await db.scalars(select(Entity).where(Entity.id.in_(ids)))
            }
        # Live blockers of every item's feature and requirements: one query for all.
        targets = {i.id: ([i.feature_id] if i.feature_id else []) + list(i.requirement_ids or [])
                   for i in rows}  # fmt: skip
        by_target = await items_mod.blockers_by_target(
            db, [t for ts in targets.values() for t in ts]
        )
        for i in rows:
            live = sorted(
                {e.id: e for t in targets[i.id] for e in by_target.get(t, [])}.values(),
                key=lambda e: e.key,
            )
            stored = [ctx.entities[b] for b in i.blocker_ids or [] if b in ctx.entities]
            ctx.blockers[i.id] = list({e.id: e for e in [*stored, *live]}.values())
        version_ids = {v for i in rows for v in (i.prd_version_id, i.reconciled_version_id) if v}
        if version_ids:
            for v in await db.scalars(
                select(DocumentVersion).where(DocumentVersion.id.in_(version_ids))
            ):
                ctx.versions[v.id] = v
        doc_ids = {i.prd_document_id for i in rows if i.prd_document_id}
        if doc_ids:
            for d in await db.scalars(select(Document).where(Document.id.in_(doc_ids))):
                ctx.docs[d.id] = d
        track_ids = {i.track_id for i in rows if i.track_id}
        if track_ids:
            for r in await db.scalars(
                select(TrackerRecord).where(TrackerRecord.track_id.in_(track_ids))
            ):
                if r.item_key:
                    ctx.records.setdefault((r.track_id, r.item_key), []).append(r)
        if doc_ids:
            # A linked record is matched by its PRD and item key too (F7), so a draft item
            # keeps its issues once the PRD's track starts and adopts them.
            for r in await db.scalars(
                select(TrackerRecord).where(
                    TrackerRecord.prd_document_id.in_(doc_ids),
                    TrackerRecord.item_key.is_not(None),
                )
            ):
                ctx.prd_records.setdefault((r.prd_document_id, r.item_key), []).append(r)
        ctx.milestones = await items_mod.live_milestones(db, rows)
        anchors = {
            (v, i.prd_section_key)
            for i in rows
            if i.prd_section_key
            for v in (i.prd_version_id, i.reconciled_version_id)
            if v
        }
        if anchors:
            ctx.headings = {
                (v, k): h
                for v, k, h in await db.execute(
                    select(Section.version_id, Section.section_key, Section.heading).where(
                        or_(
                            *(
                                and_(Section.version_id == v, Section.section_key == k)
                                for v, k in anchors
                            )
                        )  # fmt: skip
                    )
                )
            }
        ctx.ref_names = await ref_names(db, [r for i in rows for r in i.stale_reasons or []])
        return ctx

    def heading_of(self, item: RoadmapItem) -> str | None:
        """The item's PRD section heading, as reconciled, else as built."""
        key = item.prd_section_key
        if not key:
            return None
        for v in (item.reconciled_version_id, item.prd_version_id):
            if v and (heading := self.headings.get((v, key))):
                return heading
        return None

    def readable(self, item: RoadmapItem, reasons: list[str]) -> list[str]:
        """``reasons`` with the item's PRD section named by its heading."""
        return staleness.with_heading(reasons, item.prd_section_key, self.heading_of(item))

    def records_of(self, item: RoadmapItem) -> list[TrackerRecord]:
        on_track = self.records.get((item.track_id, item.item_key), []) if item.track_id else []
        by_prd = self.prd_records.get((item.prd_document_id, item.item_key), [])
        return list({r.id: r for r in [*on_track, *by_prd]}.values())

    def milestone_of(self, item: RoadmapItem) -> Any:
        return self.milestones.get(item.id, item.milestone)


async def ref_names(db: AsyncSession, reasons: list[str]) -> dict[str, str]:
    """{"type:key": title} of the Ground Truth items ``reasons`` name by ref."""
    refs = staleness.refs_in(reasons)
    if not refs:
        return {}
    rows = await db.execute(
        select(Entity.type, Entity.key, Entity.title).where(
            or_(*(and_(Entity.type == t, Entity.key == k) for t, k in refs))
        )
    )
    return {f"{t}:{k}": title for t, k, title in rows}


def item_out(item: RoadmapItem, ctx: ItemContext, view: str = "full") -> RoadmapItemOut:
    doc = ctx.docs.get(item.prd_document_id) if item.prd_document_id else None
    version = ctx.versions.get(item.prd_version_id) if item.prd_version_id else None
    link = None
    if doc is not None and version is not None:
        link = prd_link(doc.slug, version.number, item.prd_section_key or "").rstrip("#")
    out = RoadmapItemOut(
        id=item.id,
        item_key=item.item_key,
        position=item.position,
        title=item.title,
        outcome=item.outcome,
        horizon=item.horizon,  # type: ignore[arg-type]
        milestone=ctx.milestone_of(item),
        freshness=staleness.freshness_of(item),  # type: ignore[arg-type]
        # In words, each said once: the section by its heading, a lone Ground Truth item by
        # its name (the stale-marks walk); what the reader may not see is hidden first.
        stale_reasons=staleness.say(
            ctx.readable(
                item, staleness.for_reader(staleness.meant(item.stale_reasons), ctx.hidden)
            ),
            ctx.ref_names,
        ),
        stale_since=item.stale_since,
        caused_by_change_id=item.caused_by_change_id,
        prd=PrdAnchor(
            document=DocumentRef(
                id=doc.id,
                slug=doc.slug,
                title=doc.title,
                version=version.number if version else None,
                approved=(version.approved_at is not None) if version else None,
            )
            if doc
            else None,
            section_key=item.prd_section_key,
            section_hash=item.prd_section_hash,
            link=link,
            reconciled_version=ctx.versions[item.reconciled_version_id].number
            if item.reconciled_version_id in ctx.versions
            else None,
            reconciled_section_hash=item.reconciled_section_hash,
        ),
        track_id=item.track_id,
        note=item.note,
    )
    if view == "brief":
        return out
    feature = ctx.entities.get(item.feature_id) if item.feature_id else None
    return out.model_copy(
        update={
            "feature": entity_ref(feature) if feature else None,
            "requirements": [
                entity_ref(ctx.entities[r]) for r in item.requirement_ids or [] if r in ctx.entities
            ],
            "blockers": [blocker_dependency(e) for e in ctx.blockers.get(item.id, [])],
            "trace": [TraceLink.model_validate(t) for t in item.trace or []],
            "depends_on": list(item.depends_on or []),
            "validation_gates": list(item.validation_gates or []),
            "economics": dict(item.economics or {}),
            "priority": item.priority,
            "confidence": item.confidence,
            "engineering": [tracker.ref(r) for r in ctx.records_of(item)],
        }
    )


async def items_view(
    db: AsyncSession, document: Document, version: DocumentVersion | None, view: str
) -> RoadmapItemsOut:
    rows = await version_items(db, version)
    ctx = await ItemContext.load(db, rows)
    source = None
    if version is not None and version.source_version_id:
        sv = await db.get(DocumentVersion, version.source_version_id)
        if sv is not None:
            source = await _doc_ref(db, await db.get(Document, sv.document_id), sv)
    track_id = next((i.track_id for i in rows if i.track_id), None)
    if track_id is None:
        track_id = await db.scalar(
            select(ProductTrack.id).where(ProductTrack.roadmap_document_id == document.id)
        )
    return RoadmapItemsOut(
        roadmap=await _doc_ref(db, document, version),
        source=source,
        track_id=track_id,
        view=view,  # type: ignore[arg-type]
        items=await with_dependency_names(db, document, [item_out(i, ctx, view) for i in rows]),
    )


async def with_dependency_names(
    db: AsyncSession, document: Document, items: list[RoadmapItemOut]
) -> list[RoadmapItemOut]:
    """Each item's ``depends_titles``: the name of each dependency that is not an item of
    the same version (another version's item on this roadmap, else the reader's view of
    any roadmap's, else a Ground Truth feature by key), so a dependency never reads as its
    key (the stale-marks walk: "keys-out-of-checkpoints"). An item of a roadmap the reader
    may not see never names one (visibility.hidden_document_ids)."""
    here = {i.item_key for i in items}
    wanted = {k for i in items for k in i.depends_on if k not in here}
    if not wanted:
        return items
    names: dict[str, str] = {}
    stmt = (
        select(RoadmapItem.roadmap_document_id, RoadmapItem.item_key, RoadmapItem.title)
        .where(RoadmapItem.item_key.in_(wanted))
        .order_by(RoadmapItem.created_at)
    )
    if hidden := await visibility.hidden_document_ids(db):
        stmt = stmt.where(RoadmapItem.roadmap_document_id.not_in(hidden))
    for doc_id, key, title in await db.execute(stmt):
        # This roadmap's own first, the latest last; another roadmap's only if none.
        if doc_id == document.id or key not in names:
            names[key] = title
    # A feature by its key, or the key it had before it was given a code.
    from oracle.baseline import fixes

    for key, feature in (await fixes.features_by_keys(db, wanted - set(names))).items():
        names[key] = feature.title
    return [
        i.model_copy(update={"depends_titles": {k: names[k] for k in i.depends_on if k in names}})
        if any(k in names for k in i.depends_on)
        else i
        for i in items
    ]


# --- alignment ---------------------------------------------------------------------------


async def _dated_items(db: AsyncSession, track_id: uuid.UUID | None) -> dict[str, date]:
    """Item key -> the date of the dated, planned track milestone that lists it."""
    if track_id is None:
        return {}
    out: dict[str, date] = {}
    for m in await db.scalars(
        select(TrackMilestone).where(
            TrackMilestone.track_id == track_id,
            TrackMilestone.target_date.is_not(None),
            TrackMilestone.status == "planned",
        )
    ):
        for key in m.item_keys or []:
            if key not in out or m.target_date < out[key]:
                out[key] = m.target_date
    return out


async def alignment(
    db: AsyncSession, document: Document, version: DocumentVersion | None
) -> AlignmentReport:
    rows = await version_items(db, version)
    track_id = next((i.track_id for i in rows if i.track_id), None)
    if track_id is None:
        track_id = await db.scalar(
            select(ProductTrack.id).where(ProductTrack.roadmap_document_id == document.id)
        )
    records = await tracker.records_for_track(db, track_id)
    prd_ids = {i.prd_document_id for i in rows if i.prd_document_id}
    if prd_ids:
        # Records on no track count by their PRD (F7).
        records += list(
            await db.scalars(
                select(TrackerRecord)
                .where(
                    TrackerRecord.track_id.is_(None),
                    TrackerRecord.prd_document_id.in_(prd_ids),
                    TrackerRecord.item_key.is_not(None),
                )
                .order_by(TrackerRecord.tracker, TrackerRecord.external_ref)
            )
        )
    by_key: dict[str, list[TrackerRecord]] = {}
    for r in records:
        if r.item_key:
            by_key.setdefault(r.item_key, []).append(r)
    dated = await _dated_items(db, track_id)
    live = await items_mod.live_milestones(db, rows)
    now = await today(db)
    out_items = []
    counts = {"items": len(rows), "aligned": 0, "drift": 0, "untracked": 0, "done": 0}
    for item in rows:
        mine = by_key.get(item.item_key, [])
        when = tracker.milestone_date(item, dated, live[item.id])
        drift = tracker.drift_of(item, mine, when, now)
        if not mine:
            state = "untracked"
        elif drift:
            state = "drift"
        elif {r.state for r in mine} <= {"done"}:
            state = "done"
        else:
            state = "aligned"
        counts[state] += 1
        out_items.append(
            AlignmentItem(
                item_key=item.item_key,
                title=item.title,
                horizon=item.horizon,  # type: ignore[arg-type]
                milestone=live[item.id],
                alignment=state,  # type: ignore[arg-type]
                tracker=[tracker.ref(r) for r in mine],
                drift=drift,
            )
        )
    extra = tracker.unplanned(records, {i.item_key for i in rows})
    counts["unplanned"] = len(extra)
    return AlignmentReport(
        generated_at=datetime.now(UTC),
        roadmap=await _doc_ref(db, document, version),
        track_id=track_id,
        connector=tracker.connector(),
        counts=counts,
        items=out_items,
        unplanned=extra,
    )


# --- tracks ------------------------------------------------------------------------------


async def _number(db: AsyncSession, version_id: uuid.UUID | None) -> int | None:
    if version_id is None:
        return None
    from oracle.runs import batch

    return await batch.once(
        ("document_version_number", version_id),
        lambda: db.scalar(select(DocumentVersion.number).where(DocumentVersion.id == version_id)),
    )


def track_out_of(
    track: ProductTrack,
    prds: list[Document],
    roadmap: Document | None,
    roadmap_version: DocumentVersion | None,
    *,
    started: int | None,
    current: int | None,
    latest_approved: int | None,
) -> TrackOut:
    """A track's row from what was read for it (:func:`track_out`, oracle.plan reads it
    for many tracks at once)."""
    return TrackOut(
        id=track.id,
        title=track.title,
        status=track.status,  # type: ignore[arg-type]
        owner_id=track.owner_id,
        prd=DocumentRef(id=prds[0].id, slug=prds[0].slug, title=prds[0].title) if prds else None,
        prds=[DocumentRef(id=p.id, slug=p.slug, title=p.title) for p in prds],
        started_version=started,
        current_version=current,
        latest_approved_version=latest_approved,
        roadmap=DocumentRef(
            id=roadmap.id,
            slug=roadmap.slug,
            title=roadmap.title,
            version=roadmap_version.number if roadmap_version else None,
            approved=(roadmap_version.approved_at is not None) if roadmap_version else None,
        )
        if roadmap
        else None,
        lock_version=track.lock_version,
        created_at=track.created_at,
        monitored_at=track.monitored_at,
    )


async def track_out(db: AsyncSession, track: ProductTrack) -> TrackOut:
    prds = [d for p in track.prd_ids if (d := await db.get(Document, p)) is not None]
    roadmap = (
        await db.get(Document, track.roadmap_document_id) if track.roadmap_document_id else None
    )
    roadmap_version = await items_version(db, roadmap, approved_first=True) if roadmap else None
    # The latest approved version of the PRD the track follows now (else its first PRD).
    from oracle.roadmap.tracks import lead_prd

    latest = await db.scalar(
        select(func.max(DocumentVersion.number)).where(
            DocumentVersion.document_id == await lead_prd(db, track),
            DocumentVersion.approved_at.is_not(None),
        )
    )
    return track_out_of(
        track,
        prds,
        roadmap,
        roadmap_version,
        started=await _number(db, track.started_version_id),
        current=await _number(db, track.current_version_id),
        latest_approved=latest,
    )


async def milestones_of(db: AsyncSession, track_id: uuid.UUID) -> list[TrackMilestone]:
    rows = await db.scalars(
        select(TrackMilestone)
        .where(TrackMilestone.track_id == track_id)
        .order_by(TrackMilestone.target_date.nulls_last(), TrackMilestone.created_at)
    )
    return list(rows)


def chosen_milestone(milestones: list[TrackMilestone], now: date) -> TrackMilestone | None:
    """The next planned track milestone: the earliest dated one still ahead, else the
    undated one of the earliest horizon."""
    planned = [m for m in milestones if m.status == "planned"]
    dated = sorted(
        (m for m in planned if m.target_date and m.target_date >= now), key=lambda m: m.target_date
    )
    undated = sorted(
        (m for m in planned if m.target_date is None), key=lambda m: HORIZON_ORDER[m.horizon]
    )
    return dated[0] if dated else (undated[0] if undated else None)


def next_milestone(
    milestones: list[TrackMilestone],
    rows: list[RoadmapItem],
    ctx: ItemContext,
    bases: list[ScheduleBasis],
    now: date,
) -> NextMilestone | None:
    """The track's next milestone. ``bases``: the schedule bases read for the chosen
    milestone's ``basis_ids`` (any others are ignored)."""
    chosen = chosen_milestone(milestones, now)
    if chosen is not None:
        named = set(chosen.basis_ids or [])
        return NextMilestone(
            milestone_id=chosen.id,
            name=chosen.name,
            horizon=chosen.horizon,  # type: ignore[arg-type]
            target_date=chosen.target_date,
            dated=chosen.target_date is not None,
            bases=[
                {"id": str(b.id), "kind": b.kind, "reference": b.reference}
                for b in bases
                if b.id in named
            ],
            items=len(chosen.item_keys or []),
        )
    # No track milestones: the items' own, earliest horizon first, dated before undated.
    named_items: dict[str, list[RoadmapItem]] = {}
    for i in rows:
        name = (ctx.milestone_of(i) or {}).get("name")
        if name:
            named_items.setdefault(name, []).append(i)
    if not named_items:
        return None

    def order(entry: tuple[str, list[RoadmapItem]]) -> tuple:
        name, members = entry
        horizon = min(HORIZON_ORDER[i.horizon] for i in members)
        days = [d for i in members if (d := (ctx.milestone_of(i) or {}).get("date"))]
        return (horizon, 0 if days else 1, min(days) if days else "", name)

    name, members = sorted(named_items.items(), key=order)[0]
    days = sorted(d for i in members if (d := (ctx.milestone_of(i) or {}).get("date")))
    horizon = min(members, key=lambda i: HORIZON_ORDER[i.horizon]).horizon
    return NextMilestone(
        name=name,
        horizon=horizon,  # type: ignore[arg-type]
        target_date=date.fromisoformat(days[0]) if days else None,
        dated=bool(days),
        bases=[],
        items=len(members),
    )


async def milestone_bases(
    db: AsyncSession, milestones: list[TrackMilestone]
) -> list[ScheduleBasis]:
    """The schedule bases :func:`next_milestone` may name: those of the chosen milestone."""
    chosen = chosen_milestone(milestones, await today(db))
    if chosen is None or not chosen.basis_ids:
        return []
    return list(
        await db.scalars(select(ScheduleBasis).where(ScheduleBasis.id.in_(chosen.basis_ids)))
    )


# The headline's words for each at-risk reason (plain words, P11).
ATTENTION = (("blocked", "blocked"), ("stale", "may be out of date"), ("slipping", "slipping"))


def _headline(
    health: str, counts: dict[str, int], nxt: NextMilestone | None, prd_moved_to: int | None = None
) -> str:
    """The track's health in one plain sentence. It names only what means something: the
    items that need attention by their own rules (blocked, stale, slipping), how many and
    why; with none, a newer approved PRD version is the reason, said as that (never
    "0 of 40 items need attention")."""
    if health == "closed":
        return "Closed."
    if health == "paused":
        # qa-plan-61: what pausing stops (monitor_due and alerts.situations skip a paused
        # track; prds_with_active_track leaves its PRD out of updates' dates), and what it
        # keeps (reports.alignment lists active and paused tracks).
        return (
            "Paused: not checked hourly and raises no alerts, and updates take no dates "
            "from it. Reports still list it."
        )
    if health == "no_roadmap":
        return "No roadmap items yet: derive the roadmap from the PRD."
    when = ""
    if nxt is not None:
        day = nxt.target_date
        when = f" Next milestone: {milestone_name(nxt.name)}" + (
            f", {company_time.calendar_day(day)}." if day else "."
        )
    moved = f" The PRD has a newer approved version (v{prd_moved_to})." if prd_moved_to else ""
    n = counts["items"]
    if health == "on_track":
        return f"On track: {n} {'item' if n == 1 else 'items'}.{when}"
    word = "Off track" if health == "off_track" else "At risk"
    if not counts["at_risk"]:
        return f"{word}:{moved}{when}" if moved else f"{word}.{when}"
    k = counts["at_risk"]
    # qa4-plan-26: one item's reasons are named without counts ("slipping and may be out of
    # date"), so two reasons never read as two items; several items keep a count per reason.
    if k == 1:
        why = [label for key, label in ATTENTION if counts[key]]
        parts = [" and ".join(why)] if why else []
    else:
        parts = [f"{counts[key]} {label}" for key, label in ATTENTION if counts[key]]
    if n == 1:
        attention = "the item needs attention"
    else:
        attention = f"{k} of {n} items {'needs' if k == 1 else 'need'} attention"
    return f"{word}: {attention}" + (f" ({', '.join(parts)})." if parts else ".") + when + moved


def dated_items(milestones: list[TrackMilestone]) -> dict[str, date]:
    """:func:`_dated_items` from a track's milestones already read."""
    out: dict[str, date] = {}
    for m in milestones:
        if m.status != "planned" or m.target_date is None:
            continue
        for key in m.item_keys or []:
            if key not in out or m.target_date < out[key]:
                out[key] = m.target_date
    return out


class ItemRisk:
    """What needs attention on one item of a track's roadmap: the at-risk reasons
    (blocked, stale, slipping), its drift, whether it puts the track off track, and
    whether a dated track milestone listing it has passed."""

    def __init__(self) -> None:
        self.reasons: list[dict[str, str]] = []
        self.drift: list[DriftEntry] = []
        self.off = False
        self.passed = False
        self.done = False


def item_risk(
    item: RoadmapItem,
    ctx: ItemContext,
    milestones: list[TrackMilestone],
    dated: dict[str, date],
    now: date,
    next_keys: set[str] | frozenset[str] = frozenset(),
) -> ItemRisk:
    risk = ItemRisk()
    records = ctx.records_of(item)
    risk.done = bool(records) and {r.state for r in records} <= {"done"}
    reasons = risk.reasons
    for b in (blocker_dependency(e) for e in ctx.blockers.get(item.id, [])):
        if not b.resolved:
            reasons.append({"kind": "blocked", "detail": f"{b.title} ({b.blocker_status})"})
            if b.critical and item.horizon == "now":
                risk.off = True
    if staleness.is_stale(item):
        why = staleness.stale_why(
            ctx.readable(item, staleness.for_reader(staleness.own_reasons(item), ctx.hidden)),
            "its PRD trace changed",
            ctx.ref_names,
        )
        reasons.append({"kind": "stale", "detail": why})
    when = tracker.milestone_date(item, dated, ctx.milestone_of(item))
    risk.drift = tracker.drift_of(item, records, when, now)
    for d in risk.drift:
        if d.kind in ("date_slip", "overdue", "cancelled"):
            reasons.append({"kind": "slipping", "detail": d.detail})
            if item.item_key in next_keys:
                risk.off = True
    for m in milestones:
        if (
            m.status == "planned"
            and m.target_date
            and m.target_date < now
            and item.item_key in (m.item_keys or [])
            and not risk.done
        ):
            risk.passed = True
            day = company_time.calendar_day(m.target_date)
            detail = f"Milestone {milestone_name(m.name)}, {day}, has passed."
            if all(r["detail"] != detail for r in reasons):
                reasons.append({"kind": "slipping", "detail": detail})
    return risk


def next_milestone_keys(
    nxt: NextMilestone | None,
    milestones: list[TrackMilestone],
    rows: list[RoadmapItem],
    ctx: ItemContext,
) -> set[str]:
    """The item keys of the next milestone: a track milestone's own list, or the items an
    item-named milestone names."""
    if nxt is None:
        return set()
    if nxt.milestone_id is not None:
        return set(next((m.item_keys for m in milestones if m.id == nxt.milestone_id), None) or [])
    return {i.item_key for i in rows if (ctx.milestone_of(i) or {}).get("name") == nxt.name}


def assess(
    track: ProductTrack,
    base: TrackOut,
    rows: list[RoadmapItem],
    ctx: ItemContext,
    milestones: list[TrackMilestone],
    records: list[TrackerRecord],
    bases: list[ScheduleBasis],
    source_number: int | None,
    now: date,
) -> tuple[TrackOverview, dict[uuid.UUID, ItemRisk]]:
    """The overview of a track from what was read for it (no query), and each item's
    risk by item id. ``rows``: the items of the roadmap version it follows; ``records``:
    every tracker record of the track."""
    dated = dated_items(milestones)
    nxt = next_milestone(milestones, rows, ctx, bases, now)
    next_keys = next_milestone_keys(nxt, milestones, rows, ctx)

    counts = {k: 0 for k in ("items", "now", "next", "later", "at_risk", "blocked", "stale",
                             "slipping", "done")}  # fmt: skip
    counts["items"] = len(rows)
    at_risk: list[AtRiskItem] = []
    drift: list[DriftEntry] = []
    risks: dict[uuid.UUID, ItemRisk] = {}
    off = False
    for item in rows:
        counts[item.horizon] += 1
        risk = risks[item.id] = item_risk(item, ctx, milestones, dated, now, next_keys)
        if risk.done:
            counts["done"] += 1
        drift += risk.drift
        off = off or risk.off
        if risk.reasons:
            for kind in ("blocked", "stale", "slipping"):
                if any(r["kind"] == kind for r in risk.reasons):
                    counts[kind] += 1
            at_risk.append(
                AtRiskItem(
                    item_key=item.item_key,
                    title=item.title,
                    horizon=item.horizon,  # type: ignore[arg-type]
                    reasons=risk.reasons,
                )
            )
    counts["at_risk"] = len(at_risk)
    drift += tracker.unplanned(records, {i.item_key for i in rows})
    prd_moved = bool(
        source_number
        and base.latest_approved_version
        and base.latest_approved_version > source_number
    )
    if track.status in ("closed", "paused"):
        health = track.status
    elif not rows:
        health = "no_roadmap"
    elif off:
        health = "off_track"
    elif at_risk or prd_moved:
        health = "at_risk"
    else:
        health = "on_track"
    headline = _headline(health, counts, nxt, base.latest_approved_version if prd_moved else None)
    out = TrackOverview(
        **base.model_dump(),
        health=health,  # type: ignore[arg-type]
        headline=headline,
        counts=counts,
        next_milestone=nxt,
        at_risk=at_risk,
        drift=drift,
        engineering_known=bool(records),
        prd_moved=prd_moved,
        milestones=[MilestoneOut.model_validate(m) for m in milestones],
    )
    return out, risks


async def sharing_tracks(db: AsyncSession, roadmap_document_id: uuid.UUID) -> list[ProductTrack]:
    """Every track that follows the roadmap, in the order :func:`owner_of` breaks ties by.
    Read once per list of tracks (oracle.runs.batch); each caller gets its own list."""
    from oracle.runs import batch

    async def load() -> list[ProductTrack]:
        return list(
            await db.scalars(
                select(ProductTrack)
                .where(ProductTrack.roadmap_document_id == roadmap_document_id)
                .order_by(ProductTrack.created_at, ProductTrack.id)
            )
        )

    return list(await batch.once(("roadmap_sharing_tracks", roadmap_document_id), load))


def owner_of(item: RoadmapItem, sharing: list[ProductTrack]) -> uuid.UUID | None:
    """The track an item of a roadmap belongs to among the tracks that follow it
    (:func:`sharing_tracks`): its PRD's track, else its own track, else the first track."""
    if not sharing:
        return None
    for t in sharing:
        if item.prd_document_id in t.prd_ids:
            return t.id
    if any(t.id == item.track_id for t in sharing):
        return item.track_id
    return sharing[0].id


async def own_rows(
    db: AsyncSession,
    track: ProductTrack,
    rows: list[RoadmapItem],
    sharing: list[ProductTrack] | None = None,
) -> list[RoadmapItem]:
    """The track's own items of its roadmap's version. A roadmap several tracks follow (the
    company roadmap, many PRDs feeding it) gives each track its own items only (the
    stale-marks walk: every track group counted the whole roadmap and listed another PRD's
    items): each item is under exactly one track (:func:`owner_of`). ``sharing``: the
    roadmap's tracks when the caller already has them (:func:`monitor_owners`)."""
    if track.roadmap_document_id is None or not rows:
        return rows
    if sharing is None:
        sharing = await sharing_tracks(db, track.roadmap_document_id)
    if len(sharing) <= 1:
        return rows
    return [i for i in rows if owner_of(i, sharing) == track.id]


class TrackRead:
    """What one overview read: the overview, each item's risk by item id, and the items,
    their context, the track's milestones and tracker records it was computed from (the
    alerts sync reads the same, oracle.roadmap.alerts)."""

    def __init__(self, **kw: Any) -> None:
        self.overview: TrackOverview = kw["overview"]
        self.risks: dict[uuid.UUID, ItemRisk] = kw["risks"]
        self.rows: list[RoadmapItem] = kw["rows"]
        self.ctx: ItemContext = kw["ctx"]
        self.milestones: list[TrackMilestone] = kw["milestones"]
        self.records: list[TrackerRecord] = kw["records"]


async def read(
    db: AsyncSession, track: ProductTrack, sharing: list[ProductTrack] | None = None
) -> TrackRead:
    base = await track_out(db, track)
    roadmap = (
        await db.get(Document, track.roadmap_document_id) if track.roadmap_document_id else None
    )
    version = await items_version(db, roadmap, approved_first=True) if roadmap else None
    rows = await own_rows(db, track, await version_items(db, version), sharing)
    ctx = await ItemContext.load(db, rows)
    milestones = await milestones_of(db, track.id)
    records = await tracker.records_for_track(db, track.id)
    source_number = None
    if version is not None and version.source_version_id:
        source_number = await _number(db, version.source_version_id)
    out, risks = assess(
        track,
        base,
        rows,
        ctx,
        milestones,
        records,
        await milestone_bases(db, milestones),
        source_number,
        await today(db),
    )
    return TrackRead(
        overview=out, risks=risks, rows=rows, ctx=ctx, milestones=milestones, records=records
    )


async def overview(
    db: AsyncSession, track: ProductTrack, sharing: list[ProductTrack] | None = None
) -> TrackOverview:
    """The track's overview; the read it came from rides along for :func:`monitor`."""
    found = await read(db, track, sharing)
    found.overview._found = found
    return found.overview


async def summary(db: AsyncSession, track: ProductTrack) -> TrackSummary:
    full = await overview(db, track)
    return TrackSummary(**{k: getattr(full, k) for k in TrackSummary.model_fields})


def snapshot(o: TrackOverview) -> dict[str, Any]:
    nxt = o.next_milestone
    return {
        "health": o.health,
        "at_risk": sorted(i.item_key for i in o.at_risk),
        "next_milestone": None
        if nxt is None
        else {"name": nxt.name, "date": nxt.target_date.isoformat() if nxt.target_date else None},
        "prd_moved": o.prd_moved,
        "counts": o.counts,
    }


async def monitor(
    db: AsyncSession,
    track: ProductTrack,
    actor: Any,
    *,
    sharing: list[ProductTrack] | None = None,
) -> tuple[TrackOverview, uuid.UUID | None, list[str]]:
    """Compute the overview, store its snapshot, and record a ``product_track`` change
    when health, at-risk items or the next milestone changed, then sync the track's alerts
    (oracle.roadmap.alerts) whether or not it changed. The caller commits. ``sharing``: the
    roadmap's tracks, when the caller already has them."""
    from oracle.roadmap import alerts

    # The hourly pass (no list to share) keeps the two-argument call its tests stand in for.
    o = await (overview(db, track) if sharing is None else overview(db, track, sharing))
    found = o._found or await read(db, track, sharing)
    after = snapshot(o)
    before = dict(track.monitor or {})
    changed = [
        k for k in ("health", "at_risk", "next_milestone", "prd_moved") if before.get(k) != after[k]
    ]
    event_id = None
    if changed:
        first = next(iter(track.prd_ids), None)
        prd = await db.get(Document, first) if first else None
        event = await changes.record_change(
            db,
            "product_track",
            cause="track_monitored",
            actor=actor,
            subject_id=track.id,
            subject_ref=f"track:{prd.slug if prd else track.id}",
            document_id=first,
            data={"before": before or None, "after": after, "changed": changed},
        )
        event_id = event.id
    track.monitor = after
    track.monitored_at = datetime.now(UTC)
    await db.flush()
    await alerts.sync(db, track, found, event_id)
    o = o.model_copy(update={"monitored_at": track.monitored_at})
    return o, event_id, changed


async def monitor_owners(
    db: AsyncSession, roadmap_document_id: uuid.UUID, items: list[RoadmapItem], actor: Any
) -> list[uuid.UUID]:
    """Re-check, at once, only the active tracks that own ``items`` of the roadmap
    (:func:`owner_of`), so acting on an item updates its track's alerts and counts in the
    same request (the stale-marks walk), with no work for the roadmap's other tracks. Each
    track is locked and checked in its own savepoint: one that raises is logged, rolled
    back alone and marked ``recheck``, so the next read of its alerts checks it again
    (oracle.roadmap.alerts.recheck_skipped; the hourly pass too), and the action and the
    other tracks' checks stand. Returns the tracks that could not be checked."""
    if not items:
        return []
    sharing = await sharing_tracks(db, roadmap_document_id)
    owners = {o for o in (owner_of(i, sharing) for i in items) if o is not None}
    if not owners:
        return []
    await db.flush()  # the action itself stays outside every track's savepoint
    locked = await db.scalars(
        select(ProductTrack)
        .where(ProductTrack.id.in_(owners), ProductTrack.status == "active")
        .order_by(ProductTrack.created_at, ProductTrack.id)
        .with_for_update()
    )
    failed: list[uuid.UUID] = []
    for track in list(locked):
        track_id = track.id
        try:
            async with db.begin_nested():
                await monitor(db, track, actor, sharing=sharing)
        except Exception:  # noqa: BLE001 - logged; the action and the other tracks stand
            log.exception("track %s could not be re-checked after a staleness action", track_id)
            failed.append(track_id)
            # The savepoint's rollback expired what it touched: read the tracks again, so
            # the next track's check never loads an expired row lazily.
            sharing = await sharing_tracks(db, roadmap_document_id)
            skipped = next(t for t in sharing if t.id == track_id)
            # Re-checked on the next read of its alerts (a check clears the mark).
            skipped.monitor = {**(skipped.monitor or {}), "recheck": True}
            await db.flush()
    return failed


async def monitor_due(
    db: AsyncSession, *, limit: int = 20, failed: list[uuid.UUID] | None = None
) -> int:
    """The ticker's call: monitor active tracks not monitored within the hour. Each
    track in its own savepoint: one that raises is logged, appended to ``failed`` and
    skipped for the hour, and the others' checks stand. Returns the tracks monitored."""
    cutoff = datetime.now(UTC).timestamp() - MONITOR_EVERY_SECONDS
    rows = await db.scalars(
        select(ProductTrack)
        .where(
            ProductTrack.status == "active",
            (ProductTrack.monitored_at.is_(None))
            | (func.extract("epoch", ProductTrack.monitored_at) < cutoff),
        )
        .order_by(ProductTrack.monitored_at.nulls_first())
        .limit(limit)
    )
    done = 0
    for track in list(rows):
        track_id = track.id
        try:
            async with db.begin_nested():
                await monitor(db, track, "system")
        except Exception:  # noqa: BLE001 - logged; the company's other tracks go on
            log.exception("track %s could not be monitored", track_id)
            if failed is not None:
                failed.append(track_id)
            # Not again until the next hour.
            await db.execute(
                update(ProductTrack)
                .where(ProductTrack.id == track_id)
                .values(monitored_at=datetime.now(UTC))
            )
            continue
        done += 1
    return done
