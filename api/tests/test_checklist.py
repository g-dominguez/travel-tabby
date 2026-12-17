"""Each Traveler's own Checklist on a Trip (ADR 0009).

Every Traveler, the Conductor included, adds, edits, ticks, unticks and deletes their own
items, each Private (only its author ever gets it back, tick included) or Shared (everyone
on the Trip reads it, with the author's name and whether they've ticked it). Only the
author changes an item, its tick included; the Conductor can delete someone else's Shared
item but not edit or tick it. Group Items are #103, not here.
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


def add(api: Api, trip_id: str, claims: dict, text: str, *, shared: bool):
    return api("POST", f"/api/trips/{trip_id}/checklist", claims=claims, body={"text": text, "shared": shared})


def checklist(api: Api, trip_id: str, claims: dict, headers: dict | None = None):
    return api("GET", f"/api/trips/{trip_id}/checklist", claims=claims, headers=headers)


def without_ids(items: list[dict]) -> list[dict]:
    return [{k: v for k, v in item.items() if k != "id"} for item in items]


def test_a_traveler_adds_an_item_to_their_checklist_and_reads_it_back(api: Api, trip_id: str):
    added = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=False)

    assert added.status == 201, added.body
    assert without_ids([added.body]) == [{"text": "Bring a UK plug adapter", "shared": False, "ticked": False}]
    read = checklist(api, trip_id, THEO)
    assert read.status == 200
    assert read.body["mine"] == [added.body]
    assert read.body["shared"] == []


def deactivate(api: Api, trip_id: str, traveler_id: str) -> None:
    assert api("PATCH", f"/api/trips/{trip_id}/travelers/{traveler_id}", claims=OWNER, body={"active": False}).status == 200


def shared_seen(response) -> list[dict]:
    """Others' Shared items as a reader got them, without IDs or what the reader may do with them."""
    return [{k: v for k, v in item.items() if k not in {"id", "canDelete"}} for item in response.body["shared"]]


@pytest.mark.parametrize(
    "reader, preview, deactivated",
    [(MAX, None, False), (OWNER, None, False), (OWNER, "Max", False), (MAX, None, True)],
    ids=["another traveler", "the conductor", "a preview as another traveler", "a deactivated traveler"],
)
def test_a_shared_item_is_returned_to_everyone_on_the_trip_with_its_author_and_tick(api: Api, trip_id: str, who, reader, preview, deactivated):
    add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True)
    if deactivated:
        deactivate(api, trip_id, who["Max"])
    headers = {"X-Preview-As": who[preview]} if preview else None

    read = checklist(api, trip_id, reader, headers)

    assert read.status == 200
    assert read.body["mine"] == []
    assert shared_seen(read) == [{"authorId": who["Theo"], "authorName": "Theo", "text": "Bring a UK plug adapter", "ticked": False}]


@pytest.mark.parametrize(
    "reader, preview",
    [(MAX, None), (OWNER, None), (OWNER, "Theo")],
    ids=["another traveler", "the conductor", "a preview as the author"],
)
def test_a_private_item_and_its_tick_are_returned_only_to_its_author(api: Api, trip_id: str, who, reader, preview):
    add(api, trip_id, THEO, "Renew my passport", shared=False)
    headers = {"X-Preview-As": who[preview]} if preview else None

    read = checklist(api, trip_id, reader, headers)

    assert read.status == 200
    assert (read.body["mine"], read.body["shared"]) == ([], [])


def change(api: Api, trip_id: str, item_id: str, claims: dict, text: str, *, shared: bool, ticked: bool, headers: dict | None = None):
    body = {"text": text, "shared": shared, "ticked": ticked}
    return api("PUT", f"/api/trips/{trip_id}/checklist/{item_id}", claims=claims, body=body, headers=headers)


def test_the_author_ticks_unticks_and_edits_their_item(api: Api, trip_id: str):
    item_id = add(api, trip_id, THEO, "Bring a plug adapter", shared=False).body["id"]

    ticked = change(api, trip_id, item_id, THEO, "Bring a UK plug adapter", shared=False, ticked=True)

    assert ticked.status == 200, ticked.body
    assert ticked.body == {"id": item_id, "text": "Bring a UK plug adapter", "shared": False, "ticked": True}
    assert checklist(api, trip_id, THEO).body["mine"] == [ticked.body]
    change(api, trip_id, item_id, THEO, "Bring a UK plug adapter", shared=False, ticked=False)
    assert checklist(api, trip_id, THEO).body["mine"][0]["ticked"] is False


