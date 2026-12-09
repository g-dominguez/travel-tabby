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


def repayment(body: Any, travelers: list[Traveler]) -> Details:
    """A Repayment from an add or edit request. The whole Repayment is sent every time.

    It can be from any Traveler on the Trip but the Conductor, deactivated ones
    too: they may still owe money and pay it back. It can be more than they owe:
    the extra shows as a Credit.
    """
    expect_fields(body, FIELDS)
    traveler = next((t for t in travelers if t.id == required(body, "travelerId")), None)
    if traveler is None:
        raise BadRequest("a Repayment must be from a Traveler on this Trip")
    if traveler.is_conductor:
        raise BadRequest("the Conductor has no Balance, so can't repay themselves")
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
