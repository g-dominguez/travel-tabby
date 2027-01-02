"""The rules for an Expense and its Shares, checked before anything is saved.

Pure functions with no I/O, like trip_details.py: a request body and the
Trip's Travelers in, clean values out, or BadRequest saying what's wrong in
words the Conductor can read (Traveler names, not IDs; 12.50, not 1250 cents).
The arithmetic of an even split is money.py's job.
"""

from dataclasses import dataclass
from typing import Any

from travel_tabby_api import money
from travel_tabby_api.roster import roster_order
from travel_tabby_api.store import Expense, Plan, Stop, Traveler
from travel_tabby_api.trip_details import BadRequest, checked_date, expect_fields, required

CATEGORIES = ("Lodging", "Flights", "Trains", "Activities", "Food", "Other")
DESCRIPTION_MAX = 200
BOOKING_REF_MAX = 1000
PRIVATE_NOTE_MAX = 2000


@dataclass(frozen=True)
class Details:
    description: str
    date_charged: str
    total: int
    category: str
    booking_ref: str
    private_note: str
    shares: list[money.Share]
    """Traveler IDs and amounts that add up exactly to the total."""
    stop_id: str = ""
    """The Stop this Expense is for (its lodging), or "" if none."""
    plan_id: str = ""
    """The Plan this Expense is for (a boat tour), or "" if none."""


TRAVELER_FIELDS = {"description", "dateCharged", "total", "category", "privateNote", "evenAmong", "shares"}
"""What a Traveler's Expense has (ADR 0012)."""
FIELDS = TRAVELER_FIELDS | {"bookingRef", "stopId", "planId"}
"""What the Conductor's has: also a booking reference, and a link to one Stop or Plan."""


def expense(body: Any, travelers: list[Traveler], payer: str, had_shares: frozenset[str] = frozenset(), *, by_conductor: bool = True) -> Details:
    """An Expense from an add or edit request. The whole Expense is sent every time, Shares included.

    payer: who paid it, whose Share absorbs the leftover cents of an even split.

    by_conductor: whether the Conductor sent it. Anyone else's has only TRAVELER_FIELDS.

    had_shares: on an edit, the Travelers who already have a Share in this
    Expense. One of them who has since been deactivated may keep it.
    """
    expect_fields(body, FIELDS if by_conductor else TRAVELER_FIELDS)
    if body.get("stopId") and body.get("planId"):
        raise BadRequest("link to a Stop or a Plan, not both")
    total = _total(body)
    category = required(body, "category")
    if category not in CATEGORIES:
        raise BadRequest(f"category must be one of {', '.join(CATEGORIES)}")
    return Details(
        description=_text(required(body, "description"), "description", DESCRIPTION_MAX, needed=True),
        date_charged=checked_date(required(body, "dateCharged"), "dateCharged"),
        total=total,
        category=category,
        booking_ref=_text(body.get("bookingRef", ""), "bookingRef", BOOKING_REF_MAX),
        private_note=_text(body.get("privateNote", ""), "privateNote", PRIVATE_NOTE_MAX),
        shares=_shares(body, total, travelers, payer, had_shares),
        stop_id=_link_id(body, "stopId"),
        plan_id=_link_id(body, "planId"),
    )


def check_link(details: Details, expense_id: str, stops: list[Stop], plans: list[Plan], expenses: list[Expense]) -> None:
    """Refuse a link to a Stop or Plan that isn't on the Trip, or that another Expense
    already links to: the link is one-to-one (ADR 0008). The store refuses a second
    link too, as a backstop; this check is here to name what's in the way."""
    if details.stop_id:
        stop = next((s for s in stops if s.id == details.stop_id), None)
        if stop is None:
            raise BadRequest("There's no such Stop on this Trip")
        _not_taken(stop.name, [e for e in expenses if e.stop_id == stop.id and e.id != expense_id])
    if details.plan_id:
        plan = next((p for p in plans if p.id == details.plan_id), None)
        if plan is None:
            raise BadRequest("There's no such Plan on this Trip")
        _not_taken(plan.title, [e for e in expenses if e.plan_id == plan.id and e.id != expense_id])


def _not_taken(name: str, others: list[Expense]) -> None:
    if others:
        raise BadRequest(f"{name} already has an Expense: {others[0].description}")


