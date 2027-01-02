"""Who sees which Expenses, Repayments and pair lines once any Traveler can pay (ADR 0012, issue #153).

These check that every read route answers with what access.py decides; test_access.py has the rules
themselves. The Expenses Sam paid and the Repayments Sam received are saved straight into the store,
so each test sets up exactly the records it needs; test_traveler_money_writes.py has the routes that
write them (issue #154). Everything is read back through the API.
"""

import pytest
from conftest import Api, FakeAccounts

from travel_tabby_api import store

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
THEO = {"sub": "sub-1", "email": "theo@example.com", "email_verified": "true"}
SAM = {"sub": "sub-3", "email": "sam@example.com", "email_verified": "true"}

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
    """A Trip with Olivia (the Conductor), Theo, Max and Sam."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    for name in ["Theo", "Max", "Sam"]:
        api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": name, "email": f"{name.lower()}@example.com"})
    return trip_id


@pytest.fixture
def who(api: Api, trip_id: str) -> dict[str, str]:
    """Each Traveler's ID by name."""
    return {t["name"]: t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=OWNER).body["travelers"]}


def paid_by(trip_id: str, payer: str, id: str, shares: dict[str, int], note: str = "Sam's card") -> None:
    store.add_expense(
        trip_id,
        store.Expense(
            id=id,
            description=id.title(),
            date_charged="2027-06-03",
            total=sum(shares.values()),
            category="Food",
            booking_ref="",
            private_note=note,
            last_updated="2027-06-03T20:00:00+00:00",
            shares=[store.Share(t, a) for t, a in shares.items()],
            payer_id=payer,
        ),
    )


def sent(trip_id: str, sender: str, recipient: str, amount: int) -> None:
    store.add_repayment(
        trip_id,
        store.Repayment(
            id="theo-to-sam",
            traveler_id=sender,
            amount=amount,
            date="2027-06-04",
            method="Venmo",
            note="",
            last_updated="2027-06-04T09:00:00+00:00",
            recipient_id=recipient,
        ),
    )


@pytest.fixture
def dinner(trip_id: str, who) -> str:
    """Sam paid a dinner with Theo and Max: the Conductor isn't in it."""
    paid_by(trip_id, who["Sam"], "dinner", {who["Sam"]: 30_00, who["Theo"]: 30_00, who["Max"]: 30_00})
    return "dinner"


def test_the_conductor_neither_lists_nor_gets_an_expense_between_other_travelers(api: Api, trip_id: str, dinner: str):
    path = f"/api/trips/{trip_id}/expenses"

    assert api("GET", path, claims=OWNER).body["expenses"] == []
    assert api("GET", f"{path}/{dinner}", claims=OWNER).status == 404


def test_a_share_holder_sees_who_paid_and_only_their_own_share(api: Api, trip_id: str, who, dinner: str):
    seen = api("GET", f"/api/trips/{trip_id}/expenses/{dinner}", claims=THEO).body

    assert (seen["myShare"], seen["paidBy"]) == (30_00, {"travelerId": who["Sam"], "name": "Sam"})
    assert seen["shares"] == [{"travelerId": who["Theo"], "name": "Theo", "amount": 30_00}]
    assert "privateNote" not in seen


def test_the_payer_sees_every_share_and_their_private_note(api: Api, trip_id: str, dinner: str):
    seen = api("GET", f"/api/trips/{trip_id}/expenses/{dinner}", claims=SAM).body

    assert [s["name"] for s in seen["shares"]] == ["Max", "Sam", "Theo"]
    assert seen["privateNote"] == "Sam's card"


def test_a_preview_leaves_out_what_the_conductor_is_not_in_and_says_so(api: Api, trip_id: str, who, dinner: str):
    preview = {"X-Preview-As": who["Theo"]}

    listed = api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER, headers=preview).body

    assert (listed["expenses"], listed["someHiddenInPreview"]) == ([], True)
    assert api("GET", f"/api/trips/{trip_id}/expenses/{dinner}", claims=OWNER, headers=preview).status == 404
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=THEO).body["someHiddenInPreview"] is False


def test_a_preview_of_the_payer_shows_only_the_conductors_own_share_and_no_private_note(api: Api, trip_id: str, who):
    paid_by(trip_id, who["Sam"], "taxi", {who["Olivia"]: 10_00, who["Sam"]: 10_00})

    seen = api("GET", f"/api/trips/{trip_id}/expenses/taxi", claims=OWNER, headers={"X-Preview-As": who["Sam"]}).body

    assert seen["shares"] == [{"travelerId": who["Olivia"], "name": "Olivia", "amount": 10_00}]
    assert "privateNote" not in seen


