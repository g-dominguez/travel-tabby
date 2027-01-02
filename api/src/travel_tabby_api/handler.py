"""Lambda entry point for every /api/* request (API Gateway HTTP API, payload format 2.0).

Handlers stay thin: authenticate, build the viewer (access.py), call the
store, and return a view.
"""

import json
import os
import re
import secrets
from collections.abc import Callable, Iterable
from dataclasses import replace
from datetime import UTC, datetime
from functools import cache
from typing import Any

import boto3
from botocore.exceptions import ClientError

from travel_tabby_api import access, accounts, checklist_details, claude, duplicates, expense_details, extraction, forwarding, money, note_details, plan_details, repayment_details, roster, samples, stop_details, store, trip_details
from travel_tabby_api.access import Action, Viewer, WriteOutcome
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
        # A preview is read-only, whoever is previewed and whatever the route allows them.
        if _preview_as(event) is not None and event["requestContext"]["http"]["method"] != "GET":
            return _json(403, {"error": "a preview is read-only"})
        return route(event, caller, **params)

    return wrapped


def on_trip(route: Route) -> Route:
    """Wrap a route about one Trip: it runs only for a Traveler on that Trip.
    Anyone else gets the same not-found as for a Trip that doesn't exist."""

    @signed_in
    def wrapped(event: Event, caller: Caller, trip_id: str, **params: str) -> Response:
        try:
            viewer = access.viewer_for(caller, trip_id, preview_as=_preview_as(event))
        except access.PreviewRefused:
            return _json(403, {"error": "only the Conductor can preview as a Traveler"})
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
    now = datetime.now(UTC).isoformat()
    trip = store.Trip(
        id=_new_id(),
        name=new.details.name,
        start_date=new.details.start_date,
        end_date=new.details.end_date,
        currency=new.currency,
        how_to_pay=new.details.how_to_pay,
        created_at=now,
        travelers=[
            store.Traveler(
                id=_new_id(),
                name=new.conductor_name,
                email=caller.email,
                is_conductor=True,
                cognito_sub=caller.sub,
                first_seen_at=now,  # they're signed in as they create it
            )
        ],
    )
    store.create_trip(trip)
    return _json(201, _trip_view(Viewer(trip=trip, traveler=trip.travelers[0])))


@on_trip
def get_trip(event: Event, viewer: Viewer) -> Response:
    """The Trip as the viewer sees it. The app loads this each time a Trip opens, so the
    first time a Traveler does is when they count as signed in. The Conductor previewing
    as them doesn't count."""
    if viewer.traveler.first_seen_at is None and _preview_as(event) is None:
        store.record_first_seen(viewer.trip.id, viewer.traveler.id, datetime.now(UTC).isoformat())
        return _json(200, _trip_view(replace(viewer, trip=store.get_trip(viewer.trip.id))))
    return _json(200, _trip_view(viewer))


@on_trip
@conductor_only
def edit_trip(event: Event, viewer: Viewer) -> Response:
    """The Conductor changes the Trip's name, dates and how to pay. New dates must still hold every Stop."""
    trip = viewer.trip
    current = trip_details.Details(trip.name, trip.start_date, trip.end_date, trip.how_to_pay)
    details = trip_details.edited(current, _body(event))
    stop_details.check_trip_dates(details.start_date, details.end_date, store.stops(trip.id))
    store.update_trip(
        trip.id,
        name=details.name,
        start_date=details.start_date,
        end_date=details.end_date,
        how_to_pay=details.how_to_pay,
    )
    return _json(200, _trip_view(replace(viewer, trip=store.get_trip(viewer.trip.id))))


@on_trip
@conductor_only
def add_traveler(event: Event, viewer: Viewer) -> Response:
    """The Conductor puts someone on the Trip by name and email. No email is sent:
    the Conductor shares the app link with the group themselves."""
    new = roster.new_traveler(_body(event))
    # Checked here as well as by the store's guard: Trips created before the
    # guard existed don't have one for their Conductor.
    if new.email and any(t.email and t.email.lower() == new.email for t in viewer.trip.travelers):
        raise BadRequest(EMAIL_TAKEN)
    traveler = store.Traveler(
        id=_new_id(),
        name=new.name,
        email=new.email,
        is_conductor=False,
        cognito_sub=accounts.account_for(new.email) if new.email else None,
    )
    try:
        store.add_traveler(viewer.trip.id, traveler)
    except store.EmailTaken:
        raise BadRequest(EMAIL_TAKEN) from None
    return _json(201, _trip_view(replace(viewer, trip=store.get_trip(viewer.trip.id))))


@on_trip
@conductor_only
def change_traveler(event: Event, viewer: Viewer, traveler_id: str) -> Response:
    """The Conductor renames, deactivates or reactivates a Traveler, or adds or
    changes their email (only until they've signed in). Removing one is
    delete_traveler, and only for someone with no money history."""
    current = next((t for t in viewer.trip.travelers if t.id == traveler_id), None)
    if current is None:
        return NOT_FOUND
    changed = roster.changed(current, _body(event))
    new_email = changed.email if changed.email != current.email else None
    if new_email:
        if any(t.email and t.email.lower() == new_email for t in viewer.trip.travelers):
            raise BadRequest(EMAIL_TAKEN)
        accounts.account_for(new_email)  # so they can sign in with it
    try:
        store.update_traveler(
            viewer.trip,
            traveler_id,
            name=changed.name,
            active=changed.active,
            email=new_email and store.EmailChange(old=current.email, new=new_email),
        )
    except store.EmailTaken:
        raise BadRequest(EMAIL_TAKEN) from None
    return _json(200, _trip_view(replace(viewer, trip=store.get_trip(viewer.trip.id))))


@on_trip
@conductor_only
def delete_traveler(event: Event, viewer: Viewer, traveler_id: str) -> Response:
    """The Conductor deletes a Traveler added by mistake, such as a duplicate: only
    once deactivated, and only with no Shares or Repayments, so money history is
    never lost. Their email is freed on this Trip; their sign-in account is kept,
    since they may be on other Trips."""
    traveler = next((t for t in viewer.trip.travelers if t.id == traveler_id), None)
    if traveler is None:
        return NOT_FOUND
    roster.check_deletable(traveler, viewer.trip.travelers, store.expenses(viewer.trip.id), store.repayments(viewer.trip.id), viewer.trip.currency)
    store.delete_traveler(viewer.trip.id, traveler)
    return _json(200, _trip_view(replace(viewer, trip=store.get_trip(viewer.trip.id))))


@on_trip
def add_expense(event: Event, viewer: Viewer) -> Response:
    """Anyone on the Trip logs an Expense they paid, and how it's split into Shares (ADR 0012).
    The Payer is always whoever logs it: there's no way to put a debt in someone else's name."""
    if not access.can_write(viewer):
        return DEACTIVATED
    payer = viewer.traveler.id
    details = expense_details.expense(_body(event), viewer.trip.travelers, payer, by_conductor=viewer.is_conductor)
    expense = _expense(_new_id(), _linked(viewer, "", details), payer)
    try:
        store.add_expense(viewer.trip.id, expense)
    except store.LinkChanged:
        return LINK_CHANGED
    return _json(201, _any_expense_view(expense, viewer))


