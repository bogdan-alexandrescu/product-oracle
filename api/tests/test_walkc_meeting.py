"""walkc-meeting: a live Simple review meeting, as an end-to-end walk ran it. Against
Postgres, with S8's real meetings module. People of tests.test_simple_meetings_api.world,
plus ``owner2`` (a second company owner who is not in the meeting); the roadmap names no
decider, so outside a meeting a proposal goes to every company owner.

Test cards (protects / fails_when / no_claim):

- test_a_meeting_proposal_goes_to_the_meetings_deciders: protects=an attendee's Propose
  in a meeting goes to the meeting's deciders (the owner in it), never to an owner who is
  not in it, and the card names who it asks before and after Propose; fails_when=the
  proposal is routed to every company owner; no_claim=proposals outside a meeting.
- test_nobody_in_the_meeting_decides: protects=when nobody in the meeting may decide, the
  open card says so (asks_outside) and names who Propose would ask; fails_when=the card
  is silent; no_claim=the web's words (web spec).
"""

from sqlalchemy import delete

from oracle.auth.models import User
from oracle.review.models import DocumentReviewPolicy
from oracle.tenancy import tenant_session
from tests.test_simple_changes_api import clock as clock  # noqa: F401
from tests.test_simple_chat_actions import CARDS, apply, say
from tests.test_simple_meetings_api import MEETINGS, start, uid, world


async def _no_roadmap_decider(w) -> None:
    async with tenant_session(w.ctx.tenant_id) as s:
        await s.execute(
            delete(DocumentReviewPolicy).where(DocumentReviewPolicy.document_id == w.roadmap_id)
        )
        user = User(email="owner2@example.com", name="Olive Second", password_hash="x",
                    role="owner")  # fmt: skip
        s.add(user)
        await s.commit()
        w.ctx.users["owner2"] = user


async def test_a_meeting_proposal_goes_to_the_meetings_deciders(client):
    """A meeting proposal with a decider present asks only that decider."""
    w = await world()
    await _no_roadmap_decider(w)
    mid = (await start(client, w, "owner", attendee_ids=[uid(w, "commenter")]))["id"]
    [card] = (await say(client, w, "commenter", "rename Cut A to Cut Z", mid))["cards"]
    assert card["may"] == "propose"
    owner = w.ctx.users["owner"]
    assert card["asks_outside"] is False
    assert card["asks"] == ["Owner"]
    r = await apply(client, w, "commenter", card["id"])
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["card"]["status"] == "proposed"
    assert out["result"]["change"]["routed_to"] == [str(owner.id)]
    assert out["card"]["asks"] == ["Owner"]


async def test_nobody_in_the_meeting_decides(client):
    """With no decider in the meeting, a proposal must ask outside it."""
    w = await world()
    await _no_roadmap_decider(w)
    mid = (await start(client, w, attendee_ids=[uid(w, "commenter")]))["id"]
    [card] = (await say(client, w, "commenter", "rename Cut A to Cut Z", mid))["cards"]
    assert card["may"] == "propose"
    assert card["asks_outside"] is True
    names = {"Owner", "Olive Second"}
    assert set(card["asks"]) == names


async def test_approve_says_each_problem_in_plain_words(client, monkeypatch):
    """walkc-meeting: protects=a meeting's Approve the importer refuses answers 422 with
    each problem once, in plain words with what to do (a count when repeated), never the
    raw "draft rejected: N problem(s)"; fails_when=the body is that raw line;
    no_claim=the importer's own checks."""
    from oracle.docs.parser import DraftError
    from oracle.docs.schemas import ImportProblem
    from oracle.simple import drafts

    said = "the date Nov 20 (in What we will build) is not backed by a confirmed schedule"
    problems = [ImportProblem(code="unverified_date", message=said)] * 2 + [
        ImportProblem(code="invalid_citation", message="a source is cited twice; drop one")
    ]

    async def refuse(*_a, **_k):
        raise DraftError(problems)

    monkeypatch.setattr(drafts, "approve_in_meeting", refuse)
    w = await world()
    mid = (await start(client, w))["id"]
    r = await client.post(f"/v1/simple/meetings/{mid}/approve", headers=w.ctx.as_("decider"))
    assert r.status_code == 422, r.text
    assert "draft rejected" not in r.text
    detail = r.json()["detail"]
    assert detail["code"] == "draft_problems"
    assert detail["message"] == "Not approved: the draft has 3 problems to fix first."
    assert detail["problems"] == [
        {"what": said[0].upper() + said[1:] + ".", "where": None, "times": 2},
        {"what": "A source is cited twice; drop one.", "where": None, "times": 1},
    ]


