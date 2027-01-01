"""Reading and writing Travel Tabby's data in its one DynamoDB table.

Everything about a Trip lives in one partition, so one query fetches a Trip
with everything in it:

    pk               sk                  what
    TRIP#<trip id>   TRIP                the Trip: name, dates, currency, how to pay
    TRIP#<trip id>   TRAVELER#<id>       a Traveler on it: name, email (if any yet), Conductor or not, active or not, when first seen
    TRIP#<trip id>   EMAIL#<email>       a guard: this email is taken on this Trip
    TRIP#<trip id>   EXPENSE#<id>        an Expense, with its Shares inside it so they're always written together, and any linked Stop or Plan
    TRIP#<trip id>   REPAYMENT#<id>      a Repayment: which Traveler, amount, date, method, note
    TRIP#<trip id>   STOP#<id>           a Stop on the itinerary: name, arrival and departure dates, Group Details, any linked Expense
    TRIP#<trip id>   PLAN#<id>           a Plan on the itinerary: title, date, and any time, place, note; Travel or not; any linked Expense
    TRIP#<trip id>   EXTRACTIONS#<day>   how many Booking Confirmations the Trip has had read that day (UTC)
    TRIP#<trip id>   FORWARDING          the Trip's current Forwarding Address, if forwarding is on
    TRIP#<trip id>   DRAFT#<message id>  an Expense Draft from a forwarded email: extracted fields, subject, when it arrived
    TRIP#<trip id>   NOTE#<on>#<id>      a Personal Note on the Trip (<on> is TRIP), a Stop (STOP#<id>) or a Plan (PLAN#<id>): author, text, Shared or Private, when it was written.
                                         A note from before ADR 0010 has its author's ID as its <id>, and no time
    TRIP#<trip id>   CHECK#<id>          one of a Traveler's own Checklist items: author, text, Shared or Private, ticked or not, when it was added
    TRIP#<trip id>   GROUP#<id>          a Group Item the Conductor put on everyone's Checklist: text, when it was added
    TRIP#<trip id>   TICK#<group item id>#<traveler id>  a Traveler has ticked their copy of a Group Item; unticked, it isn't there
    ADDRESS#<addr>   ADDRESS             which Trip a current Forwarding Address belongs to: one read from address to Trip
    DEMO             EXTRACTIONS#<day>   on the demo stage only: how many it has had read that day, across every Trip

Each Traveler item with an email is also copied into the ByEmail index (gsi1pk is the
Traveler's email, gsi1sk the Trip's creation time), which answers
"which Trips is this signed-in person on, newest first?"

An Expense linked to a Stop or Plan (ADR 0008) records the link on both items: stopId or planId
on the Expense, expenseId on the Stop or Plan. Every change to a link writes both in one
transaction, and the Stop or Plan's expenseId is the guard that keeps links one-to-one.

This module knows nothing about who is allowed to do what: that's access.py.
"""

import os
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from functools import cache

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

BY_EMAIL = "ByEmail"


class EmailTaken(Exception):
    """Someone with this email is already on the Trip."""


class NoSuchExpense(Exception):
    """The Expense isn't there (any more)."""


class NoSuchRepayment(Exception):
    """The Repayment isn't there (any more)."""


class NoSuchStop(Exception):
    """The Stop isn't there (any more)."""


class NoSuchPlan(Exception):
    """The Plan isn't there (any more)."""


class NoSuchNote(Exception):
    """The Personal Note isn't there (any more), or is no longer Shared."""


class NoSuchTarget(Exception):
    """The Stop or Plan a Personal Note is on, or the Group Item a tick is on, isn't there (any more)."""


class AuthorInactive(Exception):
    """The author of an item was deactivated or deleted while it was being written."""


class LinkChanged(Exception):
    """An Expense's Stop or Plan was deleted, or linked to another Expense, while it was being saved;
    or a Stop or Plan was linked to another Expense while it was being deleted."""


@dataclass(frozen=True)
class Traveler:
    id: str
    name: str
    email: str | None
    """None until the Conductor adds it. Without one, nobody can sign in as this Traveler."""
    is_conductor: bool
    cognito_sub: str | None = None
    """The Traveler's Cognito user ID. Access still goes by verified email
    (ADR 0005); this links the Traveler to their sign-in account."""
    active: bool = True
    """False once deactivated. Their money history stays; they can still sign in."""
    first_seen_at: str | None = None
    """When they first opened this Trip, or None if they haven't yet. Per Trip, not per person."""


@dataclass(frozen=True)
class Trip:
    id: str
    name: str
    start_date: str
    end_date: str
    currency: str
    how_to_pay: str
    created_at: str
    travelers: list[Traveler]


def create_trip(trip: Trip) -> None:
    """Save a new Trip and its Travelers together: all of them or none."""
    pk = _trip_pk(trip.id)
    items = [
        {
            "pk": pk,
            "sk": "TRIP",
            "name": trip.name,
            "startDate": trip.start_date,
            "endDate": trip.end_date,
            "currency": trip.currency,
            "howToPay": trip.how_to_pay,
            "createdAt": trip.created_at,
        }
    ]
    for traveler in trip.travelers:
        items += [_traveler_item(trip.id, trip.created_at, traveler), *_email_guards(trip.id, traveler.email)]
    _client().transact_write_items(
        TransactItems=[
            # attribute_not_exists: never overwrite an existing item by accident.
            {"Put": {"TableName": _table().name, "Item": item, "ConditionExpression": "attribute_not_exists(pk)"}}
            for item in items
        ]
    )


