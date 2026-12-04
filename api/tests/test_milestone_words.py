"""#1894, #1960 round 4: text the API builds with a PRD plan milestone's own number ("M1") reads
the milestone by one rule (``oracle.simple.roadmap_codes.milestone_words``): its roadmap-wide
code when it has one, else its own number only when no other milestone holds it, else its name
alone. The suggestion basis ("Placed inside M1 Prove it by the PRD's order ...") is written
through it where it is generated (``suggestions.regenerate``), with its own roadmap's codes.

Test cards (protects / fails_when / no_claim):

- test_words_use_the_roadmap_code: protects=a plan milestone the roadmap lists reads its
  roadmap code; fails_when=it keeps its own number.
- test_words_keep_a_free_own_number: protects=an own number no milestone holds is kept.
- test_words_drop_a_held_own_number: protects=a plan milestone whose own number is another
  milestone's roadmap code reads its name alone; fails_when=M1 names two milestones.
- test_basis_is_written_with_its_own_roadmaps_codes: protects=the generator writes the basis
  with the item's own roadmap's codes, and every route serves the stored sentence (round 5);
  no_claim=the web (the mock spec ms-one-number.spec.ts covers it).
- test_roadmap_and_inbox_read_the_basis_by_the_rule: protects=with the roadmap's "Beta" (Oct 30)
  holding M1, the PRD's "M1 Prove it" reads its roadmap code M2 in the Roadmap read's
  suggestion and the Inbox row; fails_when=either says "Placed inside M1 Prove it".
"""

import uuid
from datetime import date

from oracle.roadmap.models import TrackMilestone
from oracle.simple import suggestions
from oracle.simple.roadmap_codes import milestone_words
from oracle.tenancy import tenant_session
from tests.baseline_helpers import make_ctx
from tests.test_simple_plan_api import clock, seed  # noqa: F401  (clock: the plan's fixed day)

BASIS = "Placed inside M1 Prove it by the PRD's order (Nov 2 – Nov 27)."  # noqa: RUF001


def test_words_use_the_roadmap_code():
    """A plan milestone the roadmap lists reads its roadmap code."""
    assert milestone_words("M1", "Prove it", "M3", {"M1", "M3"}) == "M3 Prove it"


def test_words_keep_a_free_own_number():
    """An own number no milestone holds is kept."""
    assert milestone_words("M7", "Prove it", None, {"M1", "M2"}) == "M7 Prove it"


def test_words_drop_a_held_own_number():
    """An own number another milestone holds is dropped: the name alone."""
    assert milestone_words("M1", "Prove it", None, {"M1", "M2"}) == "Prove it"
    assert milestone_words("m1", "M1 · Prove it", None, {"M1"}) == "Prove it"


async def test_roadmap_and_inbox_read_the_basis_by_the_rule(client):
    """The Roadmap read and the Inbox read a plan basis with the milestone's roadmap code."""
    ctx = await make_ctx()
    ids = await seed(ctx, items=("f-03",))
    async with tenant_session(ctx.tenant_id) as s:
        s.add(TrackMilestone(track_id=ids["track"], name="Beta", target_date=date(2026, 10, 30),
                             basis_ids=[uuid.uuid4()], item_keys=[]))  # fmt: skip
        await s.flush()
        await suggestions.regenerate(s)
        await s.commit()
    body = (await client.get("/v1/simple/roadmap", headers=ctx.as_("owner"))).json()
    assert {m["name"]: m["roadmap_code"] for m in body["milestones"]}["Beta"] == "M1"
    (item,) = body["items"]
    assert item["suggestion"]["basis"].startswith("Placed inside M2 Prove it by the PRD's order")
    inbox = (await client.get("/v1/inbox", headers=ctx.as_("owner"))).json()
    (row,) = inbox["simple_date_suggestions"]
    assert row["basis"].startswith("Placed inside M2 Prove it by the PRD's order")


