"""Who may see and do what on a Trip.

Every request about a Trip goes through viewer_for: it turns the signed-in
Caller into their Traveler on that Trip. A Caller who isn't on the Trip gets
None, and handlers answer that exactly like a Trip that doesn't exist, so the
API never reveals whether a Trip exists to someone who isn't on it.
"""

from dataclasses import dataclass

from travel_tabby_api import store
from travel_tabby_api.identity import Caller


class PreviewRefused(Exception):
    """Someone other than the Trip's Conductor asked to preview as a Traveler."""


@dataclass(frozen=True)
class Viewer:
    """Who is asking about a Trip, and as whom."""

    trip: store.Trip
    traveler: store.Traveler
    """The Traveler whose view this is: the signed-in person's own, or, in a
    Conductor's preview, the Traveler being previewed. Handlers never need to
    know which: a preview runs exactly the code that Traveler's own request would."""

    @property
    def is_conductor(self) -> bool:
        return self.traveler.is_conductor


def viewer_for(caller: Caller, trip_id: str, preview_as: str | None = None) -> Viewer | None:
    """The Caller's view of a Trip, or None if they aren't a Traveler on it (or it doesn't exist).

    Travelers are matched by email, so only an email Cognito has verified counts.
    With preview_as (a Traveler's ID), the view is that Traveler's instead. Only the
    Conductor may preview (PreviewRefused otherwise), and only someone on the Trip (None otherwise).
    Writes during a preview are refused before this is ever called.
    """
    if not caller.email_verified:
        return None
    trip = store.get_trip(trip_id)
    if trip is None:
        return None
    traveler = next((t for t in trip.travelers if t.email and t.email.lower() == caller.email.lower()), None)
    if traveler is None:
        return None
    if preview_as is not None:
        if not traveler.is_conductor:
            raise PreviewRefused
        traveler = next((t for t in trip.travelers if t.id == preview_as), None)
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
