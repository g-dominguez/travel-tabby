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

from travel_tabby_api import access, store, trip_details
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
    def wrapped(event: Event, caller: Caller, trip_id: str) -> Response:
        viewer = access.viewer_for(caller, trip_id)
        if viewer is None:
            return NOT_FOUND
        return route(event, viewer)

    return wrapped


def conductor_only(route: Route) -> Route:
    """Wrap a route about one Trip that only its Conductor may use."""

    def wrapped(event: Event, viewer: Viewer) -> Response:
        if not viewer.is_conductor:
            return _json(403, {"error": "only the Conductor can do that"})
        return route(event, viewer)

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
        travelers=[store.Traveler(id=_new_id(), name=new.conductor_name, email=caller.email, is_conductor=True)],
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


def _trip_view(trip: store.Trip, traveler: store.Traveler) -> dict:
    """What a Traveler sees of a Trip. The roster is names only."""
    return {
        "id": trip.id,
        "name": trip.name,
        "startDate": trip.start_date,
        "endDate": trip.end_date,
        "currency": trip.currency,
        "howToPay": trip.how_to_pay,
        # The Conductor first, then everyone else by name.
        "roster": [{"name": t.name} for t in sorted(trip.travelers, key=lambda t: (not t.is_conductor, t.name.lower()))],
        "viewer": {"isConductor": traveler.is_conductor},
    }


ROUTES: list[tuple[str, re.Pattern[str], Route]] = [
    (method, re.compile(path), route)
    for method, path, route in [
        ("GET", r"/api/health", health),
        ("GET", r"/api/me", me),
        ("GET", r"/api/trips", list_trips),
        ("POST", r"/api/trips", create_trip),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)", get_trip),
        ("PATCH", r"/api/trips/(?P<trip_id>[^/]+)", edit_trip),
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
