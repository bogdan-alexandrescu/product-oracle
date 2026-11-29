"""#1763 (Nov 25): a Simple roadmap item's owner carries their email beside the name, so the
feature panel and the board read "Ana Example (ana@example.com)", the track's owner and an
item's own owner alike. Against Postgres.

Test card: protects=``owner.email`` on GET /v1/simple/roadmap items; fails_when=the owner is
sent with a name only; no_claim=how the page shows it (web/e2e/person-label.spec.ts)."""

from oracle.members.names import display_name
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


async def test_an_items_deciders_carry_their_emails(client):
    """The feature panel's deciders come with their emails, one per name, in order (#1763)."""
    ctx = await make_people()
    w = await World(ctx).build(decider=True, track_owner="owner", ops=["fp"])
    it = await item_of(client, ctx, "viewer", w.ids["fp-a"])
    decider = ctx.users["decider"]
    assert it["deciders"] == [display_name(decider.email, decider.name)], it["deciders"]
    assert it["decider_emails"] == [decider.email], it


async def test_a_changes_author_carries_their_email(client):
    """A change's history entry names its author with their email (#1763): the listing and a
    change's own answer alike."""
    ctx = await make_people()
    w = await World(ctx).build(decider=True, track_owner="owner", ops=["fp"])
    approver = ctx.users["approver"]
    r = await post(client, ctx, "decider", "set_owner", {"item_id": w.ids["fp-a"]},
                   {"owner_id": None}, {"owner_id": str(approver.id)})  # fmt: skip
    assert r.status_code == 201, r.text
    assert r.json()["change"]["by_email"] == ctx.users["decider"].email, r.json()
    r = await client.get(CHANGES, headers=ctx.as_("owner"))
    assert r.status_code == 200, r.text
    mine = [c for c in r.json() if c["by"] == str(ctx.users["decider"].id)]
    assert mine and all(c["by_email"] == ctx.users["decider"].email for c in mine), mine
