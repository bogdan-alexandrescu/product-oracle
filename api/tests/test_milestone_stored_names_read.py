"""#1960 round 10: the seventh stored-name field, a roadmap item's milestone.name as the roadmap
read writes it for a goal milestone picked in the feature panel. The read joins the
milestone's roadmap code to its stored name; a stored name with a number of its own ("M1 Prove
it", roadmap code M3) reads through ``roadmap_codes`` so the item reads one number ("M3 Prove
it"), and a stored name that is only a code ("M1", roadmap code M4) reads the code alone.
Against Postgres; invented example data only. The DB-free census and unit cases are in
tests/test_milestone_stored_names.py.

Test cards (protects / fails_when / no_claim):

- test_an_items_goal_milestone_reads_one_number: protects=item.milestone.name in the roadmap
  read for a goal milestone stored "M1 Prove it" (roadmap code M3) and one stored "M1"
  (roadmap code M4); fails_when=it reads "M3 M1 Prove it" or "M4 M1"; no_claim=a track
  milestone's or a typed milestone's name (the stored value a picker takes back).
"""

import uuid
from datetime import date

from oracle.roadmap.models import TrackMilestone
from oracle.tenancy import tenant_session
from tests.test_simple_changes_api import World, clock, make_people  # noqa: F401
from tests.test_simple_item_milestone_api import _item, _post, _read


async def test_an_items_goal_milestone_reads_one_number(client):
    """A goal milestone stored 'M1 Prove it' of roadmap code M3 reads 'M3 Prove it' on the item."""
    ctx = await make_people()
    w = await World(ctx).build(decider=True, ops=["im"])
    a = w.ids["im-a"]
    rid = uuid.UUID(w.roadmap_id)
    async with tenant_session(ctx.tenant_id) as s:
        s.add_all(
            [
                TrackMilestone(track_id=None, roadmap_id=rid, code="M1", name="Beta",
                               target_date=date(2026, 11, 20)),
                TrackMilestone(track_id=None, roadmap_id=rid, code="M2", name="Pilot",
                               target_date=date(2026, 11, 27)),
                TrackMilestone(track_id=None, roadmap_id=rid, code="M3", name="M1 Prove it",
                               target_date=date(2026, 12, 18)),
                TrackMilestone(track_id=None, roadmap_id=rid, code="M4", name="M1",
                               target_date=date(2026, 12, 30)),
            ]
        )  # fmt: skip
        await s.commit()
    body = await _read(client, ctx, "decider")
    ms = {m["name"]: m for m in body["goal_milestones"] if m["roadmap_id"] == w.roadmap_id}
    prove, bare = ms["M1 Prove it"], ms["M1"]
    assert (prove["roadmap_code"], bare["roadmap_code"]) == ("M3", "M4"), body["goal_milestones"]

    r = await _post(client, ctx, "decider", a, None, {"id": prove["id"]})
    assert r.status_code == 201, r.text
    it = _item(await _read(client, ctx, "decider"), a)
    assert (it["milestone"]["id"], it["milestone"]["name"]) == (prove["id"], "M3 Prove it")

    shown = {k: it["milestone"][k] for k in ("id", "name", "date")}
    r = await _post(client, ctx, "decider", a, shown, {"id": bare["id"]})
    assert r.status_code == 201, r.text
    it = _item(await _read(client, ctx, "decider"), a)
    assert (it["milestone"]["id"], it["milestone"]["name"]) == (bare["id"], "M4")
