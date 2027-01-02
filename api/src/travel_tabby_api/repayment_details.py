"""The rules for a Repayment, checked before anything is saved.

Pure functions with no I/O, like expense_details.py: a request body and the
Trip's Travelers in, clean values out, or BadRequest saying what's wrong.
"""

from dataclasses import dataclass
from typing import Any

from travel_tabby_api.store import Traveler
from travel_tabby_api.trip_details import BadRequest, checked_date, expect_fields, required

METHOD_MAX = 50
NOTE_MAX = 2000


@dataclass(frozen=True)
class Details:
    traveler_id: str
    amount: int
    date: str
    method: str
    note: str


FIELDS = {"travelerId", "amount", "date", "method", "note"}
SELF = "a Repayment can't be from you to yourself"


def repayment(body: Any, travelers: list[Traveler], recipient: str, was_from: str | None = None) -> Details:
    """A Repayment from an add or edit request. The whole Repayment is sent every time.

    recipient: who received it, and so records it (ADR 0012). It can be from any
    active Traveler on the Trip but them. A deactivated one gets no new Repayment
    until reactivated, but keeps the ones they have: was_from, on an edit, is who
    the Repayment was from until now.
    It can be more than they owe: the line then flips, and the recipient owes them the extra.
    """
    expect_fields(body, FIELDS)
    traveler = next((t for t in travelers if t.id == required(body, "travelerId")), None)
    if traveler is None:
        raise BadRequest("a Repayment must be from a Traveler on this Trip")
    if traveler.id == recipient:
        raise BadRequest(SELF)
    if not traveler.active and traveler.id != was_from:
        raise BadRequest(f"{traveler.name} is deactivated, so can't get a new Repayment. Reactivate them first.")
    amount = required(body, "amount")
    # bool is a subclass of int in Python (True == 1), so rule it out explicitly.
    if not isinstance(amount, int) or isinstance(amount, bool) or amount <= 0:
        raise BadRequest("amount must be a positive whole number of cents")
    return Details(
        traveler_id=traveler.id,
        amount=amount,
        date=checked_date(required(body, "date"), "date"),
        method=_text(body.get("method", ""), "method", METHOD_MAX),
        note=_text(body.get("note", ""), "note", NOTE_MAX),
    )


def _text(value: Any, field: str, limit: int) -> str:
    if not isinstance(value, str):
        raise BadRequest(f"{field} must be text")
    if len(value.strip()) > limit:
        raise BadRequest(f"{field} must be {limit} characters or fewer")
    return value.strip()
