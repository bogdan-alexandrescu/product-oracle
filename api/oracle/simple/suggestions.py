"""Simple S2 (#723): Oracle's date suggestions for undated roadmap items. Deterministic: no
model call (oracle.simple.dates.suggest has the rule).

- :func:`regenerate`: every undated item of the company-wide roadmap (read as Oracle)
  gets one open suggestion, replaced when the rule now gives other dates; an item no
  longer undated loses its open one; after a person dismisses one, the item is offered
  nothing for 30 days, and never the dismissed dates again.
- :func:`daily`: :func:`regenerate` once a company day, from the minute tick
  (oracle.ticker.body); the last day it ran is the internal company setting
  :data:`DAY_SETTING`.
- :func:`accept`: accept or edit (D-b) through the change engine
  (oracle.simple.changes, op ``accept_date_suggestion``): a change row, the ``before``
  check (the undated item the suggestion was made for: 409 ``outdated`` otherwise), undo,
  and the review policy (a non-decider's is a proposal); the dates go into the roadmap's
  working draft, never the published version.
- :func:`decide`: dismiss. Who may: oracle.simple.service.can_decide.
"""

import re
import uuid
from collections import defaultdict
from collections.abc import Callable
from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from oracle import audit, company_time
from oracle.docs import visibility
from oracle.roadmap.models import RoadmapItem
from oracle.simple import dates, service
from oracle.simple.models import RoadmapDateSuggestion
from oracle.tenancy import current_tenant
from oracle.tenant_settings import TenantSetting

# ``{"day": "YYYY-MM-DD"}``: the company day the suggestions were last regenerated on.
DAY_SETTING = "simple_date_suggestions"
# A dismissed suggestion's item is offered nothing new for this long (and never the same
# dates again).
DISMISSED_QUIET = timedelta(days=30)
# A failed daily run's next try.
RETRY_AFTER = timedelta(hours=1)


class SuggestionError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


async def regenerate(db: AsyncSession) -> int:
    """Regenerate the open suggestions (the caller commits); how many are open after.
    One regeneration at a time per company: two crossing refreshes never meet on the open
    suggestion's unique index (the second reads what the first committed)."""
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
        {"k": f"simple_date_suggestions:{current_tenant(db)}"},
    )
    from oracle.simple import drafts

    principal = visibility.principal_of(db)
    visibility.bind(db, None)
    try:
        # The items as their open drafts have them: dates accepted into a working draft
        # (D-b) are not offered again.
        overlays = {d.document_id: dict(d.overlay or {}) for d in await drafts.open_drafts(db)}
        read = await service.load(db, overlays)
    finally:
        visibility.bind(db, principal)
    entries = read.entries
    durations: dict[str | None, list[int]] = defaultdict(list)
    for e in entries:
        if not e.resolved.start.estimated and not e.resolved.end.estimated:
            durations[e.row.confidence].append(e.resolved.days)
    by_id = read.by_id()
    ids = [e.row.id for e in entries]
    existing: dict[uuid.UUID, list[RoadmapDateSuggestion]] = defaultdict(list)
    if ids:
        for s in await db.scalars(
            select(RoadmapDateSuggestion).where(
                RoadmapDateSuggestion.item_id.in_(ids),
                RoadmapDateSuggestion.status.in_(("open", "dismissed")),
            )
        ):
            existing[s.item_id].append(s)
    now = company_time.now()
    # plan-model: the items of a planned PRD are dated by their slices, inside their
    # milestones; an item the plan does not place stays inside the plan's span.
    from oracle.simple import plan

    await service.item_codes(db, entries)
    views = await plan.views(db, {e.prd.id for e in entries if e.prd})
    count = 0
    for e in entries:
        rows = existing.get(e.row.id, [])
        if not e.resolved.undated or e.status in ("cut", "done"):
            for r in rows:
                if r.status == "open":
                    await db.delete(r)
            continue
        view = views.get(e.prd.id) if e.prd else None
        wanted = _planned(e, view)
        if wanted is None:
            deps = [(by_id[d].row.title, by_id[d].resolved.end.date) for d in e.depends_on]
            # roadmap-dates: inside the quarter the item was added to (from today on), else
            # Later's window, never the column the suggestion itself puts it in.
            window, word = read.windows["later"], "later"
            if e.row.picked_quarter is not None:
                q0, q1 = dates.quarter_window(e.row.picked_quarter)
                window, word = (max(q0, read.today), q1), dates.quarter_word(q0)
            s = dates.suggest(window, deps, durations.get(e.row.confidence, []),
                              e.row.confidence, word)  # fmt: skip
            wanted = [(None, _inside(s, view))]
        codes = {c for c, _ in wanted}
        for r in rows:
            if r.status == "open" and r.slice_code not in codes:
                await db.delete(r)
        for code, s in wanted:
            mine = [r for r in rows if r.slice_code == code]
            current = next((r for r in mine if r.status == "open"), None)
            if any(
                r.status == "dismissed"
                and ((r.start_date, r.end_date) == (s.start, s.end) or _recent(r, now))
                for r in mine
            ):
                if current is not None:
                    await db.delete(current)
                continue
            count += 1
            if current is not None:
                if (current.start_date, current.end_date, current.basis) != (
                    s.start, s.end, s.basis,
                ):  # fmt: skip
                    current.start_date, current.end_date = s.start, s.end
                    current.basis, current.created_at = s.basis, now
                continue
            db.add(RoadmapDateSuggestion(item_id=e.row.id, start_date=s.start, end_date=s.end,
                                         basis=s.basis, status="open", created_at=now,
                                         slice_code=code))  # fmt: skip
    await db.flush()
    return count


