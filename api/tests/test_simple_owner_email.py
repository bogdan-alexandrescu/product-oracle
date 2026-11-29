"""#1763 (Nov 25): a Simple roadmap item's owner carries their email beside the name, so the
feature panel and the board read "Ana Example (ana@example.com)", the track's owner and an
item's own owner alike. Against Postgres.

Test card: protects=``owner.email`` on GET /v1/simple/roadmap items; fails_when=the owner is
sent with a name only; no_claim=how the page shows it (web/e2e/person-label.spec.ts)."""

from tests.test_simple_changes_api import CHANGES as CHANGES  # noqa: F401
from tests.test_simple_changes_api import World, clock, make_people  # noqa: F401
from tests.test_simple_feature_panel_api import item_of, post


async def test_an_items_owner_carries_their_email(client):
    """The track owner and an item's own owner come with their email."""
    ctx = await make_people()
    w = await World(ctx).build(decider=True, track_owner="owner", ops=["fp"])
    a = w.ids["fp-a"]
    it = await item_of(client, ctx, "viewer", a)
    owner = ctx.users["owner"]
    assert (it["owner"]["id"], it["owner"]["email"]) == (str(owner.id), owner.email)
    approver = ctx.users["approver"]
    r = await post(client, ctx, "decider", "set_owner", {"item_id": a}, {"owner_id": None},
                   {"owner_id": str(approver.id)})  # fmt: skip
    assert r.status_code == 201, r.text
    it = await item_of(client, ctx, "viewer", a)
    assert (it["owner"]["id"], it["owner"]["email"]) == (str(approver.id), approver.email)
