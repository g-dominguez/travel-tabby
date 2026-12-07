"""Expenses, the Conductor's side: add, split into Shares, edit, delete.

An Expense is a booking the Conductor paid for. Its Shares say what each
Traveler owes for it, and always add up exactly to its total. The client asks
for an even split among some Travelers, or sends the Shares itself; the server
works out or checks the Shares either way.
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

HOTEL = {
    "description": "Hotel in Lisbon",
    "dateCharged": "2027-01-10",
    "total": 100_00,
    "category": "Lodging",
    "bookingRef": "https://example.com/booking/123",
    "privateNote": "Paid with the travel card",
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


def shares(expense: dict) -> list[tuple[str, int]]:
    return [(s["name"], s["amount"]) for s in expense["shares"]]


def test_conductor_adds_an_expense_split_evenly_among_everyone(api: Api, trip_id: str):
    everyone = list(ids(api, trip_id).values())

    added = api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=HOTEL | {"evenAmong": everyone})

    assert added.status == 201
    listed = api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER)
    assert listed.status == 200
    [expense] = listed.body["expenses"]
    assert expense == added.body
    assert {k: expense[k] for k in HOTEL} == HOTEL
    # 100.00 three ways: 33.33 each, and the Conductor absorbs the leftover cent.
    assert shares(expense) == [("Olivia", 33_34), ("Max", 33_33), ("Theo", 33_33)]
    assert expense["lastUpdated"]


def add_expense(api: Api, trip_id: str, **fields):
    return api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=HOTEL | fields)


def test_unticked_travelers_get_no_share_and_the_rest_split_evenly(api: Api, trip_id: str):
    who = ids(api, trip_id)

    added = add_expense(api, trip_id, total=100_01, evenAmong=[who["Theo"], who["Olivia"]])

    assert added.status == 201
    assert shares(added.body) == [("Olivia", 50_01), ("Theo", 50_00)]


def test_without_the_conductor_leftover_cents_go_in_roster_order_whatever_order_was_sent(api: Api, trip_id: str):
    who = ids(api, trip_id)

    for sent in [[who["Theo"], who["Max"]], [who["Max"], who["Theo"]]]:
        added = add_expense(api, trip_id, total=100_01, evenAmong=sent)

        assert shares(added.body) == [("Max", 50_01), ("Theo", 50_00)]


def test_single_traveler_and_conductor_only_expenses_can_be_saved(api: Api, trip_id: str):
    who = ids(api, trip_id)

    assert shares(add_expense(api, trip_id, evenAmong=[who["Theo"]]).body) == [("Theo", 100_00)]
    assert shares(add_expense(api, trip_id, evenAmong=[who["Olivia"]]).body) == [("Olivia", 100_00)]


def custom(*pairs: tuple[str, int]) -> list[dict]:
    return [{"travelerId": traveler, "amount": amount} for traveler, amount in pairs]


def test_conductor_sets_custom_amounts_that_add_up_to_the_total(api: Api, trip_id: str):
    who = ids(api, trip_id)

    added = add_expense(api, trip_id, total=250_00, shares=custom((who["Theo"], 200_00), (who["Olivia"], 50_00)))

    assert added.status == 201
    assert shares(added.body) == [("Olivia", 50_00), ("Theo", 200_00)]


def test_custom_amounts_that_dont_add_up_are_refused_with_the_reason(api: Api, trip_id: str):
    who = ids(api, trip_id)

    response = add_expense(api, trip_id, total=250_00, shares=custom((who["Theo"], 200_00), (who["Olivia"], 40_00)))

    assert response.status == 400
    assert response.body == {"error": "Shares add up to 240.00, but the total is 250.00"}
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == []


def resolve(value, who: dict[str, str]):
    """Swap Traveler names written in a test's request for their IDs."""
    if isinstance(value, list):
        return [resolve(v, who) for v in value]
    if isinstance(value, dict):
        return {k: who.get(v, v) if k == "travelerId" else resolve(v, who) for k, v in value.items()}
    return who.get(value, value) if isinstance(value, str) else value


THEO_ONLY = [{"travelerId": "Theo", "amount": 100_00}]