@pytest.mark.parametrize("writer", [MAX, OWNER], ids=["another traveler", "the conductor"])
def test_only_the_author_can_change_or_tick_a_shared_item(api: Api, trip_id: str, who, writer):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True).body["id"]

    refused = change(api, trip_id, item_id, writer, "Bring a UK plug adapter", shared=True, ticked=True)

    assert refused.status == 403
    assert refused.body == {"error": "only its author can change a Checklist item"}
    assert shared_seen(checklist(api, trip_id, MAX))[0]["ticked"] is False


@pytest.mark.parametrize("writer", [MAX, OWNER], ids=["another traveler", "the conductor"])
def test_changing_someone_elses_private_item_is_not_found(api: Api, trip_id: str, writer):
    item_id = add(api, trip_id, THEO, "Renew my passport", shared=False).body["id"]

    refused = change(api, trip_id, item_id, writer, "Hello", shared=True, ticked=True)

    assert (refused.status, refused.body) == (404, {"error": "not found"})
    assert without_ids(checklist(api, trip_id, THEO).body["mine"]) == [{"text": "Renew my passport", "shared": False, "ticked": False}]


def test_switching_an_item_to_private_takes_it_out_of_everyone_elses_shared_by_others(api: Api, trip_id: str, who):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True).body["id"]
    assert len(checklist(api, trip_id, MAX).body["shared"]) == 1

    change(api, trip_id, item_id, THEO, "Bring a UK plug adapter", shared=False, ticked=True)

    assert checklist(api, trip_id, MAX).body["shared"] == []
    assert checklist(api, trip_id, OWNER).body["shared"] == []
    change(api, trip_id, item_id, THEO, "Bring a UK plug adapter", shared=True, ticked=True)
    assert shared_seen(checklist(api, trip_id, MAX)) == [{"authorId": who["Theo"], "authorName": "Theo", "text": "Bring a UK plug adapter", "ticked": True}]


def test_a_deactivated_traveler_reads_their_checklist_but_cant_change_it_and_others_still_see_it(api: Api, trip_id: str, who):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True).body["id"]
    deactivate(api, trip_id, who["Theo"])

    added = add(api, trip_id, THEO, "One more thing", shared=False)
    changed = change(api, trip_id, item_id, THEO, "Bring a UK plug adapter", shared=False, ticked=True)

    assert (added.status, added.body) == (403, {"error": "a deactivated Traveler can't change anything"})
    assert (changed.status, changed.body) == (403, {"error": "a deactivated Traveler can't change anything"})
    assert without_ids(checklist(api, trip_id, THEO).body["mine"]) == [{"text": "Bring a UK plug adapter", "shared": True, "ticked": False}]
    assert len(checklist(api, trip_id, MAX).body["shared"]) == 1


def test_every_checklist_write_in_a_preview_is_refused(api: Api, trip_id: str, who):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True).body["id"]
    as_theo = {"X-Preview-As": who["Theo"]}

    added = api("POST", f"/api/trips/{trip_id}/checklist", claims=OWNER, body={"text": "Hi", "shared": True}, headers=as_theo)
    changed = change(api, trip_id, item_id, OWNER, "Changed", shared=True, ticked=True, headers=as_theo)
    deleted = api("DELETE", f"/api/trips/{trip_id}/checklist/{item_id}", claims=OWNER, headers=as_theo)

    for refused in (added, changed, deleted):
        assert (refused.status, refused.body) == (403, {"error": "a preview is read-only"})
    assert without_ids(checklist(api, trip_id, THEO).body["mine"]) == [{"text": "Bring a UK plug adapter", "shared": True, "ticked": False}]


def delete(api: Api, trip_id: str, item_id: str, claims: dict):
    return api("DELETE", f"/api/trips/{trip_id}/checklist/{item_id}", claims=claims)


@pytest.mark.parametrize("shared", [True, False], ids=["shared", "private"])
def test_the_author_can_delete_their_own_item(api: Api, trip_id: str, shared):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=shared).body["id"]

    assert delete(api, trip_id, item_id, THEO).status == 200
    assert checklist(api, trip_id, THEO).body["mine"] == []


def test_the_conductor_can_delete_someone_elses_shared_item(api: Api, trip_id: str):
    item_id = add(api, trip_id, THEO, "Something rude", shared=True).body["id"]

    assert delete(api, trip_id, item_id, OWNER).status == 200
    assert checklist(api, trip_id, MAX).body["shared"] == []
    assert checklist(api, trip_id, THEO).body["mine"] == []