def add_traveler(trip_id: str, traveler: Traveler) -> None:
    """Put one more Traveler on an existing Trip. Raises EmailTaken if their email already is.

    The Traveler and their email guard are written together, and the guard
    only if it doesn't exist yet, so two adds of one email can't both succeed.
    """
    trip = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": "TRIP"}, ConsistentRead=True)["Item"]
    try:
        _client().transact_write_items(
            TransactItems=[
                {"Put": {"TableName": _table().name, "Item": item, "ConditionExpression": "attribute_not_exists(pk)"}}
                for item in [*_email_guards(trip_id, traveler.email), _traveler_item(trip_id, trip["createdAt"], traveler)]
            ]
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "TransactionCanceledException":
            raise EmailTaken from None
        raise


def update_trip(trip_id: str, *, name: str, start_date: str, end_date: str, how_to_pay: str) -> None:
    """Change a Trip's details. Its Trip Currency is never changed."""
    _table().update_item(
        Key={"pk": _trip_pk(trip_id), "sk": "TRIP"},
        UpdateExpression="SET #name = :name, startDate = :start, endDate = :end, howToPay = :how",
        ExpressionAttributeNames={"#name": "name"},  # "name" is a DynamoDB reserved word
        ExpressionAttributeValues={":name": name, ":start": start_date, ":end": end_date, ":how": how_to_pay},
        ConditionExpression="attribute_exists(pk)",
    )


@dataclass(frozen=True)
class EmailChange:
    old: str | None
    """None when the Traveler had no email yet."""
    new: str


def update_traveler(trip: Trip, traveler_id: str, *, name: str, active: bool, email: EmailChange | None = None) -> None:
    """Change a Traveler's name or whether they're active, and with email, their email.
    Raises EmailTaken if the new email is already on this Trip.

    A new email moves everything that hangs off the old one in one transaction:
    the Traveler's ByEmail entry (so the old address loses access) and the
    Trip's guard on it (so the old address is free for someone else).
    """
    names = {"#name": "name"}  # "name" is a DynamoDB reserved word
    values = {":name": name, ":active": active}
    update = "SET #name = :name, active = :active"
    if email is None:
        _table().update_item(
            Key={"pk": _trip_pk(trip.id), "sk": f"TRAVELER#{traveler_id}"},
            UpdateExpression=update,
            ExpressionAttributeNames=names,
            ExpressionAttributeValues=values,
            ConditionExpression="attribute_exists(pk)",
        )
        return
    values |= {":email": email.new, ":gsi1pk": _email_pk(email.new), ":gsi1sk": f"{trip.created_at}#{trip.id}"}
    items = [
        {
            "Update": {
                "TableName": _table().name,
                "Key": {"pk": _trip_pk(trip.id), "sk": f"TRAVELER#{traveler_id}"},
                "UpdateExpression": update + ", email = :email, gsi1pk = :gsi1pk, gsi1sk = :gsi1sk",
                "ExpressionAttributeNames": names,
                "ExpressionAttributeValues": values,
                "ConditionExpression": "attribute_exists(pk)",
            }
        },
        {
            "Put": {
                "TableName": _table().name,
                "Item": _email_guard(trip.id, email.new),
                "ConditionExpression": "attribute_not_exists(pk)",
            }
        },
    ]
    if email.old:
        # No condition: Trips from before guards existed may not have this one.
        items.append({"Delete": {"TableName": _table().name, "Key": _email_guard(trip.id, email.old)}})
    try:
        _client().transact_write_items(TransactItems=items)
    except ClientError as error:
        if error.response["Error"]["Code"] == "TransactionCanceledException":
            raise EmailTaken from None
        raise


def record_first_seen(trip_id: str, traveler_id: str, at: str) -> None:
    """Record that a Traveler has opened this Trip. Only the first time counts:
    later calls change nothing, and neither does one for a Traveler deleted meanwhile."""
    try:
        _table().update_item(
            Key={"pk": _trip_pk(trip_id), "sk": f"TRAVELER#{traveler_id}"},
            UpdateExpression="SET firstSeenAt = :at",
            ConditionExpression="attribute_exists(pk) AND attribute_not_exists(firstSeenAt)",
            ExpressionAttributeValues={":at": at},
        )
    except ClientError as error:
        if error.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


def delete_traveler(trip_id: str, traveler: Traveler) -> None:
    """Delete a Traveler from a Trip, and with them the guard on their email (if
    they have one), in one transaction, so the email is free for someone else.

    Their Personal Notes, Checklist items and Group Item ticks go first, in batches: a Traveler
    can have a note on every Stop and Plan and any number of items, more than a transaction holds.
    If this stops partway, the Traveler is still there, and deleting them again finishes it."""
    written = [
        item
        for prefix, whose in (("NOTE#", "authorId"), ("CHECK#", "authorId"), ("TICK#", "travelerId"))
        for item in _query_all(
            KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with(prefix),
            FilterExpression=Attr(whose).eq(traveler.id),
            ConsistentRead=True,
            ProjectionExpression="pk, sk",
        )
    ]
    with _table().batch_writer() as batch:
        for item in written:
            batch.delete_item(Key={"pk": item["pk"], "sk": item["sk"]})
    keys = [{"pk": _trip_pk(trip_id), "sk": f"TRAVELER#{traveler.id}"}, *_email_guards(trip_id, traveler.email)]
    # No condition on the guard: Trips from before guards existed may not have one.
    _client().transact_write_items(TransactItems=[{"Delete": {"TableName": _table().name, "Key": key}} for key in keys])


@dataclass(frozen=True)
class Share:
    traveler_id: str
    amount: int


@dataclass(frozen=True)
class Expense:
    id: str
    description: str
    date_charged: str
    total: int
    category: str
    booking_ref: str
    private_note: str
    last_updated: str
    shares: list[Share]
    stop_id: str = ""
    """The Stop this Expense is linked to, or "" if none."""
    plan_id: str = ""
    """The Plan this Expense is linked to, or "" if none."""
    payer_id: str | None = None
    """The Traveler who paid it. None only for an Expense saved before Payers existed: the
    Conductor paid those (ADR 0012), and the money code reads None that way. New ones always have one."""


def add_expense(trip_id: str, expense: Expense) -> None:
    """Save a new Expense and its Shares, in one item, and link its Stop or Plan (if any)
    to it in the same transaction. Raises LinkChanged, saving nothing, if that Stop or
    Plan is gone or already linked to another Expense."""
    _transact_linked(
        [{"Put": {"TableName": _table().name, "Item": _expense_item(trip_id, expense), "ConditionExpression": "attribute_not_exists(pk)"}}],
        _link(trip_id, expense),
    )


def _link_key(trip_id: str, expense: Expense) -> dict | None:
    """The key of the Stop or Plan item an Expense is linked to, if any."""
    if expense.stop_id:
        return {"pk": _trip_pk(trip_id), "sk": f"STOP#{expense.stop_id}"}
    if expense.plan_id:
        return {"pk": _trip_pk(trip_id), "sk": f"PLAN#{expense.plan_id}"}
    return None


def _link(trip_id: str, expense: Expense) -> list[dict]:
    """Mark the Expense's Stop or Plan as linked to it. The Stop or Plan item is the guard that
    keeps links one-to-one: this fails if it's gone, or already linked to another Expense."""
    key = _link_key(trip_id, expense)
    if key is None:
        return []
    return [
        {
            "Update": {
                "TableName": _table().name,
                "Key": key,
                "UpdateExpression": "SET expenseId = :expense",
                "ConditionExpression": "attribute_exists(pk) AND (attribute_not_exists(expenseId) OR expenseId = :expense)",
                "ExpressionAttributeValues": {":expense": expense.id},
            }
        }
    ]


def _transact_linked(items: list[dict], link_items: list[dict]) -> None:
    """Write items together with link changes, all or nothing. A failed link condition raises
    LinkChanged; any other failed condition is left to the caller as TransactionCanceledException."""
    if not link_items:
        _client().transact_write_items(TransactItems=items)
        return
    try:
        _client().transact_write_items(TransactItems=items + link_items)
    except ClientError as error:
        reasons = error.response.get("CancellationReasons", [])
        if any(r.get("Code") == "ConditionalCheckFailed" for r in reasons[len(items):]):
            raise LinkChanged from None
        raise


def replace_expense(trip_id: str, expense: Expense, was: Expense) -> None:
    """Save an edited Expense over the old one (`was`), Shares and all. If its link changed,
    the old Stop or Plan is freed and the new one linked in the same transaction. Raises
    NoSuchExpense if it was deleted meanwhile, rather than bringing it back, and LinkChanged
    if its new Stop or Plan is gone or linked to another Expense."""
    links = [] if _link_key(trip_id, expense) == _link_key(trip_id, was) else _unlink(trip_id, was) + _link(trip_id, expense)
    put = {"Put": {"TableName": _table().name, "Item": _expense_item(trip_id, expense), "ConditionExpression": "attribute_exists(pk)"}}
    try:
        _transact_linked([put], links)
    except ClientError as error:
        if error.response["Error"]["Code"] == "TransactionCanceledException":
            raise NoSuchExpense from None
        raise


def _unlink(trip_id: str, expense: Expense) -> list[dict]:
    """Free the Expense's Stop or Plan. The condition also stops DynamoDB re-creating, as a bare
    key, a Stop or Plan deleted meanwhile; the transaction then fails as LinkChanged."""
    key = _link_key(trip_id, expense)
    if key is None:
        return []
    return [
        {
            "Update": {
                "TableName": _table().name,
                "Key": key,
                "UpdateExpression": "REMOVE expenseId",
                "ConditionExpression": "expenseId = :expense",
                "ExpressionAttributeValues": {":expense": expense.id},
            }
        }
    ]


def delete_expense(trip_id: str, expense_id: str) -> None:
    """Delete an Expense. Its Shares are inside it, so they go too. Its Stop or Plan stays,
    freed in the same transaction (ADR 0008). Raises NoSuchExpense if it isn't there, and
    LinkChanged if its link changed meanwhile."""
    expense = get_expense(trip_id, expense_id)
    if expense is None:
        raise NoSuchExpense
    delete = {
        "Delete": {
            "TableName": _table().name,
            "Key": {"pk": _trip_pk(trip_id), "sk": f"EXPENSE#{expense_id}"},
            "ConditionExpression": "attribute_exists(pk)",
        }
    }
    try:
        _transact_linked([delete], _unlink(trip_id, expense))
    except ClientError as error:
        if error.response["Error"]["Code"] == "TransactionCanceledException":
            raise NoSuchExpense from None
        raise


def get_expense(trip_id: str, expense_id: str) -> Expense | None:
    item = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": f"EXPENSE#{expense_id}"}, ConsistentRead=True)
    return _expense_from(item["Item"]) if "Item" in item else None


def _expense_item(trip_id: str, expense: Expense) -> dict:
    return {
        "pk": _trip_pk(trip_id),
        "sk": f"EXPENSE#{expense.id}",
        "description": expense.description,
        "dateCharged": expense.date_charged,
        "total": expense.total,
        "category": expense.category,
        "bookingRef": expense.booking_ref,
        "privateNote": expense.private_note,
        "lastUpdated": expense.last_updated,
        "shares": [{"traveler": s.traveler_id, "amount": s.amount} for s in expense.shares],
        "stopId": expense.stop_id,
        "planId": expense.plan_id,
    } | ({"payer": expense.payer_id} if expense.payer_id is not None else {})


def expenses(trip_id: str) -> list[Expense]:
    """Every Expense on a Trip, in no particular order."""
    items = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with("EXPENSE#"),
        ConsistentRead=True,
    )
    return [_expense_from(item) for item in items]


