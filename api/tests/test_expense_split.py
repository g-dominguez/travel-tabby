"""Working out an Expense's Shares before saving it.

While the Conductor fills in the Add/Edit Expense form, the form asks the
server how the total would be split, so the Conductor sees what each Traveler
will owe before pressing Save. The server runs the same split and checks as
saving does, so the money rule lives in one place, and saves nothing.

The body is just the money side: total, plus evenAmong or shares, plus
expenseId when the form is editing an existing Expense.
"""

import pytest
from conftest import Api, FakeAccounts

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
THEO = {"sub": "sub-1", "email": "theo@example.com", "email_verified": "true"}
OUTSIDER = {"sub": "sub-9", "email": "eve@example.com", "email_verified": "true"}

EUROPE = {
    "name": "Europe 2027",
    "startDate": "2027-06-01",
    "endDate": "2027-06-15",
    "currency": "USD",
    "howToPay": "Venmo @owner",
    "conductorName": "Olivia",
}

HOTEL = {
    "description": "Hotel in Lisbon",
    "dateCharged": "2027-01-10",
    "total": 100_00,
    "category": "Lodging",
}


@pytest.fixture(autouse=True)
def conductors(monkeypatch):
    monkeypatch.setenv("CONDUCTOR_EMAILS", "owner@example.com")


@pytest.fixture
def trip_id(api: Api, accounts: FakeAccounts) -> str:
    """A Trip with Olivia (the Conductor), Max and Theo."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    for name in ["Theo", "Max"]:
        api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": name, "email": f"{name.lower()}@example.com"})
    return trip_id


def ids(api: Api, trip_id: str) -> dict[str, str]:
    """Each Traveler's ID by name."""
    return {t["name"]: t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]}


def shares(body: dict) -> list[tuple[str, int]]:
    return [(s["name"], s["amount"]) for s in body["shares"]]


def split(api: Api, trip_id: str, claims: dict = OWNER, **body):
    return api("POST", f"/api/trips/{trip_id}/expenses/split", claims=claims, body=body)


def test_an_even_split_gives_the_shares_saving_would_leftover_cents_included(api: Api, trip_id: str):
    everyone = list(ids(api, trip_id).values())

    worked_out = split(api, trip_id, total=125_00, evenAmong=everyone)

    assert worked_out.status == 200
    # 125.00 three ways: 41.66 each, and the Conductor absorbs the 2 leftover cents.
    assert shares(worked_out.body) == [("Olivia", 41_68), ("Max", 41_66), ("Theo", 41_66)]
    saved = api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=HOTEL | {"total": 125_00, "evenAmong": everyone})
    assert worked_out.body["shares"] == saved.body["shares"]


def test_working_out_a_split_saves_nothing(api: Api, trip_id: str):
    who = ids(api, trip_id)
    existing = api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=HOTEL | {"evenAmong": list(who.values())}).body
    before = api("GET", f"/api/trips/{trip_id}/dashboard", claims=OWNER).body

    split(api, trip_id, total=500_00, evenAmong=[who["Theo"]])
    split(api, trip_id, total=500_00, evenAmong=[who["Max"]], expenseId=existing["id"])

    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == [existing]
    assert api("GET", f"/api/trips/{trip_id}/dashboard", claims=OWNER).body == before


@pytest.mark.parametrize(
    ("body", "error"),
    [
        ({"evenAmong": ["Theo"]}, "total is required"),
        ({"total": 0, "evenAmong": ["Theo"]}, "total must be a positive whole number of cents"),
        ({"total": "100", "evenAmong": ["Theo"]}, "total must be a positive whole number of cents"),
        ({"total": 100_00}, "send evenAmong or shares"),
        ({"total": 100_00, "evenAmong": []}, "An Expense needs at least one Share"),
        ({"total": 100_00, "evenAmong": ["Theo", "nobody"]}, "Shares can only go to Travelers on this Trip"),
        ({"total": 100_00, "evenAmong": ["Max"]}, "Max is deactivated, so can't get a new Share"),
        ({"total": 250_00, "shares": [{"travelerId": "Theo", "amount": 200_00}, {"travelerId": "Olivia", "amount": 40_00}]},
         "Shares add up to 240.00, but the total is 250.00"),
    ],
)
def test_a_split_that_breaks_a_rule_is_refused_with_the_same_reason_as_saving(api: Api, trip_id: str, body: dict, error: str):
    """Max is deactivated before each case."""
    who = ids(api, trip_id)
    api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Max']}", claims=OWNER, body={"active": False})
    body = resolve(body, who)

    worked_out = split(api, trip_id, **body)
    everything_but_the_money = {k: v for k, v in HOTEL.items() if k != "total"}
    saved = api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=everything_but_the_money | body)

    assert (worked_out.status, worked_out.body) == (400, {"error": error})
    assert (saved.status, saved.body) == (400, {"error": error})


def resolve(value, who: dict[str, str]):
    """Swap Traveler names written in a test's request for their IDs."""
    if isinstance(value, list):
        return [resolve(v, who) for v in value]
    if isinstance(value, dict):
        return {k: who.get(v, v) if k == "travelerId" else resolve(v, who) for k, v in value.items()}
    return who.get(value, value) if isinstance(value, str) else value


def test_on_an_edit_a_deactivated_traveler_keeps_the_share_they_already_had(api: Api, trip_id: str):
    who = ids(api, trip_id)
    everyone = list(who.values())
    existing = api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=HOTEL | {"evenAmong": everyone}).body
    other = api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=HOTEL | {"evenAmong": [who["Olivia"]]}).body
    api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Max']}", claims=OWNER, body={"active": False})

    kept = split(api, trip_id, total=99_00, evenAmong=everyone, expenseId=existing["id"])
    assert kept.status == 200
    assert shares(kept.body) == [("Olivia", 33_00), ("Max", 33_00), ("Theo", 33_00)]

    # Max never had a Share in the other Expense, so can't get one there.
    refused = split(api, trip_id, total=99_00, evenAmong=everyone, expenseId=other["id"])
    assert (refused.status, refused.body) == (400, {"error": "Max is deactivated, so can't get a new Share"})


def test_splitting_for_an_unknown_expense_is_not_found(api: Api, trip_id: str):
    response = split(api, trip_id, total=100_00, evenAmong=list(ids(api, trip_id).values()), expenseId="nope")

    assert response.status == 404


@pytest.mark.parametrize(("claims", "status"), [(THEO, 403), (OUTSIDER, 404)])
def test_only_the_conductor_can_work_out_a_split(api: Api, trip_id: str, claims: dict, status: int):
    response = split(api, trip_id, claims=claims, total=100_00, evenAmong=list(ids(api, trip_id).values()))

    assert response.status == status
