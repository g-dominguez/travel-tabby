"""Linking an Expense to a Stop (its lodging) or a Plan (a boat tour), ADR 0008.

The Add/Edit Expense form sends an optional stopId or planId. The link is
one-to-one: a Stop or Plan has at most one Expense, and an Expense links to at
most one Stop or Plan. A linked Stop or Plan carries an `expense` field with
the Expense's total and the viewer's Share, but only for the Conductor and for
Travelers who have a Share in it. Anyone else sees the Stop or Plan without it:
the API leaves the field out, so the price can't leak through the UI.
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
    """A Trip from June 1 to 15, 2027, with Olivia (the Conductor), Theo and Max."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    for name in ["Theo", "Max"]:
        api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": name, "email": f"{name.lower()}@example.com"})
    return trip_id


@pytest.fixture
def who(api: Api, trip_id: str) -> dict[str, str]:
    """Each Traveler's ID by name."""
    return {t["name"]: t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]}


@pytest.fixture
def lisbon(api: Api, trip_id: str) -> str:
    """A Stop in Lisbon, June 1 to 5."""
    body = {"name": "Lisbon", "arrivalDate": "2027-06-01", "departureDate": "2027-06-05"}
    return api("POST", f"/api/trips/{trip_id}/stops", claims=OWNER, body=body).body["id"]


def expense(description: str, total: int, even_among: list[str], **link) -> dict:
    """An Add/Edit Expense body split evenly, with any stopId or planId given."""
    return {
        "description": description,
        "dateCharged": "2027-01-10",
        "total": total,
        "category": "Lodging",
        "privateNote": "Paid with the travel card",
        "evenAmong": even_among,
        **link,
    }


def add_expense(api: Api, trip_id: str, body: dict):
    return api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=body)


def stop_named(api: Api, trip_id: str, name: str, claims: dict = OWNER, headers: dict | None = None) -> dict:
    stops = api("GET", f"/api/trips/{trip_id}/stops", claims=claims, headers=headers).body["stops"]
    return next(s for s in stops if s["name"] == name)


def test_the_conductor_links_an_expense_to_a_stop_and_the_stop_shows_its_price(api: Api, trip_id: str, who, lisbon: str):
    added = add_expense(api, trip_id, expense("Lisbon apartment", 900_00, [who["Olivia"], who["Theo"], who["Max"]], stopId=lisbon))

    assert added.status == 201, added.body
    assert added.body["stopId"] == lisbon
    assert stop_named(api, trip_id, "Lisbon")["expense"] == {
        "id": added.body["id"],
        "description": "Lisbon apartment",
        "total": 900_00,
        "myShare": 300_00,
    }


def test_a_traveler_sees_the_price_only_with_a_share_in_it(api: Api, trip_id: str, who, lisbon: str):
    added = add_expense(api, trip_id, expense("Lisbon apartment", 600_00, [who["Olivia"], who["Theo"]], stopId=lisbon)).body

    assert stop_named(api, trip_id, "Lisbon", claims=THEO)["expense"] == {
        "id": added["id"],
        "description": "Lisbon apartment",
        "total": 600_00,
        "myShare": 300_00,
    }
    seen_by_max = stop_named(api, trip_id, "Lisbon", claims=MAX)
    assert seen_by_max == {"id": lisbon, "name": "Lisbon", "arrivalDate": "2027-06-01", "departureDate": "2027-06-05", "groupDetails": {}}


def plan_titled(api: Api, trip_id: str, title: str, claims: dict = OWNER, headers: dict | None = None) -> dict:
    plans = api("GET", f"/api/trips/{trip_id}/plans", claims=claims, headers=headers).body["plans"]
    return next(p for p in plans if p["title"] == title)


@pytest.fixture
def boat_tour(api: Api, trip_id: str) -> str:
    """A Plan for a boat tour on June 3, not paid for yet."""
    return api("POST", f"/api/trips/{trip_id}/plans", claims=OWNER, body={"title": "Boat tour", "date": "2027-06-03"}).body["id"]


