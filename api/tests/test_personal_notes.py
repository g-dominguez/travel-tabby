"""Personal Notes on the Trip, and on each Stop and Plan (ADR 0009, ADR 0010).

Each Traveler, the Conductor included, can add any number of Personal Notes on
the Trip, each Stop and each Plan. Every rule here holds for all three, so each
test runs once for notes on the Trip, once on a Stop and once on a Plan. A note
is Private (only its author ever gets it back) or Shared (everyone on the Trip
reads it, with the author's name). Each place shows one Notes timeline, oldest
first. Only the author edits a note or switches it; the Conductor can delete
someone else's Shared note but not edit it.
"""

from datetime import datetime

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


@pytest.fixture(params=["trip", "stop", "plan"], ids=["on the trip", "on a stop", "on a plan"])
def notes(request, api: Api, trip_id: str) -> str:
    """The API path of the notes on one target: the Trip itself, or a Stop or Plan on it."""
    if request.param == "trip":
        return f"/api/trips/{trip_id}/notes"
    if request.param == "plan":
        flight = {"title": "Flight to London", "date": "2027-06-01", "travel": True}
        plan_id = api("POST", f"/api/trips/{trip_id}/plans", claims=OWNER, body=flight).body["id"]
        return f"/api/trips/{trip_id}/plans/{plan_id}/notes"
    london = {"name": "London", "arrivalDate": "2027-06-01", "departureDate": "2027-06-05"}
    stop_id = api("POST", f"/api/trips/{trip_id}/stops", claims=OWNER, body=london).body["id"]
    return f"/api/trips/{trip_id}/stops/{stop_id}/notes"


def add(api: Api, notes: str, claims: dict, text: str, *, shared: bool, headers: dict | None = None):
    return api("POST", notes, claims=claims, body={"text": text, "shared": shared}, headers=headers)


def edit(api: Api, notes: str, note_id: str, claims: dict, text: str, *, shared: bool, headers: dict | None = None):
    return api("PUT", f"{notes}/{note_id}", claims=claims, body={"text": text, "shared": shared}, headers=headers)


def delete(api: Api, notes: str, note_id: str, claims: dict, headers: dict | None = None):
    return api("DELETE", f"{notes}/{note_id}", claims=claims, headers=headers)


def read(api: Api, notes: str, claims: dict, headers: dict | None = None):
    response = api("GET", notes, claims=claims, headers=headers)
    assert response.status == 200, response.body
    return response.body


def timeline(api: Api, notes: str, claims: dict, headers: dict | None = None) -> list[tuple]:
    """The Notes timeline a reader gets back, as (author, text, Shared) only."""
    return [(n["authorName"], n["text"], n["shared"]) for n in read(api, notes, claims, headers)["notes"]]


def preview_as(who: dict[str, str], name: str | None) -> dict | None:
    return {"X-Preview-As": who[name]} if name else None


def deactivate(api: Api, trip_id: str, traveler_id: str) -> None:
    assert api("PATCH", f"/api/trips/{trip_id}/travelers/{traveler_id}", claims=OWNER, body={"active": False}).status == 200


def test_a_traveler_adds_several_notes_in_one_place_and_none_replaces_another(api: Api, trip_id: str, notes: str, who):
    first = add(api, notes, THEO, "Hotel ref ABC123", shared=False)
    second = add(api, notes, THEO, "Train ref XYZ789", shared=True)

    assert first.status == 201, first.body
    assert second.status == 201, second.body
    assert first.body["id"] != second.body["id"]
    assert {k: second.body[k] for k in ("authorId", "authorName", "text", "shared")} == {
        "authorId": who["Theo"],
        "authorName": "Theo",
        "text": "Train ref XYZ789",
        "shared": True,
    }
    assert timeline(api, notes, THEO) == [("Theo", "Hotel ref ABC123", False), ("Theo", "Train ref XYZ789", True)]