def _expense_from(item: dict) -> Expense:
    return Expense(
        id=item["sk"].removeprefix("EXPENSE#"),
        description=item["description"],
        date_charged=item["dateCharged"],
        # DynamoDB hands numbers back as Decimal; amounts are whole cents.
        total=int(item["total"]),
        category=item["category"],
        booking_ref=item["bookingRef"],
        private_note=item["privateNote"],
        last_updated=item["lastUpdated"],
        shares=[Share(s["traveler"], int(s["amount"])) for s in item["shares"]],
        # Expenses saved before links existed have neither field.
        stop_id=item.get("stopId", ""),
        plan_id=item.get("planId", ""),
        payer_id=item.get("payer"),  # Not there on Expenses saved before ADR 0012.
    )


@dataclass(frozen=True)
class Repayment:
    id: str
    traveler_id: str
    """Who sent it."""
    amount: int
    date: str
    method: str
    note: str
    last_updated: str
    recipient_id: str | None = None
    """Who received it. None only for a Repayment saved before ADR 0012: those all went to the
    Conductor, and the money code reads None that way. New ones always have one."""


def add_repayment(trip_id: str, repayment: Repayment) -> None:
    _table().put_item(Item=_repayment_item(trip_id, repayment), ConditionExpression="attribute_not_exists(pk)")


def replace_repayment(trip_id: str, repayment: Repayment) -> None:
    """Save an edited Repayment over the old one. Raises NoSuchRepayment if it
    was deleted meanwhile, rather than bringing it back."""
    try:
        _table().put_item(Item=_repayment_item(trip_id, repayment), ConditionExpression="attribute_exists(pk)")
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchRepayment from None
        raise


def delete_repayment(trip_id: str, repayment_id: str) -> None:
    """Delete a Repayment. Raises NoSuchRepayment if it isn't there."""
    try:
        _table().delete_item(
            Key={"pk": _trip_pk(trip_id), "sk": f"REPAYMENT#{repayment_id}"}, ConditionExpression="attribute_exists(pk)"
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchRepayment from None
        raise


def get_repayment(trip_id: str, repayment_id: str) -> Repayment | None:
    item = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": f"REPAYMENT#{repayment_id}"}, ConsistentRead=True)
    return _repayment_from(item["Item"]) if "Item" in item else None


def repayments(trip_id: str) -> list[Repayment]:
    """Every Repayment on a Trip, in no particular order."""
    items = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with("REPAYMENT#"),
        ConsistentRead=True,
    )
    return [_repayment_from(item) for item in items]


def _repayment_item(trip_id: str, repayment: Repayment) -> dict:
    return {
        "pk": _trip_pk(trip_id),
        "sk": f"REPAYMENT#{repayment.id}",
        "traveler": repayment.traveler_id,
        "amount": repayment.amount,
        "date": repayment.date,
        "method": repayment.method,
        "note": repayment.note,
        "lastUpdated": repayment.last_updated,
    } | ({"recipient": repayment.recipient_id} if repayment.recipient_id is not None else {})


def _repayment_from(item: dict) -> Repayment:
    return Repayment(
        id=item["sk"].removeprefix("REPAYMENT#"),
        traveler_id=item["traveler"],
        amount=int(item["amount"]),  # DynamoDB hands numbers back as Decimal
        date=item["date"],
        method=item["method"],
        note=item["note"],
        last_updated=item["lastUpdated"],
        recipient_id=item.get("recipient"),  # Not there on Repayments saved before ADR 0012.
    )


@dataclass(frozen=True)
class Stop:
    id: str
    name: str
    arrival_date: str
    departure_date: str
    # Only the Group Details fields that are filled in, by their API names ("checkIn": "15:00").
    group_details: dict[str, str] = field(default_factory=dict)


