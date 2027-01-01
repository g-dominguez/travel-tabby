"""Who may see and do what on a Trip.

Every request about a Trip goes through viewer_for: it turns the signed-in
Caller into their Traveler on that Trip. A Caller who isn't on the Trip gets
None, and handlers answer that exactly like a Trip that doesn't exist, so the
API never reveals whether a Trip exists to someone who isn't on it.

This module is also the one place that decides what a Viewer sees of the Trip's
money and roster (issue #148). It returns the data itself, narrowed to what the
Viewer may see, so a route only fetches from the store and serialises the answer.
"""

from dataclasses import dataclass, replace
from enum import Enum
from typing import Protocol

from travel_tabby_api import money, roster, store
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


class Action(Enum):
    """A write to something of a Traveler's own: one of their Authored items, or their tick on a Group Item."""

    EDIT = "edit"
    DELETE = "delete"
    TICK = "tick"


class WriteOutcome(Enum):
    """What becomes of a write. A route turns each into its response."""

    ALLOWED = "allowed"
    NOT_FOUND = "not found"
    NOT_AUTHOR = "not author"
    DEACTIVATED = "deactivated"


def write_decision(viewer: Viewer, action: Action, item: Authored | None = None) -> WriteOutcome:
    """The one decision for every write to a Traveler's own things (issue #149), checked in
    this order because the order matters: an item the viewer can't see is NOT_FOUND before
    anything else, so a "not the author" answer never gives away that someone's Private item
    exists. Then only its author edits it, and its author or, if it's Shared, the Conductor
    deletes it. Last, the viewer must be able to write at all: not deactivated, not in a preview.
    A tick is on the viewer's own copy of a Group Item, so it needs no item, only that last rule."""
    if action is not Action.TICK:
        if item is None:
            raise ValueError(f"{action.value} needs the item it's on: look it up, and answer a missing one as not found")
        if not can_see(viewer, item):
            return WriteOutcome.NOT_FOUND
        allowed = is_own(viewer, item.author_id) if action is Action.EDIT else can_delete(viewer, item)
        if not allowed:
            return WriteOutcome.NOT_AUTHOR
    if not can_write(viewer):
        return WriteOutcome.DEACTIVATED
    return WriteOutcome.ALLOWED


def expense_write_decision(viewer: Viewer, expense: store.Expense) -> WriteOutcome:
    """Whether the viewer may edit or delete an Expense (ADR 0012), in write_decision's order: one
    they can't see is NOT_FOUND, so the answer never gives away that it exists. Then only its
    Payer changes it, not even the Conductor with a Share in it. Last, the Payer must be able to write."""
    if expense_for(viewer, expense) is None:
        return WriteOutcome.NOT_FOUND
    if payer_of(viewer.trip, expense) != viewer.traveler.id:
        return WriteOutcome.NOT_AUTHOR
    return WriteOutcome.ALLOWED if can_write(viewer) else WriteOutcome.DEACTIVATED


def repayment_write_decision(viewer: Viewer, repayment: store.Repayment) -> WriteOutcome:
    """Whether the viewer may edit or delete a Repayment (ADR 0012): as expense_write_decision,
    with its recipient, who recorded it, in place of the Payer."""
    if repayment_for(viewer, repayment) is None:
        return WriteOutcome.NOT_FOUND
    if recipient_of(viewer.trip, repayment) != viewer.traveler.id:
        return WriteOutcome.NOT_AUTHOR
    return WriteOutcome.ALLOWED if can_write(viewer) else WriteOutcome.DEACTIVATED


def sees_everyones_ticks(viewer: Viewer) -> bool:
    """Whether the viewer sees who has ticked each Group Item: only the Conductor, to follow up,
    and not in a preview, which shows only the previewed Traveler's own ticks (ADR 0009)."""
    return viewer.is_conductor and not viewer.is_preview


