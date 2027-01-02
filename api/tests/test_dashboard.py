"""The Conductor dashboard: the Trip's overall position, for its Conductor only.

Totals and per-Traveler rows are worked out from the money module on every
read, never stored.
"""

import pytest
from conftest import Api, FakeAccounts
from test_repayments import EUROPE, MAX, OWNER, THEO, add_expense, repay


@pytest.fixture(autouse=True)
def conductors(monkeypatch):
    monkeypatch.setenv("CONDUCTOR_EMAILS", "owner@example.com")


@pytest.fixture
def trip_id(api: Api, accounts: FakeAccounts) -> str:
    """A Trip with Olivia (the Conductor), Theo, Max and Uma."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    for name in ["Theo", "Max", "Uma"]:
        api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": name, "email": f"{name.lower()}@example.com"})
    return trip_id


@pytest.fixture
def who(api: Api, trip_id: str) -> dict[str, str]:
    """Each Traveler's ID by name."""
    return {t["name"]: t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]}


def dashboard(api: Api, trip_id: str) -> dict:
    response = api("GET", f"/api/trips/{trip_id}/dashboard", claims=OWNER)
    assert response.status == 200, response.body
    return response.body


def test_the_conductor_sees_the_trips_totals(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Olivia"], 100_00), (who["Theo"], 100_00), (who["Max"], 100_00)], "Hotel")
    add_expense(api, trip_id, [(who["Olivia"], 40_00)], "Olivia's train")
    repay(api, trip_id, who["Theo"], 60_00)
    repay(api, trip_id, who["Max"], 130_00)  # 30.00 more than Max owes: the Conductor owes Max 30.00

    totals = dashboard(api, trip_id)["totals"]

    assert totals == {
        "totalCharged": 340_00,
        "conductorShares": 140_00,
        "owedByOthers": 200_00,
        "received": 190_00,
        # Only Theo still owes. What the Conductor owes Max doesn't reduce what Theo owes.
        "outstanding": 40_00,
    }


def test_one_row_per_traveler_other_than_the_conductor_deactivated_ones_included(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Olivia"], 100_00), (who["Theo"], 100_00), (who["Max"], 100_00)], "Hotel")
    repay(api, trip_id, who["Theo"], 60_00)
    repay(api, trip_id, who["Max"], 130_00)
    deactivated = api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Max']}", claims=OWNER, body={"active": False})
    assert deactivated.status == 200, deactivated.body

    rows = dashboard(api, trip_id)["travelers"]

    assert rows == [
        {"travelerId": who["Max"], "name": "Max", "active": False, "signIn": "notSignedIn", "shares": 100_00, "repaid": 130_00, "conductorShares": 0, "conductorRepaid": 0, "balance": -30_00},
        {"travelerId": who["Theo"], "name": "Theo", "active": True, "signIn": "notSignedIn", "shares": 100_00, "repaid": 60_00, "conductorShares": 0, "conductorRepaid": 0, "balance": 40_00},
        # No Shares and no Repayments yet: no status.
        {"travelerId": who["Uma"], "name": "Uma", "active": True, "signIn": "notSignedIn", "shares": 0, "repaid": 0, "conductorShares": 0, "conductorRepaid": 0, "balance": 0},
    ]
    assert who["Olivia"] not in {row["travelerId"] for row in rows}


def test_totals_follow_edits_and_deletes(api: Api, trip_id: str, who):
    expenses = f"/api/trips/{trip_id}/expenses"
    repayments = f"/api/trips/{trip_id}/repayments"
    hotel = add_expense(api, trip_id, [(who["Olivia"], 100_00), (who["Theo"], 100_00), (who["Max"], 100_00)], "Hotel")
    flights = add_expense(api, trip_id, [(who["Theo"], 250_00), (who["Max"], 250_00)], "Flights")
    typo = repay(api, trip_id, who["Theo"], 1_000_00)  # meant 100.00
    mistake = repay(api, trip_id, who["Max"], 50_00)  # never happened
    repay(api, trip_id, who["Max"], 80_00)

    # The hotel came in cheaper, and Uma joined it.
    edited = api(
        "PUT",
        f"{expenses}/{hotel['id']}",
        claims=OWNER,
        body={
            "description": "Hotel",
            "dateCharged": "2027-01-10",
            "total": 240_00,
            "category": "Lodging",
            "shares": [{"travelerId": who[n], "amount": 60_00} for n in ["Olivia", "Theo", "Max", "Uma"]],
        },
    )
    assert edited.status == 200, edited.body
    assert api("DELETE", f"{expenses}/{flights['id']}", claims=OWNER).status == 200
    fixed = api("PUT", f"{repayments}/{typo['id']}", claims=OWNER, body={"travelerId": who["Theo"], "amount": 100_00, "date": "2027-02-01"})
    assert fixed.status == 200, fixed.body
    assert api("DELETE", f"{repayments}/{mistake['id']}", claims=OWNER).status == 200

    body = dashboard(api, trip_id)

    assert body["totals"] == {
        "totalCharged": 240_00,
        "conductorShares": 60_00,
        "owedByOthers": 180_00,
        "received": 180_00,
        # Only Uma owes. What the Conductor owes Theo (40.00) and Max (20.00) doesn't offset it.
        "outstanding": 60_00,
    }
    assert {row["name"]: row["balance"] for row in body["travelers"]} == {"Max": -20_00, "Theo": -40_00, "Uma": 60_00}


def test_a_traveler_requesting_the_dashboard_gets_an_error_and_no_data(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Olivia"], 100_00), (who["Theo"], 100_00), (who["Max"], 100_00)], "Hotel")
    repay(api, trip_id, who["Max"], 100_00)

    for claims in [THEO, MAX]:
        response = api("GET", f"/api/trips/{trip_id}/dashboard", claims=claims)

        assert response.status == 403
        assert response.body == {"error": "only the Conductor can do that"}


def test_each_row_says_whether_the_traveler_has_signed_in(api: Api, trip_id: str):
    api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Sam"})
    api("GET", f"/api/trips/{trip_id}", claims=THEO)

    rows = dashboard(api, trip_id)["travelers"]

    assert [(r["name"], r["signIn"]) for r in rows] == [
        ("Max", "notSignedIn"),
        ("Sam", "noEmail"),
        ("Theo", "signedIn"),
        ("Uma", "notSignedIn"),
    ]
