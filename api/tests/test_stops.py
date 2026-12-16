"""Stops on the itinerary (ADR 0008).

A Stop is a named place with arrival and departure dates, inside the Trip's
dates. Stops never overlap, though one Stop's departure date can be the next
one's arrival date (a travel day). Only the Conductor adds, edits or deletes
them; everyone on the Trip reads them, in date order.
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


def stop(name: str, arrival: str, departure: str) -> dict:
    return {"name": name, "arrivalDate": arrival, "departureDate": departure}


def test_the_conductor_adds_a_stop_and_it_is_on_the_itinerary(api: Api, trip_id: str):
    added = api("POST", f"/api/trips/{trip_id}/stops", claims=OWNER, body=stop("Lisbon", "2027-06-01", "2027-06-05"))

    assert added.status == 201, added.body
    assert added.body == {"id": added.body["id"], "name": "Lisbon", "arrivalDate": "2027-06-01", "departureDate": "2027-06-05", "groupDetails": {}}
    listed = api("GET", f"/api/trips/{trip_id}/stops", claims=OWNER)
    assert listed.status == 200
    assert listed.body == {"stops": [added.body]}


def add(api: Api, trip_id: str, body: dict, claims: dict = OWNER):
    return api("POST", f"/api/trips/{trip_id}/stops", claims=claims, body=body)


def test_only_the_conductor_can_add_a_stop(api: Api, trip_id: str):
    assert add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05"), claims=THEO).status == 403
    assert add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05"), claims=STRANGER).status == 404
    assert api("GET", f"/api/trips/{trip_id}/stops", claims=OWNER).body == {"stops": []}


def test_someone_not_on_the_trip_cant_see_its_stops(api: Api, trip_id: str):
    add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05"))

    assert api("GET", f"/api/trips/{trip_id}/stops", claims=STRANGER).status == 404


def test_every_traveler_deactivated_ones_included_sees_every_stop_in_date_order(api: Api, trip_id: str):
    porto = add(api, trip_id, stop("Porto", "2027-06-10", "2027-06-15")).body
    lisbon = add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05")).body
    sintra = add(api, trip_id, stop("Sintra", "2027-06-05", "2027-06-10")).body
    theo = next(t for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"] if t["name"] == "Theo")
    api("PATCH", f"/api/trips/{trip_id}/travelers/{theo['id']}", claims=OWNER, body={"active": False})

    listed = api("GET", f"/api/trips/{trip_id}/stops", claims=THEO)

    assert listed.status == 200
    assert listed.body == {"stops": [lisbon, sintra, porto]}


def test_a_preview_as_a_traveler_shows_the_stops_but_cant_add_one(api: Api, trip_id: str):
    lisbon = add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05")).body
    theo = next(t for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"] if t["name"] == "Theo")
    preview = {"x-preview-as": theo["id"]}

    assert api("GET", f"/api/trips/{trip_id}/stops", claims=OWNER, headers=preview).body == {"stops": [lisbon]}
    refused = api("POST", f"/api/trips/{trip_id}/stops", claims=OWNER, headers=preview, body=stop("Porto", "2027-06-10", "2027-06-15"))
    assert refused.status == 403


def test_a_stops_departure_cant_be_before_its_arrival(api: Api, trip_id: str):
    refused = add(api, trip_id, stop("Lisbon", "2027-06-05", "2027-06-04"))

    assert refused.status == 400
    assert refused.body == {"error": "departureDate can't be before arrivalDate"}


@pytest.mark.parametrize(
    ("arrival", "departure"),
    [("2027-05-30", "2027-06-02"), ("2027-06-12", "2027-06-16"), ("2027-05-20", "2027-05-25")],
    ids=["starts before the Trip", "ends after the Trip", "wholly outside the Trip"],
)
def test_a_stop_must_fall_within_the_trips_dates(api: Api, trip_id: str, arrival: str, departure: str):
    refused = add(api, trip_id, stop("Lisbon", arrival, departure))

    assert refused.status == 400
    assert refused.body == {"error": "A Stop must fall within the Trip's dates, 2027-06-01 to 2027-06-15"}


def test_a_stop_can_fill_the_whole_trip(api: Api, trip_id: str):
    assert add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-15")).status == 201


@pytest.mark.parametrize(
    ("arrival", "departure"),
    [
        ("2027-06-01", "2027-06-04"),
        ("2027-06-06", "2027-06-09"),
        ("2027-06-04", "2027-06-06"),
        ("2027-06-02", "2027-06-10"),
        ("2027-06-03", "2027-06-07"),
    ],
    ids=["ends during it", "starts during it", "inside it", "around it", "same dates"],
)
def test_stops_never_overlap(api: Api, trip_id: str, arrival: str, departure: str):
    add(api, trip_id, stop("Lisbon", "2027-06-03", "2027-06-07"))

    refused = add(api, trip_id, stop("Porto", arrival, departure))

    assert refused.status == 400
    assert refused.body == {"error": "This overlaps Lisbon (2027-06-03 to 2027-06-07)"}


def test_one_stops_departure_day_can_be_the_next_stops_arrival_day(api: Api, trip_id: str):
    add(api, trip_id, stop("Sintra", "2027-06-05", "2027-06-10"))

    assert add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05")).status == 201
    assert add(api, trip_id, stop("Porto", "2027-06-10", "2027-06-15")).status == 201


def test_the_conductor_edits_a_stop(api: Api, trip_id: str):
    lisbon = add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05")).body

    edited = api("PUT", f"/api/trips/{trip_id}/stops/{lisbon['id']}", claims=OWNER, body=stop("Lisboa", "2027-06-02", "2027-06-06"))

    assert edited.status == 200, edited.body
    changed = {"id": lisbon["id"], "name": "Lisboa", "arrivalDate": "2027-06-02", "departureDate": "2027-06-06", "groupDetails": {}}
    assert edited.body == changed
    assert api("GET", f"/api/trips/{trip_id}/stops", claims=THEO).body == {"stops": [changed]}


def test_an_edited_stop_still_cant_overlap_another(api: Api, trip_id: str):
    lisbon = add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05")).body
    add(api, trip_id, stop("Porto", "2027-06-10", "2027-06-15"))

    refused = api("PUT", f"/api/trips/{trip_id}/stops/{lisbon['id']}", claims=OWNER, body=stop("Lisbon", "2027-06-01", "2027-06-11"))

    assert refused.status == 400
    assert refused.body == {"error": "This overlaps Porto (2027-06-10 to 2027-06-15)"}


def test_editing_a_stop_that_isnt_there_is_not_found(api: Api, trip_id: str):
    missing = api("PUT", f"/api/trips/{trip_id}/stops/nope", claims=OWNER, body=stop("Lisbon", "2027-06-01", "2027-06-05"))

    assert missing.status == 404
    assert api("GET", f"/api/trips/{trip_id}/stops", claims=OWNER).body == {"stops": []}


def test_only_the_conductor_can_edit_a_stop(api: Api, trip_id: str):
    lisbon = add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05")).body
    path = f"/api/trips/{trip_id}/stops/{lisbon['id']}"

    assert api("PUT", path, claims=THEO, body=stop("Mine", "2027-06-01", "2027-06-05")).status == 403
    assert api("PUT", path, claims=STRANGER, body=stop("Mine", "2027-06-01", "2027-06-05")).status == 404
    assert api("GET", f"/api/trips/{trip_id}/stops", claims=OWNER).body == {"stops": [lisbon]}


def test_the_conductor_deletes_a_stop(api: Api, trip_id: str):
    lisbon = add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05")).body
    porto = add(api, trip_id, stop("Porto", "2027-06-10", "2027-06-15")).body

    deleted = api("DELETE", f"/api/trips/{trip_id}/stops/{lisbon['id']}", claims=OWNER)

    assert deleted.status == 200
    assert deleted.body == {"deleted": lisbon["id"]}
    assert api("GET", f"/api/trips/{trip_id}/stops", claims=OWNER).body == {"stops": [porto]}
    assert api("DELETE", f"/api/trips/{trip_id}/stops/{lisbon['id']}", claims=OWNER).status == 404


def test_only_the_conductor_can_delete_a_stop(api: Api, trip_id: str):
    lisbon = add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05")).body
    path = f"/api/trips/{trip_id}/stops/{lisbon['id']}"

    assert api("DELETE", path, claims=THEO).status == 403
    assert api("DELETE", path, claims=STRANGER).status == 404
    assert api("GET", f"/api/trips/{trip_id}/stops", claims=OWNER).body == {"stops": [lisbon]}


@pytest.mark.parametrize(
    ("dates", "error"),
    [
        ({"startDate": "2027-06-03"}, "Lisbon (2027-06-01 to 2027-06-05) would fall outside the Trip's new dates"),
        ({"endDate": "2027-06-12"}, "Porto (2027-06-10 to 2027-06-15) would fall outside the Trip's new dates"),
    ],
    ids=["later start", "earlier end"],
)
def test_the_trips_dates_cant_change_so_a_stop_falls_outside_them(api: Api, trip_id: str, dates: dict, error: str):
    add(api, trip_id, stop("Lisbon", "2027-06-01", "2027-06-05"))
    add(api, trip_id, stop("Porto", "2027-06-10", "2027-06-15"))

    refused = api("PATCH", f"/api/trips/{trip_id}", claims=OWNER, body=dates)

    assert refused.status == 400
    assert refused.body == {"error": error}
    trip = api("GET", f"/api/trips/{trip_id}", claims=OWNER).body
    assert (trip["startDate"], trip["endDate"]) == ("2027-06-01", "2027-06-15")


def test_the_trips_dates_can_change_while_every_stop_still_fits(api: Api, trip_id: str):
    add(api, trip_id, stop("Lisbon", "2027-06-03", "2027-06-05"))

    changed = api("PATCH", f"/api/trips/{trip_id}", claims=OWNER, body={"startDate": "2027-06-03", "endDate": "2027-06-05"})

    assert changed.status == 200, changed.body
