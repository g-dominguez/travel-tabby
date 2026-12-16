"""The rules for a Plan (ADR 0008), checked before anything is saved.

Pure functions with no I/O, like stop_details.py: a request body in, clean
values out, or BadRequest saying what's wrong.
"""

from dataclasses import dataclass
from typing import Any

from travel_tabby_api.stop_details import TIME
from travel_tabby_api.trip_details import BadRequest, checked_date, checked_name, expect_fields, required


@dataclass(frozen=True)
class Details:
    title: str
    date: str
    time: str
    place: str
    note: str
    travel: bool


FIELDS = {"title", "date", "time", "place", "note", "travel"}
# The optional text fields and the most characters each can hold.
TEXT_LIMITS = {"place": 300, "note": 2000}


def plan(body: Any) -> Details:
    """A Plan from an add or edit request. The whole Plan is sent every time.

    Only the title and date are required. The date isn't limited to the Trip's
    dates: a meetup the day before is fine. The time is a plain local time with
    no time zone (ADR 0008). Optional text left blank is kept as "".
    """
    expect_fields(body, FIELDS)
    time = _text(body, "time")
    if time and not TIME.fullmatch(time):
        raise BadRequest("time must be a time like 19:00")
    travel = body.get("travel", False)
    if not isinstance(travel, bool):
        raise BadRequest("travel must be true or false")
    return Details(
        title=checked_name(required(body, "title"), "title"),
        date=checked_date(required(body, "date"), "date"),
        time=time,
        place=_text(body, "place", TEXT_LIMITS["place"]),
        note=_text(body, "note", TEXT_LIMITS["note"]),
        travel=travel,
    )


def _text(body: dict, field: str, limit: int | None = None) -> str:
    value = body.get(field, "")
    if not isinstance(value, str):
        raise BadRequest(f"{field} must be text")
    value = value.strip()
    if limit is not None and len(value) > limit:
        raise BadRequest(f"{field} must be {limit} characters or fewer")
    return value