def add_stop(trip_id: str, stop: Stop) -> None:
    _table().put_item(Item=_stop_item(trip_id, stop), ConditionExpression="attribute_not_exists(pk)")


def replace_stop(trip_id: str, stop: Stop) -> Stop:
    """Save an edited Stop's name and dates over the old ones, keeping its Group Details,
    and return the Stop. Raises NoSuchStop if it was deleted meanwhile, rather than bringing it back."""
    try:
        result = _table().update_item(
            Key={"pk": _trip_pk(trip_id), "sk": f"STOP#{stop.id}"},
            # "name" is a DynamoDB reserved word, so it goes by a placeholder.
            UpdateExpression="SET #name = :name, arrivalDate = :arrival, departureDate = :departure",
            ExpressionAttributeNames={"#name": "name"},
            ExpressionAttributeValues={":name": stop.name, ":arrival": stop.arrival_date, ":departure": stop.departure_date},
            ConditionExpression="attribute_exists(pk)",
            ReturnValues="ALL_NEW",
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchStop from None
        raise
    return _stop_from(result["Attributes"])


def delete_stop(trip_id: str, stop_id: str) -> None:
    """Delete a Stop and its Personal Notes. A linked Expense stays, and only loses its link (ADR 0008).
    Raises NoSuchStop if it isn't there, and LinkChanged if its link changed meanwhile."""
    if not _delete_linked(trip_id, f"STOP#{stop_id}", "stopId"):
        raise NoSuchStop


def set_group_details(trip_id: str, stop_id: str, details: dict[str, str]) -> Stop:
    """Replace a Stop's Group Details, leaving its name and dates alone, and return the Stop.
    Raises NoSuchStop if it isn't there."""
    try:
        result = _table().update_item(
            Key={"pk": _trip_pk(trip_id), "sk": f"STOP#{stop_id}"},
            UpdateExpression="SET groupDetails = :details",
            ExpressionAttributeValues={":details": details},
            ConditionExpression="attribute_exists(pk)",
            ReturnValues="ALL_NEW",
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchStop from None
        raise
    return _stop_from(result["Attributes"])


def has_stop(trip_id: str, stop_id: str) -> bool:
    """Whether the Trip has this Stop."""
    item = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": f"STOP#{stop_id}"}, ConsistentRead=True, ProjectionExpression="pk")
    return "Item" in item


def stops(trip_id: str) -> list[Stop]:
    """Every Stop on a Trip, in no particular order."""
    items = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with("STOP#"),
        ConsistentRead=True,
    )
    return [_stop_from(item) for item in items]


def _stop_item(trip_id: str, stop: Stop) -> dict:
    return {
        "pk": _trip_pk(trip_id),
        "sk": f"STOP#{stop.id}",
        "name": stop.name,
        "arrivalDate": stop.arrival_date,
        "departureDate": stop.departure_date,
        "groupDetails": stop.group_details,
    }


def _stop_from(item: dict) -> Stop:
    return Stop(
        id=item["sk"].removeprefix("STOP#"),
        name=item["name"],
        arrival_date=item["arrivalDate"],
        departure_date=item["departureDate"],
        group_details=item.get("groupDetails", {}),
    )


def count_extraction(trip_id: str, day: str, limit: int) -> bool:
    """Count one more extraction for this Trip on this day (YYYY-MM-DD), unless it already
    has `limit`. True if counted, False if the day's limit was already reached."""
    return _count({"pk": _trip_pk(trip_id), "sk": f"EXTRACTIONS#{day}"}, day, limit)


def count_demo_extraction(day: str, limit: int) -> bool:
    """Like count_extraction, but one count for the whole demo stage, across every Trip.
    Kept outside any Trip, so the nightly demo reset doesn't set it back to zero."""
    return _count({"pk": DEMO_PK, "sk": f"EXTRACTIONS#{day}"}, day, limit)


DEMO_PK = "DEMO"
"""Items about the demo stage as a whole, which its nightly reset keeps."""


def _count(key: dict, day: str, limit: int) -> bool:
    """Add one to a day's counter item unless it's already at `limit`.

    The check and the add are one write, so two requests at once can't both take the last one.
    DynamoDB deletes the item by itself (TTL) once the day is long past.
    """
    expires = datetime.fromisoformat(day).replace(tzinfo=UTC) + timedelta(days=2)
    try:
        _table().update_item(
            Key=key,
            UpdateExpression="ADD #count :one SET expiresAt = :expires",
            ConditionExpression="attribute_not_exists(#count) OR #count < :limit",
            ExpressionAttributeNames={"#count": "count"},  # "count" is a DynamoDB reserved word
            ExpressionAttributeValues={":one": 1, ":limit": limit, ":expires": int(expires.timestamp())},
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise
    return True


@dataclass(frozen=True)
class ExpenseDraft:
    """A proposed Expense made from a forwarded Booking Confirmation (ADR 0007). Never the email itself."""

    id: str
    """SES's message ID, so a retried email lands on the same draft."""
    fields: dict[str, dict]
    """Each field the API's way: {"description": {"value": ..., "source": ..., "flag": ...}, ...}."""
    flags: tuple[str, ...]
    """Notes about the draft as a whole, like "Couldn't read this email"."""
    subject: str
    received_at: str
    """When SES received the email (ISO 8601, UTC)."""


DRAFT_DAYS = 30
"""An untouched draft is deleted (by DynamoDB TTL) this long after its email arrived."""


def add_expense_draft(trip_id: str, draft: ExpenseDraft) -> None:
    """Save a draft, unless one with its ID is already there: then nothing changes."""
    received = datetime.fromisoformat(draft.received_at)
    item = {
        "pk": _trip_pk(trip_id),
        "sk": f"DRAFT#{draft.id}",
        "fields": draft.fields,
        "flags": list(draft.flags),
        "subject": draft.subject,
        "receivedAt": draft.received_at,
        "expiresAt": int((received + timedelta(days=DRAFT_DAYS)).timestamp()),
    }
    try:
        _table().put_item(Item=item, ConditionExpression="attribute_not_exists(pk)")
    except ClientError as error:
        if error.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


def has_expense_draft(trip_id: str, draft_id: str) -> bool:
    item = _table().get_item(
        Key={"pk": _trip_pk(trip_id), "sk": f"DRAFT#{draft_id}"}, ConsistentRead=True, ProjectionExpression="pk"
    )
    return "Item" in item


def expense_drafts(trip_id: str) -> list[ExpenseDraft]:
    """Every Expense Draft on a Trip that hasn't expired, in no particular order."""
    items = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with("DRAFT#"),
        ConsistentRead=True,
    )
    return [_expense_draft_from(item) for item in items if not _expired(item)]


class NoSuchDraft(Exception):
    """The Expense Draft isn't there any more: saved, discarded or expired."""


def save_expense_draft(trip_id: str, draft_id: str, expense: Expense) -> None:
    """Turn a draft into this Expense: the Expense is added and the draft deleted in one
    transaction, so both happen or neither does, along with linking its Stop or Plan (if any).
    Raises NoSuchDraft, adding nothing, if the draft was already saved or discarded, or has
    expired, and LinkChanged if the Stop or Plan is gone or linked to another Expense."""
    try:
        _transact_linked(
            [
                {
                    "Put": {
                        "TableName": _table().name,
                        "Item": _expense_item(trip_id, expense),
                        "ConditionExpression": "attribute_not_exists(pk)",
                    }
                },
                {"Delete": {"TableName": _table().name, "Key": _draft_key(trip_id, draft_id), **_live_draft()}},
            ],
            _link(trip_id, expense),
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "TransactionCanceledException":
            raise NoSuchDraft from None
        raise


def discard_expense_draft(trip_id: str, draft_id: str) -> None:
    """Delete a draft. Raises NoSuchDraft if it was already saved or discarded, or has expired."""
    try:
        _table().delete_item(Key=_draft_key(trip_id, draft_id), **_live_draft())
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchDraft from None
        raise


def _live_draft() -> dict:
    """The condition that a draft is there and not past its 30 days."""
    return {"ConditionExpression": "attribute_exists(pk) AND expiresAt > :now", "ExpressionAttributeValues": {":now": _epoch_now()}}


def _draft_key(trip_id: str, draft_id: str) -> dict:
    return {"pk": _trip_pk(trip_id), "sk": f"DRAFT#{draft_id}"}


def _expired(item: dict) -> bool:
    """Whether a draft is past its 30 days. DynamoDB's TTL deletes it only some time after
    that (usually within a few days), so until then the draft is still there and must be skipped."""
    return int(item["expiresAt"]) <= _epoch_now()


def _epoch_now() -> int:
    return int(datetime.now(UTC).timestamp())


def _expense_draft_from(item: dict) -> ExpenseDraft:
    def whole(value):
        # DynamoDB hands numbers back as Decimal; totals and party sizes are whole numbers.
        return int(value) if isinstance(value, Decimal) else value

    return ExpenseDraft(
        id=item["sk"].removeprefix("DRAFT#"),
        fields={key: field | {"value": whole(field["value"])} for key, field in item["fields"].items()},
        flags=tuple(item["flags"]),
        subject=item["subject"],
        received_at=item["receivedAt"],
    )


def forwarding_address(trip_id: str) -> str | None:
    """The Trip's current Forwarding Address, or None while forwarding is off."""
    item = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": "FORWARDING"}, ConsistentRead=True)
    return item["Item"]["address"] if "Item" in item else None


class AddressChanged(Exception):
    """The Trip's Forwarding Address wasn't the one expected: it changed meanwhile."""


def replace_forwarding_address(trip_id: str, old: str | None, new: str | None) -> None:
    """Retire the Trip's Forwarding Address `old` (None: it had none) and make `new` its
    address (None: forwarding off), all in one write. The old address leads nowhere from
    that moment. Raises AddressChanged if `old` isn't the Trip's current address any more
    (or `new` is somehow already taken), so two changes at once can't leave a stray address."""
    table = _table().name
    forwarding_key = {"pk": _trip_pk(trip_id), "sk": "FORWARDING"}
    current = (
        {"ConditionExpression": "address = :old", "ExpressionAttributeValues": {":old": old}}
        if old
        else {"ConditionExpression": "attribute_not_exists(pk)"}
    )
    items: list[dict] = []
    if new:
        items.append({"Put": {"TableName": table, "Item": forwarding_key | {"address": new}, **current}})
        items.append(
            {
                "Put": {
                    "TableName": table,
                    "Item": {"pk": _address_pk(new), "sk": "ADDRESS", "tripId": trip_id},
                    "ConditionExpression": "attribute_not_exists(pk)",
                }
            }
        )
    elif old:
        items.append({"Delete": {"TableName": table, "Key": forwarding_key, **current}})
    if old:
        items.append({"Delete": {"TableName": table, "Key": {"pk": _address_pk(old), "sk": "ADDRESS"}}})
    if not items:
        return  # turning off forwarding that's already off
    try:
        _client().transact_write_items(TransactItems=items)
    except ClientError as error:
        if error.response["Error"]["Code"] == "TransactionCanceledException":
            raise AddressChanged from None
        raise


def trip_for_address(address: str) -> str | None:
    """The ID of the Trip whose current Forwarding Address this is, or None."""
    item = _table().get_item(Key={"pk": _address_pk(address), "sk": "ADDRESS"}, ConsistentRead=True)
    return item["Item"]["tripId"] if "Item" in item else None


def get_trip(trip_id: str) -> Trip | None:
    """A Trip with its Travelers, or None if there's no such Trip."""
    items = _query_all(KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)), ConsistentRead=True)
    trip_item = next((item for item in items if item["sk"] == "TRIP"), None)
    if trip_item is None:
        return None
    travelers = [
        Traveler(
            id=item["sk"].removeprefix("TRAVELER#"),
            name=item["name"],
            email=item.get("email"),
            is_conductor=item["isConductor"],
            # Travelers saved before these fields existed are active and unlinked.
            cognito_sub=item.get("cognitoSub"),
            active=item.get("active", True),
            first_seen_at=item.get("firstSeenAt"),
        )
        for item in items
        if item["sk"].startswith("TRAVELER#")
    ]
    return _trip_from(trip_id, trip_item, travelers)


