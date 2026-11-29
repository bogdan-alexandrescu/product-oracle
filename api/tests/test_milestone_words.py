"""#1894, #1960 round 4: text the API builds with a PRD plan milestone's own number ("M1") reads
the milestone by one rule (``oracle.simple.roadmap_codes.milestone_words``): its roadmap-wide
code when it has one, else its own number only when no other milestone holds it, else its name
alone. The suggestion basis ("Placed inside M1 Prove it by the PRD's order ...") is read
through it when the roadmap and the Inbox serve it (``suggestions.placed_basis``).

Test cards (protects / fails_when / no_claim):

- test_words_use_the_roadmap_code: protects=a plan milestone the roadmap lists reads its
  roadmap code; fails_when=it keeps its own number.
- test_words_keep_a_free_own_number: protects=an own number no milestone holds is kept.
- test_words_drop_a_held_own_number: protects=a plan milestone whose own number is another
  milestone's roadmap code reads its name alone; fails_when=M1 names two milestones.
- test_basis_reads_the_rule: protects=the basis sentence carries those words, the rest kept;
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
from oracle.simple.suggestions import placed_basis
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


def test_basis_reads_the_rule():
    """The basis sentence carries those words, the rest of it kept."""
    none = lambda *_: None  # noqa: E731
    assert placed_basis(BASIS, none, {"M1"}) == (
        "Placed inside Prove it by the PRD's order (Nov 2 – Nov 27)."  # noqa: RUF001
    )
    assert placed_basis(BASIS, lambda *_: "M4", {"M1", "M4"}).startswith(
        "Placed inside M4 Prove it by"
    )
    assert placed_basis(BASIS, none, {"M2"}) == BASIS
    assert placed_basis("From the plan's span.", none, {"M1"}) == "From the plan's span."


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