async def test_a_stalled_minutes_job_fails_with_draft_again(client):
    """walkc-meeting: protects=a minutes job still queued past MINUTES_STUCK reads
    "failed" with Draft again (never "drafting" on), and Draft again cancels it and
    queues a new one; fails_when=it stays "slow" with no way out; no_claim=the job's
    own answer."""
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import select

    from oracle.jobs.models import LlmJob
    from tests.test_simple_meetings_api import get
    from tests.test_simple_meetings_walk import ended, set_job

    w = await world()
    m = await ended(client, w)
    await set_job(w, updated_at=datetime.now(UTC) - timedelta(minutes=13))
    out = await get(client, w, m["id"])
    assert out["minutes_job"] == "failed" and out["can"]["redraft"]
    r = await client.post(f"/v1/simple/meetings/{m['id']}/minutes/redraft",
                          headers=w.ctx.as_("decider"))  # fmt: skip
    assert r.status_code == 200, r.text
    assert r.json()["minutes_job"] == "drafting"
    async with tenant_session(w.ctx.tenant_id) as s:
        jobs = list(await s.scalars(select(LlmJob).where(LlmJob.kind == "meeting_minutes")
                                    .order_by(LlmJob.created_at)))  # fmt: skip
        assert [j.status for j in jobs] == ["cancelled", "queued"]


async def test_minutes_do_not_wait_for_the_prds_other_jobs(client):
    """walkc-meeting: protects=the worker claims a queued minutes job while another job on
    the same PRD runs and an older one waits; fails_when=the minutes wait behind the PRD's
    jobs (the walk's 13-15 minutes of "drafting"); no_claim=other kinds' order."""
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import select

    from oracle.jobs import worker
    from oracle.jobs.models import LlmJob
    from tests.test_simple_meetings_walk import ended

    w = await world()
    await ended(client, w)
    async with tenant_session(w.ctx.tenant_id) as s:
        minutes = await s.scalar(select(LlmJob).where(LlmJob.kind == "meeting_minutes"))
        old = datetime.now(UTC) - timedelta(minutes=5)
        for status in ("running", "queued"):
            s.add(LlmJob(kind="one_pager", document_id=minutes.document_id, status=status,
                         input={}, created_at=old, updated_at=old,
                         started_at=old if status == "running" else None))  # fmt: skip
        await s.commit()
        minutes_id = minutes.id
    assert await worker.claim_next(w.ctx.tenant_id) == minutes_id


async def test_a_task_on_an_item_whose_name_holds_for(client):
    """walkc-meeting: protects=a task line on an item named "Exports for teams" finds that
    item (the longest name the roadmap knows), with and without "for <person>";
    fails_when=the line splits at the name's own " for " (item "Exports", owner "teams
    for Theo"); no_claim=other phrases."""
    from sqlalchemy import update

    from oracle.roadmap.models import RoadmapItem
    from tests.test_simple_chat_api import World, make_people
    from tests.test_simple_chat_api import say as ask

    ctx = await make_people()
    w = await World(ctx).build()
    async with tenant_session(ctx.tenant_id) as s:
        await s.execute(update(RoadmapItem).where(RoadmapItem.id == w.ids["Partner API"])
                        .values(title="Exports for teams"))  # fmt: skip
        await s.commit()
    for line, owner in (
        ("add a task 'Draft the email' to Exports for teams for commenter by March 5",
         str(ctx.users["commenter"].id)),
        ("add a task 'Write the FAQ' to Exports for teams", None),
    ):  # fmt: skip
        m = await ask(client, ctx, "owner", line)
        assert m["kind"] == "cards", (line, m["body"])
        [card] = m["cards"]
        assert card["op"] == "add_item_task"
        assert card["target"]["item_id"] == w.ids["Partner API"], line
        assert card["after"]["owner_id"] == owner, line


