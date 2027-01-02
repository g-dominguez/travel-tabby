"""The rules for a Traveler's details, checked before anything is saved.

Pure functions with no I/O, like trip_details.py: a request body in, clean
values out, or BadRequest saying what's wrong.
"""

import re
from dataclasses import dataclass
from datetime import date
from typing import Any

from travel_tabby_api.store import Expense, Repayment, Traveler
from travel_tabby_api.trip_details import BadRequest, checked_name, expect_fields, required


EMAIL_MAX = 254
"""The longest email address that can actually be delivered to."""


def roster_order(traveler: Traveler) -> tuple:
    """Sort key for listing Travelers: the Conductor first, then everyone else by name."""
    return (not traveler.is_conductor, traveler.name.lower())


def sign_in(traveler: Traveler) -> str:
    """Whether a Traveler can sign in yet, and whether they have: noEmail, notSignedIn or signedIn."""
    if traveler.email is None:
        return "noEmail"
    return "notSignedIn" if traveler.first_seen_at is None else "signedIn"


@dataclass(frozen=True)
class NewTraveler:
    name: str
    email: str | None


def new_traveler(body: Any) -> NewTraveler:
    """A Traveler to add, from an add request. The email may be left out or blank:
    the Conductor can add it once they have it."""
    expect_fields(body, {"name", "email"})
    email = body.get("email")
    blank = email is None or (isinstance(email, str) and not email.strip())
    return NewTraveler(name=checked_name(required(body, "name"), "name"), email=None if blank else _email(email))


@dataclass(frozen=True)
class Changes:
    name: str
    active: bool
    email: str | None


def changed(current: Traveler, body: Any) -> Changes:
    """A Traveler's details after an edit: only the fields sent change."""
    expect_fields(body, {"name", "active", "email"})
    active = body.get("active", current.active)
    if not isinstance(active, bool):
        raise BadRequest("active must be true or false")
    if current.is_conductor and not active:
        # Only the Conductor edits the roster, so this is them deactivating themselves.
        raise BadRequest("the Conductor can't be deactivated")
    email = _new_email(body["email"]) if "email" in body else current.email
    if current.is_conductor and email != current.email:
        # They sign in with it, and it's what makes them a Conductor: changing it locks them out.
        raise BadRequest("the Conductor's email can't be changed")
    if current.first_seen_at is not None and email != current.email:
        # It's how they sign in: changing it would cut them off.
        raise BadRequest("their email is locked because they've signed in")
    return Changes(name=checked_name(body.get("name", current.name), "name"), active=active, email=email)


def _new_email(value: Any) -> str:
    """An email set on an edit. It can be added or changed, but not taken away."""
    if value is None or (isinstance(value, str) and not value.strip()):
        raise BadRequest("email can't be removed")
    return _email(value)


def _email(value: Any) -> str:
    """Something@somewhere.tld, lowercased: one person, however the address is typed.
    Deliberately loose: the real test is whether a sign-in code arrives."""
    email = value.strip().lower() if isinstance(value, str) else ""
    if len(email) > EMAIL_MAX or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise BadRequest("email must be an email address like theo@example.com")
    return email


def check_deletable(traveler: Traveler, travelers: list[Traveler], expenses: list[Expense], repayments: list[Repayment], currency: str) -> None:
    """Raise BadRequest unless this Traveler can be deleted: only once deactivated,
    and never with any money history. The error names what to fix first, and who can:
    only its Payer changes an Expense, and only its recipient a Repayment (ADR 0012)."""
    if traveler.is_conductor:
        raise BadRequest("the Conductor can't be deleted")
    if traveler.active:
        raise BadRequest("Deactivate them first.")
    conductor = next(t for t in travelers if t.is_conductor)
    # Those saved before ADR 0012 have no Payer or recipient: it was the Conductor.
    payer = {e.id: e.payer_id or conductor.id for e in expenses}
    recipient = {r.id: r.recipient_id or conductor.id for r in repayments}

    # Nobody else can change what they paid or received, and they can't while deactivated,
    # so these keep them on the Trip whatever else is cleared.
    paid = sorted((e for e in expenses if payer[e.id] == traveler.id), key=lambda e: e.date_charged)
    received = sorted((r for r in repayments if recipient[r.id] == traveler.id), key=lambda r: r.date)
    kept = []
    if paid:
        kept.append("paid for: " + ", ".join(e.description for e in paid))
    if received:
        kept.append("received Repayments: " + _repayments(received, currency))
    if kept:
        raise BadRequest("They " + " and ".join(kept) + ", so they stay on the Trip, deactivated.")

    # Everything else can be cleared by whoever paid or received it: the Conductor first, then the others in roster order.
    shared = sorted((e for e in expenses if any(s.traveler_id == traveler.id for s in e.shares)), key=lambda e: e.date_charged)
    sent = sorted((r for r in repayments if r.traveler_id == traveler.id), key=lambda r: r.date)
    fixes = []
    for other in sorted(travelers, key=roster_order):
        theirs = [e for e in shared if payer[e.id] == other.id]
        to_them = [r for r in sent if recipient[r.id] == other.id]
        ask = "" if other.is_conductor else f"Ask {other.name} to "
        if theirs:
            fixes.append(_capitalised(f"{ask}remove them from: ") + ", ".join(e.description for e in theirs) + ".")
        if to_them:
            fixes.append(_capitalised(f"{ask}delete their Repayments: ") + _repayments(to_them, currency) + ".")
    if fixes:
        raise BadRequest(" ".join(fixes))


def _capitalised(text: str) -> str:
    return text[0].upper() + text[1:]


def _repayments(repayments: list[Repayment], currency: str) -> str:
    """Repayments as "50.00 USD on Mar 3, 2027, 1,234.50 USD on Apr 1, 2027"."""
    return ", ".join(f"{_amount(r.amount, currency)} on {_day(r.date)}" for r in repayments)


def _amount(cents: int, currency: str) -> str:
    """1234 cents as "12.34 USD"."""
    return f"{cents // 100:,}.{cents % 100:02d} {currency}"  # whole cents: no float rounding


def _day(iso: str) -> str:
    """2027-03-03 as "Mar 3, 2027"."""
    day = date.fromisoformat(iso)
    return f"{day:%b} {day.day}, {day.year}"