async def daily(db: AsyncSession) -> bool:
    """Regenerate once a company day (the caller commits); whether it ran. After a failed
    run (:func:`failed`) the next try waits for ``retry_at``."""
    today = (await company_time.company_today(db)).isoformat()
    row = await db.scalar(select(TenantSetting).where(TenantSetting.key == DAY_SETTING))
    value = row.value if row is not None and isinstance(row.value, dict) else {}
    if value.get("day") == today:
        return False
    retry = value.get("retry_at")
    if retry and company_time.now() < datetime.fromisoformat(retry):
        return False
    await regenerate(db)
    if row is None:
        db.add(TenantSetting(key=DAY_SETTING, value={"day": today}))
    else:
        row.value = {"day": today}
    await db.flush()
    return True


async def failed(db: AsyncSession) -> None:
    """A daily run failed (S2-minor: never a retry every minute tick, each reloading the
    whole roadmap): the next try is an hour later; a second failure that day waits for the
    next day's run (the caller commits)."""
    today = (await company_time.company_today(db)).isoformat()
    row = await db.scalar(select(TenantSetting).where(TenantSetting.key == DAY_SETTING))
    value = dict(row.value) if row is not None and isinstance(row.value, dict) else {}
    if value.get("failed_day") == today:
        value.pop("retry_at", None)
        value["day"] = today
    else:
        value["failed_day"] = today
        value["retry_at"] = (company_time.now() + RETRY_AFTER).isoformat()
    if row is None:
        db.add(TenantSetting(key=DAY_SETTING, value=value))
    else:
        row.value = value
    await db.flush()


async def visible(
    db: AsyncSession, principal: Any
) -> list[tuple[RoadmapDateSuggestion, service.Entry, bool]]:
    """The suggestions of the items the reader may see, with their item's entry."""
    read = await service.load(db)
    out = []
    by_id = read.by_id()
    rows = await db.scalars(
        select(RoadmapDateSuggestion).order_by(RoadmapDateSuggestion.created_at.desc())
    )
    for s in rows:
        e = by_id.get(s.item_id)
        if e is not None:
            out.append((s, e, service.can_decide(principal, e, read.deciders)))
    return out


async def inbox_rows(
    db: AsyncSession, principal: Any, seen: Any, rows: list[RoadmapDateSuggestion] | None = None
) -> list[Any]:
    """inbox-meeting-proposals fix: the open suggestions I may decide, one row per item (its
    slices' span), newest first, for the Inbox. ``rows``: the open suggestions, newest
    first, when the Inbox read them already (drafts.waiting)."""
    from oracle.simple.schemas import InboxSimpleDateSuggestion

    if getattr(principal, "user_id", None) is None or getattr(principal, "is_run", False):
        return []
    if rows is None:
        rows = list(
            await db.scalars(
                select(RoadmapDateSuggestion)
                .where(RoadmapDateSuggestion.status == "open")
                .order_by(RoadmapDateSuggestion.created_at.desc())
            )
        )
    if not rows:
        return []
    from oracle.simple import drafts

    # qa-nov17: the working draft the person sees, as Needs a decision's count reads it.
    read = await service.load(db, await drafts.overlays_for(db, principal))
    by_id = read.by_id()
    per_item: dict[uuid.UUID, list[RoadmapDateSuggestion]] = defaultdict(list)
    for s in rows:
        per_item[s.item_id].append(s)
    # #1960: a plan basis reads its milestone by the one rule, with the roadmap read's codes.
    coded = None
    if any(_PLACED.match(s.basis or "") for s in rows):
        coded = await service.build(db, principal)
    out = []
    for item_id, ss in per_item.items():
        e = by_id.get(item_id)
        # qa-nov17: one the read no longer offers (dates set here, a new dependency) is not asked.
        if e is None or e.suggestion is None or not service.can_decide(principal, e, read.deciders):
            continue
        first = ss[0]
        out.append(
            InboxSimpleDateSuggestion(
                id=first.id,
                item_id=item_id,
                item_title=e.row.title,
                document_id=e.roadmap.id,
                start_date=min(s.start_date for s in ss),
                end_date=max(s.end_date for s in ss),
                basis=_basis_of(first.basis, coded, e.prd.id if e.prd else None),
                at=first.created_at,
                state="new" if seen is None or first.created_at > seen else "open",
            )
        )
    return out


