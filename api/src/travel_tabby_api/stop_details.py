"""The rules for a Stop (ADR 0008), checked before anything is saved.

Pure functions with no I/O, like repayment_details.py: a request body in,
clean values out, or BadRequest saying what's wrong.
"""

import re
from dataclasses import dataclass
from typing import Any

from travel_tabby_api.store import Stop, Trip
from travel_tabby_api.trip_details import BadRequest, checked_date, checked_name, expect_fields, required


@dataclass(frozen=True)
class Details:
    name: str
    arrival_date: str
    departure_date: str


FIELDS = {"name", "arrivalDate", "departureDate"}


def stop(body: Any, trip: Trip, others: list[Stop]) -> Details:
    """A Stop from an add or edit request. The whole Stop is sent every time.

    It must fall within the Trip's dates and overlap none of the Trip's other
    Stops (on an edit, `others` leaves out the Stop being edited). A shared day
    isn't an overlap: one Stop's departure date can be the next one's arrival date.
    """
    expect_fields(body, FIELDS)
    details = Details(
        name=checked_name(required(body, "name"), "name"),
        arrival_date=checked_date(required(body, "arrivalDate"), "arrivalDate"),
        departure_date=checked_date(required(body, "departureDate"), "departureDate"),
    )
    # Dates are YYYY-MM-DD text, so comparing the text compares the dates.
    if details.departure_date < details.arrival_date:
        raise BadRequest("departureDate can't be before arrivalDate")
    if details.arrival_date < trip.start_date or details.departure_date > trip.end_date:
        raise BadRequest(f"A Stop must fall within the Trip's dates, {trip.start_date} to {trip.end_date}")
    for other in sorted(others, key=lambda o: o.arrival_date):
        if details.arrival_date < other.departure_date and other.arrival_date < details.departure_date:
            raise BadRequest(f"This overlaps {other.name} ({other.arrival_date} to {other.departure_date})")
    return details


def check_trip_dates(start_date: str, end_date: str, stops: list[Stop]) -> None:
    """Refuse new Trip dates that would leave a Stop outside them, naming the first such Stop."""
    for stop in sorted(stops, key=lambda s: s.arrival_date):
        if stop.arrival_date < start_date or stop.departure_date > end_date:
            raise BadRequest(
                f"{stop.name} ({stop.arrival_date} to {stop.departure_date}) would fall outside the Trip's new dates"
            )


# Each Group Details field and the most characters it can hold.
GROUP_DETAILS_LIMITS = {
    "lodgingName": 100,
    "address": 300,
    "checkIn": 5,
    "checkOut": 5,
    "wifiName": 100,
    "wifiPassword": 100,
    "notes": 2000,
}
TIME_FIELDS = {"checkIn", "checkOut"}
# A plain 24-hour local time, HH:MM. No time zone: "15:00" means 3pm wherever the Stop is (ADR 0008).
TIME = re.compile(r"([01]\d|2[0-3]):[0-5]\d")


def group_details(body: Any) -> dict[str, str]:
    """A Stop's Group Details from a save request: every field is optional, and the
    whole set is sent every time. Only the fields filled in are kept."""
    expect_fields(body, set(GROUP_DETAILS_LIMITS))
    details = {}
    for name, value in body.items():
        if not isinstance(value, str):
            raise BadRequest(f"{name} must be text")
        value = value.strip()
        if value and name in TIME_FIELDS and not TIME.fullmatch(value):
            raise BadRequest(f"{name} must be a time like 15:00")
        if len(value) > GROUP_DETAILS_LIMITS[name]:
            raise BadRequest(f"{name} must be {GROUP_DETAILS_LIMITS[name]} characters or fewer")
        if value:
            details[name] = value
    return details