def _link_id(body: dict, field: str) -> str:
    value = body.get(field, "")
    if not isinstance(value, str):
        raise BadRequest(f"{field} must be text")
    return value


def split(body: Any, travelers: list[Traveler], payer: str, had_shares: frozenset[str] = frozenset()) -> list[money.Share]:
    """Just the Shares an add or edit with this body would save, checked the same way.

    Only total and evenAmong or shares are read, so this works while the rest
    of the form is still being filled in.
    """
    if not isinstance(body, dict):
        raise BadRequest("the request body must be a JSON object")
    return _shares(body, _total(body), travelers, payer, had_shares)


def _total(body: dict) -> int:
    total = required(body, "total")
    # bool is a subclass of int in Python (True == 1), so rule it out explicitly.
    if not isinstance(total, int) or isinstance(total, bool) or total <= 0:
        raise BadRequest("total must be a positive whole number of cents")
    return total


def _shares(body: dict, total: int, travelers: list[Traveler], payer: str, had_shares: frozenset[str]) -> list[money.Share]:
    """The Shares asked for: an even split among some Travelers, or explicit amounts."""
    if ("evenAmong" in body) == ("shares" in body):
        raise BadRequest("send evenAmong or shares, not both" if "shares" in body else "send evenAmong or shares")
    on_trip = {t.id: t for t in travelers}

    if "evenAmong" in body:
        ids = body["evenAmong"]
        if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
            raise BadRequest("evenAmong must be a list of Traveler IDs")
        included = [_sharer(i, on_trip, had_shares) for i in dict.fromkeys(ids)]  # dict.fromkeys drops repeats, keeps order
        if not included:
            raise BadRequest(money.NO_SHARES)
        # Roster order, so when the Payer isn't included, who gets a
        # leftover cent never depends on the order the client happened to send.
        included.sort(key=roster_order)
        return money.even_split(total, [t.id for t in included], payer=payer)

    sent = body["shares"]
    if not isinstance(sent, list) or not all(isinstance(s, dict) for s in sent):
        raise BadRequest("shares must be a list of Traveler IDs and amounts")
    if not sent:
        raise BadRequest(money.NO_SHARES)
    shares: list[money.Share] = []
    for share in sent:
        if set(share) != {"travelerId", "amount"} or not isinstance(share["travelerId"], str):
            raise BadRequest("each Share needs a travelerId and an amount")
        traveler = _sharer(share["travelerId"], on_trip, had_shares)
        if any(s.traveler == traveler.id for s in shares):
            raise BadRequest(f"{traveler.name} has more than one Share")
        amount = share["amount"]
        if not isinstance(amount, int) or isinstance(amount, bool):
            raise BadRequest(f"{traveler.name}'s Share must be a whole number of cents")
        if amount < 0:
            raise BadRequest(f"{traveler.name}'s Share can't be negative")
        shares.append(money.Share(traveler.id, amount))
    added = sum(s.amount for s in shares)
    if added != total:
        raise BadRequest(f"Shares add up to {_amount(added)}, but the total is {_amount(total)}")
    money.validate_shares(total, shares)  # money.py's own check, as a backstop: it never fails after the above
    return shares


def _sharer(traveler_id: str, on_trip: dict[str, Traveler], had_shares: frozenset[str]) -> Traveler:
    """The Traveler a Share goes to: someone active on this Trip, or someone
    deactivated since who already had a Share in this Expense."""
    traveler = on_trip.get(traveler_id)
    if traveler is None:
        raise BadRequest("Shares can only go to Travelers on this Trip")
    if not traveler.active and traveler.id not in had_shares:
        raise BadRequest(f"{traveler.name} is deactivated, so can't get a new Share")
    return traveler


def _text(value: Any, field: str, limit: int, *, needed: bool = False) -> str:
    if not isinstance(value, str):
        raise BadRequest(f"{field} must be text")
    if needed and not value.strip():
        raise BadRequest(f"{field} is required")
    if len(value.strip()) > limit:
        raise BadRequest(f"{field} must be {limit} characters or fewer")
    return value.strip()


def _amount(cents: int) -> str:
    """Whole cents written the way people read money: 124000 is 1,240.00."""
    return f"{cents // 100:,}.{cents % 100:02d}"
