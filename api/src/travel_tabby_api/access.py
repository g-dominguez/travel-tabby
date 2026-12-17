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


def own_note(viewer: Viewer, notes: list[store.PersonalNote]) -> store.PersonalNote | None:
    """The viewer's own Personal Note among these, if they may see it: a preview
    shows it only if it's Shared, since Private means only its author."""
    mine = next((n for n in notes if n.author_id == viewer.traveler.id), None)
    if mine is None or (viewer.is_preview and not mine.shared):
        return None
    return mine


def trips_for(caller: Caller) -> list[store.Trip]:
    """The Trips the Caller is a Traveler on, newest first. None for an unverified email."""
    if not caller.email_verified:
        return []
    return store.trips_for(caller.email)


def can_create_trip(caller: Caller) -> bool:
    """Only people on this stage's Conductor allow-list create Trips."""
    return caller.is_conductor


def others_shared_notes(viewer: Viewer, notes: list[store.PersonalNote]) -> list[store.PersonalNote]:
    """The other Travelers' Shared notes among these: everyone on the Trip reads them.
    Private ones are never among them, whoever is asking."""
    return [n for n in notes if n.shared and n.author_id != viewer.traveler.id]


def can_write_note(viewer: Viewer, author_id: str) -> bool:
    """Only a note's author writes, edits or switches it: not the Conductor, not anyone else."""
    return author_id == viewer.traveler.id


def can_delete_note(viewer: Viewer, note: store.PersonalNote) -> bool | None:
    """Whether the viewer may delete this note: its author may, and the Conductor may if
    it's Shared. None means the viewer mustn't even learn it exists: someone else's Private
    note, which is answered exactly like a note that isn't there."""
    if note.author_id == viewer.traveler.id:
        return True
    if not note.shared:
        return None
    return viewer.is_conductor


def can_write(viewer: Viewer) -> bool:
    """Whether the viewer can write anything of their own: not in a preview, which is
    read-only, and not once deactivated, though they can still read everything they could."""
    return viewer.traveler.active and not viewer.is_preview
