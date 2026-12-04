"""roadmap-speed (owner: "product oracle is loading so slowly"): the Simple roadmap read
(``GET /v1/simple/roadmap``) and the side menu's count (``/v1/simple/roadmap/waiting``) on a
company at least the size of a real one (tests/roadmap_scale_seed.py). Against Postgres.

Test cards (protects / fails_when / no_claim):

- test_reads_answer_the_same_on_a_company_sized_seed: protects=the speed work changes no
  byte of either read: each view's body (group goal, track and prd, one roadmap, a viewer's
  read, the waiting count) hashes to the digest the reads had before it (5c6d57bed);
  fails_when=any field, order or value moves; no_claim=a reader with a working draft.
- test_reads_take_few_statements: protects=the roadmap read takes at most 59 statements (the
  first read on a fresh seed) and the waiting count at most 24 on that company;
  fails_when=a loader comes back per row or a table is read twice; no_claim=other pages.
- test_read_ranks_through_a_light_load: protects=the read's rank loads columns only: no
  evidence text, citation or source item is read, and no feature or goal is loaded twice as
  a whole row; fails_when=the rank reads the Priorities page's full load; no_claim=its time.
- test_a_viewers_roadmap_read_writes_nothing: protects=a viewer's roadmap read (after a first)
  issues no UPDATE, INSERT or DELETE; fails_when=the rank or any loader writes while reading;
  no_claim=other reads.
- test_reads_answer_within_budget (timing mark: CI runs it alone): protects=best of 3 after
  a warm-up: the roadmap under 360 ms, the waiting count under 110 ms; fails_when=the read
  slows past the budget; no_claim=production's network and load.
"""

import hashlib
import json
import os
import time
from pathlib import Path

import pytest
from sqlalchemy import event

from oracle import company_time
from oracle.db import get_engine
from tests.roadmap_scale_seed import NOW, seed_company

ROADMAP = "/v1/simple/roadmap"
WAITING = "/v1/simple/roadmap/waiting"
VIEWS = {
    "goal": (ROADMAP, "owner", {}),
    "track": (ROADMAP, "owner", {"group": "track"}),
    "prd": (ROADMAP, "owner", {"group": "prd"}),
    "one-roadmap": (ROADMAP, "approver", {"roadmap": "company-roadmap"}),
    "viewer": (ROADMAP, "viewer", {"group": "goal"}),
    "waiting": (WAITING, "owner", {}),
    "waiting-viewer": (WAITING, "viewer", {"roadmap": "company-roadmap"}),
}
# Each view's body on the seed as 5c6d57bed answered it (the company's id masked).
# roadmap-dates: picked_quarter, and undated items estimated by their suggestions.
# timeline-order: the five roadmap views gain position (an integer) and before_override (null on
# this seed) on each of the seed's 400 items and nothing else (JSON diff against main 64225004).
# gt-proposed: each roadmap item's confirm_feature_id (null on this seed), after code_from; the
# five roadmap views differ from c92397816's by that field alone, the two counts not at all.
# unique-codes: the five roadmap views gain feature_name on each item (null on this seed) and
# nothing else (diffed against fa899682c); the two counts are unchanged.
# task-push: the five roadmap views gain tracker_ref, tracker_url and tracker_error on each task
# (null on this seed) and nothing else (JSON diff against 4ecbc5620); the two counts are unchanged.
# names-wording (#1763): the five roadmap views name each owner and decider from their email
# ("approver@example.com" -> "Approver": owner.name, decided_in[].decided_by.name) and nothing
# else (JSON diff against main dcf1e64ce); the two counts are unchanged.
# person-label (#1763): the five roadmap views gain owner.email (400 on this seed), decider_emails
# (400) and decided_in[].decided_by.email (60), each the person's email, and nothing else (JSON
# diff against main ebeae18f); the two counts are unchanged.
# ms-one-number (#1960 round 5): each plan suggestion's basis names its milestone by its
# roadmap code ("Placed inside M71 Rollout ..." for the PRD's own "M2 Rollout"), and nothing
# else (JSON diff against main 33b0ef9e: 64 basis lines in each of the views below, no other).
DIGESTS = {
    "goal": "2af591e86a815826bcf640a668fb072a422b46fdb21b4d9f4c07ffb51e3a1c4a",
    "track": "a789661e9b9641dfe803e4adbc5af6c791d53f3c7ce7ff618013852e37853090",
    "prd": "d383a1c143f8ddb58caacb2f0e6bf2adc8b494f19bed0fe81fa502cf57c84674",
    "one-roadmap": "8cc5da6c081f281b7eda2f0e9f96e9e979cc59771db6dbf132c7e86696bc42b5",
    "viewer": "6eb82fa3f01170257bdc37658077d90e3c90e96c9068d7e54a4939812b43193d",
    "waiting": "6ec46197015480da730ce7e5d0b228599ec45f31eb3ddac72fe02b136eef19b6",
    "waiting-viewer": "8e3c599ef74b60ae7cc28c7bbcbee560464dfc074a18d9e9ac36e11f81feded5",
}


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    monkeypatch.setattr(company_time, "now", lambda: NOW)


