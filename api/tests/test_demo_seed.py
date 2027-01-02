"""The demo stage's seed data and its nightly reset.

Each test runs a reset, then looks at the result the way a visitor would:
through the API, signed in as the demo Conductor or the demo Traveler.
"""

from datetime import date

import pytest
from conftest import Api, FakeAccounts

from travel_tabby_api import demo_seed, store
from travel_tabby_api.trip_details import BadRequest

DEMO_CONDUCTOR = "conductor@demo.example.com"
DEMO_TRAVELER = "traveler@demo.example.com"
DEMO_SECOND_TRAVELER = "traveler2@demo.example.com"
CONDUCTOR = {"sub": "sub-1", "email": DEMO_CONDUCTOR, "email_verified": "true"}
TRAVELER = {"sub": "sub-2", "email": DEMO_TRAVELER, "email_verified": "true"}
SECOND_TRAVELER = {"sub": "sub-3", "email": DEMO_SECOND_TRAVELER, "email_verified": "true"}
TODAY = date(2027, 3, 1)


@pytest.fixture(autouse=True)
def demo_stage(monkeypatch, table: str, accounts: FakeAccounts):
    monkeypatch.setenv("STAGE", "demo")
    monkeypatch.setenv("DEMO_CONDUCTOR_EMAIL", DEMO_CONDUCTOR)
    monkeypatch.setenv("DEMO_TRAVELER_EMAIL", DEMO_TRAVELER)
    monkeypatch.setenv("DEMO_SECOND_TRAVELER_EMAIL", DEMO_SECOND_TRAVELER)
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


def test_the_seed_shows_lines_that_owe_are_owed_and_are_settled(api: Api):
    demo_seed.reset(TODAY)

    trip_id = demo_trip(api, CONDUCTOR)
    rows = api("GET", f"/api/trips/{trip_id}/dashboard", claims=CONDUCTOR).body["travelers"]

    # Worked out by hand from the seed's Expenses and Repayments. Theo overpaid: the Conductor owes him.
    assert {row["name"]: row["balance"] for row in rows} == {
        "Jamie": 410_61,
        "Lena": 629_21,
        "Omar": 404_71,
        "Priya": 0,
        "Theo": -30_29,
    }


def test_the_demo_traveler_sees_their_own_expenses_and_balance(api: Api):
    demo_seed.reset(TODAY)

    trip_id = demo_trip(api, TRAVELER)
    expenses = api("GET", f"/api/trips/{trip_id}/expenses", claims=TRAVELER).body["expenses"]
    balance = api("GET", f"/api/trips/{trip_id}/balance", claims=TRAVELER).body

    # Every Expense Jamie paid or has a Share in; not Theo's checked bag or Priya's Lisboa Cards.
    assert sorted(e["description"] for e in expenses) == [
        "Apartment in Alfama, 4 nights",
        "Award flights: taxes and fees",
        "Douro Valley wine tour",
        "Guesthouse in Porto, 3 nights",
        "Gulbenkian Museum tickets",
        "Lisbon to Porto train",
        "Planning dinner at Tasca do Bairro",
        "Sintra palace tickets",
    ]
    assert (balance["totalShares"], balance["totalRepaid"], balance["balance"]) == (810_61, 400_00, 410_61)
    assert [r["amount"] for r in balance["repayments"]] == [400_00]


# ADR 0012: Expenses Travelers paid, and a Repayment between two Travelers.


def lines(api: Api, claims: dict) -> dict[str, int]:
    """This demo user's line with each person, by name: positive when they owe that person."""
    trip_id = demo_trip(api, claims)
    return {line["name"]: line["balance"] for line in api("GET", f"/api/trips/{trip_id}/lines", claims=claims).body["lines"]}


def test_the_demo_traveler_sees_lines_both_ways_and_one_settled_up(api: Api):
    demo_seed.reset(TODAY)

    # Worked out by hand: Jamie paid the dinner (28.20 each for Jamie, Priya and Omar), Lena paid
    # the museum (18.00 each for Lena, Jamie and Priya), and Omar repaid Jamie his 28.20.
    assert lines(api, TRAVELER) == {
        "Morgan": 410_61,  # Jamie owes the Conductor, as before
        "Lena": 18_00,  # Jamie owes Lena
        "Priya": -28_20,  # Priya owes Jamie
        "Omar": 0,  # settled up
    }