def trips_for(email: str) -> list[Trip]:
    """The Trips a Traveler with this email is on, newest first, without their Travelers."""
    keys = _query_all(
        IndexName=BY_EMAIL,
        KeyConditionExpression=Key("gsi1pk").eq(_email_pk(email)),
        ScanIndexForward=False,  # gsi1sk starts with the creation time: newest first
    )
    trip_ids = [key["pk"].removeprefix("TRIP#") for key in keys]
    found = {item["pk"].removeprefix("TRIP#"): item for item in _get_trip_items(trip_ids)}
    return [_trip_from(trip_id, found[trip_id], travelers=[]) for trip_id in trip_ids if trip_id in found]


def _get_trip_items(trip_ids: list[str]) -> list[dict]:
    """The Trip items for these IDs, in any order. BatchGetItem takes 100 keys at a time,
    and may hand some back unprocessed when busy: those are asked for again."""
    items: list[dict] = []
    table = _table().name
    for start in range(0, len(trip_ids), 100):
        request = {table: {"Keys": [{"pk": _trip_pk(i), "sk": "TRIP"} for i in trip_ids[start : start + 100]]}}
        while request:
            page = _resource().batch_get_item(RequestItems=request)
            items += page["Responses"].get(table, [])
            request = page.get("UnprocessedKeys") or {}
    return items


def _trip_from(trip_id: str, item: dict, travelers: list[Traveler]) -> Trip:
    return Trip(
        id=trip_id,
        name=item["name"],
        start_date=item["startDate"],
        end_date=item["endDate"],
        currency=item["currency"],
        how_to_pay=item["howToPay"],
        created_at=item["createdAt"],
        travelers=travelers,
    )


