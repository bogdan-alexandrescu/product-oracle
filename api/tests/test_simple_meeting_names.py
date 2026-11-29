"""#1763: a member with no name set shows by the one name rule (oracle.members.names), never
as a raw email address, on Simple's meetings (attendees, the start sheet's members) and the
Decisions page (who decided)."""

from sqlalchemy import update

from oracle.auth.models import User
from oracle.members.names import display_name
from oracle.tenancy import tenant_session
from tests.test_simple_changes_api import clock as clock  # noqa: F401
from tests.test_simple_meetings_api import MEETINGS, PRD, get, start, uid, world


async def test_a_member_without_a_name_shows_by_name_not_email(client):
    """An attendee with no name reads "First Last" from their address, not the address."""
    w = await world()
    who = w.ctx.users["approver"]
    async with tenant_session(w.ctx.tenant_id) as s:
        await s.execute(update(User).where(User.id == who.id).values(name=None))
        await s.commit()
    shown = display_name(who.email)
    assert shown != who.email
    m = await start(client, w)
    names = {a["id"]: a["name"] for a in (await get(client, w, m["id"]))["attendees"]}
    assert names[uid(w, "approver")] == shown
    listed = (await client.get(MEETINGS, headers=w.ctx.as_("decider"))).json()["live"]
    [row] = [x for x in listed if x["id"] == m["id"]]
    assert all(a["name"] != who.email for a in row["attendees"])
    r = await client.get(f"{MEETINGS}/options", params={"prd": PRD}, headers=w.ctx.as_("owner"))
    members = {x["id"]: x["name"] for x in r.json()["members"]}
    assert members[uid(w, "approver")] == shown


async def test_each_attendee_carries_their_email_beside_the_name(client):
    """#1763 (Nov 25): a meeting's attendees and presenter carry their email beside the
    name, so the page reads "Ana Example (ana@example.com)"; a nameless one's name is
    derived for display and never stored."""
    w = await world()
    who = w.ctx.users["approver"]
    async with tenant_session(w.ctx.tenant_id) as s:
        await s.execute(update(User).where(User.id == who.id).values(name=None))
        await s.commit()
    m = await start(client, w)
    listed = (await client.get(MEETINGS, headers=w.ctx.as_("viewer"))).json()["live"]
    [row] = [x for x in listed if x["id"] == m["id"]]
    emails = {a["id"]: a["email"] for a in row["attendees"]}
    assert emails[uid(w, "approver")] == who.email
    assert (
        row["presenter"]["email"]
        == w.ctx.users[
            next(k for k, u in w.ctx.users.items() if str(u.id) == row["presenter"]["id"])
        ].email
    )
    async with tenant_session(w.ctx.tenant_id) as s:
        assert (await s.get(User, who.id)).name is None


async def test_an_upcoming_reviews_attendees_carry_their_email(client):
    """#1763 (Nov 25): Home's next meeting and the Meetings list's upcoming rows name each
    attendee with their email beside the name."""
    from tests.test_simple_meetings_walk import ritual

    w = await world()
    ritual_id, _ = await ritual(w, owner="owner")
    body = (await client.get(MEETINGS, headers=w.ctx.as_("viewer"))).json()
    row = next(x for x in body["upcoming"] if x["ritual_id"] == ritual_id)
    assert [a["email"] for a in row["attendees"]] == [w.ctx.users["owner"].email]