async def test_a_card_reads_the_meetings_working_state(client):
    """walkc-meeting: protects=an open card in a meeting checks its links on the meeting's
    working state, so once a fix applied in the meeting clears a broken link, a card on
    that item offers no fixes for it; fails_when=the card still offers the fixes of the
    link the meeting already mended; no_claim=cards outside a meeting."""
    w = await world()
    mid = (await start(client, w, "owner", attendee_ids=[uid(w, "commenter")]))["id"]
    # Cut B starts before Cut A ends: a broken link both cards see.
    [later] = (await say(client, w, "commenter", "rename Cut B to Cut Y", mid))["cards"]
    assert later["fixes"], later
    [card] = (await say(client, w, "owner", "rename Cut A to Cut Q", mid))["cards"]
    assert card["fixes"], card
    r = await client.post(f"{CARDS}/{card['id']}/apply", json={"fix": 0},
                          headers=w.ctx.as_("owner"))  # fmt: skip
    assert r.status_code == 200, r.text
    r = await client.get(f"{MEETINGS}/{mid}/chat", headers=w.ctx.as_("commenter"))
    assert r.status_code == 200, r.text
    cards = {c["id"]: c for m in r.json()["messages"] for c in m.get("cards") or []}
    assert cards[later["id"]]["status"] == "open"
    assert cards[later["id"]]["fixes"] == []


def test_approve_problems_name_the_section_and_drop_raw_tokens():
    """walkc-meeting review: protects=a refused Approve's problem says where it is by the
    section's name (from the problem's section_key) and never shows the importer's raw
    tokens ("[c:key]", "{#sources}", "section id 'key'"); fails_when="where" is null or a
    raw token reaches people; no_claim=the importer's own checks."""
    from oracle.docs.schemas import ImportProblem
    from oracle.simple.meetings import approve_problems

    out = approve_problems([
        ImportProblem(code="unknown_citation", section_key="what-we-build",
                      message="[c:old-survey] in section 'what-we-build' is not a known source"),
        ImportProblem(code="invalid_structure", message="the Sources and data points section "
                      "({#sources}) must be the last part of a roadmap"),
        ImportProblem(code="duplicate_section_id", section_key="goals",
                      message="section id 'goals' is used more than once"),
    ])  # fmt: skip
    said = [p["what"] for p in out["problems"]]
    assert out["problems"][0]["where"] == "What we build"
    assert out["problems"][2]["where"] == "Goals"
    for what in said:
        assert "[c:" not in what and "{#" not in what and "section id" not in what, what
        assert "what-we-build" not in what, what


def test_approve_problems_group_a_sections_dates():
    """walkc-meeting review: protects=many dates in one section without a confirmed
    schedule read as one line that lists them (and how many), not one entry per date;
    fails_when=each date is its own entry, so 38 dates show as 6 and "And 32 more";
    no_claim=dates in other sections."""
    from oracle.docs.schemas import ImportProblem
    from oracle.simple.meetings import approve_problems

    days = ["Nov 20", "Dec 3", "Jan 4", "Feb 9", "Mar 2"]
    problems = [
        ImportProblem(code="unverified_date", section_key="what-we-build",
                      refs={"date": d, "prd": "guided-setup"},
                      message=f"the date {d} (in What we will build) is not backed by a "
                      "confirmed schedule: no verified estimate; record a date basis on Plan "
                      "› Dates (or ask the engineering lead to) or drop the date")
        for d in days
    ]  # fmt: skip
    out = approve_problems(problems)
    assert out["message"] == "Not approved: the draft has 5 problems to fix first."
    [only] = out["problems"]
    assert only["times"] == 5
    assert only["where"] == "What we build"
    assert only["what"].startswith(
        "5 dates are not backed by a confirmed schedule: Nov 20, Dec 3, Jan 4, Feb 9 and Mar 2;"
    )
    # port-an-decisions: people read "date source", never "date basis" (its stored words too).
    assert "add a date source on Plan › Dates" in only["what"]
    assert "basis" not in only["what"]
    [one] = approve_problems(problems[:1])["problems"]
    assert "add a date source on Plan › Dates" in one["what"]
    assert "basis" not in one["what"]


