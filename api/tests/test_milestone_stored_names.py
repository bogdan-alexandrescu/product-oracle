"""#1960 round 9: a milestone's stored name may carry a number of its own ("M1 Prove it"). Every
sentence the API writes with a stored milestone name reads it through
``oracle.simple.roadmap_codes`` (``milestone_name``, ``milestone_words``), so the stored "M1"
never prints beside or instead of the milestone's roadmap code; the web's twin is
web/lib/milestone-code.ts (milestoneName, codedName) and its guard
web/guards/milestone-stored-names.test.ts.

Test cards (protects / fails_when / no_claim):

- test_a_name_that_is_only_a_code_reads_the_roadmap_code: protects=a stored name that is only
  another milestone's code ("M1", roadmap code M3) reads the roadmap code alone; fails_when=it
  reads "M3 M1" or "M1".
- test_a_stored_name_reads_without_its_own_number: protects=milestone_name drops the stored
  own number and keeps a name that is only a code as it is.
- test_change_sentence_drops_a_stored_own_number: protects=change_words' edit_goal_milestone
  sentences (changed, removed) in the Inbox and history; fails_when=they print
  "M1 Prove it" for a goal milestone stored so; no_claim=the rename sentence, which echoes the
  stored names as typed.
- test_restore_sentence_drops_a_stored_own_number: protects=restore_goal_milestone's sentence
  in the Inbox and history; fails_when=it prints "M1 Prove it" for a goal milestone stored so.
- test_track_headline_drops_a_stored_own_number: protects=the track headline's next
  milestone (the /plan track and the weekly report); fails_when=it reads "M1 First release".
- test_report_markdown_and_slack_drop_a_stored_own_number: protects=the stored alignment
  report's next milestone in its Markdown export and its Slack line; fails_when=either reads
  "M1 First release".
- test_no_new_raw_reader_of_a_stored_name: protects=THE CENSUS AS A GUARD: every f-string in
  api/oracle that prints a stored milestone name field goes through the helper or is on
  ALLOWED with its reason; fails_when=a new reader prints one raw.
"""

import pathlib
import re
from datetime import date

import pytest

from oracle.reports import alignment, slack
from oracle.roadmap import views
from oracle.roadmap.schemas import NextMilestone
from oracle.simple import change_words
from oracle.simple.roadmap_codes import milestone_words

STORED = "M1 First release"


# #1960 round 10: none of these cases touch a database, so they override the suite's autouse
# database fixtures (as tests/connectors does) and run, and guard, without Postgres too. The
# roadmap read's case is in tests/test_milestone_stored_names_read.py.
@pytest.fixture(scope="module")
def migrated_db() -> None:
    return None


@pytest.fixture
def _truncate_after_test() -> None:
    return None


def test_a_name_that_is_only_a_code_reads_the_roadmap_code():
    """A stored name that is only another milestone's code reads its roadmap code alone."""
    assert milestone_words(None, "M1", "M3", {"M1", "M3"}) == "M3"


def test_a_stored_name_reads_without_its_own_number():
    """milestone_name: the stored name without its own number; a bare code stays."""
    from oracle.simple.roadmap_codes import milestone_name

    assert milestone_name("M1 Prove it") == "Prove it"
    assert milestone_name("M3 · Prices live") == "Prices live"
    assert milestone_name("Beta") == "Beta"
    assert milestone_name("M1") == "M1"


def test_change_sentence_drops_a_stored_own_number():
    """edit_goal_milestone's sentences name the milestone without its stored own number."""
    target = {"milestone_id": "m-1", "roadmap_id": "r-1", "name": "M1 Prove it"}
    changed = change_words.phrase(
        "edit_goal_milestone", target, {"date": "2026-10-01"}, {"date": "2026-11-02"}, None
    )
    removed = change_words.phrase(
        "edit_goal_milestone", target, {"milestone": {"name": "M1 Prove it"}}, {"milestone": None},
        None,
    )  # fmt: skip
    assert changed == "changed the milestone “Prove it”"
    assert removed == "removed the milestone “Prove it”"


def test_restore_sentence_drops_a_stored_own_number():
    """#1960 round 10: restore_goal_milestone's sentence names the milestone without its stored
    own number, as edit_goal_milestone's does."""
    from oracle.simple import plan_changes

    target = {"milestone_id": "m-1", "name": "M1 Prove it"}
    assert plan_changes.phrase("restore_goal_milestone", target, {}, {}) == (
        "restored the milestone Prove it"
    )


def test_track_headline_drops_a_stored_own_number():
    """The track headline's next milestone reads its stored name without its own number."""
    nxt = NextMilestone(
        name=STORED, horizon="now", target_date=date(2026, 11, 30), dated=True, bases=[], items=1
    )
    words = views._headline("on_track", {"items": 3, "at_risk": 0}, nxt)
    assert "Next milestone: First release" in words and STORED not in words


