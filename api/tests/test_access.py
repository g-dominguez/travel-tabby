"""What a Viewer sees of a Trip's money and roster (issue #148).

Pure tests: plain records in, what the Viewer may see out. No DynamoDB Local.
"""

from dataclasses import fields, replace

import pytest

from travel_tabby_api import access, store
from travel_tabby_api.access import Action, ExpenseForTraveler, Viewer, WriteOutcome

CONDUCTOR = store.Traveler(id="conductor", name="Cora", email="cora@example.com", is_conductor=True)
ANA = store.Traveler(id="ana", name="Ana", email="ana@example.com", is_conductor=False)
SAM = store.Traveler(id="sam", name="Sam", email="sam@example.com", is_conductor=False)
BEN = store.Traveler(id="ben", name="Ben", email=None, is_conductor=False, active=False)
TRIP = store.Trip(
    id="trip",
    name="Lisbon",
    start_date="2027-05-01",
    end_date="2027-05-08",
    currency="EUR",
    how_to_pay="Venmo @cora",
    created_at="2027-01-01T00:00:00+00:00",
    travelers=[CONDUCTOR, ANA, BEN, SAM],
)


def viewer(traveler: store.Traveler, is_preview: bool = False) -> Viewer:
    return Viewer(trip=TRIP, traveler=traveler, is_preview=is_preview)


def expense(id: str, shares: dict[str, int], payer: str | None = None, **links: str) -> store.Expense:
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
        payer_id=payer,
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
            share=store.Share("ana", 30000),
            paid_by="conductor",
            booking_ref="ABC123",
            last_updated="2027-02-01T10:00:00+00:00",
        )
    ]


def test_the_conductor_sees_in_full_every_expense_saved_before_payers_existed_as_they_paid_it():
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
        "share",
        "paid_by",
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


def repayment(id: str, traveler_id: str, recipient: str | None = None) -> store.Repayment:
    return store.Repayment(
        id=id,
        traveler_id=traveler_id,
        amount=5000,
        date="2027-03-01",
        method="Venmo",
        note="",
        last_updated="2027-03-01T09:00:00+00:00",
        recipient_id=recipient,
    )


FROM_ANA = repayment("r1", "ana")
FROM_BEN = repayment("r2", "ben")


def test_the_conductor_sees_every_repayment_sent_to_them_with_who_it_was_from():
    assert access.repayments_for(viewer(CONDUCTOR), [FROM_ANA, FROM_BEN]) == [
        access.RepaymentFrom(FROM_ANA, name="Ana"),
        access.RepaymentFrom(FROM_BEN, name="Ben"),
    ]


def test_a_traveler_sees_only_their_own_repayments_with_who_each_went_to():
    assert access.repayments_for(viewer(ANA), [FROM_ANA, FROM_BEN]) == [access.RepaymentTo(FROM_ANA, name="Cora")]


def test_a_traveler_cannot_see_someone_elses_repayment():
    assert access.repayment_for(viewer(ANA), FROM_BEN) is None


def test_a_preview_sees_only_the_previewed_travelers_repayments():
    assert access.repayments_for(viewer(BEN, is_preview=True), [FROM_ANA, FROM_BEN]) == [access.RepaymentTo(FROM_BEN, name="Cora")]


def test_the_conductor_gets_every_travelers_details_deactivated_ones_too():
    assert access.roster_detail_for(viewer(CONDUCTOR)) == [CONDUCTOR, ANA, BEN, SAM]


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


# Who sees which Expenses once any Traveler can pay (ADR 0012, issue #153).

DINNER = expense("dinner", {"ana": 4000, "sam": 4000}, payer="sam")  # Sam paid; the Conductor isn't in it


def test_the_conductor_does_not_see_an_expense_between_two_other_travelers():
    assert access.expense_for(viewer(CONDUCTOR), DINNER) is None


GROCERIES = expense("groceries", {"conductor": 1500, "ana": 1500}, payer="sam")  # Sam paid and left himself out