def test_the_timeline_is_everyones_shared_notes_and_your_own_private_ones_oldest_first(api: Api, trip_id: str, notes: str, who):
    add(api, notes, THEO, "Hotel ref ABC123", shared=False)
    add(api, notes, MAX, "Meet at the lobby at 8", shared=True)
    add(api, notes, OWNER, "Tickets are in my bag", shared=True)
    add(api, notes, THEO, "Bring the adapter", shared=True)
    add(api, notes, MAX, "My seat is 14C", shared=False)

    assert timeline(api, notes, THEO) == [
        ("Theo", "Hotel ref ABC123", False),
        ("Max", "Meet at the lobby at 8", True),
        ("Olivia", "Tickets are in my bag", True),
        ("Theo", "Bring the adapter", True),
    ]
    assert timeline(api, notes, MAX) == [
        ("Max", "Meet at the lobby at 8", True),
        ("Olivia", "Tickets are in my bag", True),
        ("Theo", "Bring the adapter", True),
        ("Max", "My seat is 14C", False),
    ]


def test_each_note_says_when_it_was_written(api: Api, trip_id: str, notes: str, who):
    added = add(api, notes, THEO, "Hotel ref ABC123", shared=False).body

    [listed] = read(api, notes, THEO)["notes"]

    assert listed["writtenAt"] == added["writtenAt"]
    assert datetime.fromisoformat(added["writtenAt"]).tzinfo is not None


@pytest.mark.parametrize(
    "reader, preview",
    [(MAX, None), (OWNER, None), (OWNER, "Theo"), (OWNER, "Max")],
    ids=["another traveler", "the conductor", "a preview as the author", "a preview as another traveler"],
)
def test_a_private_note_is_returned_only_to_its_author(api: Api, trip_id: str, notes: str, who, reader, preview):
    add(api, notes, THEO, "My passport number", shared=False)

    assert timeline(api, notes, reader, preview_as(who, preview)) == []


@pytest.mark.parametrize(
    "reader, preview, deactivated",
    [(MAX, None, False), (OWNER, None, False), (OWNER, "Max", False), (OWNER, "Theo", False), (MAX, None, True)],
    ids=["another traveler", "the conductor", "a preview as another traveler", "a preview as the author", "a deactivated traveler"],
)
def test_a_shared_note_is_returned_to_everyone_on_the_trip_with_its_authors_name(api: Api, trip_id: str, notes: str, who, reader, preview, deactivated):
    add(api, notes, THEO, "Meet at the lobby at 8", shared=True)
    if deactivated:
        deactivate(api, trip_id, who["Max"])

    [note] = read(api, notes, reader, preview_as(who, preview))["notes"]

    assert (note["authorId"], note["authorName"], note["text"], note["shared"]) == (who["Theo"], "Theo", "Meet at the lobby at 8", True)


def test_the_author_edits_their_note_and_switches_it_between_shared_and_private(api: Api, trip_id: str, notes: str, who):
    note_id = add(api, notes, THEO, "Meet at the lobby at 8", shared=True).body["id"]

    edited = edit(api, notes, note_id, THEO, "Actually, 9", shared=False)

    assert edited.status == 200, edited.body
    assert {k: edited.body[k] for k in ("id", "text", "shared")} == {"id": note_id, "text": "Actually, 9", "shared": False}
    assert timeline(api, notes, THEO) == [("Theo", "Actually, 9", False)]
    assert timeline(api, notes, MAX) == []
    edit(api, notes, note_id, THEO, "Actually, 9", shared=True)
    assert timeline(api, notes, MAX) == [("Theo", "Actually, 9", True)]


def test_an_edited_note_keeps_its_place_and_its_time(api: Api, trip_id: str, notes: str, who):
    first = add(api, notes, THEO, "Hotel ref ABC123", shared=True).body
    add(api, notes, MAX, "Meet at the lobby at 8", shared=True)

    edited = edit(api, notes, first["id"], THEO, "Hotel ref ABC124", shared=True)

    assert edited.body["writtenAt"] == first["writtenAt"]
    assert timeline(api, notes, MAX) == [("Theo", "Hotel ref ABC124", True), ("Max", "Meet at the lobby at 8", True)]


@pytest.mark.parametrize("editor", [MAX, OWNER], ids=["another traveler", "the conductor"])
def test_only_the_author_can_edit_their_shared_note(api: Api, trip_id: str, notes: str, who, editor):
    note_id = add(api, notes, THEO, "Theo's own words", shared=True).body["id"]

    refused = edit(api, notes, note_id, editor, "Someone else's words", shared=False)

    assert refused.status == 403
    assert refused.body == {"error": "only its author can change a Personal Note"}
    assert timeline(api, notes, THEO) == [("Theo", "Theo's own words", True)]


