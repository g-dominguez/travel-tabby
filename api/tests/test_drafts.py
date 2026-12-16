"""Reviewing Expense Drafts (issue #77, ADR 0007).

A forwarded Booking Confirmation becomes an Expense Draft (test_inbound_email.py).
Here the Conductor lists the Trip's drafts, saves one as an Expense or discards it.
Only the Conductor ever sees drafts. Saving makes exactly one Expense, however often
it's pressed. A draft whose booking reference matches an Expense or another draft on
the Trip carries a warning, which never blocks anything.

Drafts are put in place through the store, as the email handler leaves them.
"""

from datetime import UTC, datetime, timedelta

import pytest
from conftest import Api, FakeAccounts

from travel_tabby_api import store

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
THEO = {"sub": "sub-1", "email": "theo@example.com", "email_verified": "true"}
OUTSIDER = {"sub": "sub-9", "email": "eve@example.com", "email_verified": "true"}

EUROPE = {
    "name": "Europe 2027",
    "startDate": "2027-06-01",
    "endDate": "2027-06-15",
    "currency": "USD",
    "howToPay": "Venmo @owner",
    "conductorName": "Olivia",
}


@pytest.fixture(autouse=True)
def conductors(monkeypatch):
    monkeypatch.setenv("CONDUCTOR_EMAILS", "owner@example.com")


@pytest.fixture
def trip_id(api: Api, accounts: FakeAccounts) -> str:
    """A Trip with Olivia (the Conductor), Max and Theo."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    for name in ["Theo", "Max"]:
        api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": name, "email": f"{name.lower()}@example.com"})
    return trip_id


def ids(api: Api, trip_id: str) -> dict[str, str]:
    """Each Traveler's ID by name."""
    return {t["name"]: t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]}


def found(value, source=None, flag=None) -> dict:
    return {"value": value, "source": source, "flag": flag}


def fields(**overrides) -> dict:
    """A draft's fields, as extraction left them: a hotel, unless overridden."""
    return {
        "description": found("Harbor View Inn", "Harbor View Inn, 12 Example Quay"),
        "dateCharged": found("2027-02-14", "Date: Sun, Feb 14, 2027 at 9:12 AM"),
        "total": found(123450, "Total charged: $1,234.50"),
        "currency": found("USD", "Total charged: $1,234.50"),
        "category": found("Lodging", "Your stay is confirmed!"),
        "bookingRef": found("HV-48213", "Booking reference: HV-48213"),
        "partySize": found(4, "Guests: 4"),
    } | overrides


def add_draft(trip_id: str, draft_id: str = "msg-1", *, age=timedelta(minutes=5), flags=(), subject="Fwd: Your stay is confirmed", **overrides) -> str:
    """Leave a draft on the Trip as the email handler would, received `age` ago."""
    received = (datetime.now(UTC) - age).isoformat()
    store.add_expense_draft(
        trip_id, store.ExpenseDraft(id=draft_id, fields=fields(**overrides), flags=tuple(flags), subject=subject, received_at=received)
    )
    return draft_id


def drafts(api: Api, trip_id: str, claims=OWNER):
    return api("GET", f"/api/trips/{trip_id}/drafts", claims=claims)


def test_the_conductor_lists_the_trips_drafts(api: Api, trip_id: str):
    add_draft(trip_id, "msg-1", age=timedelta(hours=2))

    response = drafts(api, trip_id)

    assert response.status == 200
    [draft] = response.body["drafts"]
    assert draft["id"] == "msg-1"
    assert draft["subject"] == "Fwd: Your stay is confirmed"
    assert draft["fields"] == fields()
    assert draft["flags"] == []
    assert draft["duplicateOf"] is None


@pytest.mark.parametrize(("claims", "status"), [(THEO, 403), (OUTSIDER, 404)])
def test_nobody_but_the_conductor_can_list_drafts(api: Api, trip_id: str, claims: dict, status: int):
    add_draft(trip_id)

    response = drafts(api, trip_id, claims)

    assert response.status == status
    assert "drafts" not in response.body


def test_previewing_as_a_traveler_shows_no_drafts(api: Api, trip_id: str):
    add_draft(trip_id)

    response = api("GET", f"/api/trips/{trip_id}/drafts", claims=OWNER, headers={"x-preview-as": ids(api, trip_id)["Theo"]})

    assert response.status == 403