def test_the_second_demo_traveler_sees_the_other_side_of_jamies_line(api: Api):
    demo_seed.reset(TODAY)

    assert lines(api, SECOND_TRAVELER) == {
        "Morgan": 0,  # Priya is settled up with the Conductor to the cent
        "Jamie": 28_20,  # the other side of Jamie's line
        "Lena": 18_00,
        "Omar": -41_00,  # Priya paid the Lisboa Cards: 41.00 each
        "Theo": -41_00,
    }


def test_the_conductor_sees_none_of_the_expenses_travelers_paid_without_them(api: Api):
    demo_seed.reset(TODAY)

    trip_id = demo_trip(api, CONDUCTOR)
    seen = {e["description"] for e in api("GET", f"/api/trips/{trip_id}/expenses", claims=CONDUCTOR).body["expenses"]}

    assert not seen & {"Planning dinner at Tasca do Bairro", "Gulbenkian Museum tickets", "Lisboa Cards, 72 hours"}
    assert "Dinner" not in [r["note"] for r in api("GET", f"/api/trips/{trip_id}/repayments", claims=CONDUCTOR).body["repayments"]]


def test_only_the_payer_sees_the_private_note_on_an_expense_a_traveler_paid(api: Api):
    demo_seed.reset(TODAY)

    def dinner(claims: dict) -> dict:
        trip_id = demo_trip(api, claims)
        expenses = api("GET", f"/api/trips/{trip_id}/expenses", claims=claims).body["expenses"]
        return next(e for e in expenses if e["description"] == "Planning dinner at Tasca do Bairro")

    assert dinner(TRAVELER)["privateNote"]
    assert not dinner(SECOND_TRAVELER).get("privateNote")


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
    assert set(accounts.ids) == {DEMO_CONDUCTOR, DEMO_TRAVELER, DEMO_SECOND_TRAVELER}


def test_a_reset_deletes_the_accounts_visitors_made_and_keeps_the_demo_users(api: Api, accounts: FakeAccounts):
    # A visitor, as the demo Conductor, adds a real person as a Traveler:
    # the API makes that person a sign-in account in the demo pool.
    demo_seed.reset(TODAY)
    trip_id = demo_trip(api, CONDUCTOR)
    added = api("POST", f"/api/trips/{trip_id}/travelers", claims=CONDUCTOR, body={"name": "Real", "email": "someone@example.org"})
    assert added.status == 201, added.body
    assert "someone@example.org" in accounts.ids

    summary = demo_seed.handler({}, None)

    assert set(accounts.ids) == {DEMO_CONDUCTOR, DEMO_TRAVELER, DEMO_SECOND_TRAVELER}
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


# Release B (ADR 0009): Personal Notes, Checklists and Group Items in the seed.


def names(api: Api, claims: dict) -> dict[str, str]:
    """Each Traveler on the seeded Trip, by ID."""
    trip_id = demo_trip(api, claims)
    return {t["id"]: t["name"] for t in api("GET", f"/api/trips/{trip_id}", claims=CONDUCTOR).body["travelers"]}


def notes_on_everything(api: Api, claims: dict) -> list[tuple[str, dict]]:
    """Every Personal Notes answer this demo user gets: on the Trip, each Stop and each Plan."""
    trip_id = demo_trip(api, claims)
    _, stops, plans = itinerary(api, claims)
    paths = (
        [("the Trip", f"/api/trips/{trip_id}/notes")]
        + [(s["name"], f"/api/trips/{trip_id}/stops/{s['id']}/notes") for s in stops]
        + [(p["title"], f"/api/trips/{trip_id}/plans/{p['id']}/notes") for p in plans]
    )
    answers = []
    for on, path in paths:
        read = api("GET", path, claims=claims)
        assert read.status == 200, (on, read.body)
        answers.append((on, read.body))
    return answers


def mine(body: dict) -> list[dict]:
    """The notes in one Notes timeline that the reader wrote."""
    return [n for n in body["notes"] if n["authorId"] == body["you"]["id"]]


def others(body: dict) -> list[dict]:
    """The notes in one Notes timeline that someone else wrote: only ever Shared ones."""
    return [n for n in body["notes"] if n["authorId"] != body["you"]["id"]]


def test_the_demo_traveler_has_their_own_notes_on_the_trip_a_stop_and_a_plan(api: Api):
    demo_seed.reset(TODAY)
    _, stops, plans = itinerary(api, TRAVELER)
    stop_names = {s["name"] for s in stops}
    plan_titles = {p["title"] for p in plans}

    own = {on: mine(body) for on, body in notes_on_everything(api, TRAVELER) if mine(body)}

    assert "the Trip" in own
    assert stop_names & set(own), "a note on a Stop"
    assert plan_titles & set(own), "a note on a Plan"
    assert {n["shared"] for notes in own.values() for n in notes} == {True, False}, "some Private, some Shared"


