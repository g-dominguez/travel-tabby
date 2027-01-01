"""What a Viewer sees of a Trip's money and roster (issue #148).

Pure tests: plain records in, what the Viewer may see out. No DynamoDB Local.
"""

from dataclasses import fields

import pytest

from travel_tabby_api import access, store
from travel_tabby_api.access import Action, ExpenseForTraveler, Viewer, WriteOutcome

CONDUCTOR = store.Traveler(id="conductor", name="Cora", email="cora@example.com", is_conductor=True)
ANA = store.Traveler(id="ana", name="Ana", email="ana@example.com", is_conductor=False)
BEN = store.Traveler(id="ben", name="Ben", email=None, is_conductor=False, active=False)
TRIP = store.Trip(
    id="trip",
    name="Lisbon",
    start_date="2027-05-01",
    end_date="2027-05-08",
    currency="EUR",
    how_to_pay="Venmo @cora",
    created_at="2027-01-01T00:00:00+00:00",
    travelers=[CONDUCTOR, ANA, BEN],
)


def viewer(traveler: store.Traveler, is_preview: bool = False) -> Viewer:
    return Viewer(trip=TRIP, traveler=traveler, is_preview=is_preview)


def expense(id: str, shares: dict[str, int], **links: str) -> store.Expense:
    return store.Expense(
        id=id,
        description=f"Expense {id}",
        date_charged="2027-02-01",
        total=sum(shares.values()),
        category="Lodging",
        booking_ref="ABC123",
        private_note="paid with the Amex",
        last_updated="2027-02-01T10:00:00+00:00",
        shares=[store.Share(t, a) for t, a in shares.items()],
        **links,
    )


HOTEL = expense("hotel", {"conductor": 30000, "ana": 30000, "ben": 30000})
TAXI = expense("taxi", {"conductor": 2000, "ben": 2000})


def test_a_traveler_sees_only_expenses_they_have_a_share_in_and_only_their_own_share():
    assert access.expenses_for(viewer(ANA), [HOTEL, TAXI]) == [
        ExpenseForTraveler(
            id="hotel",
            description="Expense hotel",
            date_charged="2027-02-01",
            category="Lodging",
            total=90000,
            my_share=30000,
            booking_ref="ABC123",
            last_updated="2027-02-01T10:00:00+00:00",
        )
    ]


def test_the_conductor_sees_every_expense_in_full():
    assert access.expenses_for(viewer(CONDUCTOR), [HOTEL, TAXI]) == [HOTEL, TAXI]


def test_a_traveler_cannot_see_an_expense_they_have_no_share_in():
    assert access.expense_for(viewer(ANA), TAXI) is None


def test_a_preview_sees_expenses_as_the_previewed_traveler():
    assert [e.id for e in access.expenses_for(viewer(ANA, is_preview=True), [HOTEL, TAXI])] == ["hotel"]
    assert isinstance(access.expense_for(viewer(ANA, is_preview=True), HOTEL), ExpenseForTraveler)


def test_what_a_traveler_sees_of_an_expense_is_exactly_these_fields():
    """Adding a field fails here until someone decides on purpose that Travelers should see it."""
    assert [f.name for f in fields(ExpenseForTraveler)] == [
        "id",
        "description",
        "date_charged",
        "category",
        "total",
        "my_share",
        "booking_ref",
        "last_updated",
    ]


LINKED_HOTEL = expense("hotel", {"ana": 45000, "ben": 45000}, stop_id="porto")


def test_a_linked_price_shows_the_total_and_the_viewers_own_share():
    assert access.linked_price(viewer(ANA), HOTEL) == access.LinkedPrice(
        id="hotel", description="Expense hotel", total=90000, my_share=30000
    )


def test_a_traveler_with_no_share_sees_no_linked_price_at_all():
    assert access.linked_price(viewer(ANA), TAXI) is None


def test_the_conductor_sees_every_linked_price_with_a_share_only_if_they_have_one():
    assert access.linked_price(viewer(CONDUCTOR), LINKED_HOTEL) == access.LinkedPrice(
        id="hotel", description="Expense hotel", total=90000, my_share=None
    )


def repayment(id: str, traveler_id: str) -> store.Repayment:
    return store.Repayment(
        id=id, traveler_id=traveler_id, amount=5000, date="2027-03-01", method="Venmo", note="", last_updated="2027-03-01T09:00:00+00:00"
    )


