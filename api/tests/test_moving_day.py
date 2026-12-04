"""#1966: ENG-412's moving day and OTHER_DAY never land on a day that a test sharing their
fixtures spells as a fixed date, on any day of the year. No database."""

import re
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
ISO = re.compile(r"(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)")
WORDED = re.compile(rf"\b({'|'.join(MONTHS)})[a-z]*\.?\s+(\d{{1,2}})\b(?!:)")
# Day first in words: "22-Dec-2026", "18 Dec 2026", "15th of December", "3rd January".
DAY_FIRST = re.compile(
    rf"\b(\d{{1,2}})(?:st|nd|rd|th)?(?:\s+of)?[\s.-]+({'|'.join(MONTHS)})[a-z]*\b"
)
# All in numbers, with a year: "2026/12/15", "12/15/2026", "15/12/2026", "12/23/26".
NUMERIC = re.compile(r"(?<![\d/])(\d{1,4})/(\d{1,2})/(\d{2,4})(?![\d/])")


def spelled_days(text: str) -> set[str]:
    """Every fixed day ``text`` spells ("2026-12-15", "Dec 15", "Dec 15, 2026"), as "Dec 15"."""
    days = set()
    for m in ISO.finditer(text):
        try:
            days.add(month_day(date(*map(int, m.groups()))))
        except ValueError:  # a deliberately bad date ("2026-13-01")
            continue
    for m in WORDED.finditer(text):
        days.add(f"{m.group(1)} {int(m.group(2))}")
    for m in DAY_FIRST.finditer(text):
        days.add(f"{m.group(2)} {int(m.group(1))}")
    for m in NUMERIC.finditer(text):
        a, b, c = map(int, m.groups())
        # Year first, or either order of month and day after it.
        for y, mo, d in [(a, b, c)] if a > 31 else [(c, a, b), (c, b, a)]:
            try:
                days.add(month_day(date(y if y > 99 else 2000 + y, mo, d)))
            except ValueError:
                continue
    return days


def test_the_census_reads_iso_and_worded_days():
    """The census finds a fixed day however a test spells it."""
    text = 'due: 2026-12-15, "Dec 9", Jan 9, 2027, December 20 and 2026-13-01 at 10:30'
    assert spelled_days(text) == {"Dec 15", "Dec 9", "Jan 9", "Dec 20"}
    text = "GA 22-Dec-2026, 18 Dec 2026, 3rd of January, 2026/12/16, 12/23/26, 15/12/2026"
    assert spelled_days(text) == {"Dec 22", "Dec 18", "Jan 3", "Dec 16", "Dec 23", "Dec 15"}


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
