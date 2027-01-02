"""Travelers log the Expenses they paid and record the Repayments they received (ADR 0012, issue #154).

Each route is checked against the Payer (or recipient), someone with a Share, the Conductor,
another Traveler, a deactivated Traveler and a preview. The Payer of an Expense and the recipient
of a Repayment are always whoever sent the request, whatever the body says.
"""

import pytest
from conftest import Api, FakeAccounts

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
THEO = {"sub": "sub-1", "email": "theo@example.com", "email_verified": "true"}
MAX = {"sub": "sub-2", "email": "max@example.com", "email_verified": "true"}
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
    """Each Traveler's ID by name, read as Sam reads it: a Traveler needs them to split an
    Expense or record a Repayment, so the roster every Traveler sees has them."""
    return {t["name"]: t["id"] for t in api("GET", f"/api/trips/{trip_id}", claims=SAM).body["roster"]}


def dinner(who: dict[str, str], **fields) -> dict:
    """Dinner for Sam, Theo and Max, split evenly."""
    return {
        "description": "Dinner",
        "dateCharged": "2027-06-03",
        "total": 100_00,
        "category": "Food",
        "privateNote": "On my Visa",
        "evenAmong": [who["Sam"], who["Theo"], who["Max"]],
    } | fields


def test_a_traveler_logs_an_expense_they_paid_and_is_its_payer(api: Api, trip_id: str, who):
    added = api("POST", f"/api/trips/{trip_id}/expenses", claims=SAM, body=dinner(who))

    assert added.status == 201, added.body
    assert added.body["paidBy"] == {"travelerId": who["Sam"], "name": "Sam"}
    # The Payer absorbs the leftover cent of the even split.
    assert added.body["shares"] == [
        {"travelerId": who["Max"], "name": "Max", "amount": 33_33},
        {"travelerId": who["Sam"], "name": "Sam", "amount": 33_34},
        {"travelerId": who["Theo"], "name": "Theo", "amount": 33_33},
    ]
    assert added.body["privateNote"] == "On my Visa"
    assert api("GET", f"/api/trips/{trip_id}/expenses/{added.body['id']}", claims=SAM).body == added.body


@pytest.mark.parametrize("field", ["paidBy", "payerId", "payer"])
def test_nobody_can_name_someone_else_as_the_payer(api: Api, trip_id: str, who, field: str):
    refused = api("POST", f"/api/trips/{trip_id}/expenses", claims=SAM, body=dinner(who, **{field: who["Theo"]}))

    assert (refused.status, refused.body) == (400, {"error": f"unexpected field: {field}"})
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=THEO).body["expenses"] == []


@pytest.mark.parametrize("field", ["stopId", "planId", "bookingRef"])
def test_only_the_conductor_links_an_expense_or_gives_it_a_booking_reference(api: Api, trip_id: str, who, field: str):
    refused = api("POST", f"/api/trips/{trip_id}/expenses", claims=SAM, body=dinner(who, **{field: "x"}))

    assert (refused.status, refused.body) == (400, {"error": f"unexpected field: {field}"})


def deactivate(api: Api, trip_id: str, traveler_id: str) -> None:
    assert api("PATCH", f"/api/trips/{trip_id}/travelers/{traveler_id}", claims=OWNER, body={"active": False}).status == 200


DEACTIVATED = (403, {"error": "a deactivated Traveler can't change anything"})


def test_a_deactivated_traveler_cannot_log_an_expense(api: Api, trip_id: str, who):
    deactivate(api, trip_id, who["Sam"])

    refused = api("POST", f"/api/trips/{trip_id}/expenses", claims=SAM, body=dinner(who, evenAmong=[who["Theo"]]))

    assert (refused.status, refused.body) == DEACTIVATED
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=THEO).body["expenses"] == []


def test_nobody_can_add_a_deactivated_traveler_to_a_new_expense(api: Api, trip_id: str, who):
    deactivate(api, trip_id, who["Max"])

    refused = api("POST", f"/api/trips/{trip_id}/expenses", claims=SAM, body=dinner(who))

    assert (refused.status, refused.body) == (400, {"error": "Max is deactivated, so can't get a new Share"})


# Editing and deleting an Expense. Sam paid a taxi that Olivia (the Conductor) and Theo have Shares in.

NOT_PAYER = (403, {"error": "only its Payer can change an Expense"})
NOT_FOUND = (404, {"error": "not found"})


@pytest.fixture
def taxi(api: Api, trip_id: str, who) -> dict:
    body = dinner(who, description="Taxi", total=30_00, evenAmong=[who["Olivia"], who["Theo"], who["Sam"]])
    added = api("POST", f"/api/trips/{trip_id}/expenses", claims=SAM, body=body)
    assert added.status == 201, added.body
    return added.body