def _traveler_item(trip_id: str, trip_created_at: str, traveler: Traveler) -> dict:
    item = {
        "pk": _trip_pk(trip_id),
        "sk": f"TRAVELER#{traveler.id}",
        "name": traveler.name,
        "isConductor": traveler.is_conductor,
        "active": traveler.active,
        **({"cognitoSub": traveler.cognito_sub} if traveler.cognito_sub else {}),
        **({"firstSeenAt": traveler.first_seen_at} if traveler.first_seen_at else {}),
    }
    if traveler.email:
        # Only a Traveler with an email is in the ByEmail index: one without
        # can't be how anyone reaches this Trip.
        item |= {"email": traveler.email, "gsi1pk": _email_pk(traveler.email), "gsi1sk": f"{trip_created_at}#{trip_id}"}
    return item


def _email_guards(trip_id: str, email: str | None) -> list[dict]:
    """The guard that keeps this email to one Traveler per Trip, if there's an email to guard."""
    return [_email_guard(trip_id, email)] if email else []


def _email_guard(trip_id: str, email: str) -> dict:
    return {"pk": _trip_pk(trip_id), "sk": f"EMAIL#{email.lower()}"}


@dataclass(frozen=True)
class Plan:
    """Its date, never its Stop: the Stop is worked out from the date (ADR 0008).
    Time, place and note are "" when not filled in."""

    id: str
    title: str
    date: str
    time: str
    place: str
    note: str
    travel: bool


def add_plan(trip_id: str, plan: Plan) -> None:
    _table().put_item(Item=_plan_item(trip_id, plan), ConditionExpression="attribute_not_exists(pk)")


def replace_plan(trip_id: str, plan: Plan) -> None:
    """Save an edited Plan's fields over the old ones, keeping its link to an Expense.
    Raises NoSuchPlan if it isn't there, rather than bringing it back."""
    fields = {k: v for k, v in _plan_item(trip_id, plan).items() if k not in ("pk", "sk")}
    try:
        _table().update_item(
            Key={"pk": _trip_pk(trip_id), "sk": f"PLAN#{plan.id}"},
            # Every field goes by a placeholder: "date" and "time" are DynamoDB reserved words.
            UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in fields),
            ExpressionAttributeNames={f"#{k}": k for k in fields},
            ExpressionAttributeValues={f":{k}": v for k, v in fields.items()},
            ConditionExpression="attribute_exists(pk)",
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchPlan from None
        raise


def delete_plan(trip_id: str, plan_id: str) -> None:
    """Delete a Plan and its Personal Notes. A linked Expense stays, and only loses its link (ADR 0008).
    Raises NoSuchPlan if it isn't there, and LinkChanged if its link changed meanwhile."""
    if not _delete_linked(trip_id, f"PLAN#{plan_id}", "planId"):
        raise NoSuchPlan


def _delete_linked(trip_id: str, sk: str, link_field: str) -> bool:
    """Delete a Stop or Plan item and, in the same transaction, the link to it from its Expense,
    if it has one; then its Personal Notes. False if the item isn't there.

    Parent first, like delete_group_item (ADR 0010): from then on no note can be added on it
    (add_note checks it's there in the same write), so the notes read after it are all there will
    ever be. There can be more than a transaction holds, so they go in batches. If this stops
    between the two, the leftover notes are on something nobody can open, and harmless."""
    key = {"pk": _trip_pk(trip_id), "sk": sk}
    item = _table().get_item(Key=key, ConsistentRead=True).get("Item")
    if item is None:
        return False
    # The Stop or Plan must still be linked to the same Expense (or none) when it's deleted.
    expense_id = item.get("expenseId")
    delete = {
        "Delete": {
            "TableName": _table().name,
            "Key": key,
            "ConditionExpression": "expenseId = :expense" if expense_id else "attribute_exists(pk) AND attribute_not_exists(expenseId)",
            **({"ExpressionAttributeValues": {":expense": expense_id}} if expense_id else {}),
        }
    }
    unlink = []
    if expense_id:
        unlink = [
            {
                "Update": {
                    "TableName": _table().name,
                    "Key": {"pk": _trip_pk(trip_id), "sk": f"EXPENSE#{expense_id}"},
                    "UpdateExpression": f"SET {link_field} = :none",
                    "ConditionExpression": f"{link_field} = :linked",
                    "ExpressionAttributeValues": {":none": "", ":linked": sk.split("#", 1)[1]},
                }
            }
        ]
    try:
        _client().transact_write_items(TransactItems=[delete, *unlink])
    except ClientError as error:
        if error.response["Error"]["Code"] == "TransactionCanceledException":
            raise LinkChanged from None
        raise
    notes = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with(f"NOTE#{sk}#"),
        ConsistentRead=True,
        ProjectionExpression="pk, sk",
    )
    with _table().batch_writer() as batch:
        for n in notes:
            batch.delete_item(Key={"pk": n["pk"], "sk": n["sk"]})
    return True


def has_plan(trip_id: str, plan_id: str) -> bool:
    """Whether the Trip has this Plan."""
    item = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": f"PLAN#{plan_id}"}, ConsistentRead=True, ProjectionExpression="pk")
    return "Item" in item


def plans(trip_id: str) -> list[Plan]:
    """Every Plan on a Trip, in no particular order."""
    items = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with("PLAN#"),
        ConsistentRead=True,
    )
    return [_plan_from(item) for item in items]


def _plan_item(trip_id: str, plan: Plan) -> dict:
    return {
        "pk": _trip_pk(trip_id),
        "sk": f"PLAN#{plan.id}",
        "title": plan.title,
        "date": plan.date,
        "time": plan.time,
        "place": plan.place,
        "note": plan.note,
        "travel": plan.travel,
    }


def _plan_from(item: dict) -> Plan:
    return Plan(
        id=item["sk"].removeprefix("PLAN#"),
        title=item["title"],
        date=item["date"],
        time=item["time"],
        place=item["place"],
        note=item["note"],
        travel=item["travel"],
    )


@dataclass(frozen=True)
class PersonalNote:
    id: str
    author_id: str
    text: str
    shared: bool
    written_at: str | None
    """When it was written (ISO 8601, UTC), which orders the Notes timeline. None for a note
    from before ADR 0010, stored under its author's ID: that ID is its note ID, and it sorts first."""


TRIP_NOTES = "TRIP"
"""What a note is on, for notes on the Trip itself. Each note is keyed by what it's on and its ID,
so a Traveler can have any number on each target (ADR 0010)."""


def stop_notes(stop_id: str) -> str:
    """What a note is on, for notes on a Stop: the Stop's own sort key."""
    return f"STOP#{stop_id}"


def plan_notes(plan_id: str) -> str:
    """What a note is on, for notes on a Plan: the Plan's own sort key."""
    return f"PLAN#{plan_id}"


def add_note(trip_id: str, on: str, note: PersonalNote) -> None:
    """Add a Traveler's Personal Note. Raises AuthorInactive unless the author is still on the
    Trip and active when it's written, and NoSuchTarget if it's on a Stop or Plan that isn't there
    (checked in the same write, so no note arrives after the Stop or Plan is deleted)."""
    _transact_as_author(trip_id, note.author_id, {"Put": {"TableName": _table().name, "Item": _note_item(trip_id, on, note)}}, *_target_exists(trip_id, on))