def _linked(viewer: Viewer, expense_id: str, details: expense_details.Details) -> expense_details.Details:
    """The details, once their Stop or Plan link (if any) is checked against the Trip as it is now."""
    if details.stop_id or details.plan_id:
        trip_id = viewer.trip.id
        expense_details.check_link(details, expense_id, store.stops(trip_id), store.plans(trip_id), store.expenses(trip_id))
    return details


@on_trip
def edit_expense(event: Event, viewer: Viewer, expense_id: str) -> Response:
    """Its Payer changes an Expense, sending all of it again (ADR 0012). Its Shares are
    replaced with the ones sent: nothing is re-split behind the Payer's back."""
    current = store.get_expense(viewer.trip.id, expense_id)
    if refused := _expense_refusal(viewer, current):
        return refused
    assert current is not None  # _expense_refusal answers a missing one
    had_shares = frozenset(s.traveler_id for s in current.shares)
    payer = access.payer_of(viewer.trip, current)
    details = expense_details.expense(_body(event), viewer.trip.travelers, payer, had_shares, by_conductor=viewer.is_conductor)
    expense = _expense(expense_id, _linked(viewer, expense_id, details), payer)
    try:
        store.replace_expense(viewer.trip.id, expense, was=current)
    except store.NoSuchExpense:
        return NOT_FOUND
    except store.LinkChanged:
        return LINK_CHANGED
    return _json(200, _any_expense_view(expense, viewer))


@on_trip
def split_expense(event: Event, viewer: Viewer) -> Response:
    """The Shares an Expense would get, worked out and checked as saving would, without saving
    anything. The Add/Edit Expense form shows them so the Payer sees what each Traveler
    will owe before pressing Save. On an edit the body names the Expense, so a deactivated
    Traveler who already has a Share in it keeps it, as saving the edit would allow. Only
    someone who could save it may ask: a deactivated Traveler logs nothing."""
    if not access.can_write(viewer):
        return DEACTIVATED
    body = _body(event)
    had_shares: frozenset[str] = frozenset()
    payer = viewer.traveler.id
    if isinstance(body, dict) and "expenseId" in body:
        current = store.get_expense(viewer.trip.id, body["expenseId"]) if isinstance(body["expenseId"], str) else None
        if refused := _expense_refusal(viewer, current):
            return refused
        assert current is not None
        had_shares = frozenset(s.traveler_id for s in current.shares)
        payer = access.payer_of(viewer.trip, current)
    shares = expense_details.split(body, viewer.trip.travelers, payer, had_shares)
    return _json(200, {"shares": _shares_view([store.Share(s.traveler, s.amount) for s in shares], viewer.trip)})


@on_trip
@conductor_only
def extract_expense(event: Event, viewer: Viewer) -> Response:
    """Read a pasted Booking Confirmation into values for the Add Expense form (ADR 0006).
    Saves nothing: the Conductor checks the form and presses Save as for any Expense.
    The body is {"text": ...}, or on the demo also {"sample": <name>} (see samples/)."""
    body = _body(event)
    if os.environ["STAGE"] == "demo" and isinstance(body, dict) and "sample" in body and "text" not in body:
        text = samples.text_of(body["sample"])
        if text is None:
            raise BadRequest("There's no sample confirmation by that name")
    else:
        text = body.get("text") if isinstance(body, dict) else None
    if not isinstance(text, str) or not text.strip():
        raise BadRequest("Paste the text of a Booking Confirmation")
    if len(text) > extraction.MAX_TEXT:  # checked again by extract(); here so a refused paste isn't counted
        raise BadRequest(f"A Booking Confirmation can be at most {extraction.MAX_TEXT:,} characters")
    if os.environ["STAGE"] == "demo" and not store.count_demo_extraction(_today(), DEMO_EXTRACTIONS_PER_DAY):
        return _json(429, {"error": "The demo has read all the confirmations it can today, try tomorrow"})
    if not store.count_extraction(viewer.trip.id, _today(), extraction.EXTRACTIONS_PER_DAY):
        return _json(429, {"error": "Daily limit reached, try tomorrow"})
    try:
        draft = extraction.extract(text, viewer.trip.currency, claude.claude)
    except extraction.TooLong as error:
        raise BadRequest(str(error)) from None
    except extraction.ModelUnavailable as error:
        return _json(503, {"error": str(error)})
    return _json(200, extraction.view(draft))


DEMO_EXTRACTIONS_PER_DAY = 10
"""For the whole demo stage, on top of the per-Trip limit. Every demo visitor signs in as the same
Conductor and can make new Trips, so only a cap on the stage itself bounds what the demo can spend:
at most about $0.008 a call (a 20,000-character paste), so about $2.50 in a month of maxed-out days."""


def _today() -> str:
    """Today's date in UTC, as YYYY-MM-DD. Tests set it to check the daily limit resets."""
    return datetime.now(UTC).date().isoformat()


@on_trip
def delete_expense(event: Event, viewer: Viewer, expense_id: str) -> Response:
    """Its Payer deletes an Expense, and with it every Share in it (ADR 0012)."""
    if refused := _expense_refusal(viewer, store.get_expense(viewer.trip.id, expense_id)):
        return refused
    try:
        store.delete_expense(viewer.trip.id, expense_id)
    except store.NoSuchExpense:
        return NOT_FOUND
    except store.LinkChanged:
        return LINK_CHANGED
    return _json(200, {"deleted": expense_id})


def _expense_refusal(viewer: Viewer, expense: store.Expense | None) -> Response | None:
    """The response refusing a change to an Expense (access.expense_write_decision), or None if it's
    allowed. One that isn't there is answered like one the viewer can't see."""
    if expense is None:
        return NOT_FOUND
    return _refusal_for(access.expense_write_decision(viewer, expense), NOT_PAYER)


def _repayment_refusal(viewer: Viewer, repayment: store.Repayment | None) -> Response | None:
    """As _expense_refusal, for a Repayment (access.repayment_write_decision)."""
    if repayment is None:
        return NOT_FOUND
    return _refusal_for(access.repayment_write_decision(viewer, repayment), NOT_RECIPIENT)


def _expense(expense_id: str, details: expense_details.Details, payer: str) -> store.Expense:
    """An Expense to save, paid by the payer, stamped with the time it was last updated: now."""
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
        stop_id=details.stop_id,
        plan_id=details.plan_id,
        payer_id=payer,
    )


@on_trip
def list_expenses(event: Event, viewer: Viewer) -> Response:
    """The Expenses the viewer paid or has a Share in (access.expenses_for): in full if they paid
    it, otherwise showing only their own Share. A preview also says if any were left out."""
    # Newest charge first; among Expenses charged the same day, the most recently updated first.
    expenses = sorted(store.expenses(viewer.trip.id), key=lambda e: (e.date_charged, e.last_updated), reverse=True)
    seen = access.expenses_for(viewer, expenses)
    by_category = {c: 0 for c in expense_details.CATEGORIES}
    for expense in seen:
        by_category[expense.category] += _my_share(expense, viewer)
    return _json(
        200,
        {
            "expenses": [_any_expense_view(e, viewer) for e in seen],
            # The viewer's own Shares per Category, in the fixed Category order; Categories they have none in are left out.
            "byCategory": [{"category": c, "amount": a} for c, a in by_category.items() if a],
            "someHiddenInPreview": access.some_hidden_in_preview(viewer, expenses),
        },
    )


