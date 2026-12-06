"""Who may see and do what on a Trip.

Every request about a Trip goes through viewer_for: it turns the signed-in
Caller into their Traveler on that Trip. A Caller who isn't on the Trip gets
None, and handlers answer that exactly like a Trip that doesn't exist, so the
API never reveals whether a Trip exists to someone who isn't on it.
"""

from dataclasses import dataclass

from travel_tabby_api import store
from travel_tabby_api.identity import Caller


@dataclass(frozen=True)
class Viewer:
    """Who is asking about a Trip, and as whom.

    Today these are the same Traveler. Preview as Traveler (#11) will let the
    Conductor ask as someone else, read-only.
    """

    trip: store.Trip
    traveler: store.Traveler
    """The signed-in person's own Traveler on this Trip."""

    @property
    def is_conductor(self) -> bool:
        return self.traveler.is_conductor


def viewer_for(caller: Caller, trip_id: str) -> Viewer | None:
    """The Caller's view of a Trip, or None if they aren't a Traveler on it (or it doesn't exist).

    Travelers are matched by email, so only an email Cognito has verified counts.
    """
    if not caller.email_verified:
        return None
    trip = store.get_trip(trip_id)
    if trip is None:
        return None
    traveler = next((t for t in trip.travelers if t.email.lower() == caller.email.lower()), None)
    if traveler is None:
        return None
    return Viewer(trip=trip, traveler=traveler)


def trips_for(caller: Caller) -> list[store.Trip]:
    """The Trips the Caller is a Traveler on, newest first. None for an unverified email."""
    if not caller.email_verified:
        return []
    return store.trips_for(caller.email)


def can_create_trip(caller: Caller) -> bool:
    """Only people on this stage's Conductor allow-list create Trips."""
    return caller.is_conductor
