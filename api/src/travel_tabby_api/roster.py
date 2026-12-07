"""The rules for a Traveler's details, checked before anything is saved.

Pure functions with no I/O, like trip_details.py: a request body in, clean
values out, or BadRequest saying what's wrong.
"""

import re
from dataclasses import dataclass
from typing import Any

from travel_tabby_api.store import Traveler
from travel_tabby_api.trip_details import BadRequest, checked_name, expect_fields, required


EMAIL_MAX = 254
"""The longest email address that can actually be delivered to."""


def roster_order(traveler: Traveler) -> tuple:
    """Sort key for listing Travelers: the Conductor first, then everyone else by name."""
    return (not traveler.is_conductor, traveler.name.lower())


@dataclass(frozen=True)
class NewTraveler:
    name: str
    email: str


def new_traveler(body: Any) -> NewTraveler:
    """A Traveler to add, from an add request."""
    expect_fields(body, {"name", "email"})
    return NewTraveler(name=checked_name(required(body, "name"), "name"), email=_email(required(body, "email")))


@dataclass(frozen=True)
class Changes:
    name: str
    active: bool


def changed(current: Traveler, body: Any) -> Changes:
    """A Traveler's details after an edit: only the fields sent change."""
    expect_fields(body, {"name", "active"})
    active = body.get("active", current.active)
    if not isinstance(active, bool):
        raise BadRequest("active must be true or false")
    if current.is_conductor and not active:
        # Only the Conductor edits the roster, so this is them deactivating themselves.
        raise BadRequest("the Conductor can't be deactivated")
    return Changes(name=checked_name(body.get("name", current.name), "name"), active=active)


def _email(value: Any) -> str:
    """Something@somewhere.tld, lowercased: one person, however the address is typed.
    Deliberately loose: the real test is whether a sign-in code arrives."""
    email = value.strip().lower() if isinstance(value, str) else ""
    if len(email) > EMAIL_MAX or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise BadRequest("email must be an email address like theo@example.com")
    return email