def test_the_demo_traveler_reads_others_shared_notes(api: Api):
    demo_seed.reset(TODAY)

    shared = [n for _, body in notes_on_everything(api, TRAVELER) for n in others(body)]

    authors = {n["authorName"] for n in shared}
    assert demo_seed.CONDUCTOR in authors, "the Conductor shares notes too"
    assert authors - {demo_seed.CONDUCTOR}, "and so do other Travelers"


def test_the_demo_traveler_sees_a_busy_notes_timeline_with_earlier_notes_folded_away(api: Api):
    # ADR 0010: a timeline shows its 5 most recent notes, with "Show N earlier notes" above them.
    demo_seed.reset(TODAY)

    busiest = max((body for _, body in notes_on_everything(api, TRAVELER)), key=lambda body: len(body["notes"]))

    assert len(busiest["notes"]) > 5, "one place holds more than 5 notes"
    assert len({n["authorId"] for n in busiest["notes"]}) >= 3, "from several people"
    assert {n["shared"] for n in mine(busiest)} == {True, False}, "Jamie's own Private and Shared notes"
    assert others(busiest), "and others' Shared ones"


def test_seeded_notes_were_written_over_several_past_days(api: Api):
    # The timeline groups notes by day, and a note a visitor adds must land at the bottom.
    from datetime import UTC, datetime

    before = datetime.now(UTC)
    demo_seed.reset(TODAY)

    times = [datetime.fromisoformat(n["writtenAt"]) for _, body in notes_on_everything(api, TRAVELER) for n in body["notes"]]

    assert all(t < before for t in times), "every seeded note is in the past"
    assert len({t.date() for t in times}) >= 3, "spread over a few days"


def test_others_private_notes_and_items_are_in_the_seed_but_nobody_else_sees_them(api: Api):
    seed = demo_seed.build(TODAY)
    ids = {t.name: t.id for t in seed.trip.travelers}
    jamie, morgan = ids[demo_seed.TRAVELER], ids[demo_seed.CONDUCTOR]
    assert any(not n.note.shared and n.note.author_id not in (jamie, morgan) for n in seed.notes), "another Traveler's Private note"
    assert any(not i.shared and i.author_id not in (jamie, morgan) for i in seed.checklist), "another Traveler's Private item"
    private_texts = {n.note.text for n in seed.notes if not n.note.shared} | {i.text for i in seed.checklist if not i.shared}

    demo_seed.reset(TODAY)

    for claims, me in [(CONDUCTOR, morgan), (TRAVELER, jamie)]:
        trip_id = demo_trip(api, claims)
        checklist = api("GET", f"/api/trips/{trip_id}/checklist", claims=claims).body
        seen = [n["text"] for _, body in notes_on_everything(api, claims) for n in others(body)]
        seen += [i["text"] for i in checklist["shared"]]
        mine_private = {n.note.text for n in seed.notes if n.note.author_id == me} | {i.text for i in seed.checklist if i.author_id == me}
        assert not (set(seen) & (private_texts - mine_private)), "someone else's Private writing showed"


def test_the_demo_traveler_has_private_and_shared_checklist_items_and_sees_others_shared(api: Api):
    demo_seed.reset(TODAY)
    trip_id = demo_trip(api, TRAVELER)

    checklist = api("GET", f"/api/trips/{trip_id}/checklist", claims=TRAVELER).body

    assert {i["shared"] for i in checklist["mine"]} == {True, False}, "some Private, some Shared"
    assert any(i["ticked"] for i in checklist["mine"]), "one already done"
    assert {i["authorName"] for i in checklist["shared"]} - {demo_seed.TRAVELER}, "others' Shared items"


def test_the_seed_has_group_items_with_some_ticks(api: Api):
    demo_seed.reset(TODAY)
    trip_id = demo_trip(api, CONDUCTOR)

    as_conductor = api("GET", f"/api/trips/{trip_id}/checklist", claims=CONDUCTOR).body["groupItems"]
    as_traveler = api("GET", f"/api/trips/{trip_id}/checklist", claims=TRAVELER).body["groupItems"]

    assert len(as_conductor) >= 2
    ticks = [t["ticked"] for item in as_conductor for t in item["travelers"]]
    assert any(ticks) and not all(ticks), "some ticked, some not"
    assert {i["ticked"] for i in as_traveler} == {True, False}, "Jamie has ticked one and not another"
    assert all("travelers" not in i for i in as_traveler), "a Traveler sees only their own ticks"