def _my_share(expense: store.Expense | access.ExpenseForTraveler, viewer: Viewer) -> int:
    """The viewer's own Share as shown, or 0 if they have none or it isn't shown: in a preview
    of an Expense the Conductor didn't pay, the one Share shown is the Conductor's (access.expense_for)."""
    shares = [expense.share] if isinstance(expense, access.ExpenseForTraveler) else expense.shares
    return sum(s.amount for s in shares if s.traveler_id == viewer.traveler.id)


def _any_expense_view(seen: store.Expense | access.ExpenseForTraveler, viewer: Viewer) -> dict:
    """An Expense as access.py let the viewer see it. Every one has myShare, paidBy and the Shares
    the viewer may see, so one screen can show any of them; only its Payer's has the private note."""
    trip = viewer.trip
    if isinstance(seen, access.ExpenseForTraveler):
        view = _traveler_expense_view(seen, trip)
    else:
        payer = access.payer_of(trip, seen)
        view = _expense_view(seen, trip) | {"paidBy": {"travelerId": payer, "name": _names(trip)[payer]}}
    return view | {"myShare": _my_share(seen, viewer)}


@on_trip
def get_expense(event: Event, viewer: Viewer, expense_id: str) -> Response:
    """One Expense, as access.expense_for lets the viewer see it. One they may not see at all
    is not-found, exactly as if it didn't exist."""
    expense = store.get_expense(viewer.trip.id, expense_id)
    seen = access.expense_for(viewer, expense) if expense is not None else None
    if seen is None:
        return NOT_FOUND
    return _json(200, _any_expense_view(seen, viewer))


def _traveler_expense_view(expense: access.ExpenseForTraveler, trip: store.Trip) -> dict:
    """An Expense as someone with a Share in it, who didn't pay it, sees it (access.ExpenseForTraveler)."""
    return {
        "id": expense.id,
        "description": expense.description,
        "dateCharged": expense.date_charged,
        "category": expense.category,
        "total": expense.total,
        "shares": _shares_view([expense.share], trip),
        "paidBy": {"travelerId": expense.paid_by, "name": _names(trip)[expense.paid_by]},
        "bookingRef": expense.booking_ref,
        "lastUpdated": expense.last_updated,
    }


def _expense_view(expense: store.Expense, trip: store.Trip) -> dict:
    """An Expense in full, as its Payer sees it. Shares are listed Conductor first, then by name."""
    return {
        "id": expense.id,
        "description": expense.description,
        "dateCharged": expense.date_charged,
        "total": expense.total,
        "category": expense.category,
        "bookingRef": expense.booking_ref,
        "privateNote": expense.private_note,
        "lastUpdated": expense.last_updated,
        "shares": _shares_view(expense.shares, trip),
    } | _link_view(expense)


def _link_view(expense: store.Expense) -> dict:
    """The Stop or Plan an Expense is linked to, if any, as stopId or planId."""
    if expense.stop_id:
        return {"stopId": expense.stop_id}
    if expense.plan_id:
        return {"planId": expense.plan_id}
    return {}


def _shares_view(shares: list[store.Share], trip: store.Trip) -> list[dict]:
    """Shares listed Conductor first, then by name, each with its Traveler's name."""
    travelers = {t.id: t for t in trip.travelers}
    ordered = sorted(shares, key=lambda s: roster.roster_order(travelers[s.traveler_id]))
    return [{"travelerId": s.traveler_id, "name": travelers[s.traveler_id].name, "amount": s.amount} for s in ordered]


@on_trip
def add_repayment(event: Event, viewer: Viewer) -> Response:
    """Anyone on the Trip records money someone sent them outside the app (ADR 0012). The
    recipient is always whoever records it. There's no confirm step."""
    if not access.can_write(viewer):
        return DEACTIVATED
    me = viewer.traveler.id
    repayment = _repayment(_new_id(), repayment_details.repayment(_body(event), viewer.trip.travelers, recipient=me), recipient=me)
    store.add_repayment(viewer.trip.id, repayment)
    return _json(201, _any_repayment_view(access.repayment_for(viewer, repayment), viewer.trip))


@on_trip
def edit_repayment(event: Event, viewer: Viewer, repayment_id: str) -> Response:
    """Its recipient changes a Repayment, sending all of it again (to fix 1,330.00 typed for 133.00, say)."""
    current = store.get_repayment(viewer.trip.id, repayment_id)
    if refused := _repayment_refusal(viewer, current):
        return refused
    assert current is not None
    recipient = access.recipient_of(viewer.trip, current)
    details = repayment_details.repayment(_body(event), viewer.trip.travelers, recipient=recipient, was_from=current.traveler_id)
    repayment = _repayment(repayment_id, details, recipient=recipient)
    try:
        store.replace_repayment(viewer.trip.id, repayment)
    except store.NoSuchRepayment:
        return NOT_FOUND
    return _json(200, _any_repayment_view(access.repayment_for(viewer, repayment), viewer.trip))


@on_trip
def delete_repayment(event: Event, viewer: Viewer, repayment_id: str) -> Response:
    """Its recipient deletes a Repayment (ADR 0012)."""
    if refused := _repayment_refusal(viewer, store.get_repayment(viewer.trip.id, repayment_id)):
        return refused
    try:
        store.delete_repayment(viewer.trip.id, repayment_id)
    except store.NoSuchRepayment:
        return NOT_FOUND
    return _json(200, {"deleted": repayment_id})


@on_trip
@conductor_only
def add_stop(event: Event, viewer: Viewer) -> Response:
    """The Conductor adds a Stop to the itinerary."""
    details = stop_details.stop(_body(event), viewer.trip, store.stops(viewer.trip.id))
    stop = _stop(_new_id(), details)
    store.add_stop(viewer.trip.id, stop)
    return _json(201, _stop_view(stop))


@on_trip
@conductor_only
def edit_stop(event: Event, viewer: Viewer, stop_id: str) -> Response:
    """The Conductor changes a Stop's name and dates, sending all of them again. Its Group Details stay."""
    stops = store.stops(viewer.trip.id)
    if not any(s.id == stop_id for s in stops):
        return NOT_FOUND
    others = [s for s in stops if s.id != stop_id]
    edited = _stop(stop_id, stop_details.stop(_body(event), viewer.trip, others))
    try:
        stop = store.replace_stop(viewer.trip.id, edited)
    except store.NoSuchStop:
        return NOT_FOUND
    return _json(200, _stop_view(stop) | _stop_price(stop.id, viewer))


@on_trip
@conductor_only
def delete_stop(event: Event, viewer: Viewer, stop_id: str) -> Response:
    """The Conductor deletes a Stop. An Expense linked to it stays, and only loses the link (ADR 0008)."""
    try:
        store.delete_stop(viewer.trip.id, stop_id)
    except store.NoSuchStop:
        return NOT_FOUND
    except store.LinkChanged:
        return LINK_CHANGED
    return _json(200, {"deleted": stop_id})