def test_each_traveler_gets_only_their_own_lines(api: Api, trip_id: str, who, dinner: str):
    paid_by(trip_id, who["Sam"], "taxi", {who["Olivia"]: 10_00, who["Sam"]: 10_00})
    lines = f"/api/trips/{trip_id}/lines"

    assert api("GET", lines, claims=THEO).body == {"lines": [{"travelerId": who["Sam"], "name": "Sam", "balance": 30_00}]}
    assert api("GET", lines, claims=OWNER).body == {"lines": [{"travelerId": who["Sam"], "name": "Sam", "balance": 10_00}]}
    assert api("GET", lines, claims=SAM).body == {
        "lines": [
            {"travelerId": who["Olivia"], "name": "Olivia", "balance": -10_00},
            {"travelerId": who["Max"], "name": "Max", "balance": -30_00},
            {"travelerId": who["Theo"], "name": "Theo", "balance": -30_00},
        ]
    }


def test_a_preview_shows_only_the_previewed_travelers_line_with_the_conductor(api: Api, trip_id: str, who, dinner: str):
    paid_by(trip_id, who["Sam"], "taxi", {who["Olivia"]: 10_00, who["Sam"]: 10_00})

    previewed = api("GET", f"/api/trips/{trip_id}/lines", claims=OWNER, headers={"X-Preview-As": who["Sam"]})

    assert previewed.body == {"lines": [{"travelerId": who["Olivia"], "name": "Olivia", "balance": -10_00}]}


def test_only_the_sender_and_recipient_see_a_repayment_between_two_travelers(api: Api, trip_id: str, who, dinner: str):
    sent(trip_id, who["Theo"], who["Sam"], 30_00)
    path = f"/api/trips/{trip_id}/repayments"

    assert api("GET", path, claims=OWNER).body == {"repayments": []}
    assert api("GET", f"{path}/theo-to-sam", claims=OWNER).status == 404
    assert api("GET", f"{path}/theo-to-sam", claims=SAM).body["name"] == "Theo"
    assert api("GET", f"{path}/theo-to-sam", claims=THEO).body["sentTo"] == {"travelerId": who["Sam"], "name": "Sam"}
    assert api("GET", f"/api/trips/{trip_id}/lines", claims=THEO).body["lines"][0]["balance"] == 0


def test_money_between_other_travelers_leaves_the_conductors_dashboard_and_balance_card_alone(api: Api, trip_id: str, who):
    before = api("GET", f"/api/trips/{trip_id}/dashboard", claims=OWNER).body
    card_before = api("GET", f"/api/trips/{trip_id}/balance", claims=THEO).body
    paid_by(trip_id, who["Sam"], "dinner", {who["Sam"]: 30_00, who["Theo"]: 30_00, who["Max"]: 30_00})
    sent(trip_id, who["Theo"], who["Sam"], 30_00)

    assert api("GET", f"/api/trips/{trip_id}/dashboard", claims=OWNER).body == before
    assert api("GET", f"/api/trips/{trip_id}/balance", claims=THEO).body == card_before


# The Conductor's write routes follow the same rules (review of issue #153).

REPAYMENT = {"amount": 10_00, "date": "2027-06-05", "method": "Venmo", "note": ""}
EXPENSE = {"description": "Dinner", "dateCharged": "2027-06-03", "total": 90_00, "category": "Food", "bookingRef": "", "privateNote": "mine now"}


def test_the_conductor_cannot_change_a_repayment_between_two_other_travelers_or_tell_it_exists(api: Api, trip_id: str, who, dinner: str):
    sent(trip_id, who["Theo"], who["Sam"], 30_00)
    path = f"/api/trips/{trip_id}/repayments/theo-to-sam"

    assert api("PUT", path, claims=OWNER, body=REPAYMENT | {"travelerId": who["Theo"]}).status == 404
    assert api("DELETE", path, claims=OWNER).status == 404
    assert api("GET", path, claims=SAM).body["amount"] == 30_00


