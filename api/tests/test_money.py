"""The money rules (issue #3). Amounts are integer cents in the Trip Currency (ADR 0001).

Expected values are worked out by hand from the rules, never recomputed the way the code does.
"""

import ast
from pathlib import Path

import pytest

from travel_tabby_api import money
from travel_tabby_api.money import (
    DashboardTotals,
    Expense,
    InvalidShares,
    Repayment,
    Share,
    dashboard_totals,
    even_split,
    pair_balance,
    validate_shares,
)

SIX = ["conductor", "ana", "ben", "cy", "dee", "eli"]


def test_even_split_that_divides_exactly_gives_everyone_the_same_share():
    shares = even_split(60000, included=SIX, payer="conductor")

    assert shares == [Share(traveler, 10000) for traveler in SIX]


def test_the_conductor_as_payer_absorbs_the_leftover_cents_of_an_uneven_split():
    seven = ["ana", "ben", "conductor", "cy", "dee", "eli", "fay"]

    shares = even_split(10000, included=seven, payer="conductor")

    # 10000 / 7 = 1428 rounded down; 7 x 1428 = 9996, so 4 cents are left over.
    assert shares == [
        Share("ana", 1428),
        Share("ben", 1428),
        Share("conductor", 1432),
        Share("cy", 1428),
        Share("dee", 1428),
        Share("eli", 1428),
        Share("fay", 1428),
    ]


def test_the_payer_absorbs_the_leftover_cents_even_when_they_are_not_the_conductor():
    # Ben paid for dinner: 1001 / 3 = 333 rounded down, 2 cents left over, both to Ben.
    shares = even_split(1001, included=["ana", "ben", "conductor"], payer="ben")

    assert shares == [Share("ana", 333), Share("ben", 335), Share("conductor", 333)]


def test_without_the_payer_leftover_cents_go_one_each_in_the_order_given():
    # 1001 / 3 = 333 rounded down, with 2 cents left over: the first two listed get one each.
    shares = even_split(1001, included=["cy", "ana", "ben"], payer="conductor")

    assert shares == [Share("cy", 334), Share("ana", 334), Share("ben", 333)]


@pytest.mark.parametrize(
    ("total", "included", "expected"),
    [
        pytest.param(1234, ["ana"], [Share("ana", 1234)], id="one Traveler"),
        pytest.param(999, ["conductor"], [Share("conductor", 999)], id="Conductor only"),
        pytest.param(0, ["ana", "conductor"], [Share("ana", 0), Share("conductor", 0)], id="zero total"),
        pytest.param(1, ["ana", "conductor", "ben"], [Share("ana", 0), Share("conductor", 1), Share("ben", 0)],
                     id="single cent, Payer included"),
        pytest.param(1, ["ana", "ben"], [Share("ana", 1), Share("ben", 0)], id="single cent, Payer left out"),
        # $1,000,000.07 over 6: 16666667 each (x6 = 100000002), 5 cents left for the Payer.
        pytest.param(100000007, SIX, [Share("conductor", 16666672)] + [Share(t, 16666667) for t in SIX[1:]],
                     id="large total"),
    ],
)
def test_even_split_edge_cases(total, included, expected):
    assert even_split(total, included=included, payer="conductor") == expected


def test_custom_shares_that_sum_to_the_total_are_accepted():
    validate_shares(10000, [Share("ana", 2500), Share("conductor", 7500)])  # no error


def test_custom_shares_that_do_not_sum_to_the_total_are_rejected():
    with pytest.raises(InvalidShares, match="Shares add up to 9999 cents, but the total is 10000 cents"):
        validate_shares(10000, [Share("ana", 2500), Share("conductor", 7499)])


def test_a_negative_share_is_rejected_even_when_the_sum_is_right():
    with pytest.raises(InvalidShares, match="ana's Share is negative"):
        validate_shares(10000, [Share("ana", -500), Share("conductor", 10500)])


@pytest.mark.parametrize(
    ("bad_amount", "conductor_amount"),
    [
        pytest.param(2500.5, 7499.5, id="fractional cents"),
        pytest.param(2500.0, 7500, id="a float, even a whole one"),
        pytest.param("2500", 7500, id="text"),
        pytest.param(True, 9999, id="a bool, which Python treats as 1"),
    ],
)
def test_a_share_that_is_not_a_whole_number_of_cents_is_rejected(bad_amount, conductor_amount):
    total = 10000
    with pytest.raises(InvalidShares, match="ana's Share must be a whole number of cents"):
        validate_shares(total, [Share("ana", bad_amount), Share("conductor", conductor_amount)])


def test_a_traveler_with_two_shares_on_one_expense_is_rejected():
    with pytest.raises(InvalidShares, match="ana has more than one Share"):
        validate_shares(10000, [Share("ana", 2500), Share("conductor", 5000), Share("ana", 2500)])


