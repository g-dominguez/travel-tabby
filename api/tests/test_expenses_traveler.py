"""Expenses, a Traveler's side: they see the Expenses they have a Share in, and nothing else.

A Traveler sees each such Expense's total and their own Share, never anyone
else's Share or the Conductor's private note. The response has no field for
those at all, so they can't leak by accident.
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
    """A Trip with Olivia (the Conductor), Max and Theo."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    for name in ["Theo", "Max"]:
        api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": name, "email": f"{name.lower()}@example.com"})
    return trip_id


@pytest.fixture
def who(api: Api, trip_id: str) -> dict[str, str]:
    """Each Traveler's ID by name."""
    return {t["name"]: t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]}


def add_expense(api: Api, trip_id: str, description: str, category: str, total: int, shares: list[tuple[str, int]]) -> dict:
    """The Conductor adds an Expense with these Shares (Traveler ID, cents)."""
    response = api(
        "POST",
        f"/api/trips/{trip_id}/expenses",
        claims=OWNER,
        body={
            "description": description,
            "dateCharged": "2027-01-10",
            "total": total,
            "category": category,
            "bookingRef": f"ref for {description}",
            "privateNote": "Paid with the travel card",
            "shares": [{"travelerId": t, "amount": a} for t, a in shares],
        },
    )
    assert response.status == 201, response.body
    return response.body


def test_a_traveler_sees_only_expenses_they_have_a_share_in_with_only_their_own_share(api: Api, trip_id: str, who):
    hotel = add_expense(api, trip_id, "Hotel", "Lodging", 300_00, [(who["Olivia"], 100_00), (who["Max"], 100_00), (who["Theo"], 100_00)])
    add_expense(api, trip_id, "Max's flight", "Flights", 450_00, [(who["Max"], 450_00)])

    listed = api("GET", f"/api/trips/{trip_id}/expenses", claims=THEO)

    assert listed.status == 200
    assert listed.body["expenses"] == [
        {
            "id": hotel["id"],
            "description": "Hotel",
            "dateCharged": "2027-01-10",
            "category": "Lodging",
            "total": 300_00,
            "myShare": 100_00,
            "shares": [{"travelerId": who["Theo"], "name": "Theo", "amount": 100_00}],  # only his own
            "paidBy": {"travelerId": who["Olivia"], "name": "Olivia"},
            "bookingRef": "ref for Hotel",
            "lastUpdated": hotel["lastUpdated"],
        }
    ]


def test_a_travelers_shares_are_broken_down_by_category_and_add_up_to_their_total(api: Api, trip_id: str, who):
    add_expense(api, trip_id, "Train", "Trains", 81_00, [(who["Theo"], 40_50), (who["Max"], 40_50)])
    add_expense(api, trip_id, "Hotel", "Lodging", 300_00, [(who["Olivia"], 200_00), (who["Theo"], 100_00)])
    add_expense(api, trip_id, "Kayaks", "Activities", 20_00, [(who["Theo"], 20_00)])
    add_expense(api, trip_id, "Hostel", "Lodging", 50_00, [(who["Theo"], 50_00)])
    add_expense(api, trip_id, "Dinner", "Food", 60_00, [(who["Olivia"], 30_00), (who["Theo"], 30_00)])
    add_expense(api, trip_id, "Max's flight", "Flights", 450_00, [(who["Max"], 450_00)])

    listed = api("GET", f"/api/trips/{trip_id}/expenses", claims=THEO).body

    # In the fixed Category order, only Categories Theo has a Share in. Max's flight doesn't count.
    assert listed["byCategory"] == [
        {"category": "Lodging", "amount": 150_00},
        {"category": "Trains", "amount": 40_50},
        {"category": "Activities", "amount": 20_00},
        {"category": "Food", "amount": 30_00},
    ]
    assert sum(c["amount"] for c in listed["byCategory"]) == sum(e["myShare"] for e in listed["expenses"]) == 240_50


def test_a_traveler_gets_an_expense_they_have_a_share_in_and_not_found_for_any_other(api: Api, trip_id: str, who):
    hotel = add_expense(api, trip_id, "Hotel", "Lodging", 300_00, [(who["Olivia"], 200_00), (who["Theo"], 100_00)])
    flight = add_expense(api, trip_id, "Max's flight", "Flights", 450_00, [(who["Max"], 450_00)])
    path = f"/api/trips/{trip_id}/expenses"

    mine = api("GET", f"{path}/{hotel['id']}", claims=THEO)
    not_mine = api("GET", f"{path}/{flight['id']}", claims=THEO)
    missing = api("GET", f"{path}/no-such-expense", claims=THEO)

    assert mine.status == 200
    assert mine.body == api("GET", path, claims=THEO).body["expenses"][0]
    # Exactly as for an Expense that doesn't exist, so Theo can't tell whether it does.
    assert (not_mine.status, not_mine.body) == (missing.status, missing.body) == (404, {"error": "not found"})


def test_the_conductor_gets_any_expense_in_full(api: Api, trip_id: str, who):
    flight = add_expense(api, trip_id, "Max's flight", "Flights", 450_00, [(who["Max"], 450_00)])

    got = api("GET", f"/api/trips/{trip_id}/expenses/{flight['id']}", claims=OWNER)

    assert (got.status, got.body) == (200, flight)


OUTSIDER = {"sub": "sub-9", "email": "eve@example.com", "email_verified": "true"}


def test_someone_not_on_the_trip_gets_not_found_for_its_expenses(api: Api, trip_id: str, who):
    hotel = add_expense(api, trip_id, "Hotel", "Lodging", 300_00, [(who["Olivia"], 300_00)])
    path = f"/api/trips/{trip_id}/expenses"

    for url in [path, f"{path}/{hotel['id']}"]:
        assert api("GET", url, claims=OUTSIDER).status == 404, url


def test_no_response_to_a_traveler_carries_another_travelers_share_or_a_private_note(api: Api, trip_id: str, who):
    shared = add_expense(api, trip_id, "Hotel", "Lodging", 300_00, [(who["Olivia"], 123_45), (who["Max"], 98_76), (who["Theo"], 77_79)])
    not_theirs = add_expense(api, trip_id, "Max's flight", "Flights", 450_00, [(who["Max"], 450_00)])
    trip = f"/api/trips/{trip_id}"

    for path in [trip, f"{trip}/expenses", f"{trip}/expenses/{shared['id']}", f"{trip}/expenses/{not_theirs['id']}"]:
        raw = str(api("GET", path, claims=THEO).body)

        assert "Paid with the travel card" not in raw, path
        assert "privateNote" not in raw, path
        # Olivia paid the Hotel, so she appears as its Payer (ADR 0012). Max only has a Share, so he never
        # appears in an Expense. The Trip's roster names everyone active, with their IDs, to split with.
        if path != trip:
            assert who["Max"] not in raw, path
        for amount in [123_45, 98_76, 450_00]:
            assert str(amount) not in raw, (path, amount)