@on_trip
@conductor_only
def deleting_stop(event: Event, viewer: Viewer, stop_id: str) -> Response:
    """What deleting a Stop would take with it, for the Conductor's warning: how many Personal Notes,
    Private ones included (ADR 0009). Only the number: never what they say or whose they are."""
    if not store.has_stop(viewer.trip.id, stop_id):
        return NOT_FOUND
    return _json(200, {"personalNotes": len(store.notes(viewer.trip.id, store.stop_notes(stop_id)))})


@on_trip
@conductor_only
def save_group_details(event: Event, viewer: Viewer, stop_id: str) -> Response:
    """The Conductor saves a Stop's Group Details, sending all of them again."""
    details = stop_details.group_details(_body(event))
    try:
        stop = store.set_group_details(viewer.trip.id, stop_id, details)
    except store.NoSuchStop:
        return NOT_FOUND
    return _json(200, _stop_view(stop) | _stop_price(stop.id, viewer))


def _stop(stop_id: str, details: stop_details.Details) -> store.Stop:
    return store.Stop(id=stop_id, name=details.name, arrival_date=details.arrival_date, departure_date=details.departure_date)


@on_trip
def list_stops(event: Event, viewer: Viewer) -> Response:
    """Every Stop on the Trip, for everyone on it, in date order. Stops never overlap, so arrival dates are enough."""
    stops = sorted(store.stops(viewer.trip.id), key=lambda s: s.arrival_date)
    by_stop = {e.stop_id: e for e in store.expenses(viewer.trip.id) if e.stop_id}
    return _json(200, {"stops": [_stop_view(s) | _linked_price(by_stop.get(s.id), viewer) for s in stops]})


@on_trip
@conductor_only
def add_plan(event: Event, viewer: Viewer) -> Response:
    """The Conductor adds a Plan to the itinerary."""
    plan = _plan(_new_id(), plan_details.plan(_body(event)))
    store.add_plan(viewer.trip.id, plan)
    return _json(201, _plan_view(plan))


@on_trip
@conductor_only
def edit_plan(event: Event, viewer: Viewer, plan_id: str) -> Response:
    """The Conductor changes a Plan, sending all of it again."""
    plan = _plan(plan_id, plan_details.plan(_body(event)))
    try:
        store.replace_plan(viewer.trip.id, plan)
    except store.NoSuchPlan:
        return NOT_FOUND
    return _json(200, _plan_view(plan) | _plan_price(plan.id, viewer))


@on_trip
@conductor_only
def delete_plan(event: Event, viewer: Viewer, plan_id: str) -> Response:
    """The Conductor deletes a Plan. An Expense linked to it stays, and only loses the link (ADR 0008)."""
    try:
        store.delete_plan(viewer.trip.id, plan_id)
    except store.NoSuchPlan:
        return NOT_FOUND
    except store.LinkChanged:
        return LINK_CHANGED
    return _json(200, {"deleted": plan_id})


@on_trip
@conductor_only
def deleting_plan(event: Event, viewer: Viewer, plan_id: str) -> Response:
    """What deleting a Plan would take with it, for the Conductor's warning: how many Personal Notes,
    Private ones included (ADR 0009). Only the number: never what they say or whose they are."""
    if not store.has_plan(viewer.trip.id, plan_id):
        return NOT_FOUND
    return _json(200, {"personalNotes": len(store.notes(viewer.trip.id, store.plan_notes(plan_id)))})


def _plan(plan_id: str, details: plan_details.Details) -> store.Plan:
    return store.Plan(
        id=plan_id,
        title=details.title,
        date=details.date,
        time=details.time,
        place=details.place,
        note=details.note,
        travel=details.travel,
    )


@on_trip
def list_plans(event: Event, viewer: Viewer) -> Response:
    """Every Plan on the Trip, for everyone on it, by date."""
    plans = sorted(store.plans(viewer.trip.id), key=lambda p: p.date)
    by_plan = {e.plan_id: e for e in store.expenses(viewer.trip.id) if e.plan_id}
    return _json(200, {"plans": [_plan_view(p) | _linked_price(by_plan.get(p.id), viewer) for p in plans]})


@on_trip
def list_trip_notes(event: Event, viewer: Viewer) -> Response:
    """The Notes timeline on the Trip."""
    return _list_notes(viewer, store.TRIP_NOTES)


@on_trip
def add_trip_note(event: Event, viewer: Viewer) -> Response:
    """A Traveler adds a Personal Note on the Trip."""
    return _add_note(event, viewer, store.TRIP_NOTES)


@on_trip
def edit_trip_note(event: Event, viewer: Viewer, note_id: str) -> Response:
    """The author edits one of their own Personal Notes on the Trip."""
    return _edit_note(event, viewer, store.TRIP_NOTES, note_id)


@on_trip
def delete_trip_note(event: Event, viewer: Viewer, note_id: str) -> Response:
    """A Traveler deletes one of their own Personal Notes on the Trip, or the Conductor someone else's Shared one."""
    return _delete_note(viewer, store.TRIP_NOTES, note_id)


@on_trip
def list_stop_notes(event: Event, viewer: Viewer, stop_id: str) -> Response:
    """The Notes timeline on a Stop."""
    if not store.has_stop(viewer.trip.id, stop_id):
        return NOT_FOUND
    return _list_notes(viewer, store.stop_notes(stop_id))


@on_trip
def add_stop_note(event: Event, viewer: Viewer, stop_id: str) -> Response:
    """A Traveler adds a Personal Note on a Stop. A Stop that isn't there is not found."""
    return _add_note(event, viewer, store.stop_notes(stop_id))


@on_trip
def edit_stop_note(event: Event, viewer: Viewer, stop_id: str, note_id: str) -> Response:
    """The author edits one of their own Personal Notes on a Stop."""
    return _edit_note(event, viewer, store.stop_notes(stop_id), note_id)


@on_trip
def delete_stop_note(event: Event, viewer: Viewer, stop_id: str, note_id: str) -> Response:
    """A Traveler deletes one of their own Personal Notes on a Stop, or the Conductor someone else's Shared one."""
    return _delete_note(viewer, store.stop_notes(stop_id), note_id)


@on_trip
def list_plan_notes(event: Event, viewer: Viewer, plan_id: str) -> Response:
    """The Notes timeline on a Plan."""
    if not store.has_plan(viewer.trip.id, plan_id):
        return NOT_FOUND
    return _list_notes(viewer, store.plan_notes(plan_id))


@on_trip
def add_plan_note(event: Event, viewer: Viewer, plan_id: str) -> Response:
    """A Traveler adds a Personal Note on a Plan. A Plan that isn't there is not found."""
    return _add_note(event, viewer, store.plan_notes(plan_id))


@on_trip
def edit_plan_note(event: Event, viewer: Viewer, plan_id: str, note_id: str) -> Response:
    """The author edits one of their own Personal Notes on a Plan."""
    return _edit_note(event, viewer, store.plan_notes(plan_id), note_id)


@on_trip
def delete_plan_note(event: Event, viewer: Viewer, plan_id: str, note_id: str) -> Response:
    """A Traveler deletes one of their own Personal Notes on a Plan, or the Conductor someone else's Shared one."""
    return _delete_note(viewer, store.plan_notes(plan_id), note_id)


