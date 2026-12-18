"""What's particular to Personal Notes on a Stop (ADR 0009, issue #100).

The access rules are the same as for notes on the Trip, and test_personal_notes.py
runs every one of them on a Stop too. Here: a note needs its Stop to exist, and
deleting a Stop deletes its notes, after a warning that tells the Conductor how many.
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
def london(api: Api, trip_id: str) -> str:
    """A Stop in London, June 1 to 5."""
    body = {"name": "London", "arrivalDate": "2027-06-01", "departureDate": "2027-06-05"}
    return api("POST", f"/api/trips/{trip_id}/stops", claims=OWNER, body=body).body["id"]


def add(api: Api, trip_id: str, stop_id: str, claims: dict, text: str, *, shared: bool):
    return api("POST", f"/api/trips/{trip_id}/stops/{stop_id}/notes", claims=claims, body={"text": text, "shared": shared})


def test_a_note_on_a_stop_that_isnt_there_is_not_found(api: Api, trip_id: str, who):
    refused = add(api, trip_id, "no-such-stop", THEO, "Room 4B", shared=False)
    read = api("GET", f"/api/trips/{trip_id}/stops/no-such-stop/notes", claims=THEO)

    assert (refused.status, refused.body) == (404, {"error": "not found"})
    assert read.status == 404


def test_before_deleting_a_stop_the_conductor_learns_how_many_notes_go_with_it_private_ones_included(api: Api, trip_id: str, who, london: str):
    add(api, trip_id, london, THEO, "My passport number", shared=False)
    add(api, trip_id, london, MAX, "Meet at the lobby at 8", shared=True)
    add(api, trip_id, london, OWNER, "Room 4B", shared=False)

    deleting = api("GET", f"/api/trips/{trip_id}/stops/{london}/deleting", claims=OWNER)

    assert deleting.status == 200
    assert deleting.body == {"personalNotes": 3}  # a number and nothing else: no text, no authors


@pytest.mark.parametrize("reader, preview", [(THEO, None), (OWNER, "Theo")], ids=["a traveler", "a preview"])
def test_only_the_conductor_learns_how_many_notes_a_stop_has(api: Api, trip_id: str, who, london: str, reader, preview):
    add(api, trip_id, london, THEO, "My passport number", shared=False)
    headers = {"X-Preview-As": who[preview]} if preview else None

    refused = api("GET", f"/api/trips/{trip_id}/stops/{london}/deleting", claims=reader, headers=headers)

    assert refused.status == 403


def test_how_many_notes_a_stop_that_isnt_there_has_is_not_found(api: Api, trip_id: str):
    assert api("GET", f"/api/trips/{trip_id}/stops/no-such-stop/deleting", claims=OWNER).status == 404


def test_deleting_a_stop_deletes_its_notes_and_its_expense_keeps_everything_but_the_link(api: Api, trip_id: str, who, london: str):
    from travel_tabby_api import store

    everyone = [who["Olivia"], who["Theo"], who["Max"]]
    hotel = {"description": "London hotel", "dateCharged": "2027-01-10", "total": 900_00, "category": "Lodging", "privateNote": "Card", "evenAmong": everyone, "stopId": london}
    expense = api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=hotel).body
    add(api, trip_id, london, THEO, "My passport number", shared=False)
    add(api, trip_id, london, MAX, "Meet at the lobby at 8", shared=True)
    api("POST", f"/api/trips/{trip_id}/notes", claims=THEO, body={"text": "On the Trip, not the Stop", "shared": True})

    assert api("DELETE", f"/api/trips/{trip_id}/stops/{london}", claims=OWNER).status == 200

    # No route reads a deleted Stop's notes, so ask the store, Private ones included.
    assert store.notes(trip_id, store.stop_notes(london)) == []
    assert [n.text for n in store.notes(trip_id, store.TRIP_NOTES)] == ["On the Trip, not the Stop"]
    [kept] = api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"]
    assert {k: v for k, v in kept.items() if k != "stopId"} == {k: v for k, v in expense.items() if k != "stopId"}
    assert "stopId" not in kept


def test_a_note_cant_be_added_to_a_stop_that_was_just_deleted(api: Api, trip_id: str, who, london: str):
    from travel_tabby_api import store

    assert api("DELETE", f"/api/trips/{trip_id}/stops/{london}", claims=OWNER).status == 200

    refused = add(api, trip_id, london, THEO, "Room 4B", shared=False)

    assert (refused.status, refused.body) == (404, {"error": "not found"})
    # No route reads a deleted Stop's notes, so ask the store: nothing was left behind.
    assert store.notes(trip_id, store.stop_notes(london)) == []


def test_deleting_a_stop_deletes_all_its_notes_even_more_than_a_transaction_holds(api: Api, trip_id: str, who, london: str):
    from travel_tabby_api import store

    for i in range(60):
        add(api, trip_id, london, THEO, f"Theo's note {i}", shared=i % 2 == 0)
        add(api, trip_id, london, MAX, f"Max's note {i}", shared=False)
    assert api("GET", f"/api/trips/{trip_id}/stops/{london}/deleting", claims=OWNER).body == {"personalNotes": 120}

    deleted = api("DELETE", f"/api/trips/{trip_id}/stops/{london}", claims=OWNER)

    assert deleted.status == 200, deleted.body
    assert store.notes(trip_id, store.stop_notes(london)) == []
    assert api("GET", f"/api/trips/{trip_id}/stops/{london}/notes", claims=THEO).status == 404
