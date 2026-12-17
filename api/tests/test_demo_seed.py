"""The demo stage's seed data and its nightly reset.

Each test runs a reset, then looks at the result the way a visitor would:
through the API, signed in as the demo Conductor or the demo Traveler.
"""

from datetime import date

import pytest
from conftest import Api, FakeAccounts

from travel_tabby_api import demo_seed
from travel_tabby_api.trip_details import BadRequest

DEMO_CONDUCTOR = "conductor@demo.example.com"
DEMO_TRAVELER = "traveler@demo.example.com"
CONDUCTOR = {"sub": "sub-1", "email": DEMO_CONDUCTOR, "email_verified": "true"}
TRAVELER = {"sub": "sub-2", "email": DEMO_TRAVELER, "email_verified": "true"}
TODAY = date(2027, 3, 1)


@pytest.fixture(autouse=True)
def demo_stage(monkeypatch, table: str, accounts: FakeAccounts):
    monkeypatch.setenv("STAGE", "demo")
    monkeypatch.setenv("DEMO_CONDUCTOR_EMAIL", DEMO_CONDUCTOR)
    monkeypatch.setenv("DEMO_TRAVELER_EMAIL", DEMO_TRAVELER)
    monkeypatch.setenv("CONDUCTOR_EMAILS", DEMO_CONDUCTOR)


def demo_trip(api: Api, claims: dict) -> str:
    """The Trip the app opens on for this demo user."""
    trips = api("GET", "/api/trips", claims=claims).body["trips"]
    assert trips, "the demo user should be on the seeded Trip"
    return trips[0]["id"]


def test_after_a_reset_the_demo_conductor_sees_a_populated_dashboard(api: Api):
    demo_seed.reset(TODAY)

    trip_id = demo_trip(api, CONDUCTOR)
    response = api("GET", f"/api/trips/{trip_id}/dashboard", claims=CONDUCTOR)

    assert response.status == 200, response.body
    assert response.body["totals"]["totalCharged"] > 0
    assert response.body["totals"]["received"] > 0
    assert len(response.body["travelers"]) >= 4


def test_the_seed_shows_every_repayment_status(api: Api):
    demo_seed.reset(TODAY)

    trip_id = demo_trip(api, CONDUCTOR)
    rows = api("GET", f"/api/trips/{trip_id}/dashboard", claims=CONDUCTOR).body["travelers"]

    # Worked out by hand from the seed's Expenses and Repayments.
    assert {row["name"]: (row["balance"], row["status"]) for row in rows} == {
        "Jamie": (410_61, "Partially paid"),
        "Lena": (629_21, "Unpaid"),
        "Omar": (404_71, "Partially paid"),
        "Priya": (0, "Paid"),
        "Theo": (-30_29, "Credit"),
    }


def test_the_demo_traveler_sees_their_own_expenses_and_balance(api: Api):
    demo_seed.reset(TODAY)

    trip_id = demo_trip(api, TRAVELER)
    expenses = api("GET", f"/api/trips/{trip_id}/expenses", claims=TRAVELER).body["expenses"]
    balance = api("GET", f"/api/trips/{trip_id}/balance", claims=TRAVELER).body

    # Every Expense Jamie has a Share in; not Theo's checked bag.
    assert sorted(e["description"] for e in expenses) == [
        "Apartment in Alfama, 4 nights",
        "Award flights: taxes and fees",
        "Douro Valley wine tour",
        "Guesthouse in Porto, 3 nights",
        "Lisbon to Porto train",
        "Sintra palace tickets",
    ]
    assert (balance["totalShares"], balance["totalRepaid"], balance["balance"], balance["status"]) == (
        810_61,
        400_00,
        410_61,
        "Partially paid",
    )
    assert [r["amount"] for r in balance["repayments"]] == [400_00]