@pytest.mark.parametrize("editor", [MAX, OWNER], ids=["another traveler", "the conductor"])
def test_someone_elses_private_note_is_not_found_to_edit_or_delete(api: Api, trip_id: str, notes: str, who, editor):
    note_id = add(api, notes, THEO, "My passport number", shared=False).body["id"]

    edited = edit(api, notes, note_id, editor, "Someone else's words", shared=True)
    deleted = delete(api, notes, note_id, editor)

    assert (edited.status, edited.body) == (404, {"error": "not found"})
    assert (deleted.status, deleted.body) == (404, {"error": "not found"})
    assert timeline(api, notes, THEO) == [("Theo", "My passport number", False)]


def test_editing_or_deleting_a_note_that_isnt_there_is_not_found(api: Api, trip_id: str, notes: str, who):
    assert edit(api, notes, "no-such-note", THEO, "Hello", shared=True).status == 404
    assert delete(api, notes, "no-such-note", THEO).status == 404
    assert delete(api, notes, "no-such-note", OWNER).status == 404


def test_someone_not_on_the_trip_cant_read_or_write_notes(api: Api, trip_id: str, notes: str, who):
    note_id = add(api, notes, THEO, "Meet at the lobby at 8", shared=True).body["id"]

    assert api("GET", notes, claims=STRANGER).status == 404
    assert add(api, notes, STRANGER, "Hello", shared=True).status == 404
    assert edit(api, notes, note_id, STRANGER, "Hello", shared=True).status == 404
    assert delete(api, notes, note_id, STRANGER).status == 404


def test_a_deactivated_traveler_reads_their_notes_but_cant_add_edit_or_delete_and_others_still_see_them(api: Api, trip_id: str, notes: str, who):
    shared_id = add(api, notes, THEO, "Meet at the lobby at 8", shared=True).body["id"]
    add(api, notes, THEO, "My passport number", shared=False)
    add(api, notes, MAX, "My seat is 14C", shared=True)
    deactivate(api, trip_id, who["Theo"])

    refusals = [
        add(api, notes, THEO, "One more", shared=False),
        edit(api, notes, shared_id, THEO, "Changed my mind", shared=False),
        delete(api, notes, shared_id, THEO),
    ]

    for refused in refusals:
        assert (refused.status, refused.body) == (403, {"error": "a deactivated Traveler can't change anything"})
    assert timeline(api, notes, THEO) == [("Theo", "Meet at the lobby at 8", True), ("Theo", "My passport number", False), ("Max", "My seat is 14C", True)]
    assert timeline(api, notes, MAX) == [("Theo", "Meet at the lobby at 8", True), ("Max", "My seat is 14C", True)]


def test_the_conductor_can_delete_someone_elses_shared_note(api: Api, trip_id: str, notes: str, who):
    note_id = add(api, notes, THEO, "Something rude", shared=True).body["id"]

    deleted = delete(api, notes, note_id, OWNER)

    assert deleted.status == 200
    assert timeline(api, notes, THEO) == []


def test_another_traveler_cant_delete_a_shared_note(api: Api, trip_id: str, notes: str, who):
    note_id = add(api, notes, THEO, "Meet at the lobby at 8", shared=True).body["id"]

    refused = delete(api, notes, note_id, MAX)

    assert refused.status == 403
    assert timeline(api, notes, MAX) == [("Theo", "Meet at the lobby at 8", True)]


@pytest.mark.parametrize("shared", [True, False], ids=["shared", "private"])
def test_the_author_deletes_one_note_and_keeps_the_others(api: Api, trip_id: str, notes: str, who, shared):
    note_id = add(api, notes, THEO, "Meet at the lobby at 8", shared=shared).body["id"]
    add(api, notes, THEO, "Bring the adapter", shared=shared)

    assert delete(api, notes, note_id, THEO).status == 200
    assert timeline(api, notes, THEO) == [("Theo", "Bring the adapter", shared)]


@pytest.mark.parametrize("method", ["POST", "PUT", "DELETE"])
def test_every_note_write_in_a_preview_is_refused(api: Api, trip_id: str, notes: str, who, method):
    note_id = add(api, notes, THEO, "Meet at the lobby at 8", shared=True).body["id"]
    path = notes if method == "POST" else f"{notes}/{note_id}"
    body = {"text": "Written in a preview", "shared": True} if method != "DELETE" else None

    refused = api(method, path, claims=OWNER, body=body, headers={"X-Preview-As": who["Theo"]})

    assert refused.status == 403
    assert refused.body == {"error": "a preview is read-only"}
    assert timeline(api, notes, THEO) == [("Theo", "Meet at the lobby at 8", True)]