def test_the_conductor_cannot_change_an_expense_between_two_other_travelers_or_tell_it_exists(api: Api, trip_id: str, who, dinner: str):
    path = f"/api/trips/{trip_id}/expenses"
    body = EXPENSE | {"shares": [{"travelerId": who["Theo"], "amount": 90_00}]}

    assert api("PUT", f"{path}/{dinner}", claims=OWNER, body=body).status == 404
    assert api("DELETE", f"{path}/{dinner}", claims=OWNER).status == 404
    assert api("POST", f"{path}/split", claims=OWNER, body=body | {"expenseId": dinner}).status == 404
    assert api("GET", f"{path}/{dinner}", claims=SAM).body["privateNote"] == "Sam's card"


def test_the_conductor_cannot_change_an_expense_someone_else_paid_even_with_a_share_in_it(api: Api, trip_id: str, who):
    paid_by(trip_id, who["Sam"], "taxi", {who["Olivia"]: 10_00, who["Sam"]: 10_00})
    path = f"/api/trips/{trip_id}/expenses/taxi"
    body = EXPENSE | {"total": 20_00, "shares": [{"travelerId": who["Olivia"], "amount": 20_00}]}
    refused = (403, {"error": "only its Payer can change an Expense"})

    assert (lambda r: (r.status, r.body))(api("PUT", path, claims=OWNER, body=body)) == refused
    assert (lambda r: (r.status, r.body))(api("DELETE", path, claims=OWNER)) == refused


# Every Expense in a list has the same fields, whoever paid it, so one screen shows any of them.

def test_every_listed_expense_has_my_share_who_paid_and_the_shares_the_viewer_may_see(api: Api, trip_id: str, who):
    paid_by(trip_id, who["Sam"], "taxi", {who["Olivia"]: 10_00, who["Sam"]: 10_00})
    path = f"/api/trips/{trip_id}/expenses"

    [taxi] = api("GET", path, claims=OWNER).body["expenses"]
    assert (taxi["myShare"], taxi["paidBy"]["name"]) == (10_00, "Sam")
    assert taxi["shares"] == [{"travelerId": who["Olivia"], "name": "Olivia", "amount": 10_00}]

    [paid] = api("GET", path, claims=SAM).body["expenses"]
    assert (paid["myShare"], paid["paidBy"]["name"], len(paid["shares"])) == (10_00, "Sam", 2)


def test_a_preview_counts_only_the_previewed_travelers_own_shares_by_category(api: Api, trip_id: str, who):
    paid_by(trip_id, who["Sam"], "taxi", {who["Olivia"]: 10_00, who["Theo"]: 10_00, who["Sam"]: 10_00})

    listed = api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER, headers={"X-Preview-As": who["Theo"]}).body

    [taxi] = listed["expenses"]
    assert taxi["shares"] == [{"travelerId": who["Olivia"], "name": "Olivia", "amount": 10_00}]  # only the Conductor's own
    assert listed["byCategory"] == []


# Someone with money history stays on the Trip (ADR 0012).

def test_a_payer_or_recipient_cannot_be_deleted_only_deactivated(api: Api, trip_id: str, who):
    paid_by(trip_id, who["Sam"], "dinner", {who["Theo"]: 30_00})
    sent(trip_id, who["Theo"], who["Sam"], 30_00)
    api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Sam']}", claims=OWNER, body={"active": False})

    refused = api("DELETE", f"/api/trips/{trip_id}/travelers/{who['Sam']}", claims=OWNER)

    assert (refused.status, refused.body) == (
        400,
        {"error": "They paid for: Dinner and received Repayments: 30.00 USD on Jun 4, 2027, so they stay on the Trip, deactivated."},
    )


# The Balance card is about what the Traveler sent the Conductor.

def test_the_balance_card_lists_what_the_conductor_sent_the_traveler_as_received(api: Api, trip_id: str, who):
    sent(trip_id, who["Olivia"], who["Theo"], 15_00)  # the Conductor paid Theo back
    store.add_repayment(
        trip_id,
        store.Repayment(id="theo-to-sam-2", traveler_id=who["Theo"], amount=9_00, date="2027-06-05", method="", note="", last_updated="2027-06-05T09:00:00+00:00", recipient_id=who["Sam"]),
    )

    card = api("GET", f"/api/trips/{trip_id}/balance", claims=THEO).body

    # Only the pair's own Repayments: Theo's to Sam isn't part of his line with the Conductor.
    assert [(r["amount"], r["name"]) for r in card["repayments"]] == [(15_00, "Olivia")]
    assert (card["totalRepaid"], card["conductorRepaid"], card["balance"]) == (0, 15_00, 15_00)
