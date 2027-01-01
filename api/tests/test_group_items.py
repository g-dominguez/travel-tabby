"""Group Items on everyone's Checklist (ADR 0009, #103).

The Conductor adds, edits and deletes Group Items; each one is on every Traveler's Checklist,
the Conductor's included. Each Traveler ticks only their own copy and sees only their own tick.
The Conductor sees every active Traveler's tick, to follow up on who hasn't done it.
"""

import pytest
from conftest import Api, FakeAccounts

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
THEO = {"sub": "sub-1", "email": "theo@example.com", "email_verified": "true"}
MAX = {"sub": "sub-2", "email": "max@example.com", "email_verified": "true"}
STRANGER = {"sub": "sub-9", "email": "stranger@example.com", "email_verified": "true"}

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


def add(api: Api, trip_id: str, claims: dict, text: str, headers: dict | None = None):
    return api("POST", f"/api/trips/{trip_id}/group-items", claims=claims, body={"text": text}, headers=headers)


def group_items(api: Api, trip_id: str, claims: dict, headers: dict | None = None) -> list[dict]:
    read = api("GET", f"/api/trips/{trip_id}/checklist", claims=claims, headers=headers)
    assert read.status == 200, read.body
    return read.body["groupItems"]


def own_view(items: list[dict]) -> list[dict]:
    """Group Items as a Traveler sees them: text and their own tick."""
    return [{"text": i["text"], "ticked": i["ticked"]} for i in items]


@pytest.mark.parametrize("reader", [OWNER, THEO, MAX], ids=["the conductor", "theo", "max"])
def test_a_group_item_the_conductor_adds_is_on_everyones_checklist_unticked(api: Api, trip_id: str, reader):
    added = add(api, trip_id, OWNER, "Passport valid 6+ months")

    assert added.status == 201, added.body
    assert own_view(group_items(api, trip_id, reader)) == [{"text": "Passport valid 6+ months", "ticked": False}]


def test_only_the_conductor_can_add_a_group_item(api: Api, trip_id: str):
    refused = add(api, trip_id, THEO, "Passport valid 6+ months")

    assert (refused.status, refused.body) == (403, {"error": "only the Conductor can do that"})
    assert group_items(api, trip_id, OWNER) == []


def tick(api: Api, trip_id: str, item_id: str, claims: dict, ticked: bool = True, headers: dict | None = None):
    return api("PUT", f"/api/trips/{trip_id}/group-items/{item_id}/tick", claims=claims, body={"ticked": ticked}, headers=headers)


def test_each_traveler_ticks_and_unticks_only_their_own_copy(api: Api, trip_id: str):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]

    ticked = tick(api, trip_id, item_id, THEO)

    assert ticked.status == 200, ticked.body
    assert own_view(group_items(api, trip_id, THEO)) == [{"text": "Passport valid 6+ months", "ticked": True}]
    assert own_view(group_items(api, trip_id, MAX)) == [{"text": "Passport valid 6+ months", "ticked": False}]
    tick(api, trip_id, item_id, THEO, ticked=False)
    assert own_view(group_items(api, trip_id, THEO)) == [{"text": "Passport valid 6+ months", "ticked": False}]


def deactivate(api: Api, trip_id: str, traveler_id: str) -> None:
    assert api("PATCH", f"/api/trips/{trip_id}/travelers/{traveler_id}", claims=OWNER, body={"active": False}).status == 200


def test_the_conductor_sees_who_has_ticked_each_group_item(api: Api, trip_id: str, who):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]
    tick(api, trip_id, item_id, THEO)

    [item] = group_items(api, trip_id, OWNER)

    assert item["travelers"] == [  # by name
        {"id": who["Max"], "name": "Max", "ticked": False},
        {"id": who["Olivia"], "name": "Olivia", "ticked": False},
        {"id": who["Theo"], "name": "Theo", "ticked": True},
    ]


def test_a_deactivated_traveler_isnt_counted_in_who_has_ticked(api: Api, trip_id: str, who):
    add(api, trip_id, OWNER, "Passport valid 6+ months")
    deactivate(api, trip_id, who["Max"])

    [item] = group_items(api, trip_id, OWNER)

    assert [t["name"] for t in item["travelers"]] == ["Olivia", "Theo"]


@pytest.mark.parametrize("reader, preview", [(THEO, None), (OWNER, "Theo")], ids=["a traveler", "a preview as that traveler"])
def test_a_traveler_sees_only_their_own_tick_never_anyone_elses(api: Api, trip_id: str, who, reader, preview):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]
    tick(api, trip_id, item_id, MAX)
    tick(api, trip_id, item_id, THEO)
    headers = {"X-Preview-As": who[preview]} if preview else None

    [item] = group_items(api, trip_id, reader, headers)

    assert item == {"id": item_id, "text": "Passport valid 6+ months", "ticked": True}