def as_preview_of(traveler_id: str) -> dict:
    return {"claims": OWNER, "headers": {"X-Preview-As": traveler_id}}


@pytest.mark.parametrize(
    ("caller", "outcome"),
    [
        ("Theo", NOT_PAYER),  # has a Share
        ("Olivia", NOT_PAYER),  # the Conductor, with a Share
        ("Max", NOT_FOUND),  # not in it, so can't tell it exists
    ],
)
@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_only_the_payer_edits_or_deletes_an_expense(api: Api, trip_id: str, who, taxi: dict, caller: str, outcome, method: str):
    claims = {"Theo": THEO, "Olivia": OWNER, "Max": MAX}[caller]
    path = f"/api/trips/{trip_id}/expenses/{taxi['id']}"

    refused = api(method, path, claims=claims, body=dinner(who, total=1_00, evenAmong=[who["Sam"]]) if method == "PUT" else None)

    assert (refused.status, refused.body) == outcome
    assert api("GET", path, claims=SAM).body == taxi


def test_the_payer_edits_their_expense_and_stays_its_payer(api: Api, trip_id: str, who, taxi: dict):
    path = f"/api/trips/{trip_id}/expenses/{taxi['id']}"

    edited = api("PUT", path, claims=SAM, body=dinner(who, description="Taxi home", total=40_00, evenAmong=[who["Theo"], who["Sam"]]))

    assert edited.status == 200, edited.body
    assert (edited.body["description"], edited.body["paidBy"]["name"]) == ("Taxi home", "Sam")
    assert [(s["name"], s["amount"]) for s in edited.body["shares"]] == [("Sam", 20_00), ("Theo", 20_00)]
    assert api("GET", path, claims=THEO).body["myShare"] == 20_00
    assert api("GET", path, claims=OWNER).status == 404  # Olivia's Share is gone, and the Expense with it


def test_the_payer_cannot_give_their_expense_a_booking_reference_on_an_edit(api: Api, trip_id: str, who, taxi: dict):
    refused = api("PUT", f"/api/trips/{trip_id}/expenses/{taxi['id']}", claims=SAM, body=dinner(who, bookingRef="ABC123"))

    assert (refused.status, refused.body) == (400, {"error": "unexpected field: bookingRef"})


def test_the_payer_deletes_their_expense(api: Api, trip_id: str, who, taxi: dict):
    path = f"/api/trips/{trip_id}/expenses/{taxi['id']}"

    deleted = api("DELETE", path, claims=SAM)

    assert (deleted.status, deleted.body) == (200, {"deleted": taxi["id"]})
    assert api("GET", path, claims=THEO).status == 404


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_a_deactivated_payer_cannot_edit_or_delete_their_expense_but_still_sees_it(api: Api, trip_id: str, who, taxi: dict, method: str):
    deactivate(api, trip_id, who["Sam"])
    path = f"/api/trips/{trip_id}/expenses/{taxi['id']}"

    refused = api(method, path, claims=SAM, body=dinner(who, evenAmong=[who["Sam"]]) if method == "PUT" else None)

    assert (refused.status, refused.body) == DEACTIVATED
    assert api("GET", path, claims=SAM).body == taxi


@pytest.mark.parametrize("method", ["POST", "PUT", "DELETE"])
def test_a_preview_of_the_payer_is_read_only(api: Api, trip_id: str, who, taxi: dict, method: str):
    path = f"/api/trips/{trip_id}/expenses" + ("" if method == "POST" else f"/{taxi['id']}")

    refused = api(method, path, body=dinner(who) if method != "DELETE" else None, **as_preview_of(who["Sam"]))

    assert (refused.status, refused.body) == (403, {"error": "a preview is read-only"})
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=SAM).body["expenses"] == [taxi]


# Working out a split before saving, as the Add and Edit Expense forms do.

def test_a_traveler_works_out_the_split_of_an_expense_they_are_about_to_log(api: Api, trip_id: str, who):
    split = api("POST", f"/api/trips/{trip_id}/expenses/split", claims=SAM, body={"total": 100_00, "evenAmong": [who["Theo"], who["Max"], who["Sam"]]})

    assert split.status == 200, split.body
    # Sam is the Payer, so absorbs the leftover cent.
    assert [(s["name"], s["amount"]) for s in split.body["shares"]] == [("Max", 33_33), ("Sam", 33_34), ("Theo", 33_33)]


@pytest.mark.parametrize(("caller", "outcome"), [("Sam", 200), ("Theo", 403), ("Max", 404)])
def test_only_the_payer_works_out_a_new_split_for_their_expense(api: Api, trip_id: str, who, taxi: dict, caller: str, outcome: int):
    claims = {"Sam": SAM, "Theo": THEO, "Max": MAX}[caller]
    body = {"total": 30_00, "evenAmong": [who["Theo"], who["Sam"]], "expenseId": taxi["id"]}

    assert api("POST", f"/api/trips/{trip_id}/expenses/split", claims=claims, body=body).status == outcome


