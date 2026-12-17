"""What's particular to Personal Notes on a Plan (ADR 0009, issue #101).

The access rules are the same as for notes on the Trip, and test_personal_notes.py
runs every one of them on a Plan too. Here: a note needs its Plan to exist, it
follows the Plan wherever it moves, and deleting a Plan deletes its notes, after a
warning that tells the Conductor how many.
"""

import pytest
from conftest import Api, FakeAccounts

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
THEO = {"sub": "sub-1", "email": "theo@example.com", "email_verified": "true"}
MAX = {"sub": "sub-2", "email": "max@example.com", "email_verified": "true"}

EUROPE = {
    "name": "Europe 2027",
    "startDate": "2027-06-01",
    "endDate": "2027-06-15",
    "currency": "USD",
    "howToPay": "Venmo @owner",
    "conductorName": "Olivia",
}

FLIGHT = {"title": "Flight to London", "date": "2027-06-01", "time": "09:30", "travel": True}


@pytest.fixture(autouse=True)
def conductors(monkeypatch):
    monkeypatch.setenv("CONDUCTOR_EMAILS", "owner@example.com")


@pytest.fixture
def trip_id(api: Api, accounts: FakeAccounts) -> str:
    """A Trip with Olivia (the Conductor), Theo and Max."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    for name in ["Theo", "Max"]:
        api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": name, "email": f"{name.lower()}@example.com"})
    return trip_id


@pytest.fixture
def who(api: Api, trip_id: str) -> dict[str, str]:
    """Each Traveler's ID by name."""
    return {t["name"]: t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]}


@pytest.fixture
def flight(api: Api, trip_id: str) -> str:
    """A flight to London on June 1."""
    return api("POST", f"/api/trips/{trip_id}/plans", claims=OWNER, body=FLIGHT).body["id"]


def save(api: Api, trip_id: str, plan_id: str, author_id: str, claims: dict, text: str, *, shared: bool):
    return api("PUT", f"/api/trips/{trip_id}/plans/{plan_id}/notes/{author_id}", claims=claims, body={"text": text, "shared": shared})


def test_a_note_on_a_plan_that_isnt_there_is_not_found(api: Api, trip_id: str, who):
    refused = save(api, trip_id, "no-such-plan", who["Theo"], THEO, "Booking ref ABC123", shared=False)
    read = api("GET", f"/api/trips/{trip_id}/plans/no-such-plan/notes", claims=THEO)

    assert (refused.status, refused.body) == (404, {"error": "not found"})
    assert read.status == 404


def test_before_deleting_a_plan_the_conductor_learns_how_many_notes_go_with_it_private_ones_included(api: Api, trip_id: str, who, flight: str):
    save(api, trip_id, flight, who["Theo"], THEO, "Booking ref ABC123", shared=False)
    save(api, trip_id, flight, who["Max"], MAX, "Window seat swap?", shared=True)

    deleting = api("GET", f"/api/trips/{trip_id}/plans/{flight}/deleting", claims=OWNER)

    assert deleting.status == 200
    assert deleting.body == {"personalNotes": 2}  # a number and nothing else: no text, no authors


@pytest.mark.parametrize("reader, preview", [(THEO, None), (OWNER, "Theo")], ids=["a traveler", "a preview"])
def test_only_the_conductor_learns_how_many_notes_a_plan_has(api: Api, trip_id: str, who, flight: str, reader, preview):
    save(api, trip_id, flight, who["Theo"], THEO, "Booking ref ABC123", shared=False)
    headers = {"X-Preview-As": who[preview]} if preview else None

    refused = api("GET", f"/api/trips/{trip_id}/plans/{flight}/deleting", claims=reader, headers=headers)

    assert refused.status == 403


def test_how_many_notes_a_plan_that_isnt_there_has_is_not_found(api: Api, trip_id: str):
    assert api("GET", f"/api/trips/{trip_id}/plans/no-such-plan/deleting", claims=OWNER).status == 404


def test_deleting_a_plan_deletes_its_notes_and_its_expense_keeps_everything_but_the_link(api: Api, trip_id: str, who, flight: str):
    from travel_tabby_api import store

    everyone = [who["Olivia"], who["Theo"], who["Max"]]
    fare = {"description": "Flights", "dateCharged": "2027-01-10", "total": 600_00, "category": "Flights", "privateNote": "Card", "evenAmong": everyone, "planId": flight}
    expense = api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=fare).body
    save(api, trip_id, flight, who["Theo"], THEO, "Booking ref ABC123", shared=False)
    save(api, trip_id, flight, who["Max"], MAX, "Window seat swap?", shared=True)
    api("PUT", f"/api/trips/{trip_id}/notes/{who['Theo']}", claims=THEO, body={"text": "On the Trip, not the Plan", "shared": True})

    assert api("DELETE", f"/api/trips/{trip_id}/plans/{flight}", claims=OWNER).status == 200

    # No route reads a deleted Plan's notes, so ask the store, Private ones included.
    assert store.notes(trip_id, store.plan_notes(flight)) == []
    assert [n.text for n in store.notes(trip_id, store.TRIP_NOTES)] == ["On the Trip, not the Plan"]
    [kept] = api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"]
    assert {k: v for k, v in kept.items() if k != "planId"} == {k: v for k, v in expense.items() if k != "planId"}
    assert "planId" not in kept


def mine(api: Api, trip_id: str, plan_id: str, claims: dict):
    return api("GET", f"/api/trips/{trip_id}/plans/{plan_id}/notes", claims=claims).body["mine"]


def test_moving_a_plan_to_another_date_keeps_its_notes(api: Api, trip_id: str, who, flight: str):
    save(api, trip_id, flight, who["Theo"], THEO, "Booking ref ABC123", shared=False)

    moved = api("PUT", f"/api/trips/{trip_id}/plans/{flight}", claims=OWNER, body=FLIGHT | {"date": "2027-06-03"})

    assert moved.status == 200, moved.body
    assert mine(api, trip_id, flight, THEO) == {"text": "Booking ref ABC123", "shared": False}


def test_moving_a_stops_dates_keeps_the_notes_on_its_plans(api: Api, trip_id: str, who):
    london = {"name": "London", "arrivalDate": "2027-06-01", "departureDate": "2027-06-05"}
    stop_id = api("POST", f"/api/trips/{trip_id}/stops", claims=OWNER, body=london).body["id"]
    tea = api("POST", f"/api/trips/{trip_id}/plans", claims=OWNER, body={"title": "Afternoon tea", "date": "2027-06-02"}).body["id"]
    save(api, trip_id, tea, who["Theo"], THEO, "Gluten-free, told them", shared=True)

    moved = api("PUT", f"/api/trips/{trip_id}/stops/{stop_id}", claims=OWNER, body=london | {"arrivalDate": "2027-06-08", "departureDate": "2027-06-12"})

    assert moved.status == 200, moved.body
    assert mine(api, trip_id, tea, THEO) == {"text": "Gluten-free, told them", "shared": True}