def test_a_deactivated_traveler_sees_group_items_and_their_ticks_but_cant_tick(api: Api, trip_id: str, who):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]
    tick(api, trip_id, item_id, THEO)
    deactivate(api, trip_id, who["Theo"])

    refused = tick(api, trip_id, item_id, THEO, ticked=False)

    assert (refused.status, refused.body) == (403, {"error": "a deactivated Traveler can't change anything"})
    assert own_view(group_items(api, trip_id, THEO)) == [{"text": "Passport valid 6+ months", "ticked": True}]


def test_a_deactivated_traveler_is_told_so_before_their_tick_is_read(api: Api, trip_id: str, who):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]
    deactivate(api, trip_id, who["Theo"])

    refused = api("PUT", f"/api/trips/{trip_id}/group-items/{item_id}/tick", claims=THEO, body={"ticked": "yes"})

    assert (refused.status, refused.body) == (403, {"error": "a deactivated Traveler can't change anything"})


def test_ticking_in_a_preview_is_refused(api: Api, trip_id: str, who):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]

    refused = tick(api, trip_id, item_id, OWNER, headers={"X-Preview-As": who["Theo"]})

    assert (refused.status, refused.body) == (403, {"error": "a preview is read-only"})
    assert own_view(group_items(api, trip_id, THEO)) == [{"text": "Passport valid 6+ months", "ticked": False}]


def test_a_traveler_added_after_a_group_item_still_has_it_on_their_list(api: Api, trip_id: str):
    add(api, trip_id, OWNER, "Passport valid 6+ months")
    ana = {"sub": "sub-3", "email": "ana@example.com", "email_verified": "true"}
    api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Ana", "email": "ana@example.com"})

    assert own_view(group_items(api, trip_id, ana)) == [{"text": "Passport valid 6+ months", "ticked": False}]
    assert [t["name"] for t in group_items(api, trip_id, OWNER)[0]["travelers"]] == ["Ana", "Max", "Olivia", "Theo"]


def test_ticking_a_group_item_that_isnt_there_is_not_found_and_leaves_no_tick(api: Api, trip_id: str):
    from travel_tabby_api import store

    refused = tick(api, trip_id, "no-such-item", THEO)

    assert (refused.status, refused.body) == (404, {"error": "not found"})
    assert store.group_item_ticks(trip_id) == set()


@pytest.mark.parametrize(
    "body, error",
    [(None, "the request body must be a JSON object"), ({}, "ticked is required"), ({"ticked": "yes"}, "ticked must be true or false")],
    ids=["no body", "no tick", "tick not true or false"],
)
def test_a_tick_is_true_or_false(api: Api, trip_id: str, body, error):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]

    refused = api("PUT", f"/api/trips/{trip_id}/group-items/{item_id}/tick", claims=THEO, body=body)

    assert (refused.status, refused.body) == (400, {"error": error})


def edit(api: Api, trip_id: str, item_id: str, claims: dict, text: str):
    return api("PUT", f"/api/trips/{trip_id}/group-items/{item_id}", claims=claims, body={"text": text})


def delete(api: Api, trip_id: str, item_id: str, claims: dict):
    return api("DELETE", f"/api/trips/{trip_id}/group-items/{item_id}", claims=claims)


def test_the_conductor_edits_a_group_item_and_everyones_ticks_stay(api: Api, trip_id: str):
    item_id = add(api, trip_id, OWNER, "Pasport valid").body["id"]
    tick(api, trip_id, item_id, THEO)

    edited = edit(api, trip_id, item_id, OWNER, "Passport valid 6+ months")

    assert edited.status == 200, edited.body
    assert own_view(group_items(api, trip_id, THEO)) == [{"text": "Passport valid 6+ months", "ticked": True}]
    assert own_view(group_items(api, trip_id, MAX)) == [{"text": "Passport valid 6+ months", "ticked": False}]


def test_deleting_a_group_item_takes_it_off_every_list_with_everyones_ticks(api: Api, trip_id: str):
    from travel_tabby_api import store

    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]
    kept_id = add(api, trip_id, OWNER, "Travel insurance").body["id"]
    for claims in (THEO, MAX, OWNER):
        tick(api, trip_id, item_id, claims)
    tick(api, trip_id, kept_id, THEO)

    assert delete(api, trip_id, item_id, OWNER).status == 200

    assert own_view(group_items(api, trip_id, THEO)) == [{"text": "Travel insurance", "ticked": True}]
    assert {item for item, _ in store.group_item_ticks(trip_id)} == {kept_id}