def test_a_plan_made_before_its_expense_is_linked_later_by_editing_the_expense(api: Api, trip_id: str, who, boat_tour: str):
    tour = expense("Boat tour", 120_00, [who["Theo"], who["Max"]])
    added = add_expense(api, trip_id, tour).body
    assert "expense" not in plan_titled(api, trip_id, "Boat tour")

    edited = api("PUT", f"/api/trips/{trip_id}/expenses/{added['id']}", claims=OWNER, body=tour | {"planId": boat_tour})

    assert edited.status == 200, edited.body
    assert edited.body["planId"] == boat_tour
    assert plan_titled(api, trip_id, "Boat tour", claims=MAX)["expense"] == {
        "id": added["id"],
        "description": "Boat tour",
        "total": 120_00,
        "myShare": 60_00,
    }
    # The Conductor has no Share in it, but sees the price on every linked Plan.
    assert plan_titled(api, trip_id, "Boat tour")["expense"] == {"id": added["id"], "description": "Boat tour", "total": 120_00}


def test_a_stop_or_plan_already_linked_refuses_a_second_expense(api: Api, trip_id: str, who, lisbon: str, boat_tour: str):
    everyone = [who["Olivia"], who["Theo"], who["Max"]]
    apartment = add_expense(api, trip_id, expense("Lisbon apartment", 900_00, everyone, stopId=lisbon)).body
    tour = add_expense(api, trip_id, expense("Boat tour", 120_00, everyone, planId=boat_tour)).body

    second_stop = add_expense(api, trip_id, expense("Lisbon hotel", 300_00, everyone, stopId=lisbon))
    second_plan = add_expense(api, trip_id, expense("Boat tour again", 60_00, everyone, planId=boat_tour))

    assert second_stop.status == 400
    assert second_stop.body == {"error": "Lisbon already has an Expense: Lisbon apartment"}
    assert second_plan.status == 400
    assert second_plan.body == {"error": "Boat tour already has an Expense: Boat tour"}
    assert len(api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"]) == 2
    assert stop_named(api, trip_id, "Lisbon")["expense"]["id"] == apartment["id"]
    assert plan_titled(api, trip_id, "Boat tour")["expense"]["id"] == tour["id"]


@pytest.fixture
def porto(api: Api, trip_id: str) -> str:
    """A Stop in Porto, June 5 to 9, right after Lisbon."""
    body = {"name": "Porto", "arrivalDate": "2027-06-05", "departureDate": "2027-06-09"}
    return api("POST", f"/api/trips/{trip_id}/stops", claims=OWNER, body=body).body["id"]


def test_moving_an_expenses_link_frees_the_stop_it_was_on(api: Api, trip_id: str, who, lisbon: str, porto: str):
    everyone = [who["Olivia"], who["Theo"], who["Max"]]
    hotel = expense("Hotel", 300_00, everyone)
    added = add_expense(api, trip_id, hotel | {"stopId": lisbon}).body

    moved = api("PUT", f"/api/trips/{trip_id}/expenses/{added['id']}", claims=OWNER, body=hotel | {"stopId": porto})
    apartment = add_expense(api, trip_id, expense("Lisbon apartment", 900_00, everyone, stopId=lisbon))

    assert moved.status == 200, moved.body
    assert apartment.status == 201, apartment.body
    assert stop_named(api, trip_id, "Porto")["expense"]["id"] == added["id"]
    assert stop_named(api, trip_id, "Lisbon")["expense"]["id"] == apartment.body["id"]


def test_deleting_a_linked_stop_or_plan_keeps_the_expense_and_drops_only_the_link(api: Api, trip_id: str, who, lisbon: str, boat_tour: str):
    everyone = [who["Olivia"], who["Theo"], who["Max"]]
    apartment = add_expense(api, trip_id, expense("Lisbon apartment", 900_00, everyone, stopId=lisbon)).body
    tour = add_expense(api, trip_id, expense("Boat tour", 120_00, everyone, planId=boat_tour)).body

    assert api("DELETE", f"/api/trips/{trip_id}/stops/{lisbon}", claims=OWNER).status == 200
    assert api("DELETE", f"/api/trips/{trip_id}/plans/{boat_tour}", claims=OWNER).status == 200

    kept = {e["id"]: e for e in api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"]}
    assert set(kept) == {apartment["id"], tour["id"]}
    assert "stopId" not in kept[apartment["id"]]
    assert "planId" not in kept[tour["id"]]
    assert kept[apartment["id"]]["shares"] == apartment["shares"]
    assert kept[tour["id"]]["shares"] == tour["shares"]


def test_deleting_a_linked_expense_keeps_the_stop_free_for_another(api: Api, trip_id: str, who, lisbon: str):
    everyone = [who["Olivia"], who["Theo"], who["Max"]]
    hotel = add_expense(api, trip_id, expense("Hotel", 300_00, everyone, stopId=lisbon)).body

    assert api("DELETE", f"/api/trips/{trip_id}/expenses/{hotel['id']}", claims=OWNER).status == 200

    assert "expense" not in stop_named(api, trip_id, "Lisbon")
    assert add_expense(api, trip_id, expense("Lisbon apartment", 900_00, everyone, stopId=lisbon)).status == 201


def test_editing_a_linked_stop_or_plan_keeps_its_expense(api: Api, trip_id: str, who, lisbon: str, boat_tour: str):
    everyone = [who["Olivia"], who["Theo"], who["Max"]]
    apartment = add_expense(api, trip_id, expense("Lisbon apartment", 900_00, everyone, stopId=lisbon)).body
    tour = add_expense(api, trip_id, expense("Boat tour", 120_00, everyone, planId=boat_tour)).body

    stop = api("PUT", f"/api/trips/{trip_id}/stops/{lisbon}", claims=OWNER, body={"name": "Lisboa", "arrivalDate": "2027-06-01", "departureDate": "2027-06-04"})
    details = api("PUT", f"/api/trips/{trip_id}/stops/{lisbon}/group-details", claims=OWNER, body={"wifiName": "Casa"})
    plan = api("PUT", f"/api/trips/{trip_id}/plans/{boat_tour}", claims=OWNER, body={"title": "Sunset boat tour", "date": "2027-06-04"})

    # Each edit answers with the Stop or Plan as the list shows it, price included.
    assert stop.body == stop_named(api, trip_id, "Lisboa") | {"groupDetails": {}}
    assert details.body == stop_named(api, trip_id, "Lisboa")
    assert plan.body == plan_titled(api, trip_id, "Sunset boat tour")

    assert stop_named(api, trip_id, "Lisboa")["expense"]["id"] == apartment["id"]
    assert plan_titled(api, trip_id, "Sunset boat tour")["expense"]["id"] == tour["id"]
    # Still one-to-one after the edits: the edited Stop and Plan still refuse a second Expense.
    assert add_expense(api, trip_id, expense("Hotel", 300_00, everyone, stopId=lisbon)).status == 400
    assert add_expense(api, trip_id, expense("Another tour", 60_00, everyone, planId=boat_tour)).status == 400
    assert api("DELETE", f"/api/trips/{trip_id}/expenses/{tour['id']}", claims=OWNER).status == 200
    assert add_expense(api, trip_id, expense("Another tour", 60_00, everyone, planId=boat_tour)).status == 201


@pytest.mark.parametrize(
    ("link", "error"),
    [
        ({"stopId": "LISBON", "planId": "BOAT"}, "link to a Stop or a Plan, not both"),
        ({"stopId": "no-such-stop"}, "There's no such Stop on this Trip"),
        ({"planId": "no-such-plan"}, "There's no such Plan on this Trip"),
        ({"stopId": 42}, "stopId must be text"),
    ],
)
def test_a_link_that_cant_be_made_is_refused(api: Api, trip_id: str, who, lisbon: str, boat_tour: str, link: dict, error: str):
    link = {k: {"LISBON": lisbon, "BOAT": boat_tour}.get(v, v) for k, v in link.items()}

    refused = add_expense(api, trip_id, expense("Hotel", 300_00, [who["Olivia"]], **link))

    assert refused.status == 400
    assert refused.body == {"error": error}
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == []


def test_previewing_as_a_traveler_shows_a_linked_price_exactly_as_they_see_it(api: Api, trip_id: str, who, lisbon: str, boat_tour: str):
    add_expense(api, trip_id, expense("Lisbon apartment", 600_00, [who["Olivia"], who["Theo"]], stopId=lisbon))
    add_expense(api, trip_id, expense("Boat tour", 120_00, [who["Theo"], who["Max"]], planId=boat_tour))

    for name, claims in [("Theo", THEO), ("Max", MAX)]:
        preview = {"X-Preview-As": who[name]}
        assert stop_named(api, trip_id, "Lisbon", headers=preview) == stop_named(api, trip_id, "Lisbon", claims=claims)
        assert plan_titled(api, trip_id, "Boat tour", headers=preview) == plan_titled(api, trip_id, "Boat tour", claims=claims)
    assert "expense" not in stop_named(api, trip_id, "Lisbon", headers={"X-Preview-As": who["Max"]})