async def test_a_cut_with_dependents_names_who_it_asks(client):
    """walkc-meeting review: protects=a cut card with dependents names who "Propose: cut it
    and its dependents" asks, worked out from every item it cuts (as changes.create routes
    it), not only from the card's own item; fails_when=the card names only the item's own
    decider; no_claim=the web's words (web spec)."""
    from oracle.roadmap.models import RoadmapItem

    w = await world()
    await _no_roadmap_decider(w)
    async with tenant_session(w.ctx.tenant_id) as s:
        (await s.get(RoadmapItem, w.ids["cut-a"])).decider_id = w.ctx.users["approver"].id
        await s.commit()
    [card] = (await say(client, w, "commenter", "cut Cut A"))["cards"]
    assert card["dependents"] == ["Cut B"]
    assert card["may"] == "propose" and card["may_with_dependents"] == "propose"
    assert card["asks"] == ["Approver"]
    assert set(card["asks_with_dependents"]) == {"Owner", "Olive Second"}


async def test_a_declined_card_proposal_says_declined(client):
    """walkc-meeting r2 (5e): protects=a proposal made from a chat card in a meeting and
    then declined there shows on the card as declined, by whom, and the meeting decision
    says it was declined in the words of the proposal ("move ... to Later"), never "Moved";
    fails_when=the card stays "proposed" or the decision reads "Moved ..."; no_claim=the
    web's words (web spec)."""
    from tests.test_simple_changes_api import CHANGES
    from tests.test_simple_meetings_api import meeting_decisions

    w = await world()
    await _no_roadmap_decider(w)
    m = await start(client, w, "owner", attendee_ids=[uid(w, "commenter")])
    [card] = (await say(client, w, "commenter", "move Cut A to later", m["id"]))["cards"]
    assert card["op"] == "change_horizon" and card["may"] == "propose", card
    r = await apply(client, w, "commenter", card["id"])
    assert r.status_code == 200, r.text
    change_id = r.json()["result"]["change"]["id"]
    r = await client.post(f"{CHANGES}/{change_id}/decline", json={"session_id": m["session_id"]},
                          headers=w.ctx.as_("owner"))  # fmt: skip
    assert r.status_code == 200, r.text
    r = await client.get(f"{MEETINGS}/{m['id']}/chat", headers=w.ctx.as_("commenter"))
    assert r.status_code == 200, r.text
    cards = {c["id"]: c for x in r.json()["messages"] for c in x.get("cards") or []}
    assert cards[card["id"]]["status"] == "declined"
    assert cards[card["id"]]["decided_by_name"] == "Owner"
    who = "Commenter"  # #1763: the one name rule, never the bare email
    titles = [d.title for d in await meeting_decisions(w)]
    assert titles == [f"Declined {who}'s proposal: move Cut A to Later"]


async def test_an_invited_attendee_has_not_joined_until_they_join(client):
    """walkc-meeting r2 (5a): protects=an attendee the presenter invited reads as not
    joined (``joined`` false) until they press Join; the presenter has joined from the
    start; fails_when=every invited attendee reads as joined at once; no_claim=the
    presenter's roll call (``present``, Mark away / Mark here)."""
    from tests.test_simple_meetings_api import get

    w = await world()
    m = await start(client, w)
    joined = {a["id"]: a["joined"] for a in (await get(client, w, m["id"]))["attendees"]}
    assert joined == {uid(w, "decider"): True, uid(w, "approver"): False,
                      uid(w, "commenter"): False}  # fmt: skip
    r = await client.post(f"{MEETINGS}/{m['id']}/join", headers=w.ctx.as_("commenter"))
    assert r.status_code == 200, r.text
    joined = {a["id"]: a["joined"] for a in r.json()["attendees"]}
    assert joined[uid(w, "commenter")] is True and joined[uid(w, "approver")] is False


