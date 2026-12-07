"""The roster: the Conductor adds, renames and deactivates Travelers.

Only the Conductor manages the roster. Every Traveler sees its names; a
Traveler who has been deactivated keeps signing in and seeing the Trip, but
drops out of the names everyone else sees.
"""

import pytest
from conftest import Api, FakeAccounts

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
THEO = {"sub": "sub-1", "email": "theo@example.com", "email_verified": "true"}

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
    return api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]


def test_conductor_adds_a_traveler_who_then_sees_the_trip_and_roster(api: Api, trip_id: str):
    added = api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Theo", "email": "theo@example.com"})

    assert added.status == 201
    seen = api("GET", f"/api/trips/{trip_id}", claims=THEO)
    assert seen.status == 200
    assert seen.body["roster"] == [{"name": "Olivia"}, {"name": "Theo"}]
    assert [t["id"] for t in api("GET", "/api/trips", claims=THEO).body["trips"]] == [trip_id]


def add(api: Api, trip_id: str, name: str, email: str):
    return api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": name, "email": email})


def test_someone_already_on_another_trip_keeps_one_sign_in_account(api: Api, accounts: FakeAccounts, trip_id: str):
    japan = api("POST", "/api/trips", claims=OWNER, body=EUROPE | {"name": "Japan 2028"}).body["id"]

    add(api, trip_id, "Theo", "theo@example.com")
    add(api, japan, "Theo", "Theo@Example.com")

    assert list(accounts.ids) == ["theo@example.com"]
    assert {t["id"] for t in api("GET", "/api/trips", claims=THEO).body["trips"]} == {trip_id, japan}


@pytest.mark.parametrize("email", ["theo@example.com", " THEO@example.com ", "owner@example.com"])
def test_an_email_already_on_the_trip_isnt_added_again(api: Api, trip_id: str, email: str):
    add(api, trip_id, "Theo", "theo@example.com")
    before = api("GET", f"/api/trips/{trip_id}", claims=OWNER).body

    response = add(api, trip_id, "Someone", email)

    assert response.status == 400
    assert response.body == {"error": "someone with that email is already on this Trip"}
    assert api("GET", f"/api/trips/{trip_id}", claims=OWNER).body == before


@pytest.mark.parametrize(
    ("body", "error"),
    [
        ({"name": "Theo"}, "email is required"),
        ({"name": "Theo", "email": "theo"}, "email must be an email address like theo@example.com"),
        ({"name": "Theo", "email": "a b@example.com"}, "email must be an email address like theo@example.com"),
        ({"name": "Theo", "email": 7}, "email must be an email address like theo@example.com"),
        ({"name": " ", "email": "theo@example.com"}, "name is required"),
        ({"name": "Theo", "email": "theo@example.com", "isConductor": True}, "unexpected field: isConductor"),
    ],
)
def test_a_traveler_with_bad_details_isnt_added(api: Api, accounts: FakeAccounts, trip_id: str, body: dict, error: str):
    response = api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body=body)

    assert response.status == 400
    assert response.body == {"error": error}
    assert api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["roster"] == [{"name": "Olivia"}]
    assert accounts.ids == {}


def test_a_traveler_cant_add_to_the_roster(api: Api, accounts: FakeAccounts, trip_id: str):
    add(api, trip_id, "Theo", "theo@example.com")

    response = api("POST", f"/api/trips/{trip_id}/travelers", claims=THEO, body={"name": "Max", "email": "max@example.com"})

    assert response.status == 403
    assert response.body == {"error": "only the Conductor can do that"}
    assert list(accounts.ids) == ["theo@example.com"]
    assert api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["roster"] == [{"name": "Olivia"}, {"name": "Theo"}]


def test_the_conductor_sees_who_is_on_the_trip_and_a_traveler_sees_only_names(api: Api, trip_id: str):
    added = add(api, trip_id, "Theo", "Theo@example.com").body

    assert added["roster"] == [{"name": "Olivia"}, {"name": "Theo"}]
    assert added["travelers"] == [
        {"id": added["travelers"][0]["id"], "name": "Olivia", "email": "owner@example.com", "isConductor": True, "active": True},
        {"id": added["travelers"][1]["id"], "name": "Theo", "email": "theo@example.com", "isConductor": False, "active": True},
    ]
    assert "travelers" not in api("GET", f"/api/trips/{trip_id}", claims=THEO).body


def traveler_id(api: Api, trip_id: str, name: str) -> str:
    travelers = api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]
    return next(t["id"] for t in travelers if t["name"] == name)


