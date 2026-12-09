"""Lambda entry point for every /api/* request (API Gateway HTTP API, payload format 2.0).

Handlers stay thin: authenticate, build the viewer (access.py), call the
store, and return a view.
"""

import json
import os
import re
import secrets
from collections.abc import Callable
from datetime import UTC, datetime
from functools import cache
from typing import Any

import boto3
from botocore.exceptions import ClientError

from travel_tabby_api import access, accounts, expense_details, roster, store, trip_details
from travel_tabby_api.access import Viewer
from travel_tabby_api.identity import Caller, caller_from
from travel_tabby_api.trip_details import BadRequest

Event = dict[str, Any]
Response = dict[str, Any]
Route = Callable[..., Response]


def handler(event: Event, context: object) -> Response:
    method = event["requestContext"]["http"]["method"]
    for route_method, pattern, route in ROUTES:
        match = pattern.fullmatch(event["rawPath"])
        if match and route_method == method:
            try:
                return route(event, **match.groupdict())
            except BadRequest as error:
                return _json(400, {"error": str(error)})
    return NOT_FOUND


def health(event: Event) -> Response:
    """Unauthenticated check that the API is up and can reach its table."""
    try:
        table = _dynamodb().describe_table(TableName=os.environ["TABLE_NAME"])["Table"]
    except ClientError:
        return _json(503, {"status": "error", "stage": os.environ["STAGE"], "table": "unreachable"})
    return _json(200, {"status": "ok", "stage": os.environ["STAGE"], "table": table["TableStatus"]})


def signed_in(route: Route) -> Route:
    """Wrap a route that needs a signed-in caller. API Gateway already rejects
    requests without a valid token; this is a second check, not the only one."""

    def wrapped(event: Event, **params: str) -> Response:
        caller = caller_from(event)
        if caller is None:
            return _json(401, {"error": "unauthorized"})
        return route(event, caller, **params)

    return wrapped


def on_trip(route: Route) -> Route:
    """Wrap a route about one Trip: it runs only for a Traveler on that Trip.
    Anyone else gets the same not-found as for a Trip that doesn't exist."""

    @signed_in
    def wrapped(event: Event, caller: Caller, trip_id: str, **params: str) -> Response:
        viewer = access.viewer_for(caller, trip_id)
        if viewer is None:
            return NOT_FOUND
        return route(event, viewer, **params)

    return wrapped


def conductor_only(route: Route) -> Route:
    """Wrap a route about one Trip that only its Conductor may use."""

    def wrapped(event: Event, viewer: Viewer, **params: str) -> Response:
        if not viewer.is_conductor:
            return _json(403, {"error": "only the Conductor can do that"})
        return route(event, viewer, **params)

    return wrapped


@signed_in
def me(event: Event, caller: Caller) -> Response:
    """Who the signed-in person is."""
    return _json(200, {"email": caller.email, "isConductor": caller.is_conductor})


@signed_in
def list_trips(event: Event, caller: Caller) -> Response:
    """The Trips the caller is on, newest first. The app opens on the first."""
    trips = access.trips_for(caller)
    return _json(
        200,
        {"trips": [{"id": t.id, "name": t.name, "startDate": t.start_date, "endDate": t.end_date} for t in trips]},
    )


@signed_in
def create_trip(event: Event, caller: Caller) -> Response:
    """Create a Trip. Its creator becomes the Conductor, a Traveler on it."""
    if not access.can_create_trip(caller):
        return _json(403, {"error": "only a Conductor can create a Trip"})
    new = trip_details.new_trip(_body(event))
    trip = store.Trip(
        id=_new_id(),
        name=new.details.name,
        start_date=new.details.start_date,
        end_date=new.details.end_date,
        currency=new.currency,
        how_to_pay=new.details.how_to_pay,
        created_at=datetime.now(UTC).isoformat(),
        travelers=[
            store.Traveler(
                id=_new_id(), name=new.conductor_name, email=caller.email, is_conductor=True, cognito_sub=caller.sub
            )
        ],
    )
    store.create_trip(trip)
    return _json(201, _trip_view(trip, trip.travelers[0]))


@on_trip
def get_trip(event: Event, viewer: Viewer) -> Response:
    return _json(200, _trip_view(viewer.trip, viewer.traveler))


@on_trip
@conductor_only
def edit_trip(event: Event, viewer: Viewer) -> Response:
    """The Conductor changes the Trip's name, dates and how to pay."""
    trip = viewer.trip
    current = trip_details.Details(trip.name, trip.start_date, trip.end_date, trip.how_to_pay)
    details = trip_details.edited(current, _body(event))
    store.update_trip(
        trip.id,
        name=details.name,
        start_date=details.start_date,
        end_date=details.end_date,
        how_to_pay=details.how_to_pay,
    )
    return _json(200, _trip_view(store.get_trip(viewer.trip.id), viewer.traveler))


