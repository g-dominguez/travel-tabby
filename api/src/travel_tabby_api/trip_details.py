"""The rules for a Trip's details, checked before anything is saved.

Pure functions with no I/O: a request body in, clean values out, or
BadRequest with a message that says what's wrong in plain words.
"""

import re
from dataclasses import dataclass
from datetime import date
from typing import Any

NAME_MAX = 100
HOW_TO_PAY_MAX = 2000


class BadRequest(ValueError):
    """The request's details break a rule. The message says which."""


@dataclass(frozen=True)
class Details:
    """What the Conductor can set on a Trip. The Trip Currency only at creation."""

    name: str
    start_date: str
    end_date: str
    how_to_pay: str


@dataclass(frozen=True)
class NewTrip:
    details: Details
    currency: str
    conductor_name: str


def new_trip(body: Any) -> NewTrip:
    """A new Trip's details from a create request."""
    expect_fields(body, {"name", "startDate", "endDate", "currency", "howToPay", "conductorName"})
    return NewTrip(
        details=_details(
            name=required(body, "name"),
            start_date=required(body, "startDate"),
            end_date=required(body, "endDate"),
            how_to_pay=body.get("howToPay", ""),
        ),
        currency=_currency(required(body, "currency")),
        conductor_name=checked_name(required(body, "conductorName"), "conductorName"),
    )


def edited(current: Details, body: Any) -> Details:
    """A Trip's details after an edit: only the fields sent change."""
    if isinstance(body, dict) and "currency" in body:
        raise BadRequest("the Trip Currency can't be changed")
    expect_fields(body, {"name", "startDate", "endDate", "howToPay"})
    return _details(
        name=body.get("name", current.name),
        start_date=body.get("startDate", current.start_date),
        end_date=body.get("endDate", current.end_date),
        how_to_pay=body.get("howToPay", current.how_to_pay),
    )


def _details(*, name: Any, start_date: Any, end_date: Any, how_to_pay: Any) -> Details:
    start = _date(start_date, "startDate")
    end = _date(end_date, "endDate")
    if end < start:
        raise BadRequest("endDate can't be before startDate")
    if not isinstance(how_to_pay, str):
        raise BadRequest("howToPay must be text")
    if len(how_to_pay) > HOW_TO_PAY_MAX:
        raise BadRequest(f"howToPay must be {HOW_TO_PAY_MAX} characters or fewer")
    return Details(name=checked_name(name, "name"), start_date=start_date, end_date=end_date, how_to_pay=how_to_pay.strip())


def expect_fields(body: Any, allowed: set[str]) -> None:
    if not isinstance(body, dict):
        raise BadRequest("the request body must be a JSON object")
    for field in body:
        if field not in allowed:
            raise BadRequest(f"unexpected field: {field}")


def required(body: dict, field: str) -> Any:
    if field not in body:
        raise BadRequest(f"{field} is required")
    return body[field]


def checked_name(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise BadRequest(f"{field} is required")
    if len(value.strip()) > NAME_MAX:
        raise BadRequest(f"{field} must be {NAME_MAX} characters or fewer")
    return value.strip()


def checked_date(value: Any, field: str) -> str:
    """A real calendar date written YYYY-MM-DD, kept as that text."""
    _date(value, field)
    return value


def _date(value: Any, field: str) -> date:
    """A real calendar date written YYYY-MM-DD (so 2027-02-30 is refused)."""
    try:
        if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError
        return date.fromisoformat(value)
    except ValueError:
        raise BadRequest(f"{field} must be a date like 2027-06-01") from None


def _currency(value: Any) -> str:
    """An ISO 4217-style code: three letters, stored uppercase."""
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z]{3}", value.strip()):
        raise BadRequest("currency must be a 3-letter code like USD")
    return value.strip().upper()