def test_an_expense_with_no_shares_is_rejected():
    with pytest.raises(InvalidShares, match="at least one Share"):
        validate_shares(0, [])


def test_an_even_split_with_nobody_included_is_rejected():
    with pytest.raises(InvalidShares, match="at least one Share"):
        even_split(10000, included=[], payer="conductor")


def test_dashboard_totals_when_the_conductor_paid_everything_are_as_before():
    expenses = [
        # Lodging, split 4 ways.
        Expense(60000, [Share("con", 15000), Share("ana", 15000), Share("ben", 15000), Share("cy", 15000)], payer="con"),
        # Cash portion of two award flights: Ana and the Conductor.
        Expense(30001, [Share("ana", 15000), Share("con", 15001)], payer="con"),
        # Conductor only.
        Expense(5000, [Share("con", 5000)], payer="con"),
    ]
    repayments = [
        Repayment("ana", "con", 20000),
        Repayment("ana", "con", 10000),  # Ana: owes 30000, repaid 30000, Paid
        Repayment("ben", "con", 5000),  # Ben: owes 15000, repaid 5000, still owes 10000
        Repayment("cy", "con", 17000),  # Cy: owes 15000, repaid 17000: the Conductor owes Cy 2000
    ]

    totals = dashboard_totals(expenses, repayments, conductor="con")

    assert totals == DashboardTotals(
        total_charged=95001,
        conductor_shares=35001,
        owed_by_others=60000,
        received=52000,
        # Only Ben still owes. What the Conductor owes Cy doesn't reduce what Ben owes.
        outstanding=10000,
    )


def test_the_money_module_has_no_io_and_no_dependency_on_the_store_or_the_api():
    tree = ast.parse(Path(money.__file__).read_text())
    imported = {alias.name for node in ast.walk(tree) if isinstance(node, ast.Import) for alias in node.names}
    imported |= {node.module for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)}

    assert imported <= {"dataclasses"}


# Per-pair Balances (ADR 0012). pair_balance(a, b) is what A owes B: positive means A owes B,
# negative means B owes A, zero means they're settled up.


def test_a_pair_balance_nets_what_each_paid_for_the_other():
    expenses = [
        # Sam paid $40 for a museum visit for the two of them: $20 each.
        Expense(4000, [Share("sam", 2000), Share("you", 2000)], payer="sam"),
        # You paid $24 for lunch for the two of them: $12 each.
        Expense(2400, [Share("sam", 1200), Share("you", 1200)], payer="you"),
    ]

    # You owe Sam $20 for the museum, less the $12 Sam owes you for lunch.
    assert pair_balance("you", "sam", expenses, []) == 800


MUSEUM_AND_LUNCH = [
    Expense(4000, [Share("sam", 2000), Share("you", 2000)], payer="sam"),
    Expense(2400, [Share("sam", 1200), Share("you", 1200)], payer="you"),
]  # You owe Sam $8 before any Repayments.


def test_a_repayment_a_sent_b_lowers_what_a_owes_b():
    repayments = [Repayment(sender="you", recipient="sam", amount=500)]

    assert pair_balance("you", "sam", MUSEUM_AND_LUNCH, repayments) == 300


def test_a_repayment_b_sent_a_raises_what_a_owes_b():
    # Sam sent you $5 by mistake (or for something outside the app): you now owe Sam $13.
    repayments = [Repayment(sender="sam", recipient="you", amount=500)]

    assert pair_balance("you", "sam", MUSEUM_AND_LUNCH, repayments) == 1300


def test_paying_back_more_than_you_owe_flips_the_line():
    # You owed Sam $8 and sent $10: now Sam owes you $2.
    repayments = [Repayment(sender="you", recipient="sam", amount=1000)]

    assert pair_balance("you", "sam", MUSEUM_AND_LUNCH, repayments) == -200
    assert pair_balance("sam", "you", MUSEUM_AND_LUNCH, repayments) == 200


THREE_PEOPLE = [
    # Ana paid $90 for a dinner for all three: $30 each.
    Expense(9000, [Share("ana", 3000), Share("ben", 3000), Share("cy", 3000)], payer="ana"),
    # Ben paid $20 for Cy's and his own museum tickets: $10 each.
    Expense(2000, [Share("ben", 1000), Share("cy", 1000)], payer="ben"),
    # Cy paid $16 for coffee for Ana and Ben, and had none: the Payer has no Share.
    Expense(1600, [Share("ana", 800), Share("ben", 800)], payer="cy"),
]