def _list_notes(viewer: Viewer, on: str) -> Response:
    """The Notes timeline on one target: everyone's Shared notes and the viewer's own Private ones,
    oldest first. A note from before ADR 0010 has no time, so it sorts first."""
    visible = [n for n in store.notes(viewer.trip.id, on) if access.can_see(viewer, n)]
    ordered = sorted(visible, key=lambda n: (n.written_at or "", n.id))
    names = _names(viewer.trip)
    return _json(
        200,
        {
            "you": {"id": viewer.traveler.id, "canWrite": access.can_write(viewer)},
            "notes": [_timeline_note_view(n, viewer, names) for n in ordered],
        },
    )


def _add_note(event: Event, viewer: Viewer, on: str) -> Response:
    """A Traveler adds a Personal Note of their own on one target. It never replaces another."""
    if not access.can_write(viewer):
        return DEACTIVATED
    details = note_details.note(_body(event))
    note = store.PersonalNote(
        id=_new_id(),
        author_id=viewer.traveler.id,
        text=details.text,
        shared=details.shared,
        written_at=datetime.now(UTC).isoformat(),
    )
    try:
        store.add_note(viewer.trip.id, on, note)
    except store.AuthorInactive:
        return DEACTIVATED
    except store.NoSuchTarget:
        return NOT_FOUND
    return _json(201, _timeline_note_view(note, viewer, _names(viewer.trip)))


def _timeline_note_view(note: store.PersonalNote, viewer: Viewer, names: dict[str, str]) -> dict:
    """One note on the Notes timeline, with what the viewer may do with it."""
    can_write = access.can_write(viewer)
    return {
        "id": note.id,
        "authorId": note.author_id,
        "authorName": names[note.author_id],
        "text": note.text,
        "shared": note.shared,
        "writtenAt": note.written_at,
        "canEdit": can_write and access.is_own(viewer, note.author_id),
        "canDelete": can_write and access.can_delete(viewer, note),
    }


def _edit_note(event: Event, viewer: Viewer, on: str, note_id: str) -> Response:
    """The author edits a Personal Note's text and whether it's Shared. It keeps its place and its time.
    Someone else's Private note is answered as not-found."""
    note = store.get_note(viewer.trip.id, on, note_id)
    if refused := _refusal(viewer, Action.EDIT, note, not_author=NOT_AUTHOR_OF_NOTE):
        return refused
    details = note_details.note(_body(event))
    edited = replace(note, text=details.text, shared=details.shared)
    try:
        store.replace_note(viewer.trip.id, on, edited)
    except store.AuthorInactive:
        return DEACTIVATED
    except store.NoSuchNote:
        return NOT_FOUND
    return _json(200, _timeline_note_view(edited, viewer, _names(viewer.trip)))


def _delete_note(viewer: Viewer, on: str, note_id: str) -> Response:
    """Delete a Personal Note: the author's own, or, by the Conductor, someone else's Shared one.
    Someone else's Private note is answered as not-found: the Conductor can't know it exists."""
    note = store.get_note(viewer.trip.id, on, note_id)
    if refused := _refusal(viewer, Action.DELETE, note, not_author=CANT_DELETE_NOTE):
        return refused
    try:
        store.delete_note(viewer.trip.id, on, note, by_author=access.is_own(viewer, note.author_id))
    except store.NoSuchNote:
        return NOT_FOUND
    except store.AuthorInactive:
        return DEACTIVATED
    return _json(200, None)


@on_trip
def list_checklist(event: Event, viewer: Viewer) -> Response:
    """The viewer's own Checklist items, and the others' Shared ones."""
    visible = [i for i in store.checklist_items(viewer.trip.id) if access.can_see(viewer, i)]
    names = _names(viewer.trip)
    others = sorted((i for i in visible if not access.is_own(viewer, i.author_id)), key=lambda i: names[i.author_id])
    can_write = access.can_write(viewer)
    return _json(
        200,
        {
            "you": {"id": viewer.traveler.id, "canWrite": can_write, "canManageGroupItems": can_write and viewer.is_conductor},
            "mine": [_checklist_item_view(i) for i in visible if access.is_own(viewer, i.author_id)],
            "shared": [_shared_checklist_item_view(i, names) | {"canDelete": can_write and access.can_delete(viewer, i)} for i in others],
            "groupItems": _group_items_view(viewer),
        },
    )


@on_trip
def add_checklist_item(event: Event, viewer: Viewer) -> Response:
    """A Traveler adds an item to their own Checklist. It starts unticked."""
    if not access.can_write(viewer):
        return DEACTIVATED
    details = checklist_details.item(_body(event))
    item = store.ChecklistItem(
        id=_new_id(),
        author_id=viewer.traveler.id,
        text=details.text,
        shared=details.shared,
        ticked=False,
        added_at=datetime.now(UTC).isoformat(),
    )
    try:
        store.add_checklist_item(viewer.trip.id, item)
    except store.AuthorInactive:
        return DEACTIVATED
    return _json(201, _checklist_item_view(item))


@on_trip
def change_checklist_item(event: Event, viewer: Viewer, item_id: str) -> Response:
    """The author changes one of their own items: its text, Shared or Private, and its tick."""
    item = store.get_checklist_item(viewer.trip.id, item_id)
    if refused := _refusal(viewer, Action.EDIT, item, not_author=NOT_AUTHOR_OF_CHECKLIST_ITEM):
        return refused
    details = checklist_details.change(_body(event))
    changed = replace(item, text=details.text, shared=details.shared, ticked=details.ticked)
    try:
        store.replace_checklist_item(viewer.trip.id, changed)
    except store.AuthorInactive:
        return DEACTIVATED
    except store.NoSuchChecklistItem:
        return NOT_FOUND
    return _json(200, _checklist_item_view(changed))


@on_trip
def delete_checklist_item(event: Event, viewer: Viewer, item_id: str) -> Response:
    """The author deletes one of their own items, or the Conductor someone else's Shared one.
    Someone else's Private item is answered as not-found: the Conductor can't know it exists."""
    item = store.get_checklist_item(viewer.trip.id, item_id)
    if refused := _refusal(viewer, Action.DELETE, item, not_author=CANT_DELETE_CHECKLIST_ITEM):
        return refused
    try:
        store.delete_checklist_item(viewer.trip.id, item, by_author=access.is_own(viewer, item.author_id))
    except store.NoSuchChecklistItem:
        return NOT_FOUND
    except store.AuthorInactive:
        return DEACTIVATED
    return _json(200, None)


@on_trip
@conductor_only
def add_group_item(event: Event, viewer: Viewer) -> Response:
    """The Conductor puts an item on everyone's Checklist, their own included."""
    text = checklist_details.group_item(_body(event))
    item = store.GroupItem(id=_new_id(), text=text, added_at=datetime.now(UTC).isoformat())
    store.add_group_item(viewer.trip.id, item)
    return _json(201, _group_item_view_for(viewer, item.id))