async def test_basis_is_written_with_its_own_roadmaps_codes(client):
    """#1960 round 5: the generator writes the basis with the codes of the item's own roadmap,
    so the stored row, GET /v1/simple/roadmap/date-suggestions and the Inbox all read it; on the
    roadmap where "Beta" (Oct 30) holds M1 the PRD's "M1 Prove it" reads M2, and each item's basis
    carries the code its own roadmap's read gives its PRD's milestone (codes run across every
    roadmap, so the other PRD's "M1 Prove it" reads M3). fails_when: a stored basis says
    "M1 Prove it", or a route serves anything but the stored sentence."""
    from sqlalchemy import select

    from oracle.docs.models import Document
    from oracle.roadmap.models import ProductTrack, RoadmapItem
    from oracle.simple.models import RoadmapDateSuggestion
    from tests.test_simple_plan_api import FIXTURE, version

    ctx = await make_ctx()
    ids = await seed(ctx, items=("f-03",))
    async with tenant_session(ctx.tenant_id) as s:
        prd = Document(slug="guided-setup-two", title="Guided setup two", kind="prd",
                       status="approved", visibility="company")  # fmt: skip
        rm = Document(slug="setup-roadmap-two", title="Setup roadmap two", kind="roadmap",
                      status="approved", visibility="company")  # fmt: skip
        s.add_all([prd, rm])
        await s.flush()
        pv = await version(s, prd, 1, FIXTURE)
        rv = await version(s, rm, 1, "# Setup roadmap two\n")
        track = ProductTrack(prd_document_id=prd.id, started_version_id=pv.id,
                             current_version_id=pv.id, roadmap_document_id=rm.id,
                             title="Guided setup two")  # fmt: skip
        s.add(track)
        await s.flush()
        s.add(RoadmapItem(roadmap_document_id=rm.id, roadmap_version_id=rv.id, item_key="f-03",
                          prd_document_id=prd.id, prd_version_id=pv.id, prd_section_key="f-03",
                          title="F-03 TWO", horizon="now", position=0,
                          track_id=track.id))  # fmt: skip
        s.add(TrackMilestone(track_id=track.id, name="M1 Prove it", item_keys=["f-03"]))
        s.add(TrackMilestone(track_id=ids["track"], name="Beta", target_date=date(2026, 10, 30),
                             basis_ids=[uuid.uuid4()], item_keys=[]))  # fmt: skip
        await s.flush()
        two = prd.id
        await suggestions.regenerate(s)
        await s.commit()
        stored: dict[str, set[str]] = {}
        titles = {i.id: i.title for i in await s.scalars(select(RoadmapItem))}
        for r in await s.scalars(select(RoadmapDateSuggestion)):
            stored.setdefault(titles[r.item_id], set()).add(r.basis)
    want = {}
    for title, rm_slug, prd_id in (("F-03", "setup-roadmap", ids["prd"]),
                                   ("F-03 TWO", "setup-roadmap-two", two)):  # fmt: skip
        read = (
            await client.get(f"/v1/simple/roadmap?roadmap={rm_slug}", headers=ctx.as_("owner"))
        ).json()
        (code,) = [m["roadmap_code"] for m in read["goal_milestones"]
                   if m["name"] == "Prove it" and m["prd"]["id"] == str(prd_id)]  # fmt: skip
        want[title] = f"Placed inside {code} Prove it by"
    # Beta (Oct 30) holds M1, so neither PRD's own "M1 Prove it" may say M1. The two
    # Prove its share dates and rank, so which one is M2 is the id's chance: only
    # that they differ is fixed.
    assert all(" M1 " not in w for w in want.values())
    assert want["F-03"] != want["F-03 TWO"]
    proves = {t: {b[:28] for b in bs if "Prove it" in b} for t, bs in stored.items()}
    assert proves == {t: {w} for t, w in want.items()}
    listed = (
        await client.get("/v1/simple/roadmap/date-suggestions", headers=ctx.as_("owner"))
    ).json()
    assert {x["basis"] for x in listed} == set().union(*stored.values())
    inbox = (await client.get("/v1/inbox", headers=ctx.as_("owner"))).json()
    rows = inbox["simple_date_suggestions"]
    assert {r["item_title"] for r in rows} == set(want)
    assert all(r["basis"] in stored[r["item_title"]] for r in rows)