@on_trip
@conductor_only
def add_traveler(event: Event, viewer: Viewer) -> Response:
    """The Conductor puts someone on the Trip by name and email. No email is sent:
    the Conductor shares the app link with the group themselves."""
    new = roster.new_traveler(_body(event))
    # Checked here as well as by the store's guard: Trips created before the
    # guard existed don't have one for their Conductor.
    if any(t.email.lower() == new.email for t in viewer.trip.travelers):
        raise BadRequest(EMAIL_TAKEN)
    traveler = store.Traveler(
        id=_new_id(),
        name=new.name,
        email=new.email,
        is_conductor=False,
        cognito_sub=accounts.account_for(new.email),
    )
    try:
        store.add_traveler(viewer.trip.id, traveler)
    except store.EmailTaken:
        raise BadRequest(EMAIL_TAKEN) from None
    return _json(201, _trip_view(store.get_trip(viewer.trip.id), viewer.traveler))


@on_trip
@conductor_only
def change_traveler(event: Event, viewer: Viewer, traveler_id: str) -> Response:
    """The Conductor renames, deactivates or reactivates a Traveler.
    There is no way to remove one: their money history stays."""
    current = next((t for t in viewer.trip.travelers if t.id == traveler_id), None)
    if current is None:
        return NOT_FOUND
    changed = roster.changed(current, _body(event))
    store.update_traveler(viewer.trip.id, traveler_id, name=changed.name, active=changed.active)
    return _json(200, _trip_view(store.get_trip(viewer.trip.id), viewer.traveler))


@on_trip
@conductor_only
def add_expense(event: Event, viewer: Viewer) -> Response:
    """The Conductor logs a booking they paid for, and how it's split into Shares."""
    expense = _expense(_new_id(), expense_details.expense(_body(event), viewer.trip.travelers))
    store.add_expense(viewer.trip.id, expense)
    return _json(201, _expense_view(expense, viewer.trip))


@on_trip
@conductor_only
def edit_expense(event: Event, viewer: Viewer, expense_id: str) -> Response:
    """The Conductor changes an Expense, sending all of it again. Its Shares are
    replaced with the ones sent: nothing is re-split behind the Conductor's back."""
    current = store.get_expense(viewer.trip.id, expense_id)
    if current is None:
        return NOT_FOUND
    had_shares = frozenset(s.traveler_id for s in current.shares)
    expense = _expense(expense_id, expense_details.expense(_body(event), viewer.trip.travelers, had_shares))
    try:
        store.replace_expense(viewer.trip.id, expense)
    except store.NoSuchExpense:
        return NOT_FOUND
    return _json(200, _expense_view(expense, viewer.trip))


@on_trip
@conductor_only
def delete_expense(event: Event, viewer: Viewer, expense_id: str) -> Response:
    """The Conductor deletes an Expense, and with it every Share in it."""
    try:
        store.delete_expense(viewer.trip.id, expense_id)
    except store.NoSuchExpense:
        return NOT_FOUND
    return _json(200, {"deleted": expense_id})


def _expense(expense_id: str, details: expense_details.Details) -> store.Expense:
    """An Expense to save, stamped with the time it was last updated: now."""
    return store.Expense(
        id=expense_id,
        description=details.description,
        date_charged=details.date_charged,
        total=details.total,
        category=details.category,
        booking_ref=details.booking_ref,
        private_note=details.private_note,
        last_updated=datetime.now(UTC).isoformat(),
        shares=[store.Share(s.traveler, s.amount) for s in details.shares],
    )


@on_trip
def list_expenses(event: Event, viewer: Viewer) -> Response:
    """The Conductor gets every Expense with all of its Shares and its private note.
    Anyone else gets only the Expenses they have a Share in, showing only their own Share."""
    # Newest charge first; among Expenses charged the same day, the most recently updated first.
    expenses = sorted(store.expenses(viewer.trip.id), key=lambda e: (e.date_charged, e.last_updated), reverse=True)
    if viewer.is_conductor:
        return _json(200, {"expenses": [_expense_view(e, viewer.trip) for e in expenses]})
    mine = [e for e in expenses if _share_of(e, viewer.traveler) is not None]
    by_category = {c: 0 for c in expense_details.CATEGORIES}
    for expense in mine:
        by_category[expense.category] += _share_of(expense, viewer.traveler).amount
    return _json(
        200,
        {
            "expenses": [_traveler_expense_view(e, viewer.traveler) for e in mine],
            # The Traveler's own Shares per Category, in the fixed Category order; Categories they have none in are left out.
            "byCategory": [{"category": c, "amount": a} for c, a in by_category.items() if a],
        },
    )