def change(api: Api, trip_id: str, name: str, body: dict, claims: dict = OWNER):
    return api("PATCH", f"/api/trips/{trip_id}/travelers/{traveler_id(api, trip_id, name)}", claims=claims, body=body)


def test_conductor_renames_a_traveler(api: Api, trip_id: str):
    add(api, trip_id, "Theo", "theo@example.com")

    response = change(api, trip_id, "Theo", {"name": "  Theodore "})

    assert response.status == 200
    assert response.body["roster"] == [{"name": "Olivia"}, {"name": "Theodore"}]
    assert api("GET", f"/api/trips/{trip_id}", claims=THEO).body["roster"] == [{"name": "Olivia"}, {"name": "Theodore"}]


MAX = {"sub": "sub-2", "email": "max@example.com", "email_verified": "true"}


def test_a_deactivated_traveler_can_still_open_the_trip_but_leaves_the_roster(api: Api, trip_id: str):
    add(api, trip_id, "Theo", "theo@example.com")
    add(api, trip_id, "Max", "max@example.com")

    response = change(api, trip_id, "Theo", {"active": False})

    assert response.status == 200
    assert [(t["name"], t["active"]) for t in response.body["travelers"]] == [("Olivia", True), ("Max", True), ("Theo", False)]
    assert api("GET", f"/api/trips/{trip_id}", claims=MAX).body["roster"] == [{"name": "Olivia"}, {"name": "Max"}]
    theo_sees = api("GET", f"/api/trips/{trip_id}", claims=THEO)
    assert theo_sees.status == 200
    assert theo_sees.body["roster"] == [{"name": "Olivia"}, {"name": "Max"}]
    assert [t["id"] for t in api("GET", "/api/trips", claims=THEO).body["trips"]] == [trip_id]


def test_conductor_can_reactivate_a_traveler(api: Api, trip_id: str):
    add(api, trip_id, "Theo", "theo@example.com")
    change(api, trip_id, "Theo", {"active": False})

    response = change(api, trip_id, "Theo", {"active": True})

    assert response.status == 200
    assert response.body["roster"] == [{"name": "Olivia"}, {"name": "Theo"}]


def test_the_conductor_cant_deactivate_themselves(api: Api, trip_id: str):
    response = change(api, trip_id, "Olivia", {"active": False})

    assert response.status == 400
    assert response.body == {"error": "the Conductor can't be deactivated"}
    assert api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"][0]["active"] is True


@pytest.mark.parametrize("body", [{"name": "Mine"}, {"active": False}])
def test_a_traveler_cant_rename_or_deactivate_anyone(api: Api, trip_id: str, body: dict):
    add(api, trip_id, "Theo", "theo@example.com")
    add(api, trip_id, "Max", "max@example.com")
    before = api("GET", f"/api/trips/{trip_id}", claims=OWNER).body

    for target in ["Max", "Theo", "Olivia"]:
        response = change(api, trip_id, target, body, claims=THEO)

        assert response.status == 403, target
        assert response.body == {"error": "only the Conductor can do that"}
    assert api("GET", f"/api/trips/{trip_id}", claims=OWNER).body == before


def test_an_unknown_traveler_is_not_found(api: Api, trip_id: str):
    response = api("PATCH", f"/api/trips/{trip_id}/travelers/nobody", claims=OWNER, body={"name": "Ghost"})

    assert response.status == 404
    assert response.body == {"error": "not found"}


@pytest.mark.parametrize(
    ("body", "error"),
    [
        ({"name": ""}, "name is required"),
        ({"active": "no"}, "active must be true or false"),
        ({"email": "new@example.com"}, "unexpected field: email"),
        ({"isConductor": True}, "unexpected field: isConductor"),
    ],
)
def test_a_bad_traveler_edit_changes_nothing(api: Api, trip_id: str, body: dict, error: str):
    add(api, trip_id, "Theo", "theo@example.com")
    before = api("GET", f"/api/trips/{trip_id}", claims=OWNER).body

    response = change(api, trip_id, "Theo", body)

    assert response.status == 400
    assert response.body == {"error": error}
    assert api("GET", f"/api/trips/{trip_id}", claims=OWNER).body == before


def test_there_is_no_way_to_remove_a_traveler(api: Api, trip_id: str):
    add(api, trip_id, "Theo", "theo@example.com")
    theo = traveler_id(api, trip_id, "Theo")

    for method, path in [("DELETE", f"/api/trips/{trip_id}/travelers/{theo}"), ("DELETE", f"/api/trips/{trip_id}/travelers")]:
        response = api(method, path, claims=OWNER)

        assert response.status == 404, path
    assert api("GET", f"/api/trips/{trip_id}", claims=THEO).status == 200