def _report(name: str) -> dict:
    track = {
        "health": "on_track", "prd": {"title": "Example checkout", "slug": "example-checkout"},
        "headline": "On track: 3 items.", "needs_attention": [], "drift": [],
        "next_milestone": {"name": name, "date": "2026-11-30", "verified": True},
        "alignment": {"aligned": 3, "drift": 0, "untracked": 0, "done": 0},
        "dates": {"verified": [], "withdrawn": []},
    }  # fmt: skip
    summary = dict.fromkeys(
        ("tracks", "at_risk", "off_track", "slips", "untracked_now", "unplanned",
         "dates_verified", "dates_withdrawn"), 0,
    )  # fmt: skip
    return {"kind": "weekly", "week_start": "2026-11-23", "headline": "One track.",
            "summary": summary, "tracks": [track]}  # fmt: skip


def test_report_markdown_and_slack_drop_a_stored_own_number():
    """A stored report's next milestone, in Markdown and on Slack, drops its own number."""
    content = _report(STORED)
    text = alignment.markdown(content)
    assert "- Next milestone: First release, Nov 30" in text and STORED not in text
    line = slack._track_line(content["tracks"][0])
    assert "next: First release, Nov 30" in line and STORED not in line


# --- the census as a guard -----------------------------------------------------------------

ORACLE = pathlib.Path(__file__).resolve().parents[1] / "oracle"
HELPER = re.compile(r"\b(milestone_name|milestone_words|roadmap_codes\.split)\(")
# An f-string that interpolates a stored milestone name field: a goal or track milestone's
# name (nxt, gm, tm, ms, milestone, m), a slice's or an alert's milestone_name, the report's
# next_milestone["name"].
# #1960 round 10: a dict reader too, `.get("name")` or `["name"]` on a milestone, a target, nxt.
FIELD = re.compile(
    r"""\{[^{}]*?(?:\b(?:nxt|gm|tm|ms|milestone|m|sl|p)\.(?:name|milestone_name)\b"""
    r"""|milestone_name"""
    r"""|\b(?:nxt|gm|tm|ms|milestone|m|target|next_milestone)(?:\[['"]name['"]\]|\.get\(['"]name['"])"""
    r"""|\[['"](?:milestone|next_milestone)['"]\](?:\[['"]name['"]\]|\.get\(['"]name['"]))[^{}]*\}"""
)
F_STRING = re.compile(r"""\bf["']""")
# (file, the line's text): why it prints what it prints. Edit fields and a PRD's own plan
# milestones (their own number IS their code, read by milestone_words where it meets the roadmap).
ALLOWED: dict[tuple[str, str], str] = {
    ("connections/router.py", "{p.name} is not configured"): "a provider's name",
    ("mcp/tools.py", "{p.name} is not a valid"): "a path's name",
    ("discussions/plan.py", "milestone {e.milestone.name}{on}"): "a model's context, not shown",
    ("discussions/plan.py", 'f"Milestone: {m.name}"'): "a model's context, not shown",
    ("roadmap/variants.py", "{m['name']}, "): "an imported item's own milestone; no code beside",
    ("simple/change_words.py", "withdrew {_quoted(target.get('name'))"): "a decision's name",
    ("rituals/blocks.py", "{m.name}: {day_text(m.target_date)}"): "a PRD milestone's own",
    ("runs/plan_tables.py", "{_cell(m.name)}"): "a PRD's plan table: its own milestones",
    ("runs/plan_tables.py", 'f"Milestone {m.name}"'): "a PRD's plan table: its own milestones",
    ("simple/changes.py", "{m.code or ''} {m.name}"): "a PRD's own plan milestone, (b)",
    ("simple/fit_date_router.py", "{m.code} {m.name}"): "a PRD's own plan milestone, (b)",
    ("simple/fit_date_router.py", "{p.milestone} {ms.name}"): "a PRD's own plan milestone, (b)",
    ("simple/key_dates.py", "{m.code} · {m.name}"): "a PRD key date, read by keyDateWords",
    ("simple/one_pager.py", "{escape(m.name)}"): "a PRD's own plan milestone, (b)",
    ("simple/one_pager_pdf.py", "{escape(m.code)} {escape(m.name)}"): "a PRD's own, (b)",
    ("simple/one_pager_pdf.py", "{escape(sl.code)} {escape(sl.name)}"): "a PRD's own, (b)",
    ("simple/one_pager_text.py", "{sl.milestone} · {sl.milestone_name}"): "a PRD's own, (b)",
    ("simple/priorities.py", "{m.name} · {_day(m.target_date)}"): "a PRD's own plan milestone",
    ("simple/service.py", '" ".join(f"{code} {m.name}"'): "a PRD's own plan milestone, (b)",
    ("simple/suggestions.py", "{sl.milestone} {sl.milestone_name}"): "milestone_words' fallback",
}


def raw_readers() -> list[str]:
    """Every f-string line in api/oracle printing a stored milestone name field raw."""
    out = []
    for p in sorted(ORACLE.rglob("*.py")):
        rel = p.relative_to(ORACLE).as_posix()
        for i, line in enumerate(p.read_text().splitlines(), 1):
            if not (F_STRING.search(line) and FIELD.search(line)) or HELPER.search(line):
                continue
            if not any(rel == f and s in line for f, s in ALLOWED):
                out.append(f"api/oracle/{rel}:{i}: {line.strip()}")
    return out


def test_no_new_raw_reader_of_a_stored_name():
    """Each reader prints through the helper or is on ALLOWED with its reason."""
    assert raw_readers() == []
    for f, s in ALLOWED:  # every allowed line still exists: the list never goes stale
        assert s in (ORACLE / f).read_text(), (f, s)