def test_another_traveler_cant_delete_a_shared_item(api: Api, trip_id: str):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True).body["id"]

    refused = delete(api, trip_id, item_id, MAX)

    assert (refused.status, refused.body) == (403, {"error": "only its author or the Conductor can delete a Shared Checklist item"})
    assert len(checklist(api, trip_id, MAX).body["shared"]) == 1


def test_deleting_someone_elses_private_item_is_not_found_even_for_the_conductor(api: Api, trip_id: str):
    item_id = add(api, trip_id, THEO, "Renew my passport", shared=False).body["id"]

    refused = delete(api, trip_id, item_id, OWNER)

    assert (refused.status, refused.body) == (404, {"error": "not found"})
    assert len(checklist(api, trip_id, THEO).body["mine"]) == 1


def test_deleting_or_changing_an_item_that_isnt_there_is_not_found(api: Api, trip_id: str):
    assert delete(api, trip_id, "no-such-item", THEO).status == 404
    assert change(api, trip_id, "no-such-item", THEO, "Hi", shared=True, ticked=False).status == 404


@pytest.mark.parametrize(
    "reader, preview, deactivated, can_write",
    [(THEO, None, False, True), (THEO, None, True, False), (OWNER, "Theo", False, False)],
    ids=["the traveler", "deactivated", "a preview"],
)
def test_the_checklist_says_whose_view_it_is_and_whether_they_can_write(api: Api, trip_id: str, who, reader, preview, deactivated, can_write):
    if deactivated:
        deactivate(api, trip_id, who["Theo"])
    headers = {"X-Preview-As": who[preview]} if preview else None

    read = checklist(api, trip_id, reader, headers)

    assert read.body["you"] == {"id": who["Theo"], "canWrite": can_write, "canManageGroupItems": False}


@pytest.mark.parametrize(
    "reader, preview, can_delete",
    [(OWNER, None, True), (MAX, None, False), (OWNER, "Max", False)],
    ids=["the conductor", "another traveler", "a preview"],
)
def test_only_the_conductor_is_offered_delete_on_someone_elses_shared_item(api: Api, trip_id: str, who, reader, preview, can_delete):
    add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True)
    headers = {"X-Preview-As": who[preview]} if preview else None

    [item] = checklist(api, trip_id, reader, headers).body["shared"]

    assert item["canDelete"] is can_delete


@pytest.mark.parametrize("blank", ["", "   \n  "], ids=["empty", "only whitespace"])
def test_an_items_text_cant_be_empty(api: Api, trip_id: str, blank):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=False).body["id"]

    added = add(api, trip_id, THEO, blank, shared=False)
    changed = change(api, trip_id, item_id, THEO, blank, shared=False, ticked=True)

    for refused in (added, changed):
        assert (refused.status, refused.body) == (400, {"error": "text can't be empty"})
    assert without_ids(checklist(api, trip_id, THEO).body["mine"]) == [{"text": "Bring a UK plug adapter", "shared": False, "ticked": False}]


def test_an_items_text_is_saved_without_spaces_around_it_and_holds_up_to_200_characters(api: Api, trip_id: str):
    assert add(api, trip_id, THEO, "  Bring a UK plug adapter\n", shared=False).body["text"] == "Bring a UK plug adapter"
    assert add(api, trip_id, THEO, "x" * 200 + "  ", shared=False).status == 201

    refused = add(api, trip_id, THEO, "x" * 201, shared=False)

    assert (refused.status, refused.body) == (400, {"error": "text must be 200 characters or fewer"})


@pytest.mark.parametrize(
    "body, error",
    [
        (None, "the request body must be a JSON object"),
        ({"shared": True}, "text is required"),
        ({"text": 5, "shared": True}, "text must be text"),
        ({"text": "Hi"}, "shared is required"),
        ({"text": "Hi", "shared": "yes"}, "shared must be true or false"),
        ({"text": "Hi", "shared": True, "ticked": True}, "unexpected field: ticked"),
    ],
    ids=["no body", "no text", "text not a string", "no shared", "shared not true or false", "a new item can't start ticked"],
)
def test_a_new_item_needs_its_text_and_whether_its_shared(api: Api, trip_id: str, body, error):
    refused = api("POST", f"/api/trips/{trip_id}/checklist", claims=THEO, body=body)

    assert (refused.status, refused.body) == (400, {"error": error})