def _target_exists(trip_id: str, on: str) -> list[dict]:
    """A check that the Stop or Plan a note is on is still there. Nothing to check for the Trip itself."""
    if on == TRIP_NOTES:
        return []
    return [{"ConditionCheck": {"TableName": _table().name, "Key": {"pk": _trip_pk(trip_id), "sk": on}, "ConditionExpression": "attribute_exists(pk)"}}]


def _note_item(trip_id: str, on: str, note: PersonalNote) -> dict:
    item = {"pk": _trip_pk(trip_id), "sk": _note_sk(on, note.id), "authorId": note.author_id, "text": note.text, "shared": note.shared}
    return item if note.written_at is None else item | {"writtenAt": note.written_at}


def _note_from(on: str, item: dict) -> PersonalNote:
    return PersonalNote(
        id=item["sk"].removeprefix(f"NOTE#{on}#"),
        author_id=item["authorId"],
        text=item["text"],
        shared=item["shared"],
        written_at=item.get("writtenAt"),
    )


def replace_note(trip_id: str, on: str, note: PersonalNote) -> None:
    """Save an edited Personal Note under its own key, keeping when it was written, so it keeps its
    place. Only while its author is still on the Trip and active (AuthorInactive otherwise), and only
    if it's still there (NoSuchNote otherwise), so a note just deleted, or swept up with its Stop or
    Plan, stays deleted."""
    put = {"TableName": _table().name, "Item": _note_item(trip_id, on, note), "ConditionExpression": "attribute_exists(pk)"}
    try:
        _transact_as_author(trip_id, note.author_id, {"Put": put})
    except ClientError as error:
        reasons = error.response.get("CancellationReasons", [])
        if reasons and reasons[0].get("Code") == "ConditionalCheckFailed":
            raise NoSuchNote from None
        raise


def delete_note(trip_id: str, on: str, note: PersonalNote, *, by_author: bool) -> None:
    """Delete a Personal Note, checked in the same write:
    by its author, only while they're still on the Trip and active (AuthorInactive otherwise);
    by anyone else, only if it's there and still Shared (NoSuchNote otherwise), so a note its
    author has just made Private is never deleted by someone else."""
    key = {"pk": _trip_pk(trip_id), "sk": _note_sk(on, note.id)}
    if by_author:
        _transact_as_author(trip_id, note.author_id, {"Delete": {"TableName": _table().name, "Key": key}})
        return
    try:
        _table().delete_item(
            Key=key,
            ConditionExpression="#shared = :true",
            ExpressionAttributeNames={"#shared": "shared"},
            ExpressionAttributeValues={":true": True},
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchNote from None
        raise


def _transact_as_author(trip_id: str, author_id: str, write: dict, *target: dict) -> None:
    """One write of an author's own item, all or nothing with a check that the author is still
    on the Trip and active, so a Traveler deactivated or deleted mid-request changes nothing,
    and with any write to the Stop or Plan it's on, which raises NoSuchTarget if that is gone."""
    check = {
        "ConditionCheck": {
            "TableName": _table().name,
            "Key": {"pk": _trip_pk(trip_id), "sk": f"TRAVELER#{author_id}"},
            # Travelers saved before "active" existed are active.
            "ConditionExpression": "attribute_exists(pk) AND (attribute_not_exists(active) OR active = :true)",
            "ExpressionAttributeValues": {":true": True},
        }
    }
    try:
        _client().transact_write_items(TransactItems=[write, check, *target])
    except ClientError as error:
        failed = [reason.get("Code") == "ConditionalCheckFailed" for reason in error.response.get("CancellationReasons", [])]
        if len(failed) > 1 and failed[1]:
            raise AuthorInactive from None
        if len(failed) > 2 and failed[2]:
            raise NoSuchTarget from None
        raise


def get_note(trip_id: str, on: str, note_id: str) -> PersonalNote | None:
    """One Personal Note on one target, by its ID, or None."""
    item = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": _note_sk(on, note_id)}, ConsistentRead=True)
    if "Item" not in item:
        return None
    return _note_from(on, item["Item"])


def notes(trip_id: str, on: str) -> list[PersonalNote]:
    """Every Personal Note on one target, Private ones included: access.py decides who sees which."""
    items = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with(f"NOTE#{on}#"),
        ConsistentRead=True,
    )
    return [_note_from(on, item) for item in items]


class NoSuchChecklistItem(Exception):
    """The Checklist item isn't there, or is no longer Shared for someone else to delete."""


@dataclass(frozen=True)
class ChecklistItem:
    id: str
    author_id: str
    text: str
    shared: bool
    ticked: bool
    added_at: str
    """When it was added (ISO 8601, UTC), so each list keeps the order it was written in."""


def add_checklist_item(trip_id: str, item: ChecklistItem) -> None:
    """Add one of a Traveler's own Checklist items, only while they're still on the Trip and
    active (AuthorInactive otherwise), so a Traveler deactivated or deleted mid-request adds nothing."""
    _transact_as_author(trip_id, item.author_id, {"Put": {"TableName": _table().name, "Item": _checklist_item(trip_id, item)}})


def replace_checklist_item(trip_id: str, item: ChecklistItem) -> None:
    """Save all of one of a Traveler's own Checklist items again, only while they're still on
    the Trip and active (AuthorInactive otherwise), and only if it's still there
    (NoSuchChecklistItem otherwise), so an item the Conductor has just deleted stays deleted."""
    put = {"TableName": _table().name, "Item": _checklist_item(trip_id, item), "ConditionExpression": "attribute_exists(pk)"}
    try:
        _transact_as_author(trip_id, item.author_id, {"Put": put})
    except ClientError as error:
        reasons = error.response.get("CancellationReasons", [])
        if reasons and reasons[0].get("Code") == "ConditionalCheckFailed":
            raise NoSuchChecklistItem from None
        raise


def delete_checklist_item(trip_id: str, item: ChecklistItem, *, by_author: bool) -> None:
    """Delete one Checklist item, checked in the same write like a Personal Note: by its author,
    only while they're still on the Trip and active (AuthorInactive otherwise); by anyone else,
    only if it's still Shared (NoSuchChecklistItem otherwise), so an item its author has just
    made Private is never deleted by someone else."""
    key = {"pk": _trip_pk(trip_id), "sk": f"CHECK#{item.id}"}
    if by_author:
        _transact_as_author(trip_id, item.author_id, {"Delete": {"TableName": _table().name, "Key": key}})
        return
    try:
        _table().delete_item(
            Key=key,
            ConditionExpression="#shared = :true",
            ExpressionAttributeNames={"#shared": "shared"},
            ExpressionAttributeValues={":true": True},
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchChecklistItem from None
        raise


def get_checklist_item(trip_id: str, item_id: str) -> ChecklistItem | None:
    """One Checklist item, or None."""
    found = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": f"CHECK#{item_id}"}, ConsistentRead=True)
    return _checklist_item_from(found["Item"]) if "Item" in found else None


def checklist_items(trip_id: str) -> list[ChecklistItem]:
    """Every Checklist item on a Trip, Private ones included, in the order they were added:
    access.py decides who sees which."""
    items = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with("CHECK#"),
        ConsistentRead=True,
    )
    return sorted((_checklist_item_from(item) for item in items), key=lambda i: (i.added_at, i.id))