async def accept(
    db: AsyncSession, principal: Any, suggestion_id: uuid.UUID, start: Any = None, end: Any = None
) -> Any:
    """Accept (or, with dates, edit) one suggestion as a change (commits)."""
    from oracle.simple import changes
    from oracle.simple.schemas import SimpleChangeIn

    s = await db.get(RoadmapDateSuggestion, suggestion_id)
    if s is None:
        raise SuggestionError(404, "No such date suggestion")
    after = (
        {"start_date": _iso(start), "end_date": _iso(end)}
        if start is not None or end is not None
        else {}
    )
    body = SimpleChangeIn(
        op="accept_date_suggestion",
        target={"item_id": str(s.item_id), "suggestion_id": str(s.id)},
        before={"start_date": None, "end_date": None},
        after=after,
    )
    return await changes.create(db, principal, body)


async def decide(
    db: AsyncSession, principal: Any, suggestion_id: uuid.UUID, action: str
) -> tuple[RoadmapDateSuggestion, RoadmapItem, bool]:
    """Dismiss one suggestion (commits); accept and edit are :func:`accept`'s."""
    read = await service.load(db)
    s = await db.get(RoadmapDateSuggestion, suggestion_id, with_for_update=True)
    entry = read.by_id().get(s.item_id) if s is not None else None
    if s is None or entry is None:
        raise SuggestionError(404, "No such date suggestion")
    if not service.can_decide(principal, entry, read.deciders):
        raise SuggestionError(
            403,
            "Only an owner or the roadmap's decider (with no decider, its owner) decides "
            "date suggestions",
        )
    if s.status != "open":
        raise SuggestionError(409, f"This suggestion is {s.status} already")
    if action != "dismiss":
        raise SuggestionError(422, "Accept and edit go through the change engine")
    item = entry.row
    by = getattr(principal, "user_id", None) or getattr(principal, "id", None)
    now = company_time.now()
    s.status, s.decided_by, s.decided_at = "dismissed", by, now
    if s.slice_code is not None:
        # The tray shows one row per item (BGD, 2026-10-28): dismissing it dismisses every
        # open slice of the item, so the next slice's dates never take the row's place.
        for other in await db.scalars(
            select(RoadmapDateSuggestion).where(
                RoadmapDateSuggestion.item_id == s.item_id,
                RoadmapDateSuggestion.status == "open",
                RoadmapDateSuggestion.slice_code.is_not(None),
                RoadmapDateSuggestion.id != s.id,
            )
        ):
            other.status, other.decided_by, other.decided_at = "dismissed", by, now
    await audit.record(
        db, principal, "roadmap_date_suggestion.dismiss", "roadmap_date_suggestion", s.id,
        data={"item_id": str(item.id), "start_date": _iso(s.start_date),
              "end_date": _iso(s.end_date)},
    )  # fmt: skip
    await db.commit()
    await db.refresh(s)
    return s, item, True