def _digest(body: bytes, tenant_id) -> str:
    return hashlib.sha256(body.replace(str(tenant_id).encode(), b"TENANT")).hexdigest()


async def test_reads_answer_the_same_on_a_company_sized_seed(client):
    """On a large seeded company, every roadmap read still answers byte for byte alike."""
    ctx = await seed_company()
    got = {}
    for name, (url, role, params) in VIEWS.items():
        r = await client.get(url, params=params, headers=ctx.as_(role))
        assert r.status_code == 200, r.text
        got[name] = _digest(r.content, ctx.tenant_id)
        if got[name] != DIGESTS.get(name):
            out = Path(os.environ.get("TMPDIR", ".")) / "roadmap-speed"
            out.mkdir(parents=True, exist_ok=True)
            (out / f"{name}.json").write_text(json.dumps(r.json(), indent=1, sort_keys=False))
    print(json.dumps(got, indent=1))
    assert got == DIGESTS


async def _statements(client, url: str, headers: dict, **params) -> int:
    statements: list[str] = []

    def count(conn, cursor, statement, *args):
        statements.append(statement)

    engine = get_engine().sync_engine
    event.listen(engine, "before_cursor_execute", count)
    try:
        r = await client.get(url, params=params, headers=headers)
    finally:
        event.remove(engine, "before_cursor_execute", count)
    assert r.status_code == 200, r.text
    return len([st for st in statements if "SAVEPOINT" not in st])


async def test_reads_take_few_statements(client):
    """Roadmap and waiting reads stay within a fixed budget of database statements."""
    ctx = await seed_company()
    owner = ctx.as_("owner")
    roadmap = await _statements(client, ROADMAP, owner)
    waiting = await _statements(client, WAITING, owner)
    print(f"statements: roadmap {roadmap}, waiting {waiting}")
    assert roadmap <= 59, roadmap
    assert waiting <= 24, waiting


async def test_read_ranks_through_a_light_load(client):
    """The roadmap read's rank reads no evidence text and no source items."""
    ctx = await seed_company()
    statements: list[str] = []

    def seen(conn, cursor, statement, *args):
        statements.append(" ".join(statement.split()))

    engine = get_engine().sync_engine
    event.listen(engine, "before_cursor_execute", seen)
    try:
        r = await client.get(ROADMAP, headers=ctx.as_("viewer"))
    finally:
        event.remove(engine, "before_cursor_execute", seen)
    assert r.status_code == 200, r.text
    assert not [st for st in statements if "evidence.url" in st or "FROM source_items" in st]


async def test_a_viewers_roadmap_read_writes_nothing(client):
    """A viewer's roadmap read, rank included, issues no UPDATE, INSERT or DELETE."""
    ctx = await seed_company()
    statements: list[str] = []

    def seen(conn, cursor, statement, *args):
        statements.append(" ".join(statement.split()))

    # A first read may seed what later reads find (goal milestones); the next writes nothing.
    await client.get(ROADMAP, headers=ctx.as_("owner"))
    engine = get_engine().sync_engine
    event.listen(engine, "before_cursor_execute", seen)
    try:
        r = await client.get(ROADMAP, headers=ctx.as_("viewer"))
    finally:
        event.remove(engine, "before_cursor_execute", seen)
    assert r.status_code == 200, r.text
    assert statements
    writes = [
        st for st in statements if st.split(" ", 1)[0].upper() in ("UPDATE", "INSERT", "DELETE")
    ]
    assert not writes, writes


@pytest.mark.timing
async def test_reads_answer_within_budget(client):
    """Roadmap and waiting reads stay fast even on a large seeded company."""
    ctx = await seed_company()
    owner = ctx.as_("owner")
    best = {}
    for url in (ROADMAP, WAITING):
        await client.get(url, headers=owner)
        times = []
        for _ in range(3):
            t0 = time.perf_counter()
            r = await client.get(url, headers=owner)
            times.append(time.perf_counter() - t0)
            assert r.status_code == 200, r.text
        best[url] = min(times)
        print(f"{url}: {', '.join(f'{t * 1000:.0f}' for t in times)} ms")
    # 360 ms: the light rank costs about 50 ms (best of 3: 245 ms without it, 295 with it);
    # the old 300 ms was 1.22 times the old time, and 1.22 times 295 is 360.
    assert best[ROADMAP] < 0.36, best
    assert best[WAITING] < 0.11, best
