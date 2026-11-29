"""#1894, #1960 round 4: text the API builds with a PRD plan milestone's own number ("M1") reads
the milestone by one rule (``oracle.simple.roadmap_codes.milestone_words``): its roadmap-wide
code when it has one, else its own number only when no other milestone holds it, else its name
alone. The suggestion basis ("Placed inside M1 Prove it by the PRD's order ...") is read
through it when the roadmap and the Inbox serve it (``suggestions.placed_basis``).

Test cards (protects / fails_when / no_claim):

- test_words_use_the_roadmap_code: protects=a plan milestone the roadmap lists reads its
  roadmap code; fails_when=it keeps its own number.
- test_words_keep_a_free_own_number: protects=an own number no milestone holds is kept.
- test_words_drop_a_held_own_number: protects=a plan milestone whose own number is another
  milestone's roadmap code reads its name alone; fails_when=M1 names two milestones.
- test_basis_reads_the_rule: protects=the basis sentence carries those words, the rest kept;
  no_claim=the web (the mock spec ms-one-number.spec.ts covers it).
"""

from oracle.simple.roadmap_codes import milestone_words
from oracle.simple.suggestions import placed_basis

BASIS = "Placed inside M1 Prove it by the PRD's order (Nov 2 – Nov 27)."  # noqa: RUF001


def test_words_use_the_roadmap_code():
    assert milestone_words("M1", "Prove it", "M3", {"M1", "M3"}) == "M3 Prove it"


def test_words_keep_a_free_own_number():
    assert milestone_words("M7", "Prove it", None, {"M1", "M2"}) == "M7 Prove it"


def test_words_drop_a_held_own_number():
    assert milestone_words("M1", "Prove it", None, {"M1", "M2"}) == "Prove it"
    assert milestone_words("m1", "M1 · Prove it", None, {"M1"}) == "Prove it"


def test_basis_reads_the_rule():
    none = lambda *_: None  # noqa: E731
    assert placed_basis(BASIS, none, {"M1"}) == (
        "Placed inside Prove it by the PRD's order (Nov 2 – Nov 27)."  # noqa: RUF001
    )
    assert placed_basis(BASIS, lambda *_: "M4", {"M1", "M4"}).startswith(
        "Placed inside M4 Prove it by"
    )
    assert placed_basis(BASIS, none, {"M2"}) == BASIS
    assert placed_basis("From the plan's span.", none, {"M1"}) == "From the plan's span."