@pytest.mark.parametrize(
    "body, error",
    [
        ({"text": "Hi", "shared": True}, "ticked is required"),
        ({"text": "Hi", "shared": True, "ticked": "yes"}, "ticked must be true or false"),
    ],
    ids=["no tick", "tick not true or false"],
)
def test_a_change_sends_the_tick_too(api: Api, trip_id: str, body, error):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=False).body["id"]

    refused = api("PUT", f"/api/trips/{trip_id}/checklist/{item_id}", claims=THEO, body=body)

    assert (refused.status, refused.body) == (400, {"error": error})


def test_someone_not_on_the_trip_cant_read_or_write_the_checklist(api: Api, trip_id: str):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True).body["id"]

    assert checklist(api, trip_id, STRANGER).status == 404
    assert add(api, trip_id, STRANGER, "Hello", shared=True).status == 404
    assert change(api, trip_id, item_id, STRANGER, "Hello", shared=True, ticked=True).status == 404
    assert delete(api, trip_id, item_id, STRANGER).status == 404


def test_deleting_a_traveler_also_deletes_their_checklist_items(api: Api, trip_id: str, who):
    add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True)
    add(api, trip_id, THEO, "Renew my passport", shared=False)
    add(api, trip_id, MAX, "Pack sunscreen", shared=True)
    deactivate(api, trip_id, who["Theo"])

    assert api("DELETE", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER).status == 200

    assert [i["text"] for i in checklist(api, trip_id, OWNER).body["shared"]] == ["Pack sunscreen"]
    # A new Traveler can never be handed Theo's old items, Private ones included.
    from travel_tabby_api import store

    assert [i.text for i in store.checklist_items(trip_id)] == ["Pack sunscreen"]


@pytest.fixture
def read_before(monkeypatch):
    """Recreates a race: a request reads the Trip, then the Conductor changes it before that request writes.

    read_before(trip_id) takes the Trip as it is now and returns a function that, once called,
    makes the next requests see that Trip instead of the current one.
    """

    def snapshot(trip_id: str):
        from travel_tabby_api import store

        as_it_was = store.get_trip(trip_id)
        return lambda: monkeypatch.setattr(store, "get_trip", lambda _: as_it_was)

    return snapshot


def test_a_traveler_deactivated_while_saving_cant_change_their_checklist(api: Api, trip_id: str, who, read_before, monkeypatch):
    item_id = add(api, trip_id, THEO, "Bring a UK plug adapter", shared=True).body["id"]
    theos_request_reads = read_before(trip_id)
    deactivate(api, trip_id, who["Theo"])
    theos_request_reads()

    added = add(api, trip_id, THEO, "One more thing", shared=False)
    changed = change(api, trip_id, item_id, THEO, "Changed my mind", shared=False, ticked=True)
    deleted = delete(api, trip_id, item_id, THEO)

    for refused in (added, changed, deleted):
        assert (refused.status, refused.body) == (403, {"error": "a deactivated Traveler can't change anything"})
    monkeypatch.undo()
    assert without_ids(checklist(api, trip_id, THEO).body["mine"]) == [{"text": "Bring a UK plug adapter", "shared": True, "ticked": False}]


def test_a_traveler_deleted_while_adding_leaves_no_item_behind(api: Api, trip_id: str, who, read_before, monkeypatch):
    theos_request_reads = read_before(trip_id)
    deactivate(api, trip_id, who["Theo"])
    assert api("DELETE", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER).status == 200
    theos_request_reads()

    refused = add(api, trip_id, THEO, "Saved too late", shared=True)

    assert refused.status == 403
    monkeypatch.undo()
    from travel_tabby_api import store

    assert store.checklist_items(trip_id) == []


def test_an_item_deleted_while_its_author_edits_it_stays_deleted(api: Api, trip_id: str, monkeypatch):
    from travel_tabby_api import store

    item_id = add(api, trip_id, THEO, "Something rude", shared=True).body["id"]
    as_it_was = store.get_checklist_item(trip_id, item_id)
    assert delete(api, trip_id, item_id, OWNER).status == 200
    monkeypatch.setattr(store, "get_checklist_item", lambda *_: as_it_was)  # Theo's request read it before the delete

    refused = change(api, trip_id, item_id, THEO, "Something kind", shared=True, ticked=False)

    assert (refused.status, refused.body) == (404, {"error": "not found"})
    monkeypatch.undo()
    assert checklist(api, trip_id, THEO).body["mine"] == []