def _checklist_item(trip_id: str, item: ChecklistItem) -> dict:
    return {
        "pk": _trip_pk(trip_id),
        "sk": f"CHECK#{item.id}",
        "authorId": item.author_id,
        "text": item.text,
        "shared": item.shared,
        "ticked": item.ticked,
        "addedAt": item.added_at,
    }


def _checklist_item_from(item: dict) -> ChecklistItem:
    return ChecklistItem(
        id=item["sk"].removeprefix("CHECK#"),
        author_id=item["authorId"],
        text=item["text"],
        shared=item["shared"],
        ticked=item["ticked"],
        added_at=item["addedAt"],
    )


@dataclass(frozen=True)
class GroupItem:
    id: str
    text: str
    added_at: str
    """When it was added (ISO 8601, UTC), so the list keeps the order it was written in."""


class NoSuchGroupItem(Exception):
    """The Group Item isn't there (any more)."""


def add_group_item(trip_id: str, item: GroupItem) -> None:
    """Add a Group Item to the Trip: from now on it's on every Traveler's Checklist."""
    _table().put_item(Item=_group_item(trip_id, item))


def replace_group_item(trip_id: str, item: GroupItem) -> None:
    """Save a Group Item's new text, only if it's still there (NoSuchGroupItem otherwise).
    Everyone's ticks on it stay."""
    try:
        _table().put_item(Item=_group_item(trip_id, item), ConditionExpression="attribute_exists(pk)")
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchGroupItem from None
        raise


def delete_group_item(trip_id: str, item_id: str) -> None:
    """Delete a Group Item (NoSuchGroupItem if it isn't there), then everyone's ticks on it.

    The item goes first: from then on no tick on it can be saved (tick_group_item checks it's
    there in the same write), so the ticks read after it are all there will ever be. If this
    stops between the two, the leftover ticks are on an item nobody can see, and harmless."""
    try:
        _table().delete_item(Key={"pk": _trip_pk(trip_id), "sk": f"GROUP#{item_id}"}, ConditionExpression="attribute_exists(pk)")
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NoSuchGroupItem from None
        raise
    ticks = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with(f"TICK#{item_id}#"),
        ConsistentRead=True,
        ProjectionExpression="pk, sk",
    )
    with _table().batch_writer() as batch:
        for t in ticks:
            batch.delete_item(Key={"pk": t["pk"], "sk": t["sk"]})


def get_group_item(trip_id: str, item_id: str) -> GroupItem | None:
    """One Group Item, or None."""
    found = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": f"GROUP#{item_id}"}, ConsistentRead=True)
    return _group_item_from(found["Item"]) if "Item" in found else None


def _group_item(trip_id: str, item: GroupItem) -> dict:
    return {"pk": _trip_pk(trip_id), "sk": f"GROUP#{item.id}", "text": item.text, "addedAt": item.added_at}


def _group_item_from(item: dict) -> GroupItem:
    return GroupItem(id=item["sk"].removeprefix("GROUP#"), text=item["text"], added_at=item["addedAt"])


def group_items(trip_id: str) -> list[GroupItem]:
    """Every Group Item on a Trip, in the order they were added."""
    items = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with("GROUP#"),
        ConsistentRead=True,
    )
    return sorted((_group_item_from(i) for i in items), key=lambda i: (i.added_at, i.id))


def tick_group_item(trip_id: str, item_id: str, traveler_id: str, *, ticked: bool) -> None:
    """Tick or untick a Traveler's own copy of a Group Item, only while they're still on the Trip
    and active (AuthorInactive otherwise) and the Group Item is still there (NoSuchTarget
    otherwise), so no tick is left behind on a Group Item being deleted."""
    key = {"pk": _trip_pk(trip_id), "sk": _tick_sk(item_id, traveler_id)}
    write = {"Put": {"TableName": _table().name, "Item": key | {"travelerId": traveler_id}}} if ticked else {"Delete": {"TableName": _table().name, "Key": key}}
    exists = {
        "ConditionCheck": {
            "TableName": _table().name,
            "Key": {"pk": _trip_pk(trip_id), "sk": f"GROUP#{item_id}"},
            "ConditionExpression": "attribute_exists(pk)",
        }
    }
    _transact_as_author(trip_id, traveler_id, write, exists)


def group_item_ticks(trip_id: str) -> set[tuple[str, str]]:
    """Who has ticked which Group Item, as (Group Item ID, Traveler ID): access decides who sees which."""
    items = _query_all(
        KeyConditionExpression=Key("pk").eq(_trip_pk(trip_id)) & Key("sk").begins_with("TICK#"),
        ConsistentRead=True,
        ProjectionExpression="sk",
    )
    return {tuple(i["sk"].removeprefix("TICK#").split("#", 1)) for i in items}  # type: ignore[misc]


def _tick_sk(item_id: str, traveler_id: str) -> str:
    return f"TICK#{item_id}#{traveler_id}"


def _note_sk(on: str, note_id: str) -> str:
    return f"NOTE#{on}#{note_id}"


def _trip_pk(trip_id: str) -> str:
    return f"TRIP#{trip_id}"


def _address_pk(address: str) -> str:
    return f"ADDRESS#{address.lower()}"


def _email_pk(email: str) -> str:
    return f"EMAIL#{email.lower()}"


def delete_everything() -> None:
    """Empty the table of every Trip and everything in it. Only the demo's reset calls this.
    Items about the demo itself (DEMO_PK), such as its daily cap on model calls, are kept.

    A scan reads the whole table (fine at a demo's size); only the keys are
    fetched, then deleted 25 at a time by the batch writer, which also
    retries any DynamoDB hands back unprocessed.
    """
    table = _table()
    kwargs = {"ProjectionExpression": "pk, sk"}
    with table.batch_writer() as batch:
        while True:
            page = table.scan(**kwargs)
            for key in page["Items"]:
                if key["pk"] != DEMO_PK:
                    batch.delete_item(Key=key)
            if "LastEvaluatedKey" not in page:
                return
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _query_all(**kwargs) -> list[dict]:
    """Every item a query matches, following DynamoDB's pages (1 MB each)."""
    items: list[dict] = []
    while True:
        page = _table().query(**kwargs)
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _table():
    return _resource().Table(os.environ["TABLE_NAME"])


@cache
def _resource():
    # Reused across warm invocations. Tests point it at DynamoDB Local
    # with the standard AWS_ENDPOINT_URL_DYNAMODB variable.
    return boto3.resource("dynamodb")


def _client():
    # The resource's own client: it accepts plain Python values, like the Table does.
    return _resource().meta.client
