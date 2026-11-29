"""The one name rule for people in Oracle's pickers and labels (C2).

A member may have a name (A5: set by them, an owner, or their invite); without one,
``first.last@example.com`` reads "First Last". Every person picker a non-owner uses
(``GET /v1/people``) and every "<name> asks" label take their name from here.
"""

import re

_PARTS = re.compile(r"[._-]+")
_DIGITS = re.compile(r"[0-9]+")


def display_name(email: str, name: str | None = None) -> str:
    """The member's own name when set (A5); else derived from the email's local part (#1763):
    anything after "+" dropped, split on ".", "_" and "-", digits dropped, each word
    capitalised ("ana.example+news@example.com" -> "Ana Example"). The email itself when no
    word of two letters is left ("a1@example.com"). Derived for display only, never stored."""
    if name and name.strip():
        return name.strip()
    local = email.split("@", 1)[0].split("+", 1)[0]
    words = [w for w in (_DIGITS.sub("", p) for p in _PARTS.split(local)) if w]
    if not any(len(w) > 1 for w in words):
        return email
    return " ".join(w[:1].upper() + w[1:] for w in words)


def deciders_of(people: dict, ids) -> dict:
    """An item read's deciders (#1763): their names and, in the same order, their emails;
    ``people`` maps a member's id to (name, email)."""
    who = [people[i] for i in ids if i in people]
    return {"deciders": [n for n, _ in who], "decider_emails": [m for _, m in who]}


async def emails_of(db, ids) -> dict:
    """Each member of ``ids`` by their email, in one read, to show beside the name (#1763);
    the read is the caller's tenant session, so only the company's own members."""
    from sqlalchemy import select

    from oracle.auth.models import User

    if not ids:
        return {}
    return dict((await db.execute(select(User.id, User.email).where(User.id.in_(ids)))).all())


async def names_of(db, ids) -> dict:
    """Each member of ``ids`` named by :func:`display_name`, in one read; none for no ids."""
    from sqlalchemy import select

    from oracle.auth.models import User

    if not ids:
        return {}
    users = await db.scalars(select(User).where(User.id.in_(ids)))
    return {u.id: display_name(u.email, u.name) for u in users}