def test_a_share_holder_sees_who_paid_and_only_their_own_share_the_conductor_included():
    assert access.expense_for(viewer(CONDUCTOR), GROCERIES) == ExpenseForTraveler(
        id="groceries",
        description="Expense groceries",
        date_charged="2027-02-01",
        category="Lodging",
        total=3000,
        share=store.Share("conductor", 1500),
        paid_by="sam",
        booking_ref="ABC123",
        last_updated="2027-02-01T10:00:00+00:00",
    )


def test_the_payer_sees_every_share_and_the_private_note_even_with_no_share_of_their_own():
    assert access.expense_for(viewer(SAM), GROCERIES) == GROCERIES


def test_a_preview_shows_only_the_previewed_travelers_expenses_the_conductor_is_also_in_or_paid():
    preview = viewer(ANA, is_preview=True)
    assert [e.id for e in access.expenses_for(preview, [HOTEL, DINNER, GROCERIES])] == ["hotel", "groceries"]
    assert access.expense_for(preview, DINNER) is None


def test_a_preview_says_when_some_of_the_previewed_travelers_expenses_are_not_shown():
    assert access.some_hidden_in_preview(viewer(ANA, is_preview=True), [HOTEL, DINNER]) is True
    assert access.some_hidden_in_preview(viewer(ANA, is_preview=True), [HOTEL, GROCERIES]) is False


def test_nothing_is_hidden_outside_a_preview():
    assert access.some_hidden_in_preview(viewer(ANA), [HOTEL, DINNER]) is False


def test_a_preview_shows_an_expense_the_conductor_did_not_pay_exactly_as_the_conductor_sees_it():
    """Only the Conductor's own Share: a preview never shows more than the Conductor could see themselves."""
    as_the_conductor_sees_it = access.expense_for(viewer(CONDUCTOR), GROCERIES)
    assert access.expense_for(viewer(SAM, is_preview=True), GROCERIES) == as_the_conductor_sees_it  # the Payer's preview
    assert access.expense_for(viewer(ANA, is_preview=True), GROCERIES) == as_the_conductor_sees_it  # another Share holder's


def test_a_preview_shows_the_previewed_travelers_share_of_an_expense_the_conductor_paid():
    """The Conductor paid it, so they already see every Share in it."""
    assert access.expense_for(viewer(ANA, is_preview=True), HOTEL).share == store.Share("ana", 30000)


def test_a_preview_never_shows_a_private_note():
    assert access.expense_for(viewer(CONDUCTOR, is_preview=True), HOTEL).private_note == ""


def test_a_deactivated_traveler_still_reads_the_expenses_they_are_in():
    assert [e.id for e in access.expenses_for(viewer(BEN), [HOTEL, TAXI, DINNER])] == ["hotel", "taxi"]


ANA_TO_SAM = repayment("r3", "ana", recipient="sam")


def test_the_conductor_does_not_see_a_repayment_between_two_other_travelers():
    assert access.repayment_for(viewer(CONDUCTOR), ANA_TO_SAM) is None


def test_the_recipient_sees_a_repayment_with_who_it_was_from():
    assert access.repayment_for(viewer(SAM), ANA_TO_SAM) == access.RepaymentFrom(ANA_TO_SAM, name="Ana")


def test_the_sender_sees_a_repayment_with_who_it_went_to():
    assert access.repayment_for(viewer(ANA), ANA_TO_SAM) == access.RepaymentTo(ANA_TO_SAM, name="Sam")


def test_a_preview_shows_only_repayments_between_the_previewed_traveler_and_the_conductor():
    preview = viewer(ANA, is_preview=True)
    assert access.repayments_for(preview, [FROM_ANA, ANA_TO_SAM]) == [access.RepaymentTo(FROM_ANA, name="Cora")]


# Pair lines: each Viewer's Balance with each person they've shared money with (ADR 0012).

MONEY = [HOTEL, DINNER, GROCERIES]  # HOTEL: Cora paid for Ana and Ben. DINNER: Sam paid for Ana. GROCERIES: Sam paid for Cora and Ana.
REPAID = [ANA_TO_SAM]  # Ana sent Sam 50.00


