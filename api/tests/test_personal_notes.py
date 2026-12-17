"""Personal Notes on the Trip, and on each Stop and Plan (ADR 0009).

Each Traveler, the Conductor included, has at most one Personal Note on the
Trip, and one on each Stop and each Plan. Every rule here holds for all three,
so each test runs once for a note on the Trip, once on a Stop and once on a Plan. It is Private (only its author ever gets it back) or Shared (everyone on
the Trip reads it, with the author's name). Only the author writes, edits or
switches it; the Conductor can delete someone else's Shared note but not edit it.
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


def save(api: Api, notes: str, author_id: str, claims: dict, text: str, *, shared: bool):
    return api("PUT", f"{notes}/{author_id}", claims=claims, body={"text": text, "shared": shared})


def notes_for(api: Api, notes: str, claims: dict, headers: dict | None = None):
    return api("GET", notes, claims=claims, headers=headers)


def visible(response) -> dict:
    """Which notes a reader got back: their own, and others' Shared ones, without what they may do with them."""
    return {
        "mine": response.body["mine"],
        "shared": [{k: v for k, v in note.items() if k != "canDelete"} for note in response.body["shared"]],
    }


def test_a_traveler_saves_their_note_on_the_trip_and_reads_it_back(api: Api, trip_id: str, notes: str, who):
    saved = api("PUT", f"{notes}/{who['Theo']}", claims=THEO, body={"text": "Booking ref ABC123", "shared": False})

    assert saved.status == 200, saved.body
    assert saved.body == {"text": "Booking ref ABC123", "shared": False}
    read = api("GET", notes, claims=THEO)
    assert read.status == 200
    assert visible(read) == {"mine": {"text": "Booking ref ABC123", "shared": False}, "shared": []}


@pytest.mark.parametrize(
    "reader, preview",
    [(MAX, None), (OWNER, None), (OWNER, "Theo")],
    ids=["another traveler", "the conductor", "a preview as the author"],
)
def test_a_private_note_is_returned_only_to_its_author(api: Api, trip_id: str, notes: str, who, reader, preview):
    save(api, notes, who["Theo"], THEO, "My passport number", shared=False)
    headers = {"X-Preview-As": who[preview]} if preview else None

    read = notes_for(api, notes, reader, headers)

    assert read.status == 200
    assert visible(read) == {"mine": None, "shared": []}


def deactivate(api: Api, trip_id: str, traveler_id: str) -> None:
    assert api("PATCH", f"/api/trips/{trip_id}/travelers/{traveler_id}", claims=OWNER, body={"active": False}).status == 200


@pytest.mark.parametrize(
    "reader, preview, deactivated",
    [(MAX, None, False), (OWNER, None, False), (OWNER, "Max", False), (MAX, None, True)],
    ids=["another traveler", "the conductor", "a preview as another traveler", "a deactivated traveler"],
)
def test_a_shared_note_is_returned_to_everyone_on_the_trip_with_its_authors_name(api: Api, trip_id: str, notes: str, who, reader, preview, deactivated):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)
    if deactivated:
        deactivate(api, trip_id, who["Max"])
    headers = {"X-Preview-As": who[preview]} if preview else None

    read = notes_for(api, notes, reader, headers)

    assert read.status == 200
    assert visible(read) == {"mine": None, "shared": [{"authorId": who["Theo"], "authorName": "Theo", "text": "Meet at the lobby at 8"}]}


def test_a_preview_shows_the_travelers_own_shared_note_as_theirs(api: Api, trip_id: str, notes: str, who):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)

    read = notes_for(api, notes, OWNER, {"X-Preview-As": who["Theo"]})

    assert visible(read) == {"mine": {"text": "Meet at the lobby at 8", "shared": True}, "shared": []}


@pytest.mark.parametrize("writer", [MAX, OWNER], ids=["another traveler", "the conductor"])
def test_only_the_author_can_write_their_note(api: Api, trip_id: str, notes: str, who, writer):
    save(api, notes, who["Theo"], THEO, "Theo's own words", shared=True)

    refused = save(api, notes, who["Theo"], writer, "Someone else's words", shared=False)

    assert refused.status == 403
    assert refused.body == {"error": "only its author can change a Personal Note"}
    assert notes_for(api, notes, THEO).body["mine"] == {"text": "Theo's own words", "shared": True}


def test_someone_not_on_the_trip_cant_read_or_write_notes(api: Api, trip_id: str, notes: str, who):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)

    assert notes_for(api, notes, STRANGER).status == 404
    assert save(api, notes, who["Theo"], STRANGER, "Hello", shared=True).status == 404