def test_a_draft_past_30_days_is_gone_even_before_dynamodb_deletes_it(api: Api, trip_id: str):
    # DynamoDB's TTL deletes expired items only within a few days, so the API mustn't rely on it.
    add_draft(trip_id, "old", age=timedelta(days=30, minutes=1))
    add_draft(trip_id, "recent", age=timedelta(days=29))

    assert [d["id"] for d in drafts(api, trip_id).body["drafts"]] == ["recent"]


HOTEL = {
    "description": "Harbor View Inn",
    "dateCharged": "2027-02-14",
    "total": 1234_50,
    "category": "Lodging",
    "bookingRef": "HV-48213",
    "privateNote": "",
}


def save(api: Api, trip_id: str, draft_id: str, claims=OWNER, **changes):
    body = HOTEL | changes
    if "evenAmong" not in body and "shares" not in body:
        body["evenAmong"] = list(ids(api, trip_id).values())
    return api("POST", f"/api/trips/{trip_id}/drafts/{draft_id}/save", claims=claims, body=body)


def expenses(api: Api, trip_id: str) -> list[dict]:
    return api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"]


def test_saving_a_draft_makes_it_an_expense_and_removes_the_draft(api: Api, trip_id: str):
    add_draft(trip_id, "msg-1")
    who = ids(api, trip_id)

    response = save(api, trip_id, "msg-1", evenAmong=[who["Olivia"], who["Theo"]])

    assert response.status == 201
    assert response.body["description"] == "Harbor View Inn"
    assert [(s["name"], s["amount"]) for s in response.body["shares"]] == [("Olivia", 617_25), ("Theo", 617_25)]
    assert expenses(api, trip_id) == [response.body]
    assert drafts(api, trip_id).body["drafts"] == []


def test_a_draft_can_be_saved_linked_to_a_stop_but_not_to_one_already_linked(api: Api, trip_id: str):
    stop = {"name": "Harbor", "arrivalDate": "2027-06-01", "departureDate": "2027-06-05"}
    harbor = api("POST", f"/api/trips/{trip_id}/stops", claims=OWNER, body=stop).body["id"]
    add_draft(trip_id, "msg-1")
    add_draft(trip_id, "msg-2", bookingRef=found("HV-99999"))

    linked = save(api, trip_id, "msg-1", stopId=harbor)
    refused = save(api, trip_id, "msg-2", stopId=harbor)

    assert linked.status == 201, linked.body
    assert linked.body["stopId"] == harbor
    assert refused.status == 400
    assert refused.body == {"error": "Harbor already has an Expense: Harbor View Inn"}
    assert [d["id"] for d in drafts(api, trip_id).body["drafts"]] == ["msg-2"]
    # The Stop's guard was set as the draft was saved: deleting the Expense frees it.
    assert api("DELETE", f"/api/trips/{trip_id}/expenses/{linked.body['id']}", claims=OWNER).status == 200
    assert save(api, trip_id, "msg-2", stopId=harbor).status == 201


def test_saving_a_draft_twice_makes_only_one_expense(api: Api, trip_id: str):
    add_draft(trip_id, "msg-1")
    first = save(api, trip_id, "msg-1")

    again = save(api, trip_id, "msg-1")

    assert again.status == 404
    assert expenses(api, trip_id) == [first.body]


@pytest.mark.parametrize("draft_id", ["expired", "never-was"])
def test_saving_an_expired_or_unknown_draft_is_not_found_and_adds_nothing(api: Api, trip_id: str, draft_id: str):
    add_draft(trip_id, "expired", age=timedelta(days=31))

    assert save(api, trip_id, draft_id).status == 404
    assert expenses(api, trip_id) == []


def test_a_draft_saved_with_a_mistake_is_refused_and_kept(api: Api, trip_id: str):
    add_draft(trip_id, "msg-1")

    response = save(api, trip_id, "msg-1", evenAmong=[])

    assert response.status == 400
    assert expenses(api, trip_id) == []
    assert [d["id"] for d in drafts(api, trip_id).body["drafts"]] == ["msg-1"]


def discard(api: Api, trip_id: str, draft_id: str, claims=OWNER):
    return api("DELETE", f"/api/trips/{trip_id}/drafts/{draft_id}", claims=claims)


def test_discarding_a_draft_deletes_it_and_adds_no_expense(api: Api, trip_id: str):
    add_draft(trip_id, "msg-1")
    add_draft(trip_id, "msg-2")

    response = discard(api, trip_id, "msg-1")

    assert response.status == 200
    assert [d["id"] for d in drafts(api, trip_id).body["drafts"]] == ["msg-2"]
    assert expenses(api, trip_id) == []
    assert save(api, trip_id, "msg-1").status == 404