@pytest.mark.parametrize("writer", [THEO, MAX], ids=["theo", "max"])
def test_only_the_conductor_can_edit_or_delete_a_group_item(api: Api, trip_id: str, writer):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]

    edited = edit(api, trip_id, item_id, writer, "Never mind")
    deleted = delete(api, trip_id, item_id, writer)

    for refused in (edited, deleted):
        assert (refused.status, refused.body) == (403, {"error": "only the Conductor can do that"})
    assert own_view(group_items(api, trip_id, OWNER)) == [{"text": "Passport valid 6+ months", "ticked": False}]


def test_editing_or_deleting_a_group_item_that_isnt_there_is_not_found(api: Api, trip_id: str):
    assert edit(api, trip_id, "no-such-item", OWNER, "Hi").status == 404
    assert delete(api, trip_id, "no-such-item", OWNER).status == 404
    assert group_items(api, trip_id, OWNER) == []


def test_adding_or_editing_answers_with_the_group_item_as_the_conductor_sees_it(api: Api, trip_id: str, who):
    added = add(api, trip_id, OWNER, "Pasport valid")
    tick(api, trip_id, added.body["id"], OWNER)

    edited = edit(api, trip_id, added.body["id"], OWNER, "Passport valid 6+ months")

    assert [t["ticked"] for t in added.body["travelers"]] == [False, False, False]
    assert edited.body == group_items(api, trip_id, OWNER)[0]
    assert edited.body["ticked"] is True


def test_deleting_a_traveler_also_deletes_their_ticks(api: Api, trip_id: str, who):
    from travel_tabby_api import store

    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]
    tick(api, trip_id, item_id, THEO)
    tick(api, trip_id, item_id, MAX)
    deactivate(api, trip_id, who["Theo"])

    assert api("DELETE", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER).status == 200

    assert store.group_item_ticks(trip_id) == {(item_id, who["Max"])}


@pytest.fixture
def read_before(monkeypatch):
    """Recreates a race: a request reads the Trip, then the Conductor changes it before that request writes."""

    def snapshot(trip_id: str):
        from travel_tabby_api import store

        as_it_was = store.get_trip(trip_id)
        return lambda: monkeypatch.setattr(store, "get_trip", lambda _: as_it_was)

    return snapshot


def test_a_traveler_deactivated_while_ticking_leaves_no_tick(api: Api, trip_id: str, who, read_before, monkeypatch):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]
    theos_request_reads = read_before(trip_id)
    deactivate(api, trip_id, who["Theo"])
    theos_request_reads()

    refused = tick(api, trip_id, item_id, THEO)

    assert (refused.status, refused.body) == (403, {"error": "a deactivated Traveler can't change anything"})
    monkeypatch.undo()
    assert own_view(group_items(api, trip_id, THEO)) == [{"text": "Passport valid 6+ months", "ticked": False}]


def test_someone_not_on_the_trip_cant_add_edit_delete_or_tick(api: Api, trip_id: str):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]

    for refused in (add(api, trip_id, STRANGER, "Hi"), edit(api, trip_id, item_id, STRANGER, "Hi"), delete(api, trip_id, item_id, STRANGER), tick(api, trip_id, item_id, STRANGER)):
        assert (refused.status, refused.body) == (404, {"error": "not found"})


@pytest.mark.parametrize(
    "body, error",
    [({}, "text is required"), ({"text": "  "}, "text can't be empty"), ({"text": "x" * 201}, "text must be 200 characters or fewer"), ({"text": "Hi", "shared": True}, "unexpected field: shared")],
    ids=["no text", "blank", "too long", "a group item isn't private or shared"],
)
def test_a_group_items_text_is_checked_like_any_checklist_item(api: Api, trip_id: str, body, error):
    item_id = add(api, trip_id, OWNER, "Passport valid 6+ months").body["id"]

    added = api("POST", f"/api/trips/{trip_id}/group-items", claims=OWNER, body=body)
    edited = api("PUT", f"/api/trips/{trip_id}/group-items/{item_id}", claims=OWNER, body=body)

    for refused in (added, edited):
        assert (refused.status, refused.body) == (400, {"error": error})


@pytest.mark.parametrize(
    "reader, preview, can_manage",
    [(OWNER, None, True), (THEO, None, False), (OWNER, "Theo", False)],
    ids=["the conductor", "a traveler", "a preview"],
)
def test_the_checklist_says_whether_the_viewer_can_manage_group_items(api: Api, trip_id: str, who, reader, preview, can_manage):
    headers = {"X-Preview-As": who[preview]} if preview else None

    read = api("GET", f"/api/trips/{trip_id}/checklist", claims=reader, headers=headers)

    assert read.body["you"]["canManageGroupItems"] is can_manage