@pytest.mark.parametrize(
    ("fields", "error"),
    [
        ({"dateCharged": None}, "dateCharged is required"),
        ({"dateCharged": "2027-02-30"}, "dateCharged must be a date like 2027-06-01"),
        ({"total": 0}, "total must be a positive whole number of cents"),
        ({"total": -5}, "total must be a positive whole number of cents"),
        ({"total": 12.5}, "total must be a positive whole number of cents"),
        ({"total": "100"}, "total must be a positive whole number of cents"),
        ({"total": True}, "total must be a positive whole number of cents"),
        ({"category": "Food"}, "category must be one of Lodging, Flights, Trains, Activities, Other"),
        ({"description": "  "}, "description is required"),
        ({"bookingRef": 7}, "bookingRef must be text"),
        ({"privateNote": ["x"]}, "privateNote must be text"),
        ({"evenAmong": []}, "An Expense needs at least one Share"),
        ({"evenAmong": ["Theo", "nobody"]}, "Shares can only go to Travelers on this Trip"),
        ({"evenAmong": "Theo"}, "evenAmong must be a list of Traveler IDs"),
        ({"evenAmong": None}, "send evenAmong or shares"),
        ({"shares": THEO_ONLY}, "send evenAmong or shares, not both"),
        ({"evenAmong": None, "shares": [{"travelerId": "Theo", "amount": 100_00}, {"travelerId": "Theo", "amount": 0}]},
         "Theo has more than one Share"),
        ({"evenAmong": None, "shares": [{"travelerId": "Theo", "amount": 100_01}, {"travelerId": "Max", "amount": -1}]},
         "Max's Share can't be negative"),
        ({"evenAmong": None, "shares": [{"travelerId": "Theo", "amount": 50.5}, {"travelerId": "Max", "amount": 49.5}]},
         "Theo's Share must be a whole number of cents"),
        ({"evenAmong": None, "shares": [{"travelerId": "nobody", "amount": 100_00}]},
         "Shares can only go to Travelers on this Trip"),
        ({"evenAmong": None, "shares": [{"traveler": "Theo", "amount": 100_00}]},
         "each Share needs a travelerId and an amount"),
        ({"evenAmong": None, "shares": "lots"}, "shares must be a list of Traveler IDs and amounts"),
    ],
)
def test_an_expense_that_breaks_a_rule_isnt_saved(api: Api, trip_id: str, fields: dict, error: str):
    """Each case starts from a good even split among everyone. A field set to None is left out."""
    who = ids(api, trip_id)
    body = HOTEL | {"evenAmong": list(who)} | fields
    body = resolve({k: v for k, v in body.items() if v is not None}, who)

    response = api("POST", f"/api/trips/{trip_id}/expenses", claims=OWNER, body=body)

    assert response.status == 400
    assert response.body == {"error": error}
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == []


def test_new_shares_only_go_to_active_travelers(api: Api, trip_id: str):
    who = ids(api, trip_id)
    api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Max']}", claims=OWNER, body={"active": False})

    for split in [{"evenAmong": [who["Olivia"], who["Max"]]}, {"shares": custom((who["Max"], 100_00))}]:
        response = add_expense(api, trip_id, **split)

        assert response.status == 400, split
        assert response.body == {"error": "Max is deactivated, so can't get a new Share"}
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == []


def edit_expense(api: Api, trip_id: str, expense_id: str, claims: dict = OWNER, **fields):
    return api("PUT", f"/api/trips/{trip_id}/expenses/{expense_id}", claims=claims, body=HOTEL | fields)


def test_conductor_edits_an_expense_and_its_last_updated_changes(api: Api, trip_id: str):
    who = ids(api, trip_id)
    added = add_expense(api, trip_id, evenAmong=list(who.values())).body

    edited = edit_expense(api, trip_id, added["id"], description="Hotel in Porto", total=90_00, evenAmong=[who["Theo"]])

    assert edited.status == 200
    assert edited.body["id"] == added["id"]
    assert edited.body["description"] == "Hotel in Porto"
    assert shares(edited.body) == [("Theo", 90_00)]
    assert edited.body["lastUpdated"] > added["lastUpdated"]
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == [edited.body]