def test_deleting_a_traveler_also_deletes_their_notes(api: Api, trip_id: str, notes: str, who):
    add(api, notes, THEO, "Meet at the lobby at 8", shared=True)
    add(api, notes, THEO, "My passport number", shared=False)
    add(api, notes, MAX, "My seat is 14C", shared=True)
    deactivate(api, trip_id, who["Theo"])

    assert api("DELETE", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER).status == 200

    assert timeline(api, notes, MAX) == [("Max", "My seat is 14C", True)]


@pytest.mark.parametrize(
    "body, error",
    [
        (None, "the request body must be a JSON object"),
        ({"shared": True}, "text is required"),
        ({"text": 5, "shared": True}, "text must be text"),
        ({"text": "  \n ", "shared": True}, "text can't be empty"),
        ({"text": "x" * 2001, "shared": True}, "text must be 2000 characters or fewer"),
        ({"text": "Hi"}, "shared is required"),
        ({"text": "Hi", "shared": "yes"}, "shared must be true or false"),
        ({"text": "Hi", "shared": True, "sharde": False}, "unexpected field: sharde"),
    ],
    ids=["no body", "no text", "text not a string", "only whitespace", "too long", "no shared", "shared not true or false", "a field it doesn't know"],
)
@pytest.mark.parametrize("method", ["POST", "PUT"], ids=["adding", "editing"])
def test_a_note_needs_its_text_and_whether_its_shared(api: Api, trip_id: str, notes: str, who, body, error, method):
    note_id = add(api, notes, THEO, "Meet at the lobby at 8", shared=True).body["id"]

    refused = api(method, notes if method == "POST" else f"{notes}/{note_id}", claims=THEO, body=body)

    assert refused.status == 400
    assert refused.body == {"error": error}
    assert timeline(api, notes, THEO) == [("Theo", "Meet at the lobby at 8", True)]


def test_a_notes_text_is_saved_without_spaces_or_blank_lines_around_it_and_holds_up_to_2000_characters(api: Api, trip_id: str, notes: str, who):
    added = add(api, notes, THEO, "  ABC123\n\n", shared=False)
    long = add(api, notes, THEO, "x" * 2000 + "  ", shared=False)

    assert added.body["text"] == "ABC123"
    assert long.status == 201
    assert timeline(api, notes, THEO) == [("Theo", "ABC123", False), ("Theo", "x" * 2000, False)]


@pytest.mark.parametrize(
    "reader, preview, deactivated, can_write",
    [(THEO, None, False, True), (THEO, None, True, False), (OWNER, "Theo", False, False)],
    ids=["the traveler", "deactivated", "a preview"],
)
def test_the_timeline_says_whose_view_it_is_and_whether_they_can_write(api: Api, trip_id: str, notes: str, who, reader, preview, deactivated, can_write):
    if deactivated:
        deactivate(api, trip_id, who["Theo"])

    assert read(api, notes, reader, preview_as(who, preview))["you"] == {"id": who["Theo"], "canWrite": can_write}


@pytest.mark.parametrize(
    "reader, preview, deactivated, can_edit, can_delete",
    [
        (THEO, None, False, True, True),
        (THEO, None, True, False, False),
        (OWNER, "Theo", False, False, False),
        (OWNER, None, False, False, True),
        (MAX, None, False, False, False),
        (OWNER, "Max", False, False, False),
    ],
    ids=["its author", "its author deactivated", "a preview as its author", "the conductor", "another traveler", "a preview as another traveler"],
)
def test_each_note_says_what_the_reader_may_do_with_it(api: Api, trip_id: str, notes: str, who, reader, preview, deactivated, can_edit, can_delete):
    add(api, notes, THEO, "Meet at the lobby at 8", shared=True)
    if deactivated:
        deactivate(api, trip_id, who["Theo"])

    [note] = read(api, notes, reader, preview_as(who, preview))["notes"]

    assert (note["canEdit"], note["canDelete"]) == (can_edit, can_delete)