def test_a_traveler_sees_a_netted_line_with_each_person_they_have_shared_money_with():
    assert access.lines_for(viewer(ANA), MONEY, REPAID) == [
        access.Line(traveler_id="conductor", name="Cora", balance=30000),  # Ana owes Cora 300.00
        access.Line(traveler_id="sam", name="Sam", balance=500),  # 40.00 + 15.00 - the 50.00 she sent
    ]


def test_the_conductor_sees_only_their_own_lines_never_one_between_two_others():
    assert access.lines_for(viewer(CONDUCTOR), MONEY, REPAID) == [
        access.Line(traveler_id="ana", name="Ana", balance=-30000),  # Ana owes Cora
        access.Line(traveler_id="ben", name="Ben", balance=-30000),
        access.Line(traveler_id="sam", name="Sam", balance=1500),  # Cora owes Sam for groceries
    ]


def test_a_settled_pair_still_has_a_line():
    repaid = REPAID + [repayment("r4", "conductor", recipient="sam")]
    repaid[-1] = replace(repaid[-1], amount=1500)
    assert access.Line(traveler_id="conductor", name="Cora", balance=0) in access.lines_for(viewer(SAM), MONEY, repaid)


def test_a_deactivated_traveler_still_sees_their_lines():
    assert access.lines_for(viewer(BEN), MONEY, REPAID) == [access.Line(traveler_id="conductor", name="Cora", balance=30000)]


def test_a_preview_shows_only_the_previewed_travelers_line_with_the_conductor():
    assert access.lines_for(viewer(ANA, is_preview=True), MONEY, REPAID) == [
        access.Line(traveler_id="conductor", name="Cora", balance=30000)
    ]


LINKED_DINNER = expense("dinner", {"ana": 4000, "sam": 4000}, payer="sam", plan_id="fado")
LINKED_GROCERIES = expense("groceries", {"conductor": 1500, "ana": 1500}, payer="sam", stop_id="porto")


def test_the_conductor_sees_no_linked_price_for_an_expense_between_two_other_travelers():
    assert access.linked_price(viewer(CONDUCTOR), LINKED_DINNER) is None


def test_the_payer_sees_the_linked_price_of_their_own_expense_even_with_no_share_in_it():
    assert access.linked_price(viewer(SAM), LINKED_GROCERIES) == access.LinkedPrice(
        id="groceries", description="Expense groceries", total=3000, my_share=None
    )


def test_a_preview_shows_a_linked_price_only_as_the_conductor_could_see_it():
    assert access.linked_price(viewer(ANA, is_preview=True), LINKED_DINNER) is None
    assert access.linked_price(viewer(ANA, is_preview=True), LINKED_GROCERIES).my_share is None


# Who changes an Expense or a Repayment (ADR 0012): the Payer, and the recipient.

def test_an_expense_the_viewer_cannot_see_is_not_found_even_for_the_conductor():
    assert access.expense_write_decision(viewer(CONDUCTOR), DINNER) is WriteOutcome.NOT_FOUND


def test_only_the_payer_changes_an_expense_not_even_the_conductor_with_a_share_in_it():
    assert access.expense_write_decision(viewer(CONDUCTOR), GROCERIES) is WriteOutcome.NOT_AUTHOR
    assert access.expense_write_decision(viewer(SAM), GROCERIES) is WriteOutcome.ALLOWED


def test_a_deactivated_payer_changes_nothing():
    taxi_ben_paid = expense("taxi", {"conductor": 2000, "ben": 2000}, payer="ben")
    assert access.expense_write_decision(viewer(BEN), taxi_ben_paid) is WriteOutcome.DEACTIVATED


def test_a_repayment_the_viewer_cannot_see_is_not_found_even_for_the_conductor():
    assert access.repayment_write_decision(viewer(CONDUCTOR), ANA_TO_SAM) is WriteOutcome.NOT_FOUND


def test_only_the_recipient_changes_a_repayment():
    assert access.repayment_write_decision(viewer(ANA), ANA_TO_SAM) is WriteOutcome.NOT_AUTHOR
    assert access.repayment_write_decision(viewer(SAM), ANA_TO_SAM) is WriteOutcome.ALLOWED
    assert access.repayment_write_decision(viewer(CONDUCTOR), FROM_ANA) is WriteOutcome.ALLOWED  # saved before recipients: the Conductor's