def test_a_deactivated_traveler_cannot_work_out_a_split(api: Api, trip_id: str, who):
    deactivate(api, trip_id, who["Sam"])

    refused = api("POST", f"/api/trips/{trip_id}/expenses/split", claims=SAM, body={"total": 10_00, "evenAmong": [who["Theo"]]})

    assert (refused.status, refused.body) == DEACTIVATED


# Repayments. Theo owes Sam 10.00 for the taxi, and sends it by Venmo.

def from_theo(who: dict[str, str], **fields) -> dict:
    return {"travelerId": who["Theo"], "amount": 10_00, "date": "2027-06-04", "method": "Venmo", "note": "taxi"} | fields


def line_with(api: Api, trip_id: str, claims: dict, name: str) -> int | None:
    lines = api("GET", f"/api/trips/{trip_id}/lines", claims=claims).body["lines"]
    return next((x["balance"] for x in lines if x["name"] == name), None)


def test_the_traveler_who_received_the_money_records_the_repayment(api: Api, trip_id: str, who, taxi: dict):
    assert line_with(api, trip_id, THEO, "Sam") == 10_00

    recorded = api("POST", f"/api/trips/{trip_id}/repayments", claims=SAM, body=from_theo(who))

    assert recorded.status == 201, recorded.body
    assert (recorded.body["travelerId"], recorded.body["name"], recorded.body["amount"]) == (who["Theo"], "Theo", 10_00)
    [seen] = api("GET", f"/api/trips/{trip_id}/repayments", claims=THEO).body["repayments"]
    assert seen["sentTo"] == {"travelerId": who["Sam"], "name": "Sam"}
    assert line_with(api, trip_id, THEO, "Sam") == line_with(api, trip_id, SAM, "Theo") == 0


NOT_RECIPIENT = (403, {"error": "only its recipient can change a Repayment"})


@pytest.fixture
def venmo(api: Api, trip_id: str, who, taxi: dict) -> dict:
    """Theo's 10.00 to Sam, which Sam recorded."""
    recorded = api("POST", f"/api/trips/{trip_id}/repayments", claims=SAM, body=from_theo(who))
    assert recorded.status == 201, recorded.body
    return recorded.body


def test_a_traveler_cannot_record_a_repayment_from_themselves(api: Api, trip_id: str, who):
    refused = api("POST", f"/api/trips/{trip_id}/repayments", claims=SAM, body=from_theo(who, travelerId=who["Sam"]))

    assert (refused.status, refused.body) == (400, {"error": "a Repayment can't be from you to yourself"})


@pytest.mark.parametrize(
    ("caller", "outcome"),
    [
        ("Theo", NOT_RECIPIENT),  # sent it
        ("Olivia", NOT_FOUND),  # the Conductor, not part of it
        ("Max", NOT_FOUND),
    ],
)
@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_only_the_recipient_edits_or_deletes_a_repayment(api: Api, trip_id: str, who, venmo: dict, caller: str, outcome, method: str):
    claims = {"Theo": THEO, "Olivia": OWNER, "Max": MAX}[caller]
    path = f"/api/trips/{trip_id}/repayments/{venmo['id']}"

    refused = api(method, path, claims=claims, body=from_theo(who, amount=1_00) if method == "PUT" else None)

    assert (refused.status, refused.body) == outcome
    assert api("GET", path, claims=SAM).body == venmo


def test_the_recipient_edits_and_then_deletes_their_repayment(api: Api, trip_id: str, who, venmo: dict):
    path = f"/api/trips/{trip_id}/repayments/{venmo['id']}"

    edited = api("PUT", path, claims=SAM, body=from_theo(who, amount=4_00))
    assert edited.status == 200, edited.body
    assert (edited.body["amount"], edited.body["name"]) == (4_00, "Theo")
    assert line_with(api, trip_id, THEO, "Sam") == 6_00

    deleted = api("DELETE", path, claims=SAM)
    assert (deleted.status, deleted.body) == (200, {"deleted": venmo["id"]})
    assert line_with(api, trip_id, THEO, "Sam") == 10_00


def test_a_deactivated_traveler_cannot_record_a_repayment(api: Api, trip_id: str, who):
    deactivate(api, trip_id, who["Sam"])

    refused = api("POST", f"/api/trips/{trip_id}/repayments", claims=SAM, body=from_theo(who))

    assert (refused.status, refused.body) == DEACTIVATED