def test_every_seeded_note_and_item_belongs_to_a_traveler_on_the_demo_trip():
    seed = demo_seed.build(TODAY)
    on_trip = {t.id for t in seed.trip.travelers}
    group_ids = {g.id for g in seed.group_items}

    assert seed.notes and seed.checklist and seed.group_items and seed.ticks
    assert {n.note.author_id for n in seed.notes} <= on_trip
    assert {i.author_id for i in seed.checklist} <= on_trip
    assert {traveler for _, traveler in seed.ticks} <= on_trip
    assert {item for item, _ in seed.ticks} <= group_ids


def test_every_seeded_note_is_on_the_trip_or_a_stop_or_plan_that_exists():
    seed = demo_seed.build(TODAY)
    targets = {store.TRIP_NOTES} | {store.stop_notes(s.id) for s in seed.stops} | {store.plan_notes(p.id) for p in seed.plans}

    assert {n.on for n in seed.notes} <= targets
    assert any(n.on.startswith("STOP#") for n in seed.notes) and any(n.on.startswith("PLAN#") for n in seed.notes)


def test_a_reset_wipes_the_notes_and_checklist_items_visitors_wrote(api: Api):
    demo_seed.reset(TODAY)
    trip_id = demo_trip(api, TRAVELER)
    before = api("GET", f"/api/trips/{trip_id}/checklist", claims=TRAVELER).body
    # A visitor, as the demo Traveler, adds a Trip note, adds an item and unticks every Group Item.
    api("POST", f"/api/trips/{trip_id}/notes", claims=TRAVELER, body={"text": "A visitor was here", "shared": True})
    api("POST", f"/api/trips/{trip_id}/checklist", claims=TRAVELER, body={"text": "Visitor's item", "shared": True})
    for item in before["groupItems"]:
        api("PUT", f"/api/trips/{trip_id}/group-items/{item['id']}/tick", claims=TRAVELER, body={"ticked": False})

    demo_seed.reset(TODAY)

    trip_id = demo_trip(api, TRAVELER)
    notes = api("GET", f"/api/trips/{trip_id}/notes", claims=TRAVELER).body["notes"]
    after = api("GET", f"/api/trips/{trip_id}/checklist", claims=TRAVELER).body
    assert "A visitor was here" not in [n["text"] for n in notes]
    assert [i["text"] for i in after["mine"]] == [i["text"] for i in before["mine"]]
    assert [(i["text"], i["ticked"]) for i in after["groupItems"]] == [(i["text"], i["ticked"]) for i in before["groupItems"]]


def test_the_reset_summary_counts_notes_and_checklist_items(api: Api):
    summary = demo_seed.handler({}, None)

    assert summary["personalNotes"] > 0
    assert summary["checklistItems"] > 0
    assert summary["groupItems"] > 0


def _iam_actions(operation: str, params: dict) -> set[str]:
    """What IAM must allow for one DynamoDB call. A transaction is authorized part by part,
    so a ConditionCheck in one needs ConditionCheckItem though it writes nothing (#110)."""
    if operation == "TransactWriteItems":
        parts = {"Put": "PutItem", "Update": "UpdateItem", "Delete": "DeleteItem", "ConditionCheck": "ConditionCheckItem"}
        return {f"dynamodb:{parts[kind]}" for item in params["TransactItems"] for kind in item}
    return {f"dynamodb:{operation}"}


def test_a_reset_uses_exactly_the_dynamodb_actions_it_declares(api: Api):
    """The tests run on DynamoDB Local, which checks no permissions, so a missing grant only
    shows on the deployed demo, after the wipe (#114). The reset's role is granted
    DYNAMODB_ACTIONS (an infra test checks); this checks a real reset needs no more, and no less."""
    demo_seed.reset(TODAY)  # so the reset below has a demo to wipe, as it does every night
    used: set[str] = set()

    def record(model, params, **_):
        used.update(_iam_actions(model.name, params))

    events = store._client().meta.events
    events.register("provide-client-params.dynamodb", record)
    try:
        demo_seed.reset(TODAY)
    finally:
        events.unregister("provide-client-params.dynamodb", record)

    assert used == demo_seed.DYNAMODB_ACTIONS