FROM_ANA = repayment("r1", "ana")
FROM_BEN = repayment("r2", "ben")


def test_the_conductor_sees_every_repayment_with_who_it_was_from():
    assert access.repayments_for(viewer(CONDUCTOR), [FROM_ANA, FROM_BEN]) == [
        access.RepaymentFrom(FROM_ANA, name="Ana"),
        access.RepaymentFrom(FROM_BEN, name="Ben"),
    ]


def test_a_traveler_sees_only_their_own_repayments_without_names():
    assert access.repayments_for(viewer(ANA), [FROM_ANA, FROM_BEN]) == [FROM_ANA]


def test_a_traveler_cannot_see_someone_elses_repayment():
    assert access.repayment_for(viewer(ANA), FROM_BEN) is None


def test_a_preview_sees_only_the_previewed_travelers_repayments():
    assert access.repayments_for(viewer(BEN, is_preview=True), [FROM_ANA, FROM_BEN]) == [FROM_BEN]


def test_the_conductor_gets_every_travelers_details_deactivated_ones_too():
    assert access.roster_detail_for(viewer(CONDUCTOR)) == [CONDUCTOR, ANA, BEN]


def test_a_traveler_gets_no_one_elses_details():
    assert access.roster_detail_for(viewer(ANA)) is None


def test_a_preview_gets_no_roster_details():
    assert access.roster_detail_for(viewer(ANA, is_preview=True)) is None


# One write decision for a Traveler's own items (issue #149).

def note(author: store.Traveler, shared: bool) -> store.PersonalNote:
    return store.PersonalNote(id="n", author_id=author.id, text="Bring sunscreen", shared=shared, written_at=None)


def test_someone_elses_private_note_is_not_found_even_for_the_conductor():
    for action in (Action.EDIT, Action.DELETE):
        assert access.write_decision(viewer(CONDUCTOR), action, note(ANA, shared=False)) is WriteOutcome.NOT_FOUND


def test_the_author_may_edit_or_delete_their_own_note_private_or_shared():
    for shared in (False, True):
        for action in (Action.EDIT, Action.DELETE):
            assert access.write_decision(viewer(ANA), action, note(ANA, shared)) is WriteOutcome.ALLOWED


def test_only_the_author_edits_a_shared_note_not_even_the_conductor():
    assert access.write_decision(viewer(CONDUCTOR), Action.EDIT, note(ANA, shared=True)) is WriteOutcome.NOT_AUTHOR


def test_the_conductor_may_delete_someone_elses_shared_note():
    assert access.write_decision(viewer(CONDUCTOR), Action.DELETE, note(ANA, shared=True)) is WriteOutcome.ALLOWED


def test_another_traveler_may_not_delete_someone_elses_shared_note():
    assert access.write_decision(viewer(ANA), Action.DELETE, note(CONDUCTOR, shared=True)) is WriteOutcome.NOT_AUTHOR


def test_a_deactivated_author_may_not_edit_or_delete_their_own_note():
    for action in (Action.EDIT, Action.DELETE):
        assert access.write_decision(viewer(BEN), action, note(BEN, shared=False)) is WriteOutcome.DEACTIVATED


def test_a_preview_never_finds_the_previewed_travelers_private_note_and_writes_nothing():
    preview = viewer(ANA, is_preview=True)
    for action in (Action.EDIT, Action.DELETE):
        assert access.write_decision(preview, action, note(ANA, shared=False)) is WriteOutcome.NOT_FOUND
        assert access.write_decision(preview, action, note(ANA, shared=True)) is WriteOutcome.DEACTIVATED


def test_any_active_traveler_may_tick_a_group_item_but_not_once_deactivated_or_in_a_preview():
    assert access.write_decision(viewer(ANA), Action.TICK) is WriteOutcome.ALLOWED
    assert access.write_decision(viewer(CONDUCTOR), Action.TICK) is WriteOutcome.ALLOWED
    assert access.write_decision(viewer(BEN), Action.TICK) is WriteOutcome.DEACTIVATED
    assert access.write_decision(viewer(ANA, is_preview=True), Action.TICK) is WriteOutcome.DEACTIVATED


def test_an_edit_or_delete_must_name_its_item_or_it_isnt_decided_at_all():
    for action in (Action.EDIT, Action.DELETE):
        with pytest.raises(ValueError):
            access.write_decision(viewer(ANA), action)