def test_a_deactivated_traveler_reads_their_note_but_cant_change_it_and_others_still_see_it(api: Api, trip_id: str, notes: str, who):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)
    deactivate(api, trip_id, who["Theo"])

    refused = save(api, notes, who["Theo"], THEO, "Changed my mind", shared=False)

    assert refused.status == 403
    assert refused.body == {"error": "a deactivated Traveler can't change anything"}
    assert notes_for(api, notes, THEO).body["mine"] == {"text": "Meet at the lobby at 8", "shared": True}
    assert visible(notes_for(api, notes, MAX))["shared"] == [{"authorId": who["Theo"], "authorName": "Theo", "text": "Meet at the lobby at 8"}]


@pytest.mark.parametrize("blank", ["", "   \n  "], ids=["empty", "only whitespace"])
def test_saving_an_empty_note_is_the_same_as_having_none(api: Api, trip_id: str, notes: str, who, blank):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)

    cleared = save(api, notes, who["Theo"], THEO, blank, shared=True)

    assert cleared.status == 200
    assert cleared.body is None
    assert visible(notes_for(api, notes, THEO)) == {"mine": None, "shared": []}
    assert visible(notes_for(api, notes, MAX)) == {"mine": None, "shared": []}


def test_saving_again_replaces_the_note_and_can_switch_it_between_shared_and_private(api: Api, trip_id: str, notes: str, who):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)
    assert len(notes_for(api, notes, MAX).body["shared"]) == 1

    save(api, notes, who["Theo"], THEO, "Actually, 9", shared=False)

    assert notes_for(api, notes, THEO).body["mine"] == {"text": "Actually, 9", "shared": False}
    assert notes_for(api, notes, MAX).body["shared"] == []
    save(api, notes, who["Theo"], THEO, "Actually, 9", shared=True)
    assert visible(notes_for(api, notes, MAX))["shared"] == [{"authorId": who["Theo"], "authorName": "Theo", "text": "Actually, 9"}]


def delete(api: Api, notes: str, author_id: str, claims: dict, headers: dict | None = None):
    return api("DELETE", f"{notes}/{author_id}", claims=claims, headers=headers)


def test_the_conductor_can_delete_someone_elses_shared_note(api: Api, trip_id: str, notes: str, who):
    save(api, notes, who["Theo"], THEO, "Something rude", shared=True)

    deleted = delete(api, notes, who["Theo"], OWNER)

    assert deleted.status == 200
    assert notes_for(api, notes, MAX).body["shared"] == []
    assert notes_for(api, notes, THEO).body["mine"] is None


def test_deleting_someone_elses_private_note_is_not_found_even_for_the_conductor(api: Api, trip_id: str, notes: str, who):
    save(api, notes, who["Theo"], THEO, "My passport number", shared=False)

    refused = delete(api, notes, who["Theo"], OWNER)

    assert refused.status == 404
    assert refused.body == {"error": "not found"}
    assert notes_for(api, notes, THEO).body["mine"] == {"text": "My passport number", "shared": False}


def test_another_traveler_cant_delete_a_shared_note(api: Api, trip_id: str, notes: str, who):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)

    refused = delete(api, notes, who["Theo"], MAX)

    assert refused.status == 403
    assert len(notes_for(api, notes, MAX).body["shared"]) == 1


@pytest.mark.parametrize("shared", [True, False], ids=["shared", "private"])
def test_the_author_can_delete_their_own_note(api: Api, trip_id: str, notes: str, who, shared):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=shared)

    assert delete(api, notes, who["Theo"], THEO).status == 200
    assert notes_for(api, notes, THEO).body["mine"] is None


def test_deleting_a_note_that_isnt_there_is_not_found(api: Api, trip_id: str, notes: str, who):
    assert delete(api, notes, who["Theo"], THEO).status == 404
    assert delete(api, notes, who["Theo"], OWNER).status == 404


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_every_note_write_in_a_preview_is_refused(api: Api, trip_id: str, notes: str, who, method):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)
    body = {"text": "Written in a preview", "shared": True} if method == "PUT" else None

    refused = api(method, f"{notes}/{who['Theo']}", claims=OWNER, body=body, headers={"X-Preview-As": who["Theo"]})

    assert refused.status == 403
    assert refused.body == {"error": "a preview is read-only"}
    assert notes_for(api, notes, THEO).body["mine"] == {"text": "Meet at the lobby at 8", "shared": True}


def test_deleting_a_traveler_also_deletes_their_notes(api: Api, trip_id: str, notes: str, who):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)
    deactivate(api, trip_id, who["Theo"])

    assert api("DELETE", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER).status == 200

    read = notes_for(api, notes, MAX)
    assert read.status == 200
    assert visible(read) == {"mine": None, "shared": []}