@dataclass(frozen=True)
class ExpenseForTraveler:
    """An Expense as someone with a Share in it, but who didn't pay it, sees it. There is
    deliberately no field for other Travelers' Shares or the private note: what isn't here
    can't be shown."""

    id: str
    description: str
    date_charged: str
    category: str
    total: int
    share: store.Share
    """The one Share shown: the viewer's own, or in a preview of an Expense the Conductor
    didn't pay, the Conductor's own (see expense_for)."""
    paid_by: str
    """The Payer's Traveler ID: who this Share is owed to."""
    booking_ref: str
    last_updated: str


def expenses_for(viewer: Viewer, expenses: list[store.Expense]) -> list[store.Expense] | list[ExpenseForTraveler]:
    """The Expenses the viewer may see, in the order given (expense_for says which and how)."""
    return [seen for seen in (expense_for(viewer, e) for e in expenses) if seen is not None]


def some_hidden_in_preview(viewer: Viewer, expenses: list[store.Expense]) -> bool:
    """Whether a preview leaves out any of the previewed Traveler's Expenses because the Conductor
    isn't in them, so the app can say "Some of Sam's Expenses aren't shown in a preview"."""
    return viewer.is_preview and any(_is_in(viewer.traveler.id, e, viewer.trip) and not _conductor_is_in(e, viewer.trip) for e in expenses)


def expense_for(viewer: Viewer, expense: store.Expense) -> store.Expense | ExpenseForTraveler | None:
    """One Expense as the viewer may see it, or None if they may not see it at all (ADR 0012).
    The Conductor is no one special here: the Payer sees it in full, and anyone else with a Share
    sees only their own.

    A preview never shows more than the Conductor could see themselves: only Expenses the
    Conductor is also in or paid, one the Conductor didn't pay exactly as the Conductor sees it
    (only their own Share), and never the private note, as it never shows Private items (ADR 0009)."""
    if viewer.is_preview and not _conductor_is_in(expense, viewer.trip):
        return None
    payer = payer_of(viewer.trip, expense)
    if viewer.is_preview and payer != _conductor_of(viewer.trip):
        conductor = next(t for t in viewer.trip.travelers if t.is_conductor)
        return expense_for(Viewer(trip=viewer.trip, traveler=conductor), expense)
    if payer == viewer.traveler.id:
        return replace(expense, private_note="") if viewer.is_preview else expense
    share = _share_of(expense, viewer.traveler)
    if share is None:
        return None
    return ExpenseForTraveler(
        id=expense.id,
        description=expense.description,
        date_charged=expense.date_charged,
        category=expense.category,
        total=expense.total,
        share=share,
        paid_by=payer,
        booking_ref=expense.booking_ref,
        last_updated=expense.last_updated,
    )


@dataclass(frozen=True)
class LinkedPrice:
    """What a Stop or Plan shows of the Expense linked to it."""

    id: str
    description: str
    total: int
    my_share: int | None
    """The viewer's own Share, or None if they have none or it isn't shown."""


def linked_price(viewer: Viewer, expense: store.Expense) -> LinkedPrice | None:
    """What the viewer sees of a Stop's or Plan's linked Expense: nothing at all, not even that
    there is one, unless expense_for lets them see the Expense. my_share is the viewer's own Share
    only where expense_for shows it; a preview never labels the Conductor's Share as the previewed Traveler's."""
    seen = expense_for(viewer, expense)
    if seen is None:
        return None
    if isinstance(seen, ExpenseForTraveler):
        share = seen.share if seen.share.traveler_id == viewer.traveler.id else None
    else:
        share = _share_of(seen, viewer.traveler)
    return LinkedPrice(
        id=expense.id,
        description=expense.description,
        total=expense.total,
        my_share=share.amount if share is not None else None,
    )


@dataclass(frozen=True)
class RepaymentFrom:
    """A Repayment as its recipient sees it: with who it was from."""

    repayment: store.Repayment
    name: str


@dataclass(frozen=True)
class RepaymentTo:
    """A Repayment as its sender sees it: with who it went to."""

    repayment: store.Repayment
    name: str


def repayments_for(viewer: Viewer, repayments: list[store.Repayment]) -> list[RepaymentFrom | RepaymentTo]:
    """The Repayments the viewer may see, in the order given (repayment_for says which and how)."""
    return [seen for seen in (repayment_for(viewer, r) for r in repayments) if seen is not None]


