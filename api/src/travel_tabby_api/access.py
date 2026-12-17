"""Who may see and do what on a Trip.

Every request about a Trip goes through viewer_for: it turns the signed-in
Caller into their Traveler on that Trip. A Caller who isn't on the Trip gets
None, and handlers answer that exactly like a Trip that doesn't exist, so the
API never reveals whether a Trip exists to someone who isn't on it.
"""

from dataclasses import dataclass
from typing import Protocol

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
    Conductor's preview, the Traveler being previewed. A preview runs the same
    code as that Traveler's own request, with one difference: it never shows
    their Private items (ADR 0009)."""
    is_preview: bool = False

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
    return Viewer(trip=trip, traveler=traveler, is_preview=preview_as is not None)


def trips_for(caller: Caller) -> list[store.Trip]:
    """The Trips the Caller is a Traveler on, newest first. None for an unverified email."""
    if not caller.email_verified:
        return []
    return store.trips_for(caller.email)


def can_create_trip(caller: Caller) -> bool:
    """Only people on this stage's Conductor allow-list create Trips."""
    return caller.is_conductor


class Authored(Protocol):
    """Anything a Traveler writes for themselves (ADR 0009): a Personal Note or one of their own Checklist items."""

    author_id: str
    shared: bool


def can_see(viewer: Viewer, item: Authored) -> bool:
    """The one visibility rule for Private and Shared items: a Shared item is seen by everyone
    on the Trip, a Private one only by its author, and never in a preview, not even of the author.
    Someone who can't see an item is answered as if it weren't there."""
    if item.author_id not in {t.id for t in viewer.trip.travelers}:
        return False  # its author is gone from the Trip, and so is it
    if item.shared:
        return True
    return is_own(viewer, item.author_id) and not viewer.is_preview


def is_own(viewer: Viewer, author_id: str) -> bool:
    """Whether the viewer is the author: only they write, edit or switch an item, not even the Conductor."""
    return author_id == viewer.traveler.id


def can_delete(viewer: Viewer, item: Authored) -> bool:
    """Who may delete an item they can see: its author, and the Conductor if it's Shared.
    Whether they can write anything at the moment is can_write."""
    return is_own(viewer, item.author_id) or (viewer.is_conductor and item.shared)


def can_write(viewer: Viewer) -> bool:
    """Whether the viewer can write anything of their own: not in a preview, which is
    read-only, and not once deactivated, though they can still read everything they could."""
    return viewer.traveler.active and not viewer.is_preview


def sees_everyones_ticks(viewer: Viewer) -> bool:
    """Whether the viewer sees who has ticked each Group Item: only the Conductor, to follow up,
    and not in a preview, which shows only the previewed Traveler's own ticks (ADR 0009)."""
    return viewer.is_conductor and not viewer.is_preview