def test_a_reset_wipes_what_visitors_did(api: Api):
    demo_seed.reset(TODAY)
    seeded = demo_trip(api, CONDUCTOR)
    # A visitor, as the demo Conductor, deletes an Expense and creates a Trip of their own.
    doomed = api("GET", f"/api/trips/{seeded}/expenses", claims=CONDUCTOR).body["expenses"][0]["id"]
    api("DELETE", f"/api/trips/{seeded}/expenses/{doomed}", claims=CONDUCTOR)
    api(
        "POST",
        "/api/trips",
        claims=CONDUCTOR,
        body={"name": "Visitor's trip", "startDate": "2027-05-01", "endDate": "2027-05-02", "currency": "USD", "conductorName": "Me"},
    )

    demo_seed.reset(TODAY)

    trips = api("GET", "/api/trips", claims=CONDUCTOR).body["trips"]
    assert [t["name"] for t in trips] == ["Lisbon & Porto"]
    expenses = api("GET", f"/api/trips/{trips[0]['id']}/expenses", claims=CONDUCTOR).body["expenses"]
    assert len(expenses) == 7


def test_a_seed_that_breaks_a_money_rule_leaves_the_demo_as_it_was(api: Api, monkeypatch):
    demo_seed.reset(TODAY)
    good = demo_seed._expense_bodies

    def off_by_a_cent(ids, day):
        bodies = good(ids, day)
        custom = next(b for b in bodies if "shares" in b)
        custom["total"] += 1  # its hand-typed Shares no longer add up to its total
        return bodies

    monkeypatch.setattr(demo_seed, "_expense_bodies", off_by_a_cent)

    with pytest.raises(BadRequest, match="Shares add up to"):
        demo_seed.reset(TODAY)

    trip_id = demo_trip(api, CONDUCTOR)
    assert len(api("GET", f"/api/trips/{trip_id}/expenses", claims=CONDUCTOR).body["expenses"]) == 7


def test_a_reset_makes_sure_both_demo_users_have_a_sign_in_account(api: Api, accounts: FakeAccounts):
    # A visitor could delete their own demo user (Cognito's DeleteUser); the
    # reset asks for each account, which creates it again if it's gone.
    demo_seed.reset(TODAY)

    # Only the demo users: the made-up Travelers never sign in.
    assert set(accounts.ids) == {DEMO_CONDUCTOR, DEMO_TRAVELER}


def test_a_reset_deletes_the_accounts_visitors_made_and_keeps_the_demo_users(api: Api, accounts: FakeAccounts):
    # A visitor, as the demo Conductor, adds a real person as a Traveler:
    # the API makes that person a sign-in account in the demo pool.
    demo_seed.reset(TODAY)
    trip_id = demo_trip(api, CONDUCTOR)
    added = api("POST", f"/api/trips/{trip_id}/travelers", claims=CONDUCTOR, body={"name": "Real", "email": "someone@example.org"})
    assert added.status == 201, added.body
    assert "someone@example.org" in accounts.ids

    summary = demo_seed.handler({}, None)

    assert set(accounts.ids) == {DEMO_CONDUCTOR, DEMO_TRAVELER}
    assert summary["accountsDeleted"] == 1


@pytest.mark.parametrize("stage", ["prod", "test", ""])
def test_a_reset_refuses_to_run_anywhere_but_the_demo(api: Api, monkeypatch, stage: str):
    demo_seed.reset(TODAY)
    monkeypatch.setenv("STAGE", stage)

    with pytest.raises(demo_seed.NotTheDemo):
        demo_seed.reset(TODAY)

    trip_id = demo_trip(api, CONDUCTOR)
    assert len(api("GET", f"/api/trips/{trip_id}/expenses", claims=CONDUCTOR).body["expenses"]) == 7


def test_the_reset_keeps_the_demos_daily_cap_on_model_calls(api: Api, monkeypatch):
    # The reset runs at 3 a.m. Pacific, partway through a UTC day: setting the cap back to
    # zero then would let the demo spend twice its daily cap.
    monkeypatch.setattr("travel_tabby_api.claude.claude", lambda text: "not json")
    demo_seed.reset(TODAY)
    trip_id = demo_trip(api, CONDUCTOR)
    paste = {"text": "Your stay is confirmed!"}
    for _ in range(10):
        assert api("POST", f"/api/trips/{trip_id}/expenses/extract", claims=CONDUCTOR, body=paste).status == 200

    demo_seed.reset(TODAY)

    trip_id = demo_trip(api, CONDUCTOR)
    assert api("POST", f"/api/trips/{trip_id}/expenses/extract", claims=CONDUCTOR, body=paste).status == 429