@on_trip
def get_expense(event: Event, viewer: Viewer, expense_id: str) -> Response:
    """One Expense: in full for the Conductor. A Traveler gets it only if they have a Share
    in it; otherwise not-found, exactly as if it didn't exist."""
    expense = store.get_expense(viewer.trip.id, expense_id)
    if expense is None:
        return NOT_FOUND
    if viewer.is_conductor:
        return _json(200, _expense_view(expense, viewer.trip))
    if _share_of(expense, viewer.traveler) is None:
        return NOT_FOUND
    return _json(200, _traveler_expense_view(expense, viewer.traveler))


def _share_of(expense: store.Expense, traveler: store.Traveler) -> store.Share | None:
    return next((s for s in expense.shares if s.traveler_id == traveler.id), None)


def _traveler_expense_view(expense: store.Expense, traveler: store.Traveler) -> dict:
    """An Expense as a Traveler with a Share in it sees it. Every field is listed by hand:
    there is deliberately no field for other Travelers' Shares or the private note."""
    share = _share_of(expense, traveler)
    assert share is not None, "only for an Expense the Traveler has a Share in"
    return {
        "id": expense.id,
        "description": expense.description,
        "dateCharged": expense.date_charged,
        "category": expense.category,
        "total": expense.total,
        "myShare": share.amount,
        "bookingRef": expense.booking_ref,
        "lastUpdated": expense.last_updated,
    }


def _expense_view(expense: store.Expense, trip: store.Trip) -> dict:
    """An Expense as the Conductor sees it. Shares are listed Conductor first, then by name."""
    travelers = {t.id: t for t in trip.travelers}
    ordered = sorted(expense.shares, key=lambda s: roster.roster_order(travelers[s.traveler_id]))
    return {
        "id": expense.id,
        "description": expense.description,
        "dateCharged": expense.date_charged,
        "total": expense.total,
        "category": expense.category,
        "bookingRef": expense.booking_ref,
        "privateNote": expense.private_note,
        "lastUpdated": expense.last_updated,
        "shares": [
            {"travelerId": s.traveler_id, "name": travelers[s.traveler_id].name, "amount": s.amount} for s in ordered
        ],
    }


EMAIL_TAKEN = "someone with that email is already on this Trip"


def _trip_view(trip: store.Trip, traveler: store.Traveler) -> dict:
    """What a Traveler sees of a Trip. The roster is the names of active Travelers only.
    The Conductor also gets every Traveler's details, deactivated ones too, to manage them."""
    travelers = sorted(trip.travelers, key=roster.roster_order)
    view = {
        "id": trip.id,
        "name": trip.name,
        "startDate": trip.start_date,
        "endDate": trip.end_date,
        "currency": trip.currency,
        "howToPay": trip.how_to_pay,
        "roster": [{"name": t.name} for t in travelers if t.active],
        "viewer": {"isConductor": traveler.is_conductor},
    }
    if traveler.is_conductor:
        view["travelers"] = [
            {"id": t.id, "name": t.name, "email": t.email, "isConductor": t.is_conductor, "active": t.active}
            for t in travelers
        ]
    return view


ROUTES: list[tuple[str, re.Pattern[str], Route]] = [
    (method, re.compile(path), route)
    for method, path, route in [
        ("GET", r"/api/health", health),
        ("GET", r"/api/me", me),
        ("GET", r"/api/trips", list_trips),
        ("POST", r"/api/trips", create_trip),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)", get_trip),
        ("PATCH", r"/api/trips/(?P<trip_id>[^/]+)", edit_trip),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/travelers", add_traveler),
        ("PATCH", r"/api/trips/(?P<trip_id>[^/]+)/travelers/(?P<traveler_id>[^/]+)", change_traveler),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/expenses", list_expenses),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/expenses", add_expense),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/expenses/(?P<expense_id>[^/]+)", get_expense),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/expenses/(?P<expense_id>[^/]+)", edit_expense),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/expenses/(?P<expense_id>[^/]+)", delete_expense),
    ]
]


def _body(event: Event) -> Any:
    """The request's JSON body."""
    try:
        return json.loads(event.get("body") or "null")
    except json.JSONDecodeError:
        raise BadRequest("the request body must be a JSON object") from None


def _new_id() -> str:
    """Random and unguessable, so knowing one Trip's ID says nothing about another's."""
    return secrets.token_urlsafe(12)


@cache
def _dynamodb():
    # Reused across warm invocations. Tests point it at DynamoDB Local
    # with the standard AWS_ENDPOINT_URL_DYNAMODB variable.
    return boto3.client("dynamodb")


def _json(status: int, body: object) -> Response:
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json"},
        "body": json.dumps(body),
    }


NOT_FOUND = _json(404, {"error": "not found"})
