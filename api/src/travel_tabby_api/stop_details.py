"""The rules for a Stop (ADR 0008), checked before anything is saved.

Pure functions with no I/O, like repayment_details.py: a request body in,
clean values out, or BadRequest saying what's wrong.
"""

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