@on_trip
@conductor_only
def change_group_item(event: Event, viewer: Viewer, item_id: str) -> Response:
    """The Conductor changes a Group Item's text. Everyone's ticks on it stay."""
    text = checklist_details.group_item(_body(event))
    item = store.get_group_item(viewer.trip.id, item_id)
    if item is None:
        return NOT_FOUND
    changed = replace(item, text=text)
    try:
        store.replace_group_item(viewer.trip.id, changed)
    except store.NoSuchGroupItem:
        return NOT_FOUND
    return _json(200, _group_item_view_for(viewer, item_id))


@on_trip
@conductor_only
def delete_group_item(event: Event, viewer: Viewer, item_id: str) -> Response:
    """The Conductor deletes a Group Item: it comes off everyone's Checklist, with their ticks."""
    try:
        store.delete_group_item(viewer.trip.id, item_id)
    except store.NoSuchGroupItem:
        return NOT_FOUND
    return _json(200, None)


@on_trip
def tick_group_item(event: Event, viewer: Viewer, item_id: str) -> Response:
    """A Traveler ticks or unticks their own copy of a Group Item, the Conductor included."""
    if refused := _refusal_for(access.write_decision(viewer, Action.TICK)):
        return refused
    ticked = checklist_details.tick(_body(event))
    try:
        store.tick_group_item(viewer.trip.id, item_id, viewer.traveler.id, ticked=ticked)
    except store.AuthorInactive:
        return DEACTIVATED
    except store.NoSuchTarget:
        return NOT_FOUND
    return _json(200, {"id": item_id, "ticked": ticked})


def _group_item_view_for(viewer: Viewer, item_id: str) -> dict:
    """One Group Item as the viewer sees it in their Checklist."""
    return next(view for view in _group_items_view(viewer) if view["id"] == item_id)


def _group_items_view(viewer: Viewer) -> list[dict]:
    """Every Group Item, each with the viewer's own tick, and for the Conductor every active Traveler's."""
    ticks = store.group_item_ticks(viewer.trip.id)
    active = sorted((t for t in viewer.trip.travelers if t.active), key=lambda t: t.name)
    views = []
    for item in store.group_items(viewer.trip.id):
        view = {"id": item.id, "text": item.text, "ticked": (item.id, viewer.traveler.id) in ticks}
        if access.sees_everyones_ticks(viewer):
            view["travelers"] = [{"id": t.id, "name": t.name, "ticked": (item.id, t.id) in ticks} for t in active]
        views.append(view)
    return views


def _checklist_item_view(item: store.ChecklistItem) -> dict:
    return {"id": item.id, "text": item.text, "shared": item.shared, "ticked": item.ticked}


def _shared_checklist_item_view(item: store.ChecklistItem, names: dict[str, str]) -> dict:
    """Someone else's Shared item, with its author's name and whether they've ticked it."""
    return {"id": item.id, "authorId": item.author_id, "authorName": names[item.author_id], "text": item.text, "ticked": item.ticked}


def _plan_view(plan: store.Plan) -> dict:
    """Time, place and note are left out when not filled in, like Group Details."""
    view: dict = {"id": plan.id, "title": plan.title, "date": plan.date}
    for name in ("time", "place", "note"):
        if getattr(plan, name):
            view[name] = getattr(plan, name)
    view["travel"] = plan.travel
    return view


def _stop_price(stop_id: str, viewer: Viewer) -> dict:
    """A Stop's linked price, for answering an edit with the Stop as the list shows it."""
    return _linked_price(next((e for e in store.expenses(viewer.trip.id) if e.stop_id == stop_id), None), viewer)


def _plan_price(plan_id: str, viewer: Viewer) -> dict:
    """A Plan's linked price, for answering an edit with the Plan as the list shows it."""
    return _linked_price(next((e for e in store.expenses(viewer.trip.id) if e.plan_id == plan_id), None), viewer)


def _linked_price(expense: store.Expense | None, viewer: Viewer) -> dict:
    """What a Stop or Plan shows of its linked Expense (access.linked_price): nothing if there is none to see."""
    price = access.linked_price(viewer, expense) if expense is not None else None
    if price is None:
        return {}
    view = {"id": price.id, "description": price.description, "total": price.total}
    if price.my_share is not None:
        view["myShare"] = price.my_share
    return {"expense": view}


def _stop_view(stop: store.Stop) -> dict:
    return {
        "id": stop.id,
        "name": stop.name,
        "arrivalDate": stop.arrival_date,
        "departureDate": stop.departure_date,
        "groupDetails": stop.group_details,
    }


def _repayment(repayment_id: str, details: repayment_details.Details, recipient: str) -> store.Repayment:
    """A Repayment to save, sent to the recipient, stamped with the time it was last updated: now."""
    return store.Repayment(
        id=repayment_id,
        traveler_id=details.traveler_id,
        amount=details.amount,
        date=details.date,
        method=details.method,
        note=details.note,
        last_updated=datetime.now(UTC).isoformat(),
        recipient_id=recipient,
    )


def _repayment_view(repayment: store.Repayment) -> dict:
    """The fields of a Repayment both its sender and its recipient see. Every field is listed by hand."""
    return {
        "id": repayment.id,
        "amount": repayment.amount,
        "date": repayment.date,
        "method": repayment.method,
        "note": repayment.note,
        "lastUpdated": repayment.last_updated,
    }


@on_trip
def list_repayments(event: Event, viewer: Viewer) -> Response:
    """The Repayments the viewer sent or received (access.repayments_for)."""
    seen = access.repayments_for(viewer, _newest_first(store.repayments(viewer.trip.id)))
    return _json(200, {"repayments": [_any_repayment_view(r, viewer.trip) for r in seen]})


@on_trip
def get_repayment(event: Event, viewer: Viewer, repayment_id: str) -> Response:
    """One Repayment the viewer sent or received. For anyone else's, not-found, exactly as if it didn't exist."""
    repayment = store.get_repayment(viewer.trip.id, repayment_id)
    seen = access.repayment_for(viewer, repayment) if repayment is not None else None
    if seen is None:
        return NOT_FOUND
    return _json(200, _any_repayment_view(seen, viewer.trip))


def _any_repayment_view(seen: access.RepaymentFrom | access.RepaymentTo, trip: store.Trip) -> dict:
    """A Repayment as access.py let the viewer see it: its recipient sees who it was from,
    its sender who it went to."""
    if isinstance(seen, access.RepaymentFrom):
        return _repayment_view(seen.repayment) | {"travelerId": seen.repayment.traveler_id, "name": seen.name}
    recipient = access.recipient_of(trip, seen.repayment)
    return _repayment_view(seen.repayment) | {"sentTo": {"travelerId": recipient, "name": seen.name}}


@on_trip
def my_balance(event: Event, viewer: Viewer) -> Response:
    """A Traveler's Balance with the Conductor, worked out now from the pair's Expenses and
    Repayments: never stored. Positive means they owe the Conductor, negative that the
    Conductor owes them. It always equals totalShares - totalRepaid - conductorShares +
    conductorRepaid, so the card can show where it comes from in both directions (ADR 0012).
    The Conductor's own lines are on the Dashboard, so they get not-found."""
    conductor = _conductor_id(viewer.trip)
    if viewer.traveler.id == conductor:
        return NOT_FOUND
    me = viewer.traveler.id
    expenses, repayments = _money_records(viewer.trip)
    return _json(
        200,
        {
            **_pair_figures(me, conductor, expenses, repayments),
            "howToPay": viewer.trip.how_to_pay,
            # Only those between the Traveler and the Conductor, either way: each has sentTo if the Traveler
            # sent it, or who it was from if they received it. GET .../lines has every line.
            "repayments": [
                _any_repayment_view(r, viewer.trip)
                for r in access.repayments_for(viewer, _newest_first(store.repayments(viewer.trip.id)))
                if conductor in (r.repayment.traveler_id, access.recipient_of(viewer.trip, r.repayment))
            ],
        },
    )