def repayment_for(viewer: Viewer, repayment: store.Repayment) -> RepaymentFrom | RepaymentTo | None:
    """One Repayment as the viewer may see it, or None if they may not see it at all (ADR 0012):
    only its sender and its recipient see it, the Conductor no differently from anyone else.
    A preview shows only those between the previewed Traveler and the Conductor."""
    sender, recipient = repayment.traveler_id, recipient_of(viewer.trip, repayment)
    me = viewer.traveler.id
    if me not in (sender, recipient):
        return None
    other = recipient if me == sender else sender
    if viewer.is_preview and other != _conductor_of(viewer.trip):
        return None
    name = _name_of(viewer.trip, other)
    return RepaymentTo(repayment, name=name) if me == sender else RepaymentFrom(repayment, name=name)


def recipient_of(trip: store.Trip, repayment: store.Repayment) -> str:
    """Who received a Repayment. One saved before ADR 0012 has no recipient: it went to the Conductor."""
    return repayment.recipient_id or _conductor_of(trip)


@dataclass(frozen=True)
class Line:
    """The viewer's Balance with one other person, netted (ADR 0012)."""

    traveler_id: str
    name: str
    balance: int
    """Positive: the viewer owes them. Negative: they owe the viewer. Zero: settled up."""


def lines_for(viewer: Viewer, expenses: list[store.Expense], repayments: list[store.Repayment]) -> list[Line]:
    """The viewer's line with each person they've shared money with, in roster order: someone
    paid for the other, or sent the other a Repayment. Only the viewer's own lines, so nobody,
    the Conductor included, sees a Balance between two other people. A preview shows only the
    previewed Traveler's line with the Conductor."""
    me = viewer.traveler.id
    paid = [money.Expense(e.total, [money.Share(s.traveler_id, s.amount) for s in e.shares], payer=payer_of(viewer.trip, e)) for e in expenses]
    sent = [money.Repayment(sender=r.traveler_id, recipient=recipient_of(viewer.trip, r), amount=r.amount) for r in repayments]
    others = {s.traveler for e in paid if e.payer == me for s in e.shares} | {e.payer for e in paid if any(s.traveler == me for s in e.shares)}
    others |= {r.recipient for r in sent if r.sender == me} | {r.sender for r in sent if r.recipient == me}
    others.discard(me)
    if viewer.is_preview:
        others &= {_conductor_of(viewer.trip)}
    return [
        Line(traveler_id=t.id, name=t.name, balance=money.pair_balance(me, t.id, paid, sent))
        for t in sorted(viewer.trip.travelers, key=roster.roster_order)
        if t.id in others
    ]


def roster_detail_for(viewer: Viewer) -> list[store.Traveler] | None:
    """Every Traveler on the Trip, deactivated ones too, with their email, active flag and
    Sign-in Status: only for the Conductor, to manage them. None for anyone else."""
    if not viewer.is_conductor:
        return None
    return list(viewer.trip.travelers)


def payer_of(trip: store.Trip, expense: store.Expense) -> str:
    """Who paid an Expense. One saved before Payers existed has none: the Conductor paid it (ADR 0012)."""
    return expense.payer_id or _conductor_of(trip)


def _is_in(traveler_id: str, expense: store.Expense, trip: store.Trip) -> bool:
    """Whether the Traveler paid the Expense or has a Share in it."""
    return payer_of(trip, expense) == traveler_id or any(s.traveler_id == traveler_id for s in expense.shares)


def _conductor_is_in(expense: store.Expense, trip: store.Trip) -> bool:
    return _is_in(_conductor_of(trip), expense, trip)


def _name_of(trip: store.Trip, traveler_id: str) -> str:
    return next(t.name for t in trip.travelers if t.id == traveler_id)


def _conductor_of(trip: store.Trip) -> str:
    return next(t.id for t in trip.travelers if t.is_conductor)


def _share_of(expense: store.Expense, traveler: store.Traveler) -> store.Share | None:
    return next((s for s in expense.shares if s.traveler_id == traveler.id), None)