@pytest.mark.parametrize("draft_id", ["expired", "never-was"])
def test_discarding_an_expired_or_unknown_draft_is_not_found(api: Api, trip_id: str, draft_id: str):
    add_draft(trip_id, "expired", age=timedelta(days=31))

    assert discard(api, trip_id, draft_id).status == 404


@pytest.mark.parametrize(("claims", "status"), [(THEO, 403), (OUTSIDER, 404)])
def test_nobody_but_the_conductor_can_save_or_discard_a_draft(api: Api, trip_id: str, claims: dict, status: int):
    add_draft(trip_id, "msg-1")

    assert save(api, trip_id, "msg-1", claims=claims).status == status
    assert discard(api, trip_id, "msg-1", claims=claims).status == status
    assert expenses(api, trip_id) == []
    assert [d["id"] for d in drafts(api, trip_id).body["drafts"]] == ["msg-1"]


def duplicate_of(api: Api, trip_id: str, draft_id: str):
    return next(d for d in drafts(api, trip_id).body["drafts"] if d["id"] == draft_id)["duplicateOf"]


def add_expense(api: Api, trip_id: str, **changes) -> dict:
    body = HOTEL | {"evenAmong": list(ids(api, trip_id).values())} | changes
    return api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=body).body


def test_a_draft_with_an_expenses_booking_reference_is_flagged_as_a_possible_duplicate(api: Api, trip_id: str):
    add_expense(api, trip_id, description="Harbor View deposit", bookingRef="HV-48213 ")
    add_draft(trip_id, "msg-1", bookingRef=found("  HV-48213", "Booking reference: HV-48213"))

    assert duplicate_of(api, trip_id, "msg-1") == {"kind": "expense", "description": "Harbor View deposit"}


@pytest.mark.parametrize("draft_ref", [None, "", "   "])
def test_a_blank_booking_reference_never_matches(api: Api, trip_id: str, draft_ref):
    add_expense(api, trip_id, bookingRef="")
    add_draft(trip_id, "msg-1", bookingRef=found(draft_ref))
    add_draft(trip_id, "msg-2", bookingRef=found(draft_ref))

    assert duplicate_of(api, trip_id, "msg-1") is None


def test_two_drafts_with_one_booking_reference_each_point_at_the_other(api: Api, trip_id: str):
    add_draft(trip_id, "deposit", description=found("Harbor View deposit", "Harbor View deposit"))
    add_draft(trip_id, "balance", description=found(None, flag="Not found in the confirmation"), subject="Fwd: Balance due")
    add_draft(trip_id, "other", bookingRef=found("XY-1", "Booking reference: XY-1"))

    assert duplicate_of(api, trip_id, "deposit") == {"kind": "draft", "description": "Fwd: Balance due"}
    assert duplicate_of(api, trip_id, "balance") == {"kind": "draft", "description": "Harbor View deposit"}
    assert duplicate_of(api, trip_id, "other") is None


def test_booking_references_must_match_exactly_apart_from_surrounding_spaces(api: Api, trip_id: str):
    add_expense(api, trip_id, bookingRef="hv-48213")
    add_draft(trip_id, "msg-1")  # HV-48213

    assert duplicate_of(api, trip_id, "msg-1") is None


def test_a_possible_duplicate_still_saves(api: Api, trip_id: str):
    add_expense(api, trip_id, description="Harbor View deposit")
    add_draft(trip_id, "balance")

    assert save(api, trip_id, "balance", description="Harbor View balance").status == 201
    assert [e["description"] for e in expenses(api, trip_id)] == ["Harbor View balance", "Harbor View deposit"]


def test_drafts_are_listed_newest_first_with_any_notes_about_the_whole_email(api: Api, trip_id: str):
    blank = {key: found(None) for key in fields()}
    add_draft(trip_id, "older", age=timedelta(days=2))
    add_draft(trip_id, "newest", age=timedelta(minutes=1), flags=["Couldn't read this email"], subject="Fwd: Tickets", **blank)
    add_draft(trip_id, "middle", age=timedelta(days=1))

    listed = drafts(api, trip_id).body["drafts"]

    assert [d["id"] for d in listed] == ["newest", "middle", "older"]
    assert listed[0]["flags"] == ["Couldn't read this email"]
    assert listed[0]["subject"] == "Fwd: Tickets"
    assert listed[0]["fields"] == blank
