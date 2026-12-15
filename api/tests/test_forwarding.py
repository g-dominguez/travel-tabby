"""A Trip's Forwarding Address (ADR 0007).

Only the Conductor can turn forwarding on, see the address, replace it or turn it
off. A Trip has at most one current address: a new one retires the old at once,
and an address that's been retired (or never existed) leads to no Trip.
"""

import re

import pytest
from conftest import Api, FakeAccounts

from travel_tabby_api import forwarding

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

ADDRESS = re.compile(r"trip-[a-z2-9]{8}@in\.travel-tabby\.com")
LOOK_ALIKES = set("0o1l")


def test_a_new_address_is_trip_dash_eight_characters_at_the_forwarding_domain():
    for _ in range(500):
        address = forwarding.new_address()
        assert ADDRESS.fullmatch(address), address
        assert not LOOK_ALIKES & set(address.removeprefix("trip-").split("@")[0]), address


@pytest.fixture(autouse=True)
def conductors(monkeypatch):
    monkeypatch.setenv("CONDUCTOR_EMAILS", "owner@example.com")


@pytest.fixture
def trip_id(api: Api, accounts: FakeAccounts) -> str:
    """A Trip with Olivia (the Conductor) and Theo."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Theo", "email": "theo@example.com"})
    return trip_id


def forwarding_of(api: Api, trip_id: str, claims: dict = OWNER):
    return api("GET", f"/api/trips/{trip_id}/forwarding", claims=claims)


def turn_on(api: Api, trip_id: str) -> str:
    """The Conductor turns forwarding on (or asks for a new address): the address they now see."""
    response = api("POST", f"/api/trips/{trip_id}/forwarding", claims=OWNER)
    assert response.status == 200, response.body
    return response.body["address"]


def test_a_trip_has_no_address_until_the_conductor_turns_forwarding_on(api: Api, trip_id: str):
    assert forwarding_of(api, trip_id).body["address"] is None

    address = turn_on(api, trip_id)

    assert ADDRESS.fullmatch(address)
    assert forwarding_of(api, trip_id).body["address"] == address


def test_an_address_leads_to_its_trip(api: Api, trip_id: str):
    address = turn_on(api, trip_id)

    assert forwarding.trip_for(address) == trip_id


def test_a_new_address_retires_the_old_one_at_once(api: Api, trip_id: str):
    old = turn_on(api, trip_id)

    new = turn_on(api, trip_id)

    assert new != old
    assert forwarding_of(api, trip_id).body["address"] == new
    assert forwarding.trip_for(new) == trip_id
    assert forwarding.trip_for(old) is None


def test_turning_forwarding_off_retires_the_address_until_it_is_turned_on_again(api: Api, trip_id: str):
    old = turn_on(api, trip_id)

    response = api("DELETE", f"/api/trips/{trip_id}/forwarding", claims=OWNER)

    assert response.status == 200, response.body
    assert response.body["address"] is None
    assert forwarding_of(api, trip_id).body["address"] is None
    assert forwarding.trip_for(old) is None

    new = turn_on(api, trip_id)
    assert new != old
    assert forwarding.trip_for(new) == trip_id


def test_an_address_that_never_existed_leads_to_no_trip(api: Api, trip_id: str):
    turn_on(api, trip_id)

    assert forwarding.trip_for("trip-zzzzzzzz@in.travel-tabby.com") is None


@pytest.mark.parametrize("method", ["GET", "POST", "DELETE"])
def test_a_traveler_can_neither_see_nor_change_the_address(api: Api, trip_id: str, method: str):
    address = turn_on(api, trip_id)

    response = api(method, f"/api/trips/{trip_id}/forwarding", claims=THEO)

    assert response.status == 403
    assert address not in str(response.body)
    assert forwarding.trip_for(address) == trip_id  # unchanged


def test_previewing_as_a_traveler_doesnt_show_the_address(api: Api, trip_id: str):
    address = turn_on(api, trip_id)
    theo = next(t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"] if t["name"] == "Theo")

    response = api("GET", f"/api/trips/{trip_id}/forwarding", claims=OWNER, headers={"x-preview-as": theo})

    assert response.status == 403
    assert address not in str(response.body)


def test_the_trip_itself_never_carries_the_address(api: Api, trip_id: str):
    address = turn_on(api, trip_id)

    for claims in [OWNER, THEO]:
        assert address not in str(api("GET", f"/api/trips/{trip_id}", claims=claims).body)


def test_someone_not_on_the_trip_gets_not_found(api: Api, trip_id: str):
    stranger = {"sub": "sub-9", "email": "stranger@example.com", "email_verified": "true"}

    assert forwarding_of(api, trip_id, stranger).status == 404


@pytest.mark.parametrize(("stage", "receives_email"), [("prod", True), ("demo", False)])
def test_only_prod_receives_email(api: Api, trip_id: str, monkeypatch, stage: str, receives_email: bool):
    monkeypatch.setenv("STAGE", stage)

    assert forwarding_of(api, trip_id).body["receivesEmail"] is receives_email
    assert api("POST", f"/api/trips/{trip_id}/forwarding", claims=OWNER).body["receivesEmail"] is receives_email
