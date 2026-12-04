"""#1966: ENG-412's moving day and OTHER_DAY never land on a day that a test sharing their
fixtures spells as a fixed date, on any day of the year. No database."""

import html
import re
import unicodedata
from datetime import date, timedelta
from pathlib import Path

import pytest

from tests.test_roadmap import RESERVED_DAYS, eng_412_on, month_day, other_day_after

TESTS = Path(__file__).parent
# The files that share the fixtures (the census's grep).
SHARING = re.compile(
    r"ENG_412_(ON|DAY|WORDS)|OTHER_DAY|ROADMAP_MD|PLAN_TABLES|with_line|_run_roadmap"
)
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
# Year first: "2026-12-15", "2026/12/15", "2026.12.15", "20261215".
YEAR_FIRST = re.compile(r"(?<![\d.])(20\d\d)([-./]?)(\d\d)\2(\d\d)(?!\d)")
WORDED = re.compile(rf"\b({'|'.join(MONTHS)})[a-z]*\.?\s+(\d{{1,2}})\b(?!:)")
# Day first in words: "22-Dec-2026", "18 Dec 2026", "15th of December", "3rd January".
DAY_FIRST = re.compile(
    rf"\b(\d{{1,2}})(?:st|nd|rd|th)?(?:\s+of\s+|[ .-])({'|'.join(MONTHS)})[a-z]*\b"
)
# Month or day first in numbers: "12/15/2026", "15/12/2026", "12/23/26", "15.12.2026".
NUMERIC = re.compile(
    r"(?<![\d/.])(\d{1,2})(?:/(\d{1,2})/(\d{4}|\d\d)|\.(\d{1,2})\.(\d{4}))(?![\d/.])"
)
# What a reader does not see: zero-width characters, Markdown marks, escapes.
UNSEEN = re.compile(r"[\u200b-\u200d\u2060\ufeff*`\\]")
DASHES = re.compile(r"[\u2010-\u2015\u2212]")


def _add(days: set[str], y: int, m: int, d: int) -> None:
    try:
        days.add(month_day(date(y if y > 99 else 2000 + y, m, d)))
    except ValueError:  # not a day ("2026-13-01", a version number)
        pass


def spelled_days(text: str) -> set[str]:
    """Every fixed day ``text`` spells, however a reader would see it, as "Dec 15"."""
    text = unicodedata.normalize("NFKC", html.unescape(text))
    text = DASHES.sub("-", UNSEEN.sub("", text))
    days: set[str] = set()
    for m in YEAR_FIRST.finditer(text):
        _add(days, int(m[1]), int(m[3]), int(m[4]))
    for m in WORDED.finditer(text):
        days.add(f"{m[1]} {int(m[2])}")
    for m in DAY_FIRST.finditer(text):
        days.add(f"{m[2]} {int(m[1])}")
    for m in NUMERIC.finditer(text):
        a, b, y = (int(m[1]), int(m[2]), int(m[3])) if m[2] else (int(m[1]), int(m[4]), int(m[5]))
        _add(days, y, a, b)  # month first
        _add(days, y, b, a)  # day first
    return days


def test_the_census_reads_iso_and_worded_days():
    """The census finds a fixed day however a test spells it."""
    text = 'due: 2026-12-15, "Dec 9", Jan 9, 2027, December 20 and 2026-13-01 at 10:30'
    assert spelled_days(text) == {"Dec 15", "Dec 9", "Jan 9", "Dec 20"}
    text = "GA 22-Dec-2026, 18 Dec 2026, 3rd of January, 2026/12/16, 12/23/26, 15/12/2026"
    assert spelled_days(text) == {"Dec 22", "Dec 18", "Jan 3", "Dec 16", "Dec 23", "Dec 15"}
    text = (
        "GA 2026&#45;12&#45;25, \uff12\uff10\uff12\uff16-12-14, 2026-12-\u200b13,"
        " 20261212, 11.12.2026, Jan 1 \u2013 Mar 31"
    )
    assert spelled_days(text) == {
        "Dec 25",
        "Dec 14",
        "Dec 13",
        "Dec 12",
        "Nov 12",
        "Dec 11",
        "Jan 1",
        "Mar 31",
    }
    text = "GA **Dec** 10,\n2026, 2026\u201112\u201109, v1.2.3"
    assert spelled_days(text) == {"Dec 10", "Dec 9"}


@pytest.mark.parametrize("ahead", [6, 5, 7, 11, 16, 21, 40])
def test_the_moving_day_and_other_day_never_meet_a_fixed_day(ahead):
    """On any today for 800 days, neither moving day is a reserved day (#1966)."""
    start = date(2026, 12, 4)
    met = []
    for n in range(800):
        today = start + timedelta(days=n)
        eng = eng_412_on(today, ahead)
        other = other_day_after(eng)
        assert eng >= today + timedelta(days=ahead)
        assert other >= eng + timedelta(days=15)
        met += [f"{today}: {d}" for d in (eng, other) if month_day(d) in RESERVED_DAYS]
    assert met == []


def test_the_sweep_still_puts_the_day_in_another_year():
    """ORACLE_TEST_ENG_412_DAYS=40 still moves the day into the next year."""
    assert eng_412_on(date(2026, 12, 4), 40).year == 2027


def test_every_fixed_day_the_sharing_files_spell_is_reserved():
    """A new fixed day in a sharing file must join RESERVED_DAYS."""
    missing = {}
    for path in sorted(TESTS.glob("*.py")):
        text = path.read_text()
        if path.name == Path(__file__).name or not SHARING.search(text):
            continue
        if new := spelled_days(text) - RESERVED_DAYS:
            missing[path.name] = sorted(new)
    assert missing == {}