async def test_the_minutes_name_whom_a_working_draft_waits_on(client):
    """walkc-meeting r2 (5j): protects=the minutes' "What still waits on whom" names the
    person a working draft left by the meeting waits on (the PRD's decider, who approves
    it); fails_when=the wait names nobody (``on`` empty); no_claim=drafts waiting on
    reviewers (named already)."""
    from tests.test_simple_meetings_walk import ended

    w = await world()
    m = await ended(client, w)
    [wait] = [x for x in m["minutes"]["waits"] if "working draft" in x["what"]]
    decider = w.ctx.users["decider"]
    name = decider.name or decider.email
    assert wait["on"] == [{"id": str(decider.id), "name": name, "email": None}]


def test_the_sent_minutes_say_when_the_meeting_was_in_words():
    """walkc-meeting r2 (5j): protects=the minutes as emailed and posted to Slack say when
    the meeting was, month first with its time and zone ("Oct 30, 2026, 2:49 PM PDT"), an
    action item's due day in words ("by Nov 6"), and name whom each wait is on;
    fails_when=they carry no time, or an ISO day; no_claim=the web's minutes (web spec)."""
    import uuid
    from datetime import UTC, datetime
    from types import SimpleNamespace

    from oracle.simple.meetings import _plain

    ana = uuid.uuid4()
    at = datetime(2026, 10, 30, 21, 49, tzinfo=UTC)
    m = SimpleNamespace(title="Example review", started_at=at)
    minutes = {"summary": "1 decision taken.", "open_questions": [],
               "action_items": [{"title": "Send the example deck", "owner_id": str(ana),
                                 "due_date": "2026-11-06"}],
               "waits": [{"what": "Example: the working draft is not approved yet",
                          "on": [{"id": str(ana), "name": "Ana Example"}]}]}  # fmt: skip
    text = _plain(m, minutes, {ana: "Ana Example"}, "America/Los_Angeles")
    assert "Oct 30, 2026, 2:49 PM PDT" in text
    assert "2026-11-06" not in text and "(Ana Example by Nov 6)" in text
    assert "- Example: the working draft is not approved yet (on Ana Example)" in text


async def test_a_move_card_says_the_dates_the_item_has_now(client):
    """walkc-meeting r2 (5b): protects=a move card on an item whose date comes from the
    engineering lead (its milestone date, no dates of its own) carries the item's current
    dates and their source in its preview (``current``), so its Before reads "Dates from
    engineering", not "Estimated by Oracle"; fails_when=the card carries only the item's
    own (empty) dates; no_claim=the web's words (walkc-meeting-r2-cards.spec.ts)."""
    from oracle.roadmap.models import RoadmapItem

    w = await world()
    async with tenant_session(w.ctx.tenant_id) as s:
        row = await s.get(RoadmapItem, w.ids["move_dates-u"])
        row.milestone = {"name": "Beta", "date": "2026-12-01"}
        await s.commit()
    mid = (await start(client, w, "owner"))["id"]
    m = await say(client, w, "owner", "move Move_Dates U to March 1", mid)
    assert m["cards"], m["body"]
    [card] = m["cards"]
    assert card["before"] == {"start_date": None, "end_date": None}
    current = card["preview"]["current"]
    assert current["source"] == "engineering"
    assert current["end_date"] == "2026-12-01"
    assert current["start_date"] < current["end_date"]
    # An item with its own dates says so too.
    [card] = (await say(client, w, "owner", "move Move_Dates A to March 1", mid))["cards"]
    assert card["preview"]["current"] == {"start_date": "2026-10-01", "end_date": "2026-11-15",
                                          "source": "typed"}  # fmt: skip


async def test_a_task_card_has_no_date_warning_and_no_preview_words(client):
    """walkc-meeting r2 (5g): protects=a task line's card on an item with a broken link
    carries none of the item's red flags or their fixes (adding a task moves no date), and
    its line does not say "Preview it" (the card has no Preview); fails_when=the card shows
    the item's dependency warning or the line asks to preview it; no_claim=move cards."""
    w = await world()
    mid = (await start(client, w, "owner"))["id"]
    # Move_Dates B starts before Move_Dates A ends: a red dependency flag on B.
    m = await say(client, w, "owner", "add a task 'Draft the FAQ' to Move_Dates B", mid)
    [card] = m["cards"]
    assert card["op"] == "add_item_task" and card["preview"] is None
    assert card["flags"] == [] and card["fixes"] == []
    assert "Preview" not in m["body"], m["body"]
    # A move still asks to preview it and still carries its flags.
    m = await say(client, w, "owner", "move Move_Dates B to March 1", mid)
    assert "Preview it" in m["body"]


