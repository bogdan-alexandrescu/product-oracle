"""#1966: ENG-412's moving day and OTHER_DAY never land on a day that a test sharing their
fixtures spells as a fixed date, on any day of the year. #1969: the census reads every test
file that reaches the fixtures, in every folder and through imports, and the days derived
from ENG-412's never land on a day a basis in their file supports. No database."""

import ast
import html
import re
import unicodedata
from datetime import date, timedelta
from pathlib import Path

import pytest

from tests.test_roadmap import RESERVED_DAYS, eng_412_on, month_day, other_day_after

TESTS = Path(__file__).parent
# The files that name the fixtures (the census's grep; #1969 adds the import graph).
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


# The sweep: the default and every ORACLE_TEST_ENG_412_DAYS the suite is run with.
AHEADS = [6, 3, 5, 7, 11, 16, 21, 40, 61]


@pytest.mark.parametrize("ahead", AHEADS)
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


def _module(path: Path, root: Path) -> str:
    name = ".".join(path.relative_to(root.parent).with_suffix("").parts)
    return name.removesuffix(".__init__")


def _imports(path: Path, name: str) -> set[str]:
    """The modules ``path`` imports, with ``from m import x`` read as both m and m.x."""
    found: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            found |= {a.name for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            package = name.split(".")[: -node.level] if node.level else []
            if path.name == "__init__.py" and node.level:
                package = name.split(".")[: len(name.split(".")) - node.level + 1]
            base = ".".join([*package, *([node.module] if node.module else [])])
            found |= {base} | {f"{base}.{a.name}" for a in node.names}
    return found


def sharing_files(root: Path = TESTS) -> list[Path]:
    """Every test file, in every folder, that imports tests.test_roadmap, or a module that
    does (at any depth), or names the fixtures (the #1966 grep)."""
    modules = {_module(p, root): p for p in root.rglob("*.py")}
    imports = {n: _imports(p, n) & modules.keys() for n, p in modules.items()}
    reach = {f"{root.name}.test_roadmap"}
    while new := {n for n, found in imports.items() if n not in reach and found & reach}:
        reach |= new
    named = {n for n, p in modules.items() if SHARING.search(p.read_text())}
    return sorted(modules[n] for n in reach | named if modules[n].name != Path(__file__).name)


def test_the_census_follows_imports_into_every_folder(tmp_path):
    """#1969: a file that reaches the fixtures through a helper, in a subfolder, is read."""
    root = tmp_path / "tests"
    (root / "legacy").mkdir(parents=True)
    files = {
        "__init__.py": "",
        "test_roadmap.py": "X = 1\n",
        "helpers.py": "from tests.test_roadmap import X\n",
        "more_helpers.py": "from tests import helpers\n",
        "test_direct.py": "import tests.test_roadmap\n",
        "test_other.py": "from tests.fixtures import draft\n",
        "legacy/__init__.py": "",
        "legacy/helpers.py": "from ..more_helpers import helpers\n",
        "legacy/test_deep.py": "from tests.legacy.helpers import helpers\n",
        "legacy/test_named.py": "OTHER_DAY = None\n",
        "legacy/test_alone.py": "from tests.legacy import test_named\n",
    }
    for name, text in files.items():
        (root / name).write_text(text)
    found = {p.relative_to(root).as_posix() for p in sharing_files(root)}
    assert found == {
        "test_roadmap.py",
        "helpers.py",
        "more_helpers.py",
        "test_direct.py",
        "legacy/helpers.py",
        "legacy/test_deep.py",
        "legacy/test_named.py",
    }


def test_every_fixed_day_the_sharing_files_spell_is_reserved():
    """A new fixed day in a sharing file must join RESERVED_DAYS."""
    files = sharing_files()
    missing = {}
    for path in files:
        if new := spelled_days(path.read_text()) - RESERVED_DAYS:
            missing[path.relative_to(TESTS).as_posix()] = sorted(new)
    read = ", ".join(p.relative_to(TESTS).as_posix() for p in files)
    assert missing == {}, f"the census read {len(files)} files: {read}"


# Days after ENG-412's that a sharing test reads (SLIP_DAY, after_beta(10), SHIP_ON...), by
# file. None of them is a basis's day, so each must stay unbacked: it never lands on a day
# a basis in its file can support, OTHER_DAY or a fixed date the file spells. (A reserved
# day spelled in another file backs nothing here: each test starts on an empty database.)
OFFSETS = {
    "test_alignment_reports.py": {20},
    "test_feedback_loop_plan_tables.py": {11},
    "test_roadmap_dates.py": {20},
    "test_roadmap_plan_tables.py": {4, 11, 46},
    "test_track_alerts.py": {9, 10, 11, 12, 15, 20},
    "test_tracks.py": {10, 20},
}
# A meeting found harmless, and why.
HARMLESS = {
    ("test_roadmap_dates.py", 20, "OTHER_DAY"): "SLIP_DAY's one test records no basis",
    ("test_roadmap_dates.py", 20, "2027-02-01"): "recorded in a test that has no SLIP_DAY",
}
OFFSET = re.compile(r"ENG_412_ON\)?\s*\+\s*timedelta\(days=(\d+)\)|after_beta\((\d+)\)")
FULL_DATE = re.compile(r"\bdate(?:time)?\((20\d\d),\s*(\d{1,2}),\s*(\d{1,2})")


def full_dates(text: str) -> set[date]:
    """Every fixed date with its year that ``text`` spells."""
    found = [*YEAR_FIRST.finditer(text)]
    days = {(int(m[1]), int(m[3]), int(m[4])) for m in found}
    days |= {(int(m[1]), int(m[2]), int(m[3])) for m in FULL_DATE.finditer(text)}
    out = set()
    for y, m, d in days:
        try:
            out.add(date(y, m, d))
        except ValueError:
            pass
    return out


def test_every_offset_from_eng_412_is_listed():
    """A new day derived from ENG-412's must join OFFSETS, so the sweep below checks it."""
    found: dict[str, set[int]] = {}
    for path in sharing_files():
        if days := {int(a or b) for a, b in OFFSET.findall(path.read_text())}:
            found[path.relative_to(TESTS).as_posix()] = days
    assert found == OFFSETS


def test_no_derived_day_meets_a_day_its_file_backs():
    """#1969: on any today for 800 days, at every sweep, a derived day stays unbacked."""
    start = date(2026, 12, 4)
    texts = {name: (TESTS / name).read_text() for name in OFFSETS}
    fixed = {name: full_dates(text) for name, text in texts.items()}
    met, used = [], set()
    for ahead, n in ((a, n) for a in AHEADS for n in range(800)):
        eng = eng_412_on(start + timedelta(days=n), ahead)
        for name, offsets in OFFSETS.items():
            backed = {d: str(d) for d in fixed[name]}
            if "OTHER_DAY" in texts[name]:
                backed[other_day_after(eng)] = "OTHER_DAY"
            backed[eng] = "ENG_412_DAY"
            for k in offsets:
                if (what := backed.get(eng + timedelta(days=k))) is None:
                    continue
                if (name, k, what) in HARMLESS:
                    used.add((name, k, what))
                else:
                    met.append(f"{start + timedelta(days=n)} +{ahead}: {name} +{k} meets {what}")
    assert met == []
    # An entry that never applies is dropped, so the list stays true.
    assert used == HARMLESS.keys()