def save_the_old_way(trip_id: str, notes: str, author_id: str, text: str, *, shared: bool) -> None:
    """A note as it was stored before ADR 0010, one per author per place: under its author's ID,
    with no time. The API no longer writes these, so this puts one straight in the table, as if
    it had been saved before this change."""
    import os

    import boto3

    on = notes.removeprefix(f"/api/trips/{trip_id}/").removesuffix("notes").rstrip("/")
    on = "TRIP" if not on else on.replace("stops/", "STOP#").replace("plans/", "PLAN#")
    item = {"pk": f"TRIP#{trip_id}", "sk": f"NOTE#{on}#{author_id}", "authorId": author_id, "text": text, "shared": shared}
    boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"]).put_item(Item=item)


def test_a_note_from_before_the_timeline_has_its_authors_id_as_its_id_no_time_and_comes_first(api: Api, trip_id: str, notes: str, who):
    add(api, notes, MAX, "Meet at the lobby at 8", shared=True)
    save_the_old_way(trip_id, notes, who["Theo"], "Booking ref ABC123", shared=True)

    [old, new] = read(api, notes, MAX)["notes"]

    assert (old["id"], old["authorName"], old["text"], old["writtenAt"]) == (who["Theo"], "Theo", "Booking ref ABC123", None)
    assert new["text"] == "Meet at the lobby at 8"


def test_a_note_from_before_the_timeline_is_edited_by_its_id_and_keeps_its_place(api: Api, trip_id: str, notes: str, who):
    save_the_old_way(trip_id, notes, who["Theo"], "Booking ref ABC123", shared=False)
    add(api, notes, THEO, "Bring the adapter", shared=False)

    edited = edit(api, notes, who["Theo"], THEO, "Booking ref ABC124", shared=True)

    assert edited.status == 200, edited.body
    assert (edited.body["id"], edited.body["writtenAt"]) == (who["Theo"], None)
    assert timeline(api, notes, THEO) == [("Theo", "Booking ref ABC124", True), ("Theo", "Bring the adapter", False)]
    assert timeline(api, notes, MAX) == [("Theo", "Booking ref ABC124", True)]


@pytest.mark.parametrize("deleter", [THEO, OWNER], ids=["its author", "the conductor"])
def test_a_note_from_before_the_timeline_is_deleted_by_its_id(api: Api, trip_id: str, notes: str, who, deleter):
    save_the_old_way(trip_id, notes, who["Theo"], "Meet at the lobby at 8", shared=True)
    add(api, notes, THEO, "Bring the adapter", shared=True)

    assert delete(api, notes, who["Theo"], deleter).status == 200
    assert timeline(api, notes, THEO) == [("Theo", "Bring the adapter", True)]


def test_deleting_a_traveler_deletes_their_notes_from_before_the_timeline_too(api: Api, trip_id: str, notes: str, who):
    save_the_old_way(trip_id, notes, who["Theo"], "Meet at the lobby at 8", shared=True)
    add(api, notes, THEO, "Bring the adapter", shared=True)
    save_the_old_way(trip_id, notes, who["Max"], "My seat is 14C", shared=True)
    deactivate(api, trip_id, who["Theo"])

    assert api("DELETE", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER).status == 200

    assert timeline(api, notes, MAX) == [("Max", "My seat is 14C", True)]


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


def test_a_traveler_deactivated_while_saving_cant_change_their_notes(api: Api, trip_id: str, notes: str, who, read_before, monkeypatch):
    note_id = add(api, notes, THEO, "Meet at the lobby at 8", shared=True).body["id"]
    theos_request_reads = read_before(trip_id)
    deactivate(api, trip_id, who["Theo"])
    theos_request_reads()

    refusals = [
        add(api, notes, THEO, "One more", shared=False),
        edit(api, notes, note_id, THEO, "Changed my mind", shared=False),
        delete(api, notes, note_id, THEO),
    ]

    for refused in refusals:
        assert (refused.status, refused.body) == (403, {"error": "a deactivated Traveler can't change anything"})
    monkeypatch.undo()
    assert timeline(api, notes, THEO) == [("Theo", "Meet at the lobby at 8", True)]


def test_a_traveler_deleted_while_saving_leaves_no_note_behind(api: Api, trip_id: str, notes: str, who, read_before, monkeypatch):
    theos_request_reads = read_before(trip_id)
    deactivate(api, trip_id, who["Theo"])
    assert api("DELETE", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER).status == 200
    theos_request_reads()

    refused = add(api, notes, THEO, "Saved too late", shared=True)

    assert refused.status == 403
    monkeypatch.undo()
    assert timeline(api, notes, MAX) == []