def test_approve_problems_name_dates_month_first():
    """walkc-meeting-r2: protects=a section's dates written year first ("2026-11-30") are
    listed as people read them ("Nov 30, 2026"), and an ambiguous "03/04" keeps its
    "reads as" note; fails_when=the grouped line lists the dates as the document wrote
    them; no_claim=the importer's own single-date message."""
    from datetime import date

    from oracle.docs.schemas import ImportProblem
    from oracle.roadmap.doc_dates import Mark, problem_refs
    from oracle.simple.meetings import approve_problems

    def problem(text: str, *days: date) -> ImportProblem:
        mark = Mark(section_key="timeline", text=text, day=days[0], status="unverified",
                    line=3, bases=[], days=days)  # fmt: skip
        said = f"the date {text} is not backed by a confirmed schedule"
        return ImportProblem(code="unverified_date", section_key="timeline",
                             refs=problem_refs(mark, "guided-setup"), message=said)  # fmt: skip

    out = approve_problems([
        problem("2026-11-30", date(2026, 11, 30)),
        problem("2026-12-15", date(2026, 12, 15)),
    ])  # fmt: skip
    [only] = out["problems"]
    assert "Nov 30, 2026 and Dec 15, 2026" in only["what"], only["what"]
    assert "2026-11-30" not in only["what"] and "2026-12-15" not in only["what"]

    out = approve_problems([
        problem("03/04", date(2026, 3, 4), date(2026, 4, 3)),
        problem("2026-12-15", date(2026, 12, 15)),
    ])  # fmt: skip
    [only] = out["problems"]
    assert "03/04 (it reads as Mar 4, 2026 or Apr 3, 2026)" in only["what"], only["what"]
    assert "Dec 15, 2026" in only["what"]


def test_approve_problems_name_a_section_by_its_heading():
    """walkc-meeting-r2: protects=a refused Approve's problem names its section by the
    section's own heading ("Sources and data points" for "sources"), falling back to its
    key only when the heading is unknown; fails_when="where" reads "Sources";
    no_claim=the importer's messages."""
    from oracle.docs.schemas import ImportProblem
    from oracle.simple.meetings import approve_problems

    out = approve_problems(
        [
            ImportProblem(
                code="unknown_citation",
                section_key="sources",
                message="[c:old-survey] in section 'sources' is not a known source",
            ),
            ImportProblem(
                code="duplicate_section_id",
                section_key="goals",
                message="section id 'goals' is used more than once",
            ),
        ],  # fmt: skip
        headings={"sources": "Sources and data points"},
    )
    assert out["problems"][0]["where"] == "Sources and data points"
    assert "the section “Sources and data points”" in out["problems"][0]["what"]
    assert out["problems"][1]["where"] == "Goals"


async def test_a_refused_approve_names_sections_by_their_headings(client, monkeypatch):
    """walkc-meeting-r2: protects=the meeting's Approve names a refused problem's section by
    that section's heading in the document; fails_when="where" is made from its key;
    no_claim=sections no version holds."""
    from sqlalchemy import select

    from oracle.docs.models import Document, DocumentVersion, Section
    from oracle.docs.parser import DraftError
    from oracle.docs.schemas import ImportProblem
    from oracle.simple import drafts
    from tests.test_simple_meetings_api import PRD

    w = await world()
    key = "sources"
    async with tenant_session(w.ctx.tenant_id) as s:
        version = await s.scalar(
            select(DocumentVersion)
            .join(Document, Document.id == DocumentVersion.document_id)
            .where(Document.slug == PRD)
            .order_by(DocumentVersion.number.desc())
            .limit(1)
        )
        s.add(Section(version_id=version.id, section_key=key, ordinal=9, level=2,
                      heading="Sources and data points", content_hash="x"))  # fmt: skip
        await s.commit()

    async def refuse(*_a, **_k):
        raise DraftError([ImportProblem(code="unknown_citation", section_key=key,
                                        message="a source is not known")])  # fmt: skip

    monkeypatch.setattr(drafts, "approve_in_meeting", refuse)
    mid = (await start(client, w))["id"]
    r = await client.post(f"/v1/simple/meetings/{mid}/approve", headers=w.ctx.as_("decider"))
    assert r.status_code == 422, r.text
    [problem] = r.json()["detail"]["problems"]
    assert problem["where"] == "Sources and data points"