def itinerary(api: Api, claims: dict) -> tuple[dict, list[dict], list[dict]]:
    """The seeded Trip, its Stops and its Plans, as this demo user sees them."""
    trip_id = demo_trip(api, claims)
    trip = next(t for t in api("GET", "/api/trips", claims=claims).body["trips"] if t["id"] == trip_id)
    stops = api("GET", f"/api/trips/{trip_id}/stops", claims=claims).body["stops"]
    plans = api("GET", f"/api/trips/{trip_id}/plans", claims=claims).body["plans"]
    return trip, stops, plans


def test_the_seeds_stops_fit_within_the_trip_and_never_overlap(api: Api):
    demo_seed.reset(TODAY)

    trip, stops, _ = itinerary(api, CONDUCTOR)

    assert len(stops) >= 2
    for stop in stops:
        assert trip["startDate"] <= stop["arrivalDate"] <= stop["departureDate"] <= trip["endDate"], stop
    # In date order, each Stop leaves no later than the next one arrives (a shared travel day is fine).
    for earlier, later in zip(stops, stops[1:], strict=False):
        assert earlier["departureDate"] <= later["arrivalDate"], (earlier, later)


def test_the_demo_traveler_sees_group_details_on_every_seeded_stop(api: Api):
    demo_seed.reset(TODAY)

    _, stops, _ = itinerary(api, TRAVELER)

    assert stops
    for stop in stops:
        details = stop["groupDetails"]
        assert {"lodgingName", "address", "checkIn", "checkOut", "wifiName", "wifiPassword", "notes"} <= set(details), stop


def test_the_seed_has_timed_untimed_and_travel_plans(api: Api):
    demo_seed.reset(TODAY)

    _, _, plans = itinerary(api, TRAVELER)

    assert any("time" in p and not p["travel"] for p in plans), "a timed Plan"
    assert any("time" not in p for p in plans), "an untimed Plan"
    assert sum(p["travel"] for p in plans) >= 2, "Travel between Stops"


def test_the_seed_links_expenses_to_stops_and_plans(api: Api):
    demo_seed.reset(TODAY)

    _, stops, plans = itinerary(api, CONDUCTOR)

    assert any("expense" in s for s in stops), "an Expense linked to a Stop"
    assert any("expense" in p for p in plans), "an Expense linked to a Plan"


def test_the_demo_traveler_sees_a_linked_plan_without_its_price(api: Api):
    # Theo's checked bag is linked to the flight home. Jamie has no Share in it, so
    # "Try as Traveler" shows that Plan with no price, as ADR 0008 says.
    demo_seed.reset(TODAY)

    _, _, conductor_plans = itinerary(api, CONDUCTOR)
    _, _, traveler_plans = itinerary(api, TRAVELER)

    linked = {p["title"] for p in conductor_plans if "expense" in p}
    priced_for_jamie = {p["title"] for p in traveler_plans if "expense" in p}
    hidden = linked - priced_for_jamie
    assert hidden, "a linked Plan Jamie has no Share in"
    assert priced_for_jamie, "and linked Plans Jamie does see a price on"
    assert {p["title"] for p in traveler_plans} == {p["title"] for p in conductor_plans}, "everyone sees every Plan"


def test_a_reset_puts_the_itinerary_back(api: Api):
    demo_seed.reset(TODAY)
    _, stops, plans = itinerary(api, CONDUCTOR)
    trip_id = demo_trip(api, CONDUCTOR)
    # A visitor, as the demo Conductor, deletes a Stop and adds a Plan.
    assert api("DELETE", f"/api/trips/{trip_id}/stops/{stops[0]['id']}", claims=CONDUCTOR).status == 200
    added = api("POST", f"/api/trips/{trip_id}/plans", claims=CONDUCTOR, body={"title": "Visitor's plan", "date": "2027-05-01"})
    assert added.status == 201, added.body

    demo_seed.reset(TODAY)

    _, stops_after, plans_after = itinerary(api, CONDUCTOR)
    assert [s["name"] for s in stops_after] == [s["name"] for s in stops]
    assert sorted(p["title"] for p in plans_after) == sorted(p["title"] for p in plans)
    # The links are back too: the reset relinks every Expense.
    assert all("expense" in s for s in stops_after)
