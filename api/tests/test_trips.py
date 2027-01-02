"""Trips: creating, reading, editing and listing them, and who may do each.

Who may see a Trip is a privacy rule: a person who isn't a Traveler on a Trip
gets exactly the same answer as for a Trip that doesn't exist.
"""

import pytest
from conftest import Api

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
TRAVELER = {"sub": "traveler-sub", "email": "traveler@example.com", "email_verified": "true"}
STRANGER = {"sub": "stranger-sub", "email": "stranger@example.com", "email_verified": "true"}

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


def test_signed_in_person_with_no_trips_gets_an_empty_list(api: Api):
    response = api("GET", "/api/trips", claims=OWNER)

    assert response.status == 200
    assert response.body == {"trips": []}


def test_trips_need_a_signed_in_person(api: Api):
    response = api("GET", "/api/trips")

    assert response.status == 401


def test_allow_listed_person_creates_a_trip_and_is_its_conductor(api: Api):
    created = api("POST", "/api/trips", claims=OWNER, body=EUROPE)

    assert created.status == 201
    trip = api("GET", f"/api/trips/{created.body['id']}", claims=OWNER)
    assert trip.status == 200
    conductor_id = trip.body["travelers"][0]["id"]
    assert trip.body == {
        "id": created.body["id"],
        "name": "Europe 2027",
        "startDate": "2027-06-01",
        "endDate": "2027-06-15",
        "currency": "USD",
        "howToPay": "Venmo @owner",
        "roster": [{"id": conductor_id, "name": "Olivia"}],
        "viewer": {"isConductor": True, "travelerId": conductor_id, "canWrite": True},
        "travelers": [{"id": conductor_id, "name": "Olivia", "email": "owner@example.com", "isConductor": True, "active": True, "signIn": "signedIn"}],
    }


def test_person_not_on_the_allow_list_cant_create_a_trip(api: Api):
    response = api("POST", "/api/trips", claims=STRANGER, body=EUROPE)

    assert response.status == 403
    assert response.body == {"error": "only a Conductor can create a Trip"}
    assert api("GET", "/api/trips", claims=STRANGER).body == {"trips": []}


def trip_requests(trip_id: str) -> list[tuple[str, str, dict | None]]:
    """Every request about one Trip."""
    return [
        ("GET", f"/api/trips/{trip_id}", None),
        ("PATCH", f"/api/trips/{trip_id}", {"name": "Mine now", "startDate": "2027-01-01", "endDate": "2027-01-02", "howToPay": "me"}),
        ("POST", f"/api/trips/{trip_id}/travelers", {"name": "Me", "email": "stranger@example.com"}),
        ("PATCH", f"/api/trips/{trip_id}/travelers/any-traveler", {"name": "Me"}),
    ]


def test_someone_not_on_a_trip_gets_the_same_not_found_as_for_no_trip_at_all(api: Api, accounts):
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]

    for (method, path, body), (_, missing_path, _) in zip(trip_requests(trip_id), trip_requests("no-such-trip")):
        not_on_it = api(method, path, claims=STRANGER, body=body)
        no_such_trip = api(method, missing_path, claims=STRANGER, body=body)

        assert not_on_it.status == 404, (method, path)
        assert not_on_it == no_such_trip, (method, path)


def test_an_unverified_email_doesnt_get_onto_a_trip(api: Api):
    # Someone could set their own email attribute to a Traveler's.
    # Cognito marks it unverified until they prove they own it.
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]

    response = api("GET", f"/api/trips/{trip_id}", claims=OWNER | {"email_verified": "false"})

    assert response.status == 404


def test_trips_are_listed_newest_first(api: Api):
    older = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    newer = api("POST", "/api/trips", claims=OWNER, body=EUROPE | {"name": "Japan 2028", "startDate": "2028-03-01", "endDate": "2028-03-10"}).body["id"]

    response = api("GET", "/api/trips", claims=OWNER)

    assert response.status == 200
    assert response.body == {
        "trips": [
            {"id": newer, "name": "Japan 2028", "startDate": "2028-03-01", "endDate": "2028-03-10"},
            {"id": older, "name": "Europe 2027", "startDate": "2027-06-01", "endDate": "2027-06-15"},
        ]
    }
    assert api("GET", "/api/trips", claims=STRANGER).body == {"trips": []}


def test_conductor_edits_name_dates_and_how_to_pay(api: Api):
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    changes = {"name": "Europe 2027!", "startDate": "2027-06-02", "endDate": "2027-06-16", "howToPay": "Zelle owner@example.com"}

    response = api("PATCH", f"/api/trips/{trip_id}", claims=OWNER, body=changes)

    assert response.status == 200
    conductor_id = response.body["travelers"][0]["id"]
    assert api("GET", f"/api/trips/{trip_id}", claims=OWNER).body == {
        "id": trip_id,
        "name": "Europe 2027!",
        "startDate": "2027-06-02",
        "endDate": "2027-06-16",
        "currency": "USD",
        "howToPay": "Zelle owner@example.com",
        "roster": [{"id": conductor_id, "name": "Olivia"}],
        "viewer": {"isConductor": True, "travelerId": conductor_id, "canWrite": True},
        "travelers": [{"id": conductor_id, "name": "Olivia", "email": "owner@example.com", "isConductor": True, "active": True, "signIn": "signedIn"}],
    }
    assert response.body == api("GET", f"/api/trips/{trip_id}", claims=OWNER).body