async def test_an_invited_attendee_who_never_joined_is_not_approved_for(client):
    """walkc-meeting-r2 review: protects=the meeting's Approve approves only for the
    required reviewers who joined it; one invited who never pressed Join (the screen reads
    "invited, not joined yet") is asked in the Inbox like an absent one; fails_when=the
    invited reviewer's approval is recorded in the meeting; no_claim=the web's roll call."""
    from tests.test_simple_meetings_api import MEETINGS, edit_title, inbox

    w = await world(reviewers=("approver", "reviewer2"))
    m = await start(client, w, attendee_ids=[uid(w, "approver"), uid(w, "reviewer2")])
    r = await client.post(f"{MEETINGS}/{m['id']}/join", headers=w.ctx.as_("reviewer2"))
    assert r.status_code == 200, r.text
    assert (await edit_title(client, w, "decider", m["session_id"])).status_code == 201
    r = await client.post(f"{MEETINGS}/{m['id']}/approve", headers=w.ctx.as_("decider"))
    assert r.status_code == 200, r.text
    [d] = r.json()["drafts"]
    assert d["status"] == "submitted" and d["waiting_on"] == [uid(w, "approver")], d
    assert (await inbox(client, w, "reviewer2"))["simple_approvals"] == []
    [row] = (await inbox(client, w, "approver"))["simple_approvals"]
    assert row["draft_id"] == d["id"]


async def test_a_refused_approve_names_the_section_by_its_own_documents_heading(
    client, monkeypatch
):
    """walkc-meeting-r2 review: protects=when two documents the meeting worked on share a
    section key, a refused Approve names the section by the heading in the document whose
    draft was refused; fails_when="where" takes the other document's heading;
    no_claim=a problem no draft is known for."""
    from sqlalchemy import select

    from oracle.docs.models import DocumentVersion, Section
    from oracle.docs.parser import DraftError
    from oracle.docs.schemas import ImportProblem
    from oracle.simple import drafts
    from tests.test_simple_meetings_api import edit_title

    w = await world()
    m = await start(client, w)
    assert (await edit_title(client, w, "decider", m["session_id"])).status_code == 201
    async with tenant_session(w.ctx.tenant_id) as s:
        from oracle.docs.models import Document
        from tests.test_simple_meetings_api import PRD

        prd = await s.scalar(select(Document.id).where(Document.slug == PRD))
        # The PRD's version is read after the roadmap's, so a merged lookup would take it.
        top = await s.scalar(
            select(DocumentVersion.number).order_by(DocumentVersion.number.desc()).limit(1)
        )
        for doc, heading in ((w.roadmap_id, "Plan sources"), (prd, "PRD sources")):
            version = await s.scalar(
                select(DocumentVersion)
                .where(DocumentVersion.document_id == doc)
                .order_by(DocumentVersion.number.desc())
                .limit(1)
            )
            if doc == prd:
                version.number = top + 1
            s.add(Section(version_id=version.id, section_key="sources", ordinal=9, level=2,
                          heading=heading, content_hash="x"))  # fmt: skip
        await s.commit()

    async def refuse(*_a, **_k):
        raise DraftError([ImportProblem(code="unknown_citation", section_key="sources",
                                        message="a source is not known")])  # fmt: skip

    monkeypatch.setattr(drafts, "_approve", refuse)
    r = await client.post(f"/v1/simple/meetings/{m['id']}/approve", headers=w.ctx.as_("decider"))
    assert r.status_code == 422, r.text
    [problem] = r.json()["detail"]["problems"]
    assert problem["where"] == "Plan sources"