async def reopen(
    db: AsyncSession, principal: Any, suggestion_id: uuid.UUID
) -> tuple[RoadmapDateSuggestion, RoadmapItem, bool]:
    """Undo a dismissal (commits): the suggestion is open again, with every slice of the
    item the same dismissal closed (same person, same moment)."""
    read = await service.load(db)
    s = await db.get(RoadmapDateSuggestion, suggestion_id, with_for_update=True)
    entry = read.by_id().get(s.item_id) if s is not None else None
    if s is None or entry is None:
        raise SuggestionError(404, "No such date suggestion")
    if not service.can_decide(principal, entry, read.deciders):
        raise SuggestionError(
            403,
            "Only an owner or the roadmap's decider (with no decider, its owner) decides "
            "date suggestions",
        )
    if s.status != "dismissed":
        raise SuggestionError(409, f"This suggestion is {s.status}, not dismissed")
    rows = [s]
    if s.slice_code is not None:
        rows += list(
            await db.scalars(
                select(RoadmapDateSuggestion).where(
                    RoadmapDateSuggestion.item_id == s.item_id,
                    RoadmapDateSuggestion.status == "dismissed",
                    RoadmapDateSuggestion.slice_code.is_not(None),
                    RoadmapDateSuggestion.decided_by == s.decided_by,
                    RoadmapDateSuggestion.decided_at == s.decided_at,
                    RoadmapDateSuggestion.id != s.id,
                )
            )
        )
    keys = {(x.slice_code or "") for x in rows}
    taken = await db.scalars(
        select(RoadmapDateSuggestion).where(
            RoadmapDateSuggestion.item_id == s.item_id, RoadmapDateSuggestion.status == "open"
        )
    )
    if any((x.slice_code or "") in keys for x in taken):
        raise SuggestionError(409, "The item has an open date suggestion again")
    for x in rows:
        x.status, x.decided_by, x.decided_at = "open", None, None
    await audit.record(
        db, principal, "roadmap_date_suggestion.reopen", "roadmap_date_suggestion", s.id,
        data={"item_id": str(entry.row.id), "start_date": _iso(s.start_date),
              "end_date": _iso(s.end_date)},
    )  # fmt: skip
    await db.commit()
    await db.refresh(s)
    return s, entry.row, True


def _planned(e: service.Entry, view: Any) -> list[tuple[str, dates.Suggestion]] | None:
    """One suggestion per dated slice of the item's feature in its PRD's plan; None when
    the plan does not place the item."""
    if view is None:
        return None
    out = []
    for sl in view.slices_of(e.code):
        if sl.start_date is None or sl.end_date is None:
            continue
        basis = (
            f"Placed inside {sl.milestone} {sl.milestone_name} by the PRD's order "
            f"({plan_label(sl.milestone_start, sl.milestone_end)})."
        )
        out.append((sl.code, dates.Suggestion(sl.start_date, sl.end_date, basis)))
    return out or None


_PLACED = re.compile(r"^Placed inside (M\d{1,2}) (.*?) by the PRD's order")


def placed_basis(
    basis: str | None, code_of: Callable[..., str | None], held: set[str]
) -> str | None:
    """#1960: a plan basis ("Placed inside M1 Prove it by the PRD's order ...") read with its
    milestone's words by the one rule (roadmap_codes.milestone_words); ``code_of``: the
    milestone's roadmap code from its own number and name (one_pager_text.roadmap_codes_of),
    ``held``: every roadmap code of the read. Any other basis is kept."""
    from oracle.simple import roadmap_codes

    m = _PLACED.match(basis or "")
    if m is None:
        return basis
    words = roadmap_codes.milestone_words(m[1], m[2], code_of(f"{m[1]} · {m[2]}"), held)
    return f"Placed inside {words} by the PRD's order{basis[m.end() :]}"  # type: ignore[index]


def _basis_of(basis: str | None, read: Any, prd_id: Any) -> str | None:
    one = SimpleNamespace(basis=basis)
    if read is not None:
        roadmap_bases(read, [(one, prd_id)])
    return one.basis


def roadmap_bases(read: Any, suggestions: list[tuple[Any, Any]]) -> None:
    """#1960: each (suggestion, its PRD id) basis read by placed_basis with the roadmap read's
    codes (``read``: service.build)."""
    from oracle.simple.one_pager_text import roadmap_codes_of

    todo = [(s, p) for s, p in suggestions if s is not None and p and _PLACED.match(s.basis or "")]
    if not todo:
        return
    held = {m.roadmap_code for m in [*read.goal_milestones, *read.milestones] if m.roadmap_code}
    code_of: dict[Any, Callable[..., str | None]] = {}
    for s, prd_id in todo:
        if prd_id not in code_of:
            code_of[prd_id] = roadmap_codes_of(read, prd_id)
        s.basis = placed_basis(s.basis, code_of[prd_id], held)


def plan_label(start: Any, end: Any) -> str:
    from oracle.simple import plan

    return plan.span_label(start, end) if start and end else "no dates"


def _inside(s: dates.Suggestion, view: Any) -> dates.Suggestion:
    """A suggestion held inside the plan's span, when the PRD has a dated plan."""
    if view is None or view.span is None:
        return s
    lo, hi = view.span.start, view.span.end
    start = min(max(s.start, lo), hi)
    end = min(max(s.end, start), hi)
    if (start, end) == (s.start, s.end):
        return s
    return dates.Suggestion(start, end, f"{s.basis} Held inside the plan ({view.span.label}).")


def _recent(s: RoadmapDateSuggestion, now: datetime) -> bool:
    return s.decided_at is not None and now - s.decided_at < DISMISSED_QUIET


def _iso(d: Any) -> str | None:
    return d.isoformat() if d is not None else None
