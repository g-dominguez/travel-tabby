"""Reading and writing Travel Tabby's data in its one DynamoDB table.

Everything about a Trip lives in one partition, so one query fetches a Trip
with everything in it:

    pk               sk                  what
    TRIP#<trip id>   TRIP                the Trip: name, dates, currency, how to pay
    TRIP#<trip id>   TRAVELER#<id>       a Traveler on it: name, email, Conductor or not

Each Traveler item is also copied into the ByEmail index (gsi1pk is the
Traveler's email, gsi1sk the Trip's creation time), which answers
"which Trips is this signed-in person on, newest first?"

This module knows nothing about who is allowed to do what: that's access.py.
"""

import os
from dataclasses import dataclass
from functools import cache

import boto3
from boto3.dynamodb.conditions import Key

BY_EMAIL = "ByEmail"


@dataclass(frozen=True)
class Traveler:
    id: str
    name: str
    email: str
    is_conductor: bool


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
    ] + [_traveler_item(trip.id, trip.created_at, traveler) for traveler in trip.travelers]
    _client().transact_write_items(
        TransactItems=[
            # attribute_not_exists: never overwrite an existing item by accident.
            {"Put": {"TableName": _table().name, "Item": item, "ConditionExpression": "attribute_not_exists(pk)"}}
            for item in items
        ]
    )


def add_traveler(trip_id: str, traveler: Traveler) -> None:
    """Put one more Traveler on an existing Trip."""
    trip = _table().get_item(Key={"pk": _trip_pk(trip_id), "sk": "TRIP"}, ConsistentRead=True)["Item"]
    _table().put_item(
        Item=_traveler_item(trip_id, trip["createdAt"], traveler),
        ConditionExpression="attribute_not_exists(pk)",
    )


def update_trip(trip_id: str, *, name: str, start_date: str, end_date: str, how_to_pay: str) -> None:
    """Change a Trip's details. Its Trip Currency is never changed."""
    _table().update_item(
        Key={"pk": _trip_pk(trip_id), "sk": "TRIP"},
        UpdateExpression="SET #name = :name, startDate = :start, endDate = :end, howToPay = :how",
        ExpressionAttributeNames={"#name": "name"},  # "name" is a DynamoDB reserved word
        ExpressionAttributeValues={":name": name, ":start": start_date, ":end": end_date, ":how": how_to_pay},
        ConditionExpression="attribute_exists(pk)",
    )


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
            email=item["email"],
            is_conductor=item["isConductor"],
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
    return {
        "pk": _trip_pk(trip_id),
        "sk": f"TRAVELER#{traveler.id}",
        "name": traveler.name,
        "email": traveler.email,
        "isConductor": traveler.is_conductor,
        "gsi1pk": _email_pk(traveler.email),
        "gsi1sk": f"{trip_created_at}#{trip_id}",
    }


def _trip_pk(trip_id: str) -> str:
    return f"TRIP#{trip_id}"


def _email_pk(email: str) -> str:
    return f"EMAIL#{email.lower()}"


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