def test_a_traveler_sees_the_trip_but_cant_edit_it(api: Api, accounts):
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Theo", "email": TRAVELER["email"]})

    seen = api("GET", f"/api/trips/{trip_id}", claims=TRAVELER)
    edit = api("PATCH", f"/api/trips/{trip_id}", claims=TRAVELER, body=EUROPE | {"name": "Theo's trip"})

    assert seen.status == 200
    assert [t["id"] for t in api("GET", "/api/trips", claims=TRAVELER).body["trips"]] == [trip_id]
    assert [t["name"] for t in seen.body["roster"]] == ["Olivia", "Theo"]
    assert seen.body["viewer"]["isConductor"] is False
    assert edit.status == 403
    assert edit.body == {"error": "only the Conductor can do that"}
    assert api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["name"] == "Europe 2027"


@pytest.mark.parametrize(
    ("changes", "error"),
    [
        ({"name": "  "}, "name is required"),
        ({"name": "x" * 101}, "name must be 100 characters or fewer"),
        ({"startDate": "June 1"}, "startDate must be a date like 2027-06-01"),
        ({"endDate": "2027-02-30"}, "endDate must be a date like 2027-06-01"),
        ({"endDate": "2027-05-31"}, "endDate can't be before startDate"),
        ({"currency": "dollars"}, "currency must be a 3-letter code like USD"),
        ({"howToPay": "x" * 2001}, "howToPay must be 2000 characters or fewer"),
        ({"conductorName": ""}, "conductorName is required"),
        ({"surprise": 1}, "unexpected field: surprise"),
    ],
)
def test_a_trip_with_bad_details_isnt_created(api: Api, changes: dict, error: str):
    response = api("POST", "/api/trips", claims=OWNER, body=EUROPE | changes)

    assert response.status == 400
    assert response.body == {"error": error}
    assert api("GET", "/api/trips", claims=OWNER).body == {"trips": []}


def test_a_missing_detail_is_named(api: Api):
    body = {key: value for key, value in EUROPE.items() if key != "startDate"}

    response = api("POST", "/api/trips", claims=OWNER, body=body)

    assert response.status == 400
    assert response.body == {"error": "startDate is required"}


def test_how_to_pay_may_be_left_blank_and_currency_is_uppercased(api: Api):
    response = api("POST", "/api/trips", claims=OWNER, body=EUROPE | {"howToPay": "", "currency": "eur"})

    assert response.status == 201
    assert response.body["howToPay"] == ""
    assert response.body["currency"] == "EUR"


@pytest.mark.parametrize(
    ("changes", "error"),
    [
        ({"currency": "EUR"}, "the Trip Currency can't be changed"),
        ({"endDate": "2027-05-01"}, "endDate can't be before startDate"),
        ({"name": ""}, "name is required"),
        ({"conductorName": "Liv"}, "unexpected field: conductorName"),
    ],
)
def test_an_edit_with_bad_details_changes_nothing(api: Api, changes: dict, error: str):
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    before = api("GET", f"/api/trips/{trip_id}", claims=OWNER).body

    response = api("PATCH", f"/api/trips/{trip_id}", claims=OWNER, body=changes)

    assert response.status == 400
    assert response.body == {"error": error}
    assert api("GET", f"/api/trips/{trip_id}", claims=OWNER).body == before


def test_an_edit_changes_only_the_details_sent(api: Api):
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]

    response = api("PATCH", f"/api/trips/{trip_id}", claims=OWNER, body={"howToPay": "Cash is fine"})

    assert response.status == 200
    assert response.body["howToPay"] == "Cash is fine"
    assert response.body["name"] == "Europe 2027"
    assert response.body["endDate"] == "2027-06-15"


def test_a_body_that_isnt_a_json_object_is_rejected(api: Api):
    response = api("POST", "/api/trips", claims=OWNER, body=["not", "an", "object"])

    assert response.status == 400
    assert response.body == {"error": "the request body must be a JSON object"}


def _theo_on_the_trip(api: Api) -> tuple[str, str]:
    """A Trip Olivia conducts, with Theo (TRAVELER) on it: its ID and Theo's."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    trip = api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Theo", "email": TRAVELER["email"]}).body
    theo = next(t["id"] for t in trip["travelers"] if t["name"] == "Theo")
    return trip_id, theo


def test_a_traveler_is_told_who_they_are_on_the_trip_and_that_they_can_write(api: Api, accounts):
    trip_id, theo = _theo_on_the_trip(api)

    seen = api("GET", f"/api/trips/{trip_id}", claims=TRAVELER)

    assert seen.body["viewer"] == {"isConductor": False, "travelerId": theo, "canWrite": True}


def test_a_deactivated_traveler_is_told_they_can_no_longer_write(api: Api, accounts):
    trip_id, theo = _theo_on_the_trip(api)
    api("GET", f"/api/trips/{trip_id}", claims=TRAVELER)  # Theo signs in while active
    assert api("PATCH", f"/api/trips/{trip_id}/travelers/{theo}", claims=OWNER, body={"active": False}).status == 200

    seen = api("GET", f"/api/trips/{trip_id}", claims=TRAVELER)

    assert seen.status == 200
    assert seen.body["viewer"] == {"isConductor": False, "travelerId": theo, "canWrite": False}
