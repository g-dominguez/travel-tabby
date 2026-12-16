"""Group Details on a Stop (ADR 0008, issue 85).

What everyone on the Trip needs to know about a Stop: its lodging name and
address, check-in and check-out times, Wi-Fi name and password, and a
free-text Group notes box. Every field is optional. Only the Conductor sets
them, all at once; everyone on the Trip reads them with the Stop.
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

LISBON_DETAILS = {
    "lodgingName": "Casa Azul",
    "address": "Rua da Rosa 12, Lisboa",
    "checkIn": "15:00",
    "checkOut": "11:00",
    "wifiName": "CasaAzul",
    "wifiPassword": "sardinhas2027",
    "notes": "Door code 4821. Meet at the café downstairs.",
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


@pytest.fixture
def lisbon(api: Api, trip_id: str) -> str:
    """The ID of a Stop in Lisbon, June 1 to 5, with no Group Details yet."""
    body = {"name": "Lisbon", "arrivalDate": "2027-06-01", "departureDate": "2027-06-05"}
    return api("POST", f"/api/trips/{trip_id}/stops", claims=OWNER, body=body).body["id"]


def save(api: Api, trip_id: str, stop_id: str, body: dict, claims: dict = OWNER, headers: dict | None = None):
    return api("PUT", f"/api/trips/{trip_id}/stops/{stop_id}/group-details", claims=claims, body=body, headers=headers)


def listed(api: Api, trip_id: str, claims: dict = OWNER) -> list[dict]:
    return api("GET", f"/api/trips/{trip_id}/stops", claims=claims).body["stops"]


def test_the_conductor_saves_group_details_and_everyone_on_the_trip_sees_them(api: Api, trip_id: str, lisbon: str):
    saved = save(api, trip_id, lisbon, LISBON_DETAILS)

    assert saved.status == 200, saved.body
    assert saved.body == {
        "id": lisbon,
        "name": "Lisbon",
        "arrivalDate": "2027-06-01",
        "departureDate": "2027-06-05",
        "groupDetails": LISBON_DETAILS,
    }
    assert listed(api, trip_id, claims=THEO) == [saved.body]


def test_editing_a_stops_name_or_dates_keeps_its_group_details(api: Api, trip_id: str, lisbon: str):
    save(api, trip_id, lisbon, LISBON_DETAILS)

    edited = api(
        "PUT",
        f"/api/trips/{trip_id}/stops/{lisbon}",
        claims=OWNER,
        body={"name": "Lisboa", "arrivalDate": "2027-06-02", "departureDate": "2027-06-06"},
    )

    assert edited.status == 200, edited.body
    assert edited.body["groupDetails"] == LISBON_DETAILS
    assert listed(api, trip_id)[0]["groupDetails"] == LISBON_DETAILS


def theo_id(api: Api, trip_id: str) -> str:
    return next(t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"] if t["name"] == "Theo")


def test_only_the_conductor_can_save_group_details(api: Api, trip_id: str, lisbon: str):
    assert save(api, trip_id, lisbon, LISBON_DETAILS, claims=THEO).status == 403
    preview = {"x-preview-as": theo_id(api, trip_id)}
    assert save(api, trip_id, lisbon, LISBON_DETAILS, headers=preview).status == 403
    assert save(api, trip_id, lisbon, LISBON_DETAILS, claims=STRANGER).status == 404
    assert listed(api, trip_id)[0]["groupDetails"] == {}


def test_someone_not_on_the_trip_cant_see_group_details(api: Api, trip_id: str, lisbon: str):
    save(api, trip_id, lisbon, LISBON_DETAILS)

    assert api("GET", f"/api/trips/{trip_id}/stops", claims=STRANGER).status == 404


def test_a_deactivated_traveler_and_a_preview_still_see_group_details(api: Api, trip_id: str, lisbon: str):
    save(api, trip_id, lisbon, LISBON_DETAILS)
    theo = theo_id(api, trip_id)
    api("PATCH", f"/api/trips/{trip_id}/travelers/{theo}", claims=OWNER, body={"active": False})

    assert listed(api, trip_id, claims=THEO)[0]["groupDetails"] == LISBON_DETAILS
    preview = api("GET", f"/api/trips/{trip_id}/stops", claims=OWNER, headers={"x-preview-as": theo})
    assert preview.body["stops"][0]["groupDetails"] == LISBON_DETAILS


def test_saving_group_details_for_a_stop_that_isnt_there_is_not_found(api: Api, trip_id: str):
    assert save(api, trip_id, "no-such-stop", LISBON_DETAILS).status == 404


def test_every_field_is_optional_and_only_filled_in_ones_are_kept(api: Api, trip_id: str, lisbon: str):
    saved = save(api, trip_id, lisbon, {"address": "  Rua da Rosa 12  ", "wifiName": "", "notes": "   "})

    assert saved.status == 200, saved.body
    assert saved.body["groupDetails"] == {"address": "Rua da Rosa 12"}


def test_saving_again_replaces_every_field_so_a_field_left_out_is_cleared(api: Api, trip_id: str, lisbon: str):
    save(api, trip_id, lisbon, LISBON_DETAILS)

    assert save(api, trip_id, lisbon, {"wifiPassword": "new-password"}).body["groupDetails"] == {"wifiPassword": "new-password"}
    assert save(api, trip_id, lisbon, {}).body["groupDetails"] == {}
    assert listed(api, trip_id)[0]["groupDetails"] == {}


@pytest.mark.parametrize(
    ("body", "error"),
    [
        ({"address": 12}, "address must be text"),
        ({"notes": None}, "notes must be text"),
        ({"doorCode": "4821"}, "unexpected field: doorCode"),
        ([], "the request body must be a JSON object"),
    ],
    ids=["a number", "null", "an unknown field", "not an object"],
)
def test_group_details_must_be_text(api: Api, trip_id: str, lisbon: str, body, error: str):
    refused = save(api, trip_id, lisbon, body)

    assert refused.status == 400
    assert refused.body == {"error": error}


@pytest.mark.parametrize("field", ["checkIn", "checkOut"])
@pytest.mark.parametrize("time", ["3pm", "15:00+01:00", "25:00", "15:60", "1500", "5:00"])
def test_check_in_and_check_out_are_plain_local_times(api: Api, trip_id: str, lisbon: str, field: str, time: str):
    refused = save(api, trip_id, lisbon, {field: time})

    assert refused.status == 400
    assert refused.body == {"error": f"{field} must be a time like 15:00"}


def test_midnight_and_one_minute_to_midnight_are_times(api: Api, trip_id: str, lisbon: str):
    saved = save(api, trip_id, lisbon, {"checkIn": "00:00", "checkOut": "23:59"})

    assert saved.body["groupDetails"] == {"checkIn": "00:00", "checkOut": "23:59"}


@pytest.mark.parametrize(
    ("field", "limit"),
    [("lodgingName", 100), ("address", 300), ("wifiName", 100), ("wifiPassword", 100), ("notes", 2000)],
)
def test_each_field_has_a_length_limit(api: Api, trip_id: str, lisbon: str, field: str, limit: int):
    assert save(api, trip_id, lisbon, {field: "x" * limit}).status == 200

    refused = save(api, trip_id, lisbon, {field: "x" * (limit + 1)})

    assert refused.status == 400
    assert refused.body == {"error": f"{field} must be {limit} characters or fewer"}