@on_trip
def my_lines(event: Event, viewer: Viewer) -> Response:
    """The viewer's line with each person they've shared money with (access.lines_for), worked out
    now: never stored. Positive means the viewer owes them, negative that they owe the viewer."""
    lines = access.lines_for(viewer, store.expenses(viewer.trip.id), store.repayments(viewer.trip.id))
    return _json(200, {"lines": [{"travelerId": x.traveler_id, "name": x.name, "balance": x.balance} for x in lines]})


@on_trip
@conductor_only
def dashboard(event: Event, viewer: Viewer) -> Response:
    """The Conductor's own side of the money, worked out now from every Expense and Repayment: never stored."""
    conductor = viewer.traveler.id
    expenses, repayments = _money_records(viewer.trip)
    totals = money.dashboard_totals(expenses, repayments, conductor=conductor)
    rows = []
    # A row for each Traveler's line with the Conductor. Deactivated ones still owe or are owed.
    for traveler in sorted(viewer.trip.travelers, key=roster.roster_order):
        if traveler.id == conductor:
            continue
        figures = _pair_figures(traveler.id, conductor, expenses, repayments)  # as on their Balance card
        rows.append(
            {
                "travelerId": traveler.id,
                "name": traveler.name,
                "active": traveler.active,
                "signIn": roster.sign_in(traveler),
                "shares": figures["totalShares"],
                "repaid": figures["totalRepaid"],
                "conductorShares": figures["conductorShares"],
                "conductorRepaid": figures["conductorRepaid"],
                "balance": figures["balance"],
            }
        )
    return _json(
        200,
        {
            "totals": {
                "totalCharged": totals.total_charged,
                "conductorShares": totals.conductor_shares,
                "owedByOthers": totals.owed_by_others,
                "received": totals.received,
                "outstanding": totals.outstanding,
            },
            "travelers": rows,
        },
    )


@on_trip
@conductor_only
def get_forwarding(event: Event, viewer: Viewer) -> Response:
    """The Trip's Forwarding Address (null while forwarding is off)."""
    return _json(200, _forwarding_view(forwarding.current(viewer.trip.id)))


@on_trip
@conductor_only
def new_forwarding_address(event: Event, viewer: Viewer) -> Response:
    """Turn forwarding on, or replace the address with a new one: the old one stops working at once."""
    return _json(200, _forwarding_view(forwarding.replace(viewer.trip.id)))


@on_trip
@conductor_only
def turn_off_forwarding(event: Event, viewer: Viewer) -> Response:
    """Turn forwarding off: the address stops working at once."""
    forwarding.turn_off(viewer.trip.id)
    return _json(200, _forwarding_view(None))


@on_trip
@conductor_only
def list_drafts(event: Event, viewer: Viewer) -> Response:
    """The Trip's Expense Drafts, for the Conductor to review (ADR 0007)."""
    expenses = store.expenses(viewer.trip.id)
    drafts = sorted(store.expense_drafts(viewer.trip.id), key=lambda d: d.received_at, reverse=True)  # newest first
    return _json(200, {"drafts": [_draft_view(d, duplicates.duplicate_of(d, expenses, drafts)) for d in drafts]})


@on_trip
@conductor_only
def save_draft(event: Event, viewer: Viewer, draft_id: str) -> Response:
    """The Conductor saves a reviewed draft: it becomes an Expense, sent like Add Expense's,
    and the draft is gone. A draft already saved, discarded or expired is not-found."""
    payer = viewer.traveler.id
    details = expense_details.expense(_body(event), viewer.trip.travelers, payer, by_conductor=viewer.is_conductor)
    expense = _expense(_new_id(), _linked(viewer, "", details), payer)
    try:
        store.save_expense_draft(viewer.trip.id, draft_id, expense)
    except store.NoSuchDraft:
        return NOT_FOUND
    except store.LinkChanged:
        return LINK_CHANGED
    return _json(201, _any_expense_view(expense, viewer))


@on_trip
@conductor_only
def discard_draft(event: Event, viewer: Viewer, draft_id: str) -> Response:
    """The Conductor discards a draft: it's deleted, and no Expense is made from it."""
    try:
        store.discard_expense_draft(viewer.trip.id, draft_id)
    except store.NoSuchDraft:
        return NOT_FOUND
    return _json(200, {"deleted": draft_id})


def _draft_view(draft: store.ExpenseDraft, duplicate_of: dict | None) -> dict:
    return {
        "id": draft.id,
        "subject": draft.subject,
        "receivedAt": draft.received_at,
        "fields": draft.fields,
        "flags": list(draft.flags),
        "duplicateOf": duplicate_of,
    }


def _forwarding_view(address: str | None) -> dict:
    """The address, and whether email sent to it arrives: only prod receives email (ADR 0007).
    The demo has the same screens, and says so next to the address."""
    return {"address": address, "receivesEmail": os.environ["STAGE"] == "prod"}


def _money_records(trip: store.Trip) -> tuple[list[money.Expense], list[money.Repayment]]:
    """The Trip's Expenses and Repayments, copied into the money module's own types."""
    expenses = [
        money.Expense(e.total, [money.Share(s.traveler_id, s.amount) for s in e.shares], payer=access.payer_of(trip, e))
        for e in store.expenses(trip.id)
    ]
    repayments = [
        money.Repayment(sender=r.traveler_id, recipient=access.recipient_of(trip, r), amount=r.amount)
        for r in store.repayments(trip.id)
    ]
    return expenses, repayments




def _pair_figures(traveler: str, conductor: str, expenses: list[money.Expense], repayments: list[money.Repayment]) -> dict:
    """A Traveler's line with the Conductor and the four figures it's made of, one for each way money
    went between them. balance = totalShares - totalRepaid - conductorShares + conductorRepaid.
    Positive: the Traveler owes the Conductor. Negative: the Conductor owes them."""
    return {
        "totalShares": money.shares_paid_by(traveler, conductor, expenses),  # the Traveler's Shares in what the Conductor paid
        "totalRepaid": money.sent(traveler, conductor, repayments),
        "conductorShares": money.shares_paid_by(conductor, traveler, expenses),  # the Conductor's Shares in what the Traveler paid
        "conductorRepaid": money.sent(conductor, traveler, repayments),
        "balance": money.pair_balance(traveler, conductor, expenses, repayments),
    }


def _conductor_id(trip: store.Trip) -> str:
    return next(t.id for t in trip.travelers if t.is_conductor)


def _newest_first(repayments: Iterable[store.Repayment]) -> list[store.Repayment]:
    """Newest first; among Repayments on the same day, the most recently updated first."""
    return sorted(repayments, key=lambda r: (r.date, r.last_updated), reverse=True)


