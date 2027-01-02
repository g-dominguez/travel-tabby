"""Repayments and My Balance.

The Conductor records each Repayment a Traveler sent them outside the app.
A Traveler sees their own Balance with the Conductor (ADR 0012): their Shares
in what the Conductor paid, less what they repaid, netted against anything
they paid for the Conductor. Worked out on every read and never stored.
Repayments count against the pair's whole Balance, never a particular Expense.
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


def add_expense(api: Api, trip_id: str, shares: list[tuple[str, int]], description: str = "Hotel") -> dict:
    """The Conductor adds an Expense with these Shares (Traveler ID, cents)."""
    response = api(
        "POST",
        f"/api/trips/{trip_id}/expenses",
        claims=OWNER,
        body={
            "description": description,
            "dateCharged": "2027-01-10",
            "total": sum(a for _, a in shares),
            "category": "Lodging",
            "shares": [{"travelerId": t, "amount": a} for t, a in shares],
        },
    )
    assert response.status == 201, response.body
    return response.body


def repay(api: Api, trip_id: str, traveler_id: str, amount: int, **fields) -> dict:
    """The Conductor records a Repayment."""
    body = {"travelerId": traveler_id, "amount": amount, "date": "2027-02-01", "method": "Venmo", "note": ""} | fields
    response = api("POST", f"/api/trips/{trip_id}/repayments", claims=OWNER, body=body)
    assert response.status == 201, response.body
    return response.body


def as_traveler_sees(repayment: dict, who: dict[str, str]) -> dict:
    """A Repayment as the Traveler it was from sees it: the Conductor's view with who it went to
    (the Conductor, Olivia) in place of who it was from."""
    fields = {k: v for k, v in repayment.items() if k not in {"travelerId", "name"}}
    return fields | {"sentTo": {"travelerId": who["Olivia"], "name": "Olivia"}}


def balance(api: Api, trip_id: str, claims: dict) -> dict:
    response = api("GET", f"/api/trips/{trip_id}/balance", claims=claims)
    assert response.status == 200, response.body
    return response.body


def test_a_repayment_counts_against_the_travelers_whole_balance(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Olivia"], 100_00), (who["Theo"], 200_00)])
    add_expense(api, trip_id, [(who["Theo"], 50_00)], description="Train")
    repayment = repay(api, trip_id, who["Theo"], 120_00, date="2027-02-03", method="Zelle", note="Hotel, first half")

    mine = balance(api, trip_id, THEO)

    assert mine == {
        "totalShares": 250_00,
        "totalRepaid": 120_00,
        "conductorShares": 0,
        "conductorRepaid": 0,
        "balance": 130_00,
        "howToPay": "Venmo @owner",
        "repayments": [
            {
                "id": repayment["id"],
                "amount": 120_00,
                "date": "2027-02-03",
                "method": "Zelle",
                "note": "Hotel, first half",
                "lastUpdated": repayment["lastUpdated"],
                "sentTo": {"travelerId": who["Olivia"], "name": "Olivia"},
            }
        ],
    }
    assert repayment["lastUpdated"]


@pytest.mark.parametrize(
    ("change", "error"),
    [
        pytest.param({"amount": 0}, "amount must be a positive whole number of cents", id="zero"),
        pytest.param({"amount": -500}, "amount must be a positive whole number of cents", id="negative"),
        pytest.param({"amount": 12.5}, "amount must be a positive whole number of cents", id="fraction of a cent"),
        pytest.param({"amount": "1330"}, "amount must be a positive whole number of cents", id="text"),
        pytest.param({"amount": True}, "amount must be a positive whole number of cents", id="true is not 1"),
        pytest.param({"date": "2027-02-30"}, "date must be a date like 2027-06-01", id="no such date"),
        pytest.param({"travelerId": "no-such-traveler"}, "a Repayment must be from a Traveler on this Trip", id="not on Trip"),
        pytest.param({"travelerId": None}, "a Repayment must be from a Traveler on this Trip", id="no ID"),
        pytest.param({"method": "V" * 51}, "method must be 50 characters or fewer", id="long method"),
        pytest.param({"note": "n" * 2001}, "note must be 2000 characters or fewer", id="long note"),
        pytest.param({"method": 7}, "method must be text", id="method not text"),
        pytest.param({"paidTo": "Olivia"}, "unexpected field: paidTo", id="unknown field"),
    ],
)
def test_a_repayment_that_breaks_a_rule_is_refused_and_not_saved(api: Api, trip_id: str, who, change, error):
    body = {"travelerId": who["Theo"], "amount": 133_00, "date": "2027-02-01", "method": "Venmo", "note": ""} | change

    response = api("POST", f"/api/trips/{trip_id}/repayments", claims=OWNER, body=body)

    assert (response.status, response.body) == (400, {"error": error})
    assert balance(api, trip_id, THEO)["repayments"] == []


def test_the_conductor_cant_record_a_repayment_from_themselves(api: Api, trip_id: str, who):
    response = api(
        "POST",
        f"/api/trips/{trip_id}/repayments",
        claims=OWNER,
        body={"travelerId": who["Olivia"], "amount": 10_00, "date": "2027-02-01"},
    )

    assert (response.status, response.body) == (400, {"error": "a Repayment can't be from you to yourself"})


def test_method_and_note_are_optional_and_trimmed(api: Api, trip_id: str, who):
    added = api(
        "POST",
        f"/api/trips/{trip_id}/repayments",
        claims=OWNER,
        body={"travelerId": who["Theo"], "amount": 10_00, "date": "2027-02-01", "note": "  cash at dinner  "},
    )

    assert added.status == 201
    assert (added.body["method"], added.body["note"]) == ("", "cash at dinner")


def test_the_conductor_fixes_a_mistyped_repayment_and_the_balance_follows(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Theo"], 400_00)])
    typo = repay(api, trip_id, who["Theo"], 1330_00)  # meant 133.00
    assert balance(api, trip_id, THEO)["balance"] == -930_00  # the Conductor now owes Theo the extra

    fixed = api(
        "PUT",
        f"/api/trips/{trip_id}/repayments/{typo['id']}",
        claims=OWNER,
        body={"travelerId": who["Theo"], "amount": 133_00, "date": "2027-02-01", "method": "Venmo", "note": "fixed"},
    )

    assert fixed.status == 200
    assert (fixed.body["id"], fixed.body["amount"], fixed.body["note"]) == (typo["id"], 133_00, "fixed")
    assert fixed.body["lastUpdated"] > typo["lastUpdated"]
    mine = balance(api, trip_id, THEO)
    assert (mine["totalRepaid"], mine["balance"]) == (133_00, 267_00)
    assert mine["repayments"] == [as_traveler_sees(fixed.body, who)]


def test_the_conductor_deletes_a_repayment_and_the_balance_follows(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Theo"], 400_00)])
    keep = repay(api, trip_id, who["Theo"], 100_00)
    mistake = repay(api, trip_id, who["Theo"], 50_00)

    deleted = api("DELETE", f"/api/trips/{trip_id}/repayments/{mistake['id']}", claims=OWNER)

    assert (deleted.status, deleted.body) == (200, {"deleted": mistake["id"]})
    mine = balance(api, trip_id, THEO)
    assert (mine["totalRepaid"], mine["balance"]) == (100_00, 300_00)
    assert [r["id"] for r in mine["repayments"]] == [keep["id"]]


def test_editing_or_deleting_a_repayment_that_isnt_there_is_not_found(api: Api, trip_id: str, who):
    gone = repay(api, trip_id, who["Theo"], 10_00)
    api("DELETE", f"/api/trips/{trip_id}/repayments/{gone['id']}", claims=OWNER)
    body = {"travelerId": who["Theo"], "amount": 10_00, "date": "2027-02-01"}

    for method, repayment_id in [("PUT", gone["id"]), ("DELETE", gone["id"]), ("PUT", "no-such"), ("DELETE", "no-such")]:
        response = api(method, f"/api/trips/{trip_id}/repayments/{repayment_id}", claims=OWNER, body=body)
        assert response.status == 404, (method, repayment_id)
    assert balance(api, trip_id, THEO)["repayments"] == []  # the edit didn't bring it back


def test_the_sender_cannot_record_edit_or_delete_a_repayment_to_the_conductor(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Theo"], 400_00)])
    existing = repay(api, trip_id, who["Theo"], 100_00)
    body = {"travelerId": who["Theo"], "amount": 400_00, "date": "2027-02-01"}
    path = f"/api/trips/{trip_id}/repayments"

    # Only the recipient records a Repayment (ADR 0012), so Theo can't say he paid Olivia.
    recorded = api("POST", path, claims=THEO, body=body)
    assert (recorded.status, recorded.body) == (400, {"error": "a Repayment can't be from you to yourself"})
    for method in ["PUT", "DELETE"]:
        response = api(method, f"{path}/{existing['id']}", claims=THEO, body=body)
        assert (response.status, response.body) == (403, {"error": "only its recipient can change a Repayment"}), method

    assert balance(api, trip_id, THEO)["repayments"] == [as_traveler_sees(existing, who)]


def position_of(api: Api, trip_id: str, claims: dict) -> tuple[int, int, int]:
    mine = balance(api, trip_id, claims)
    return mine["totalShares"], mine["totalRepaid"], mine["balance"]


def test_the_balance_follows_every_add_edit_and_delete_of_expenses_and_repayments(api: Api, trip_id: str, who):
    expenses = f"/api/trips/{trip_id}/expenses"
    repayments = f"/api/trips/{trip_id}/repayments"
    assert position_of(api, trip_id, THEO) == (0, 0, 0)  # nothing yet: settled up

    hotel = add_expense(api, trip_id, [(who["Olivia"], 100_00), (who["Theo"], 200_00)])
    assert position_of(api, trip_id, THEO) == (200_00, 0, 200_00)

    first = repay(api, trip_id, who["Theo"], 50_00)
    assert position_of(api, trip_id, THEO) == (200_00, 50_00, 150_00)

    second = repay(api, trip_id, who["Theo"], 150_00)
    assert position_of(api, trip_id, THEO) == (200_00, 200_00, 0)

    add_expense(api, trip_id, [(who["Theo"], 30_00)], description="Train")
    assert position_of(api, trip_id, THEO) == (230_00, 200_00, 30_00)

    # The hotel goes up: Theo's Share is now 250.00.
    edited = api(
        "PUT",
        f"{expenses}/{hotel['id']}",
        claims=OWNER,
        body={k: hotel[k] for k in ["description", "dateCharged", "category", "bookingRef", "privateNote"]}
        | {"total": 350_00, "shares": [{"travelerId": who["Olivia"], "amount": 100_00}, {"travelerId": who["Theo"], "amount": 250_00}]},
    )
    assert edited.status == 200, edited.body
    assert position_of(api, trip_id, THEO) == (280_00, 200_00, 80_00)

    api("DELETE", f"{repayments}/{first['id']}", claims=OWNER)
    assert position_of(api, trip_id, THEO) == (280_00, 150_00, 130_00)

    api("DELETE", f"{expenses}/{hotel['id']}", claims=OWNER)
    assert position_of(api, trip_id, THEO) == (30_00, 150_00, -120_00)

    api("DELETE", f"{repayments}/{second['id']}", claims=OWNER)
    assert position_of(api, trip_id, THEO) == (30_00, 0, 30_00)


def test_an_overpayment_flips_the_line_so_the_conductor_owes_the_traveler(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Theo"], 133_00)])

    repay(api, trip_id, who["Theo"], 150_00)

    assert position_of(api, trip_id, THEO) == (133_00, 150_00, -17_00)


def test_one_travelers_repayments_dont_touch_anothers_balance(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Theo"], 100_00), (who["Max"], 100_00)])

    repay(api, trip_id, who["Max"], 100_00)

    assert position_of(api, trip_id, THEO) == (100_00, 0, 100_00)
    assert position_of(api, trip_id, MAX) == (100_00, 100_00, 0)


def test_the_conductor_lists_every_repayment_with_who_it_was_from(api: Api, trip_id: str, who):
    older = repay(api, trip_id, who["Max"], 20_00, date="2027-02-01")
    newer = repay(api, trip_id, who["Theo"], 10_00, date="2027-02-05")

    listed = api("GET", f"/api/trips/{trip_id}/repayments", claims=OWNER)

    assert listed.status == 200
    assert (newer["travelerId"], newer["name"], older["travelerId"], older["name"]) == (who["Theo"], "Theo", who["Max"], "Max")
    # Newest first, each with the Traveler it was from.
    assert listed.body == {
        "repayments": [
            newer,
            older,
        ]
    }
    assert api("GET", f"/api/trips/{trip_id}/repayments/{older['id']}", claims=OWNER).body == listed.body["repayments"][1]


def test_a_traveler_lists_and_gets_only_their_own_repayments(api: Api, trip_id: str, who):
    theirs = repay(api, trip_id, who["Theo"], 10_00)
    maxs = repay(api, trip_id, who["Max"], 20_00)
    path = f"/api/trips/{trip_id}/repayments"

    listed = api("GET", path, claims=THEO)
    mine = api("GET", f"{path}/{theirs['id']}", claims=THEO)
    not_mine = api("GET", f"{path}/{maxs['id']}", claims=THEO)
    missing = api("GET", f"{path}/no-such-repayment", claims=THEO)

    assert (listed.status, listed.body) == (200, {"repayments": [as_traveler_sees(theirs, who)]})
    assert (mine.status, mine.body) == (200, as_traveler_sees(theirs, who))
    # Exactly as for a Repayment that doesn't exist, so Theo can't tell whether it does.
    assert (not_mine.status, not_mine.body) == (missing.status, missing.body) == (404, {"error": "not found"})


def test_no_response_to_a_traveler_carries_another_travelers_repayments_or_balance(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Theo"], 100_00), (who["Max"], 987_65)])
    maxs = repay(api, trip_id, who["Max"], 456_78, method="Max's Zelle", note="Max's secret note")
    repay(api, trip_id, who["Theo"], 10_00)
    trip = f"/api/trips/{trip_id}"

    for path in [f"{trip}/balance", f"{trip}/repayments", f"{trip}/repayments/{maxs['id']}"]:
        raw = str(api("GET", path, claims=THEO).body)

        for leak in [maxs["id"], who["Max"], "45678", "98765", "53087", "Max's"]:  # 53087 is Max's Balance
            assert leak not in raw, (path, leak)


OUTSIDER = {"sub": "sub-9", "email": "eve@example.com", "email_verified": "true"}


def test_someone_not_on_the_trip_gets_not_found_for_its_balances_and_repayments(api: Api, trip_id: str, who):
    theirs = repay(api, trip_id, who["Theo"], 10_00)
    trip = f"/api/trips/{trip_id}"

    for path in [f"{trip}/balance", f"{trip}/repayments", f"{trip}/repayments/{theirs['id']}"]:
        assert api("GET", path, claims=OUTSIDER).status == 404, path


def test_the_conductor_has_no_balance_of_their_own(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Olivia"], 100_00)])

    response = api("GET", f"/api/trips/{trip_id}/balance", claims=OWNER)

    assert (response.status, response.body) == (404, {"error": "not found"})


def test_a_deactivated_traveler_still_reads_their_own_balance_and_repayments(api: Api, trip_id: str, who):
    add_expense(api, trip_id, [(who["Theo"], 200_00)])
    later = repay(api, trip_id, who["Theo"], 30_00, date="2027-03-01")
    earlier = repay(api, trip_id, who["Theo"], 50_00, date="2027-02-01")
    deactivated = api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER, body={"active": False})
    assert deactivated.status == 200, deactivated.body

    assert position_of(api, trip_id, THEO) == (200_00, 80_00, 120_00)
    expected = [as_traveler_sees(later, who), as_traveler_sees(earlier, who)]
    assert balance(api, trip_id, THEO)["repayments"] == expected
    assert api("GET", f"/api/trips/{trip_id}/repayments", claims=THEO).body == {"repayments": expected}


def test_the_conductor_gets_back_each_repayment_they_save_exactly_as_it_is_listed(api: Api, trip_id: str, who):
    path = f"/api/trips/{trip_id}/repayments"
    added = repay(api, trip_id, who["Theo"], 1330_00)
    edited = api("PUT", f"{path}/{added['id']}", claims=OWNER, body={"travelerId": who["Theo"], "amount": 133_00, "date": "2027-02-01"})

    assert added["name"] == "Theo"
    assert api("GET", path, claims=OWNER).body == {"repayments": [edited.body]}


def test_a_deactivated_traveler_gets_no_new_repayment_until_reactivated(api: Api, trip_id: str, who):
    path = f"/api/trips/{trip_id}/repayments"
    api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER, body={"active": False})

    refused = api("POST", path, claims=OWNER, body={"travelerId": who["Theo"], "amount": 30_00, "date": "2027-03-01"})

    assert (refused.status, refused.body) == (400, {"error": "Theo is deactivated, so can't get a new Repayment. Reactivate them first."})
    assert balance(api, trip_id, THEO)["repayments"] == []
    api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER, body={"active": True})
    assert repay(api, trip_id, who["Theo"], 30_00)["amount"] == 30_00


def test_a_deactivated_travelers_existing_repayments_can_still_be_edited_and_deleted(api: Api, trip_id: str, who):
    path = f"/api/trips/{trip_id}/repayments"
    typo = repay(api, trip_id, who["Theo"], 1330_00)
    extra = repay(api, trip_id, who["Theo"], 10_00)
    api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER, body={"active": False})

    edited = api("PUT", f"{path}/{typo['id']}", claims=OWNER, body={"travelerId": who["Theo"], "amount": 133_00, "date": "2027-02-01"})
    deleted = api("DELETE", f"{path}/{extra['id']}", claims=OWNER)

    assert (edited.status, edited.body["amount"]) == (200, 133_00)
    assert deleted.status == 200
    assert [r["amount"] for r in balance(api, trip_id, THEO)["repayments"]] == [133_00]


def save_the_old_way(trip_id: str, kind: str, record_id: str, **fields) -> None:
    """An Expense or Repayment as stored before ADR 0012: no Payer, no recipient. The API no
    longer writes these, so this puts one straight in the table, as if saved before the change."""
    import os

    import boto3

    item = {"pk": f"TRIP#{trip_id}", "sk": f"{kind}#{record_id}", "lastUpdated": "2026-12-01T00:00:00+00:00"} | fields
    boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"]).put_item(Item=item)


def test_an_expense_with_no_payer_and_a_repayment_with_no_recipient_count_as_the_conductors(api: Api, trip_id: str, who):
    save_the_old_way(
        trip_id, "EXPENSE", "old-hotel",
        description="Hotel", dateCharged="2027-01-10", total=300_00, category="Lodging", bookingRef="", privateNote="",
        shares=[{"traveler": who["Olivia"], "amount": 100_00}, {"traveler": who["Theo"], "amount": 200_00}],
    )
    save_the_old_way(trip_id, "REPAYMENT", "old-venmo", traveler=who["Theo"], amount=50_00, date="2027-02-01", method="Venmo", note="")

    # Theo owes the Conductor his 200.00 Share, less the 50.00 he sent: as before ADR 0012.
    assert balance(api, trip_id, THEO)["balance"] == 150_00
    [row] = [r for r in api("GET", f"/api/trips/{trip_id}/dashboard", claims=OWNER).body["travelers"] if r["name"] == "Theo"]
    assert (row["shares"], row["repaid"], row["balance"]) == (200_00, 50_00, 150_00)
