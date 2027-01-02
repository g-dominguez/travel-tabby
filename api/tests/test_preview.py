"""Preview as Traveler: the Conductor sees the app exactly as one Traveler does, read-only.

A preview is a request from the Conductor carrying an X-Preview-As header with
a Traveler's ID. The API then answers as if that Traveler had signed in
themselves, through the same code, and refuses every write.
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


def as_theo(who: dict[str, str]) -> dict[str, str]:
    return {"X-Preview-As": who["Theo"]}


def test_previewing_a_traveler_shows_the_trip_exactly_as_they_see_it(api: Api, trip_id: str, who):
    previewed = api("GET", f"/api/trips/{trip_id}", claims=OWNER, headers=as_theo(who))
    signed_in = api("GET", f"/api/trips/{trip_id}", claims=THEO)

    assert previewed.status == 200
    # The same Trip, except that a preview is read-only, so it offers no write buttons.
    assert previewed.body["viewer"] == {"isConductor": False, "travelerId": who["Theo"], "canWrite": False}
    assert signed_in.body["viewer"] == {"isConductor": False, "travelerId": who["Theo"], "canWrite": True}
    assert {**previewed.body, "viewer": None} == {**signed_in.body, "viewer": None}
    assert "travelers" not in previewed.body


@pytest.fixture
def money(api: Api, trip_id: str, who) -> dict[str, str]:
    """A shared Hotel, a flight only Max has a Share in, and a Repayment each from Theo and Max."""

    def add(path: str, body: dict) -> str:
        response = api("POST", f"/api/trips/{trip_id}/{path}", claims=OWNER, body=body)
        assert response.status == 201, response.body
        return response.body["id"]

    def expense(description: str, shares: list[tuple[str, int]]) -> dict:
        return {
            "description": description,
            "dateCharged": "2027-01-10",
            "total": sum(a for _, a in shares),
            "category": "Lodging",
            "privateNote": "Paid with the travel card",
            "shares": [{"travelerId": who[t], "amount": a} for t, a in shares],
        }

    def repayment(name: str, amount: int) -> dict:
        return {"travelerId": who[name], "amount": amount, "date": "2027-02-01", "method": "Venmo"}

    return {
        "hotel": add("expenses", expense("Hotel", [("Olivia", 100_00), ("Theo", 100_00), ("Max", 100_00)])),
        "flight": add("expenses", expense("Max's flight", [("Max", 450_00)])),
        "theo_paid": add("repayments", repayment("Theo", 40_00)),
        "max_paid": add("repayments", repayment("Max", 90_00)),
    }


@pytest.mark.parametrize(
    "path",
    [
        "expenses",
        "expenses/{hotel}",
        "expenses/{flight}",  # Theo has no Share in it: not-found for both
        "repayments",
        "repayments/{theo_paid}",
        "repayments/{max_paid}",  # Max's, not Theo's: not-found for both
        "balance",
        "dashboard",  # the Conductor's alone: refused for both
    ],
)
def test_every_read_in_a_preview_answers_exactly_as_the_traveler_signed_in(api: Api, trip_id: str, who, money, path):
    url = f"/api/trips/{trip_id}/" + path.format(**money)

    previewed = api("GET", url, claims=OWNER, headers=as_theo(who))
    signed_in = api("GET", url, claims=THEO)

    assert (previewed.status, previewed.body) == (signed_in.status, signed_in.body)


def everything(api: Api, trip_id: str) -> tuple:
    """All the Conductor can see of the Trip, to check nothing changed."""
    return tuple(api("GET", f"/api/trips/{trip_id}{p}", claims=OWNER).body for p in ["", "/expenses", "/repayments"])


@pytest.mark.parametrize(
    "method, path, body",
    [
        ("POST", "/api/trips", EUROPE),
        ("PATCH", "", {"name": "Renamed"}),
        ("POST", "/travelers", {"name": "Zoe", "email": "zoe@example.com"}),
        ("PATCH", "/travelers/{theo}", {"name": "Teddy"}),
        ("POST", "/expenses", {"description": "Train", "dateCharged": "2027-01-11", "total": 30_00, "category": "Trains", "shares": [{"travelerId": "{theo}", "amount": 30_00}]}),
        ("PUT", "/expenses/{hotel}", {"description": "Hotel", "dateCharged": "2027-01-10", "total": 1_00, "category": "Lodging", "shares": [{"travelerId": "{theo}", "amount": 1_00}]}),
        ("DELETE", "/expenses/{hotel}", None),
        ("POST", "/repayments", {"travelerId": "{theo}", "amount": 260_00, "date": "2027-02-02", "method": "Zelle"}),
        ("PUT", "/repayments/{theo_paid}", {"travelerId": "{theo}", "amount": 100_00, "date": "2027-02-01", "method": "Venmo"}),
        ("DELETE", "/repayments/{theo_paid}", None),
    ],
)
def test_every_write_in_a_preview_is_refused_and_changes_nothing(api: Api, trip_id: str, who, money, method, path, body):
    ids = money | {"theo": who["Theo"]}
    url = path.format(**ids) if path.startswith("/api") else f"/api/trips/{trip_id}" + path.format(**ids)
    if body is not None:
        body = {k: _filled(v, ids) for k, v in body.items()}
    before = everything(api, trip_id)

    response = api(method, url, claims=OWNER, body=body, headers=as_theo(who))

    assert response.status == 403
    assert everything(api, trip_id) == before
    assert len(api("GET", "/api/trips", claims=OWNER).body["trips"]) == 1


def _filled(value, ids: dict[str, str]):
    """A request body value with {theo}-style placeholders filled in, inside lists of Shares too."""
    if isinstance(value, str):
        return value.format(**ids)
    if isinstance(value, list):
        return [{k: _filled(v, ids) for k, v in item.items()} for item in value]
    return value


@pytest.mark.parametrize("path", ["", "/balance", "/expenses", "/repayments"])
def test_a_traveler_cannot_preview_anyone(api: Api, trip_id: str, who, money, path):
    response = api("GET", f"/api/trips/{trip_id}{path}", claims=THEO, headers={"X-Preview-As": who["Max"]})

    assert response.status == 403
    assert response.body == {"error": "only the Conductor can preview as a Traveler"}


def test_previewing_someone_who_is_not_on_the_trip_is_not_found(api: Api, trip_id: str):
    response = api("GET", f"/api/trips/{trip_id}", claims=OWNER, headers={"X-Preview-As": "nobody"})

    assert response.status == 404