def test_nobody_records_a_repayment_from_a_deactivated_traveler(api: Api, trip_id: str, who):
    deactivate(api, trip_id, who["Theo"])

    refused = api("POST", f"/api/trips/{trip_id}/repayments", claims=SAM, body=from_theo(who))

    assert (refused.status, refused.body) == (400, {"error": "Theo is deactivated, so can't get a new Repayment. Reactivate them first."})


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_a_deactivated_recipient_cannot_edit_or_delete_their_repayment_but_still_sees_it(api: Api, trip_id: str, who, venmo: dict, method: str):
    deactivate(api, trip_id, who["Sam"])
    path = f"/api/trips/{trip_id}/repayments/{venmo['id']}"

    refused = api(method, path, claims=SAM, body=from_theo(who) if method == "PUT" else None)

    assert (refused.status, refused.body) == DEACTIVATED
    assert api("GET", path, claims=SAM).body == venmo


@pytest.mark.parametrize("method", ["POST", "PUT", "DELETE"])
def test_a_preview_of_the_recipient_is_read_only(api: Api, trip_id: str, who, venmo: dict, method: str):
    path = f"/api/trips/{trip_id}/repayments" + ("" if method == "POST" else f"/{venmo['id']}")

    refused = api(method, path, body=from_theo(who) if method != "DELETE" else None, **as_preview_of(who["Sam"]))

    assert (refused.status, refused.body) == (403, {"error": "a preview is read-only"})
    assert [r["id"] for r in api("GET", f"/api/trips/{trip_id}/repayments", claims=SAM).body["repayments"]] == [venmo["id"]]


# Deleting a Traveler added by mistake. Only its Payer changes an Expense and only its recipient
# a Repayment, so the refusal names who can clear each thing, and someone who paid or received
# money stays on the Trip, deactivated, because nothing anyone does can clear that (ADR 0012).

def delete_refusal(api: Api, trip_id: str, traveler_id: str) -> tuple[int, dict]:
    deactivate(api, trip_id, traveler_id)
    refused = api("DELETE", f"/api/trips/{trip_id}/travelers/{traveler_id}", claims=OWNER)
    return refused.status, refused.body


def test_a_traveler_who_received_a_repayment_stays_on_the_trip(api: Api, trip_id: str, who):
    api("POST", f"/api/trips/{trip_id}/repayments", claims=SAM, body=from_theo(who))

    assert delete_refusal(api, trip_id, who["Sam"]) == (
        400,
        {"error": "They received Repayments: 10.00 USD on Jun 4, 2027, so they stay on the Trip, deactivated."},
    )


def test_the_refusal_says_who_can_clear_a_share_or_repayment_the_conductor_cannot(api: Api, trip_id: str, who, venmo: dict):
    assert delete_refusal(api, trip_id, who["Theo"]) == (
        400,
        {"error": "Ask Sam to remove them from: Taxi. Ask Sam to delete their Repayments: 10.00 USD on Jun 4, 2027."},
    )


# The Balance card and the Dashboard break a Traveler's line with the Conductor into figures that
# add up to it, in both directions: what each paid for the other, and what each repaid the other.

@pytest.fixture
def conductor_owes_theo(api: Api, trip_id: str, who) -> None:
    """Theo pays a 30.00 taxi split with Olivia (the Conductor), who sends him 5.00 of her 15.00."""
    body = dinner(who, description="Taxi", total=30_00, evenAmong=[who["Olivia"], who["Theo"]])
    assert api("POST", f"/api/trips/{trip_id}/expenses", claims=THEO, body=body).status == 201
    recorded = api("POST", f"/api/trips/{trip_id}/repayments", claims=THEO, body=from_theo(who, travelerId=who["Olivia"], amount=5_00))
    assert recorded.status == 201, recorded.body


def test_the_balance_card_adds_up_when_the_conductor_owes_the_traveler(api: Api, trip_id: str, who, conductor_owes_theo):
    card = api("GET", f"/api/trips/{trip_id}/balance", claims=THEO).body

    assert (card["totalShares"], card["totalRepaid"]) == (0, 0)
    assert (card["conductorShares"], card["conductorRepaid"]) == (15_00, 5_00)
    assert card["balance"] == -10_00  # Olivia still owes Theo 10.00
    [received] = card["repayments"]
    assert (received["amount"], received["travelerId"], received["name"]) == (5_00, who["Olivia"], "Olivia")


def test_the_dashboard_row_adds_up_when_the_conductor_owes_the_traveler(api: Api, trip_id: str, who, conductor_owes_theo):
    rows = api("GET", f"/api/trips/{trip_id}/dashboard", claims=OWNER).body["travelers"]

    [theo] = [r for r in rows if r["name"] == "Theo"]
    assert (theo["shares"], theo["repaid"], theo["conductorShares"], theo["conductorRepaid"], theo["balance"]) == (0, 0, 15_00, 5_00, -10_00)