@pytest.mark.parametrize(
    "body, error",
    [
        (None, "the request body must be a JSON object"),
        ({"shared": True}, "text is required"),
        ({"text": 5, "shared": True}, "text must be text"),
        ({"text": "Hi"}, "shared is required"),
        ({"text": "Hi", "shared": "yes"}, "shared must be true or false"),
        ({"text": "Hi", "shared": True, "sharde": False}, "unexpected field: sharde"),
    ],
    ids=["no body", "no text", "text not a string", "no shared", "shared not true or false", "a field it doesn't know"],
)
def test_a_note_needs_its_text_and_whether_its_shared(api: Api, trip_id: str, notes: str, who, body, error):
    refused = api("PUT", f"{notes}/{who['Theo']}", claims=THEO, body=body)

    assert refused.status == 400
    assert refused.body == {"error": error}


def test_a_notes_text_is_saved_without_spaces_or_blank_lines_around_it(api: Api, trip_id: str, notes: str, who):
    saved = save(api, notes, who["Theo"], THEO, "  ABC123\n\n", shared=False)

    assert saved.body == {"text": "ABC123", "shared": False}
    assert notes_for(api, notes, THEO).body["mine"] == {"text": "ABC123", "shared": False}


@pytest.mark.parametrize(
    "reader, preview, deactivated, can_write",
    [(THEO, None, False, True), (THEO, None, True, False), (OWNER, "Theo", False, False)],
    ids=["the traveler", "deactivated", "a preview"],
)
def test_the_notes_say_whose_view_it_is_and_whether_they_can_write(api: Api, trip_id: str, notes: str, who, reader, preview, deactivated, can_write):
    if deactivated:
        deactivate(api, trip_id, who["Theo"])
    headers = {"X-Preview-As": who[preview]} if preview else None

    read = notes_for(api, notes, reader, headers)

    assert read.body["you"] == {"id": who["Theo"], "canWrite": can_write}


@pytest.mark.parametrize(
    "reader, preview, can_delete",
    [(OWNER, None, True), (MAX, None, False), (OWNER, "Max", False)],
    ids=["the conductor", "another traveler", "a preview"],
)
def test_only_the_conductor_is_offered_delete_on_someone_elses_shared_note(api: Api, trip_id: str, notes: str, who, reader, preview, can_delete):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)
    headers = {"X-Preview-As": who[preview]} if preview else None

    [note] = notes_for(api, notes, reader, headers).body["shared"]

    assert note["canDelete"] is can_delete


def test_a_note_holds_up_to_2000_characters(api: Api, trip_id: str, notes: str, who):
    assert save(api, notes, who["Theo"], THEO, "x" * 2000 + "  ", shared=False).status == 200

    refused = save(api, notes, who["Theo"], THEO, "x" * 2001, shared=False)

    assert refused.status == 400
    assert refused.body == {"error": "text must be 2000 characters or fewer"}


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


def test_a_traveler_deactivated_while_saving_cant_change_their_note(api: Api, trip_id: str, notes: str, who, read_before, monkeypatch):
    save(api, notes, who["Theo"], THEO, "Meet at the lobby at 8", shared=True)
    theos_request_reads = read_before(trip_id)
    deactivate(api, trip_id, who["Theo"])
    theos_request_reads()

    refused = save(api, notes, who["Theo"], THEO, "Changed my mind", shared=False)
    deleted = delete(api, notes, who["Theo"], THEO)

    assert (refused.status, refused.body) == (403, {"error": "a deactivated Traveler can't change anything"})
    assert (deleted.status, deleted.body) == (403, {"error": "a deactivated Traveler can't change anything"})
    monkeypatch.undo()
    assert notes_for(api, notes, THEO).body["mine"] == {"text": "Meet at the lobby at 8", "shared": True}


def test_a_traveler_deleted_while_saving_leaves_no_note_behind(api: Api, trip_id: str, notes: str, who, read_before, monkeypatch):
    theos_request_reads = read_before(trip_id)
    deactivate(api, trip_id, who["Theo"])
    assert api("DELETE", f"/api/trips/{trip_id}/travelers/{who['Theo']}", claims=OWNER).status == 200
    theos_request_reads()

    refused = save(api, notes, who["Theo"], THEO, "Saved too late", shared=True)

    assert refused.status == 403
    monkeypatch.undo()
    read = notes_for(api, notes, MAX)
    assert read.status == 200
    assert read.body["shared"] == []
