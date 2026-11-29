"""#1763: the one name rule (members/names.py display_name), case by case from one table the
web's helper (web/lib/names.ts) is tested against too (docs/contracts/api-person-name-cases.json).

Test card: protects=a person with no name reads by the email's local part split on . _ - +,
digits and a plus tag dropped, each word capitalised; the email alone when nothing usable is
left; fails_when=the derivation keeps digits or the plus tag, or names "a1@example.com" "A";
no_claim=where the label is shown (the web's specs)."""

import json
from pathlib import Path

import pytest

from oracle.members.names import display_name

CASES = json.loads((Path(__file__).parent / "fixtures" / "person_name_cases.json").read_text())


@pytest.mark.parametrize("c", CASES, ids=[c["case"] for c in CASES])
def test_display_name_follows_the_shared_table(c):
    """Each row of the shared table names its person as the issue decided."""
    assert display_name(c["email"], c["name"]) == c["label"]