def test_editing_keeps_a_deactivated_travelers_share_unless_the_conductor_removes_it(api: Api, trip_id: str):
    who = ids(api, trip_id)
    added = add_expense(api, trip_id, evenAmong=list(who.values())).body
    api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Max']}", claims=OWNER, body={"active": False})

    kept = edit_expense(api, trip_id, added["id"], total=99_00, evenAmong=list(who.values()))
    assert kept.status == 200
    assert shares(kept.body) == [("Olivia", 33_00), ("Max", 33_00), ("Theo", 33_00)]

    custom_kept = edit_expense(
        api, trip_id, added["id"], total=99_00, shares=custom((who["Max"], 50_00), (who["Olivia"], 49_00))
    )
    assert shares(custom_kept.body) == [("Olivia", 49_00), ("Max", 50_00)]

    removed = edit_expense(api, trip_id, added["id"], total=99_00, evenAmong=[who["Olivia"], who["Theo"]])
    assert shares(removed.body) == [("Olivia", 49_50), ("Theo", 49_50)]

    # Once it's gone, Max can't be given a new Share on it.
    refused = edit_expense(api, trip_id, added["id"], evenAmong=list(who.values()))
    assert refused.status == 400
    assert refused.body == {"error": "Max is deactivated, so can't get a new Share"}
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == [removed.body]


def test_a_bad_edit_changes_nothing(api: Api, trip_id: str):
    who = ids(api, trip_id)
    added = add_expense(api, trip_id, evenAmong=list(who.values())).body

    response = edit_expense(api, trip_id, added["id"], category="Food", evenAmong=list(who.values()))

    assert response.status == 400
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == [added]


def test_editing_an_unknown_expense_is_not_found(api: Api, trip_id: str):
    response = edit_expense(api, trip_id, "nope", evenAmong=list(ids(api, trip_id).values()))

    assert response.status == 404
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == []


def test_conductor_deletes_an_expense_and_its_shares_go_with_it(api: Api, trip_id: str):
    who = ids(api, trip_id)
    kept = add_expense(api, trip_id, description="Train", evenAmong=list(who.values())).body
    gone = add_expense(api, trip_id, evenAmong=list(who.values())).body

    response = api("DELETE", f"/api/trips/{trip_id}/expenses/{gone['id']}", claims=OWNER)

    assert response.status == 200
    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == [kept]
    assert api("DELETE", f"/api/trips/{trip_id}/expenses/{gone['id']}", claims=OWNER).status == 404
    assert edit_expense(api, trip_id, gone["id"], evenAmong=list(who.values())).status == 404


def test_adding_or_deactivating_a_traveler_leaves_existing_shares_alone(api: Api, trip_id: str):
    who = ids(api, trip_id)
    added = add_expense(api, trip_id, evenAmong=list(who.values())).body

    api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Ada", "email": "ada@example.com"})
    api("PATCH", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER, body={"active": False})

    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"] == [added]


OUTSIDER = {"sub": "sub-9", "email": "eve@example.com", "email_verified": "true"}


@pytest.mark.parametrize(("claims", "status"), [(THEO, 403), (OUTSIDER, 404)])
def test_only_the_conductor_can_add_edit_delete_or_list_expenses(api: Api, trip_id: str, claims: dict, status: int):
    who = ids(api, trip_id)
    existing = add_expense(api, trip_id, evenAmong=list(who.values())).body
    path = f"/api/trips/{trip_id}/expenses"
    body = HOTEL | {"evenAmong": [who["Theo"]]}

    for method, url, sent in [
        ("POST", path, body),
        ("GET", path, None),
        ("PUT", f"{path}/{existing['id']}", body),
        ("DELETE", f"{path}/{existing['id']}", None),
    ]:
        response = api(method, url, claims=claims, body=sent)

        assert response.status == status, method
    assert api("GET", path, claims=OWNER).body["expenses"] == [existing]


def test_expenses_are_listed_newest_charge_first(api: Api, trip_id: str):
    everyone = list(ids(api, trip_id).values())
    for description, charged in [("Flights", "2027-01-05"), ("Train", "2027-03-01"), ("Hotel", "2027-02-11")]:
        add_expense(api, trip_id, description=description, dateCharged=charged, evenAmong=everyone)

    listed = api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body["expenses"]

    assert [e["description"] for e in listed] == ["Train", "Hotel", "Flights"]
