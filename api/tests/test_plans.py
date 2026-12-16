"""Plans on the itinerary (ADR 0008).

A Plan has a title and a date, and optionally a time, a place, a note for the
group and whether it's Travel. It stores its date, never its Stop: which Stop it
shows under is worked out from the date by the web app. Only the Conductor adds,
edits or deletes Plans; everyone on the Trip reads every one.
"""

import pytest
from conftest import Api, FakeAccounts

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
THEO = {"sub": "sub-1", "email": "theo@example.com", "email_verified": "true"}
STRANGER = {"sub": "sub-9", "email": "stranger@example.com", "email_verified": "true"}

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
    """A Trip from June 1 to 15, 2027, with Olivia (the Conductor) and Theo."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Theo", "email": "theo@example.com"})
    return trip_id


def add(api: Api, trip_id: str, body: dict, claims: dict = OWNER):
    return api("POST", f"/api/trips/{trip_id}/plans", claims=claims, body=body)


def test_the_conductor_adds_a_plan_and_it_is_on_the_itinerary(api: Api, trip_id: str):
    added = add(
        api,
        trip_id,
        {"title": "Boat tour", "date": "2027-06-03", "time": "10:30", "place": "Cais do Sodré", "note": "Bring a jacket", "travel": False},
    )

    assert added.status == 201, added.body
    assert added.body == {
        "id": added.body["id"],
        "title": "Boat tour",
        "date": "2027-06-03",
        "time": "10:30",
        "place": "Cais do Sodré",
        "note": "Bring a jacket",
        "travel": False,
    }
    listed = api("GET", f"/api/trips/{trip_id}/plans", claims=OWNER)
    assert listed.status == 200
    assert listed.body == {"plans": [added.body]}


def plan(title: str, date: str, **optional) -> dict:
    return {"title": title, "date": date, **optional}


def test_only_the_conductor_can_add_a_plan(api: Api, trip_id: str):
    assert add(api, trip_id, plan("Boat tour", "2027-06-03"), claims=THEO).status == 403
    assert add(api, trip_id, plan("Boat tour", "2027-06-03"), claims=STRANGER).status == 404
    assert api("GET", f"/api/trips/{trip_id}/plans", claims=OWNER).body == {"plans": []}


def test_every_traveler_deactivated_ones_included_sees_every_plan(api: Api, trip_id: str):
    dinner = add(api, trip_id, plan("Dinner", "2027-06-02", time="19:00")).body
    flight = add(api, trip_id, plan("Flight to Porto", "2027-06-10", travel=True)).body
    theo = next(t for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"] if t["name"] == "Theo")
    api("PATCH", f"/api/trips/{trip_id}/travelers/{theo['id']}", claims=OWNER, body={"active": False})

    listed = api("GET", f"/api/trips/{trip_id}/plans", claims=THEO)

    assert listed.status == 200
    assert listed.body == {"plans": [dinner, flight]}
    assert api("GET", f"/api/trips/{trip_id}/plans", claims=STRANGER).status == 404


def test_the_conductor_edits_a_plan_sending_all_of_it_again(api: Api, trip_id: str):
    added = add(api, trip_id, plan("Boat tour", "2027-06-03", time="10:30", note="Bring a jacket")).body

    edited = api("PUT", f"/api/trips/{trip_id}/plans/{added['id']}", claims=OWNER, body=plan("Boat tour", "2027-06-04", place="Belém"))

    assert edited.status == 200, edited.body
    assert edited.body == {"id": added["id"], "title": "Boat tour", "date": "2027-06-04", "place": "Belém", "travel": False}
    assert api("GET", f"/api/trips/{trip_id}/plans", claims=OWNER).body == {"plans": [edited.body]}


def test_the_conductor_deletes_a_plan(api: Api, trip_id: str):
    added = add(api, trip_id, plan("Boat tour", "2027-06-03")).body

    deleted = api("DELETE", f"/api/trips/{trip_id}/plans/{added['id']}", claims=OWNER)

    assert deleted.status == 200
    assert api("GET", f"/api/trips/{trip_id}/plans", claims=OWNER).body == {"plans": []}


def test_only_the_conductor_can_edit_or_delete_a_plan(api: Api, trip_id: str):
    added = add(api, trip_id, plan("Boat tour", "2027-06-03")).body
    url = f"/api/trips/{trip_id}/plans/{added['id']}"

    assert api("PUT", url, claims=THEO, body=plan("Changed", "2027-06-03")).status == 403
    assert api("DELETE", url, claims=THEO).status == 403
    assert api("GET", f"/api/trips/{trip_id}/plans", claims=OWNER).body == {"plans": [added]}


def test_editing_or_deleting_a_plan_that_isnt_there_is_not_found(api: Api, trip_id: str):
    url = f"/api/trips/{trip_id}/plans/no-such-plan"

    assert api("PUT", url, claims=OWNER, body=plan("Boat tour", "2027-06-03")).status == 404
    assert api("DELETE", url, claims=OWNER).status == 404
    assert api("GET", f"/api/trips/{trip_id}/plans", claims=OWNER).body == {"plans": []}


def test_a_plan_can_fall_outside_the_trips_dates(api: Api, trip_id: str):
    meetup = add(api, trip_id, plan("Meet at the airport", "2027-05-31", time="18:00"))

    assert meetup.status == 201, meetup.body


def test_a_plan_needs_only_a_title_and_a_date(api: Api, trip_id: str):
    added = add(api, trip_id, plan("Free day", "2027-06-07", time="  ", place="", note=""))

    assert added.status == 201, added.body
    assert added.body == {"id": added.body["id"], "title": "Free day", "date": "2027-06-07", "travel": False}


@pytest.mark.parametrize(
    ("body", "error"),
    [
        ({"date": "2027-06-03"}, "title is required"),
        (plan("  ", "2027-06-03"), "title is required"),
        ({"title": "Boat tour"}, "date is required"),
        (plan("Boat tour", "2027-06-31"), "date must be a date like 2027-06-01"),
        (plan("Boat tour", "2027-06-03", time="7pm"), "time must be a time like 19:00"),
        (plan("Boat tour", "2027-06-03", time="24:00"), "time must be a time like 19:00"),
        (plan("Boat tour", "2027-06-03", time="19:00+01:00"), "time must be a time like 19:00"),
        (plan("Boat tour", "2027-06-03", place=42), "place must be text"),
        (plan("Boat tour", "2027-06-03", place="x" * 301), "place must be 300 characters or fewer"),
        (plan("Boat tour", "2027-06-03", note="x" * 2001), "note must be 2000 characters or fewer"),
        (plan("Boat tour", "2027-06-03", travel="yes"), "travel must be true or false"),
        (plan("Boat tour", "2027-06-03", stopId="lisbon"), "unexpected field: stopId"),
    ],
)
def test_a_plan_with_a_bad_field_is_refused(api: Api, trip_id: str, body: dict, error: str):
    refused = add(api, trip_id, body)

    assert refused.status == 400
    assert refused.body == {"error": error}
    assert api("GET", f"/api/trips/{trip_id}/plans", claims=OWNER).body == {"plans": []}