def _names(trip: store.Trip) -> dict[str, str]:
    return {t.id: t.name for t in trip.travelers}


EMAIL_TAKEN = "someone with that email is already on this Trip"


def _trip_view(viewer: Viewer) -> dict:
    """What a Traveler sees of a Trip. The roster is the names and IDs of active Travelers only.
    The Conductor also gets every Traveler's details, deactivated ones too, to manage them."""
    trip = viewer.trip
    view = {
        "id": trip.id,
        "name": trip.name,
        "startDate": trip.start_date,
        "endDate": trip.end_date,
        "currency": trip.currency,
        "howToPay": trip.how_to_pay,
        # With IDs, so anyone can split an Expense with, or record a Repayment from, anyone active (ADR 0012).
        "roster": [{"id": t.id, "name": t.name} for t in sorted(trip.travelers, key=roster.roster_order) if t.active],
        # Who the viewer is (in a preview, the Traveler previewed), and whether they can write anything of
        # their own: the screens offer no write buttons when they can't (access.can_write).
        "viewer": {"isConductor": viewer.is_conductor, "travelerId": viewer.traveler.id, "canWrite": access.can_write(viewer)},
    }
    details = access.roster_detail_for(viewer)
    if details is not None:
        view["travelers"] = [
            {
                "id": t.id,
                "name": t.name,
                "email": t.email,
                "isConductor": t.is_conductor,
                "active": t.active,
                "signIn": roster.sign_in(t),
            }
            for t in sorted(details, key=roster.roster_order)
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
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/travelers/(?P<traveler_id>[^/]+)", delete_traveler),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/expenses", list_expenses),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/expenses", add_expense),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/expenses/split", split_expense),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/expenses/extract", extract_expense),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/expenses/(?P<expense_id>[^/]+)", get_expense),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/expenses/(?P<expense_id>[^/]+)", edit_expense),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/expenses/(?P<expense_id>[^/]+)", delete_expense),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/repayments", list_repayments),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/repayments", add_repayment),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/repayments/(?P<repayment_id>[^/]+)", get_repayment),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/repayments/(?P<repayment_id>[^/]+)", edit_repayment),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/repayments/(?P<repayment_id>[^/]+)", delete_repayment),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/stops", list_stops),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/stops", add_stop),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/stops/(?P<stop_id>[^/]+)", edit_stop),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/stops/(?P<stop_id>[^/]+)", delete_stop),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/stops/(?P<stop_id>[^/]+)/group-details", save_group_details),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/stops/(?P<stop_id>[^/]+)/deleting", deleting_stop),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/stops/(?P<stop_id>[^/]+)/notes", list_stop_notes),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/stops/(?P<stop_id>[^/]+)/notes", add_stop_note),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/stops/(?P<stop_id>[^/]+)/notes/(?P<note_id>[^/]+)", edit_stop_note),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/stops/(?P<stop_id>[^/]+)/notes/(?P<note_id>[^/]+)", delete_stop_note),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/plans", list_plans),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/plans", add_plan),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/plans/(?P<plan_id>[^/]+)", edit_plan),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/plans/(?P<plan_id>[^/]+)", delete_plan),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/plans/(?P<plan_id>[^/]+)/deleting", deleting_plan),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/plans/(?P<plan_id>[^/]+)/notes", list_plan_notes),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/plans/(?P<plan_id>[^/]+)/notes", add_plan_note),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/plans/(?P<plan_id>[^/]+)/notes/(?P<note_id>[^/]+)", edit_plan_note),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/plans/(?P<plan_id>[^/]+)/notes/(?P<note_id>[^/]+)", delete_plan_note),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/notes", list_trip_notes),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/notes", add_trip_note),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/notes/(?P<note_id>[^/]+)", edit_trip_note),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/notes/(?P<note_id>[^/]+)", delete_trip_note),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/checklist", list_checklist),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/checklist", add_checklist_item),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/checklist/(?P<item_id>[^/]+)", change_checklist_item),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/checklist/(?P<item_id>[^/]+)", delete_checklist_item),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/group-items", add_group_item),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/group-items/(?P<item_id>[^/]+)", change_group_item),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/group-items/(?P<item_id>[^/]+)", delete_group_item),
        ("PUT", r"/api/trips/(?P<trip_id>[^/]+)/group-items/(?P<item_id>[^/]+)/tick", tick_group_item),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/balance", my_balance),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/lines", my_lines),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/dashboard", dashboard),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/drafts", list_drafts),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/drafts/(?P<draft_id>[^/]+)/save", save_draft),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/drafts/(?P<draft_id>[^/]+)", discard_draft),
        ("GET", r"/api/trips/(?P<trip_id>[^/]+)/forwarding", get_forwarding),
        ("POST", r"/api/trips/(?P<trip_id>[^/]+)/forwarding", new_forwarding_address),
        ("DELETE", r"/api/trips/(?P<trip_id>[^/]+)/forwarding", turn_off_forwarding),
    ]
]


def _preview_as(event: Event) -> str | None:
    """The Traveler ID the Conductor is previewing as, from the X-Preview-As header, if any."""
    return (event.get("headers") or {}).get("x-preview-as")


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
DEACTIVATED = _json(403, {"error": "a deactivated Traveler can't change anything"})
# What a WriteOutcome.NOT_AUTHOR is answered with, which depends on the item and the write.
NOT_AUTHOR_OF_NOTE = _json(403, {"error": "only its author can change a Personal Note"})
CANT_DELETE_NOTE = _json(403, {"error": "only its author or the Conductor can delete a Shared Personal Note"})
NOT_PAYER = _json(403, {"error": "only its Payer can change an Expense"})
NOT_RECIPIENT = _json(403, {"error": "only its recipient can change a Repayment"})
NOT_AUTHOR_OF_CHECKLIST_ITEM = _json(403, {"error": "only its author can change a Checklist item"})
CANT_DELETE_CHECKLIST_ITEM = _json(403, {"error": "only its author or the Conductor can delete a Shared Checklist item"})
# Two saves raced and the Stop or Plan changed between checking it and saving: nothing was saved.
LINK_CHANGED = _json(409, {"error": "That Stop or Plan changed while saving. Reload and try again."})


def _refusal(viewer: Viewer, action: Action, item: access.Authored | None, not_author: Response) -> Response | None:
    """The response refusing a write to one of a Traveler's own items, or None if it's allowed.
    An item that isn't there is answered like one the viewer can't see."""
    if item is None:
        return NOT_FOUND
    return _refusal_for(access.write_decision(viewer, action, item), not_author)


def _refusal_for(outcome: WriteOutcome, not_author: Response = DEACTIVATED) -> Response | None:
    """The response for a write's outcome, or None if it's allowed: only ALLOWED lets a write through.
    not_author is what that outcome is answered with; a tick, which has no author, never gets it."""
    return {
        WriteOutcome.ALLOWED: None,
        WriteOutcome.NOT_FOUND: NOT_FOUND,
        WriteOutcome.NOT_AUTHOR: not_author,
        WriteOutcome.DEACTIVATED: DEACTIVATED,
    }[outcome]