@pytest.mark.parametrize(
    ("a", "b", "owes"),
    [
        # Ben: $30 of Ana's dinner; Ana had nothing Ben paid for.
        pytest.param("ben", "ana", 3000, id="Ben owes Ana"),
        # Cy: $30 of Ana's dinner, less Ana's $8 of Cy's coffee.
        pytest.param("cy", "ana", 2200, id="Cy owes Ana, netted"),
        # Cy: $10 of Ben's tickets, less Ben's $8 of Cy's coffee.
        pytest.param("cy", "ben", 200, id="Cy owes Ben, netted"),
        # The same lines read from the other side.
        pytest.param("ana", "ben", -3000, id="Ana is owed by Ben"),
        pytest.param("ana", "cy", -2200, id="Ana is owed by Cy"),
        pytest.param("ben", "cy", -200, id="Ben is owed by Cy"),
    ],
)
def test_pair_balances_among_three_people_both_ways(a, b, owes):
    assert pair_balance(a, b, THREE_PEOPLE, []) == owes


def test_a_pair_that_paid_the_same_for_each_other_is_settled_up():
    expenses = [
        Expense(3000, [Share("ana", 1500), Share("ben", 1500)], payer="ana"),
        Expense(3000, [Share("ana", 1500), Share("ben", 1500)], payer="ben"),
    ]

    assert pair_balance("ana", "ben", expenses, []) == 0


def test_a_debt_is_never_rerouted_through_someone_else():
    # Ben owes Ana $30 and Cy owes Ben $2, but Cy's debt to Ben doesn't touch Ana.
    repayments = [Repayment(sender="cy", recipient="ben", amount=200)]

    assert pair_balance("cy", "ben", THREE_PEOPLE, repayments) == 0
    assert pair_balance("ben", "ana", THREE_PEOPLE, repayments) == 3000
    assert pair_balance("cy", "ana", THREE_PEOPLE, repayments) == 2200


def test_the_conductor_has_a_pair_balance_like_anyone_else():
    # Ana paid for a tour the Conductor joined: the Conductor owes Ana, no special case.
    expenses = [Expense(5000, [Share("ana", 2500), Share("con", 2500)], payer="ana")]

    assert pair_balance("con", "ana", expenses, []) == 2500


def test_dashboard_totals_count_only_the_conductors_own_side_of_each_pair():
    expenses = [
        # The Conductor paid lodging for three.
        Expense(30000, [Share("con", 10000), Share("ana", 10000), Share("ben", 10000)], payer="con"),
        # Ana paid a dinner for herself and the Conductor.
        Expense(6000, [Share("ana", 3000), Share("con", 3000)], payer="ana"),
        # Ana paid a taxi for Ben: nothing to do with the Conductor.
        Expense(2000, [Share("ben", 2000)], payer="ana"),
    ]
    repayments = [
        Repayment(sender="ben", recipient="con", amount=4000),
        Repayment(sender="ben", recipient="ana", amount=2000),  # Ben paid Ana back for the taxi.
    ]

    totals = dashboard_totals(expenses, repayments, conductor="con")

    assert totals == DashboardTotals(
        total_charged=30000,  # only what the Conductor paid
        conductor_shares=13000,  # lodging 10000 + Ana's dinner 3000
        owed_by_others=20000,  # Ana's and Ben's lodging Shares
        received=4000,  # only what was sent to the Conductor
        # Ana: 10000 lodging - 3000 dinner = 7000. Ben: 10000 - 4000 = 6000.
        outstanding=13000,
    )


PRE_TRIP = [
    # Before ADR 0012 the Conductor paid everything. Lodging, split 3 ways.
    Expense(30000, [Share("con", 10000), Share("ana", 10000), Share("ben", 10000)], payer="con"),
    # A tour Ana and the Conductor took.
    Expense(5000, [Share("ana", 2500), Share("con", 2500)], payer="con"),
]


@pytest.mark.parametrize(
    ("traveler", "repayments", "owes_the_conductor"),
    [
        # The same worked examples balance_for had: Shares minus what they repaid the Conductor.
        pytest.param("ana", [Repayment("ana", "con", 4000), Repayment("ben", "con", 10000), Repayment("ana", "con", 1500)],
                     7000, id="Ana: 12500 in Shares, 5500 repaid"),
        pytest.param("ben", [Repayment("ben", "con", 12000)], -2000, id="Ben overpaid: the Conductor owes Ben 2000"),
        pytest.param("ben", [Repayment("ben", "con", 3000)], 7000, id="deactivated Ben still owes what's left"),
        pytest.param("dee", [Repayment("ana", "con", 4000)], 0, id="Dee, with no Shares, is settled up"),
    ],
)
def test_with_pre_trip_data_each_traveler_owes_the_conductor_the_same_as_before(traveler, repayments, owes_the_conductor):
    assert pair_balance(traveler, "con", PRE_TRIP, repayments) == owes_the_conductor
