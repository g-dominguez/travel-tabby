"""Who has signed in: the Conductor sees each Traveler as No email yet, Not signed
in yet, or Signed in, and a Traveler's email is locked once they've signed in.

A Traveler counts as signed in from the first time they open the Trip. This is
per Trip: being signed in to another Trip doesn't count.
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


def sign_in_on_roster(api: Api, trip_id: str) -> dict[str, str]:
    """Each Traveler's sign-in status on the Conductor's roster, by name."""
    return {t["name"]: t["signIn"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]}


def test_a_traveler_shows_as_signed_in_once_they_open_the_trip(api: Api, trip_id: str):
    api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Theo", "email": "theo@example.com"})
    assert sign_in_on_roster(api, trip_id)["Theo"] == "notSignedIn"

    api("GET", f"/api/trips/{trip_id}", claims=THEO)

    assert sign_in_on_roster(api, trip_id)["Theo"] == "signedIn"


def add(api: Api, trip_id: str, name: str, email: str | None = None) -> str:
    """Add a Traveler and return their ID."""
    body = {"name": name} | ({"email": email} if email else {})
    travelers = api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body=body).body["travelers"]
    return next(t["id"] for t in travelers if t["name"] == name)


def test_the_conductor_previewing_as_a_traveler_doesnt_sign_them_in(api: Api, trip_id: str):
    theo = add(api, trip_id, "Theo", "theo@example.com")

    previewed = api("GET", f"/api/trips/{trip_id}", claims=OWNER, headers={"X-Preview-As": theo})

    assert previewed.status == 200
    assert sign_in_on_roster(api, trip_id)["Theo"] == "notSignedIn"


def change_email(api: Api, trip_id: str, traveler_id: str, email: str):
    return api("PATCH", f"/api/trips/{trip_id}/travelers/{traveler_id}", claims=OWNER, body={"email": email})


def test_a_signed_in_travelers_email_is_locked(api: Api, accounts: FakeAccounts, trip_id: str):
    theo = add(api, trip_id, "Theo", "theo@example.com")
    api("GET", f"/api/trips/{trip_id}", claims=THEO)

    response = change_email(api, trip_id, theo, "theodore@example.com")

    assert response.status == 400
    assert response.body == {"error": "their email is locked because they've signed in"}
    travelers = api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]
    assert next(t["email"] for t in travelers if t["id"] == theo) == "theo@example.com"
    assert "theodore@example.com" not in accounts.ids


def test_a_signed_in_traveler_can_still_be_renamed_and_deactivated(api: Api, trip_id: str):
    theo = add(api, trip_id, "Theo", "theo@example.com")
    api("GET", f"/api/trips/{trip_id}", claims=THEO)

    response = api(
        "PATCH",
        f"/api/trips/{trip_id}/travelers/{theo}",
        claims=OWNER,
        # Sending their email unchanged, as a form might, isn't changing it.
        body={"name": "Theodore", "active": False, "email": "theo@example.com"},
    )

    assert response.status == 200
    assert [t["name"] for t in response.body["roster"]] == ["Olivia"]


def test_the_email_of_a_traveler_who_hasnt_signed_in_can_still_change(api: Api, trip_id: str):
    theo = add(api, trip_id, "Theo", "theo@exmaple.com")

    response = change_email(api, trip_id, theo, "theo@example.com")

    assert response.status == 200
    assert api("GET", f"/api/trips/{trip_id}", claims=THEO).status == 200


def test_the_conductor_is_signed_in_from_creating_the_trip(api: Api, accounts: FakeAccounts):
    created = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body

    assert [(t["name"], t["signIn"]) for t in created["travelers"]] == [("Olivia", "signedIn")]


def test_a_traveler_added_by_name_only_has_no_email_yet(api: Api, trip_id: str):
    add(api, trip_id, "Sam")

    assert sign_in_on_roster(api, trip_id)["Sam"] == "noEmail"
