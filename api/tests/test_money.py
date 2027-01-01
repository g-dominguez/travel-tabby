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
    RepaymentStatus,
    Share,
    TravelerBalance,
    balance,
    balance_for,
    dashboard_totals,
    even_split,
    repayment_status,
    validate_shares,
)

SIX = ["conductor", "ana", "ben", "cy", "dee", "eli"]


def test_even_split_that_divides_exactly_gives_everyone_the_same_share():
    shares = even_split(60000, included=SIX, conductor="conductor")

    assert shares == [Share(traveler, 10000) for traveler in SIX]


def test_conductor_absorbs_the_leftover_cents_of_an_uneven_split():
    seven = ["ana", "ben", "conductor", "cy", "dee", "eli", "fay"]

    shares = even_split(10000, included=seven, conductor="conductor")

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


def test_without_the_conductor_leftover_cents_go_one_each_in_the_order_given():
    # 1001 / 3 = 333 rounded down, with 2 cents left over: the first two listed get one each.
    shares = even_split(1001, included=["cy", "ana", "ben"], conductor="conductor")

    assert shares == [Share("cy", 334), Share("ana", 334), Share("ben", 333)]


@pytest.mark.parametrize(
    ("total", "included", "expected"),
    [
        pytest.param(1234, ["ana"], [Share("ana", 1234)], id="one Traveler"),
        pytest.param(999, ["conductor"], [Share("conductor", 999)], id="Conductor only"),
        pytest.param(0, ["ana", "conductor"], [Share("ana", 0), Share("conductor", 0)], id="zero total"),
        pytest.param(1, ["ana", "conductor", "ben"], [Share("ana", 0), Share("conductor", 1), Share("ben", 0)],
                     id="single cent, Conductor included"),
        pytest.param(1, ["ana", "ben"], [Share("ana", 1), Share("ben", 0)], id="single cent, Conductor left out"),
        # $1,000,000.07 over 6: 16666667 each (x6 = 100000002), 5 cents left for the Conductor.
        pytest.param(100000007, SIX, [Share("conductor", 16666672)] + [Share(t, 16666667) for t in SIX[1:]],
                     id="large total"),
    ],
)
def test_even_split_edge_cases(total, included, expected):
    assert even_split(total, included=included, conductor="conductor") == expected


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
        even_split(10000, included=[], conductor="conductor")


def test_balance_is_shares_minus_repayments():
    # $100 + $25 owed, $50 repaid: $75 still owed.
    assert balance(shares=[10000, 2500], repayments=[5000]) == 7500


def test_a_traveler_who_owes_and_has_repaid_nothing_is_unpaid():
    assert repayment_status(shares=[10000], repayments=[]) == RepaymentStatus.UNPAID


@pytest.mark.parametrize(
    ("shares", "repayments", "expected"),
    [
        pytest.param([10000], [4000], RepaymentStatus.PARTIALLY_PAID, id="some repaid, some still owed"),
        pytest.param([10000], [4000, 6000], RepaymentStatus.PAID, id="repaid exactly"),
        pytest.param([0], [], RepaymentStatus.PAID, id="a zero Share owes nothing"),
        pytest.param([10000], [4000, 8000], RepaymentStatus.CREDIT, id="overpaid"),
        pytest.param([], [2000], RepaymentStatus.CREDIT, id="repaid before any Shares"),
        pytest.param([], [], None, id="no Shares and no Repayments: no status yet"),
    ],
)
def test_repayment_status(shares, repayments, expected):
    assert repayment_status(shares=shares, repayments=repayments) == expected


def test_repayment_status_follows_a_traveler_from_unpaid_to_credit():
    shares = [6000, 4000]
    statuses = [repayment_status(shares, repayments) for repayments in ([], [3000], [3000, 7000], [3000, 7000, 500])]

    assert statuses == [
        RepaymentStatus.UNPAID,
        RepaymentStatus.PARTIALLY_PAID,
        RepaymentStatus.PAID,
        RepaymentStatus.CREDIT,
    ]


def test_dashboard_totals_for_a_mixed_trip():
    expenses = [
        # Lodging, split 4 ways.
        Expense(60000, [Share("con", 15000), Share("ana", 15000), Share("ben", 15000), Share("cy", 15000)]),
        # Cash portion of two award flights: Ana and the Conductor.
        Expense(30001, [Share("ana", 15000), Share("con", 15001)]),
        # Conductor only.
        Expense(5000, [Share("con", 5000)]),
    ]
    repayments = [
        Repayment("ana", 20000),
        Repayment("ana", 10000),  # Ana: owes 30000, repaid 30000, Paid
        Repayment("ben", 5000),  # Ben: owes 15000, repaid 5000, still owes 10000
        Repayment("cy", 17000),  # Cy: owes 15000, repaid 17000, a 2000 Credit
    ]

    totals = dashboard_totals(expenses, repayments, conductor="con")

    assert totals == DashboardTotals(
        total_charged=95001,
        conductor_shares=35001,
        owed_by_others=60000,
        received=52000,
        # Only Ben still owes. Cy's Credit is Cy's, so it doesn't reduce what Ben owes.
        outstanding=10000,
    )


TRIP_EXPENSES = [
    # Lodging, split 3 ways.
    Expense(30000, [Share("con", 10000), Share("ana", 10000), Share("ben", 10000)]),
    # A tour Ana and the Conductor took.
    Expense(5000, [Share("ana", 2500), Share("con", 2500)]),
]


def test_balance_for_a_traveler_counts_only_their_own_shares_and_repayments():
    repayments = [Repayment("ana", 4000), Repayment("ben", 10000), Repayment("ana", 1500)]

    result = balance_for("ana", TRIP_EXPENSES, repayments, conductor="con")

    # Ana: Shares 10000 + 2500 = 12500, repaid 4000 + 1500 = 5500, so 7000 still owed.
    assert result == TravelerBalance(
        total_shares=12500, total_repaid=5500, balance=7000, status=RepaymentStatus.PARTIALLY_PAID
    )


def test_the_conductor_has_no_balance_even_with_shares():
    # The Conductor has 12500 in Shares, but everything is owed to them (ADR 0002).
    assert balance_for("con", TRIP_EXPENSES, [], conductor="con") is None


def test_a_traveler_with_no_shares_and_no_repayments_has_no_status_yet():
    # Dee joined after the Expenses were logged and hasn't repaid anything.
    result = balance_for("dee", TRIP_EXPENSES, [Repayment("ana", 4000)], conductor="con")

    assert result == TravelerBalance(total_shares=0, total_repaid=0, balance=0, status=None)


def test_a_traveler_who_repaid_more_than_their_shares_has_a_credit():
    # Ben: Shares 10000, repaid 12000, so the Conductor owes Ben 2000.
    result = balance_for("ben", TRIP_EXPENSES, [Repayment("ben", 12000)], conductor="con")

    assert result == TravelerBalance(
        total_shares=10000, total_repaid=12000, balance=-2000, status=RepaymentStatus.CREDIT
    )


def test_a_deactivated_traveler_still_has_a_balance_from_their_history():
    # Ben was deactivated after the lodging was split. Money keeps no "active" flag:
    # his Shares and Repayments still count, so he still owes what's left.
    result = balance_for("ben", TRIP_EXPENSES, [Repayment("ben", 3000)], conductor="con")

    assert result == TravelerBalance(
        total_shares=10000, total_repaid=3000, balance=7000, status=RepaymentStatus.PARTIALLY_PAID
    )


def test_the_money_module_has_no_io_and_no_dependency_on_the_store_or_the_api():
    tree = ast.parse(Path(money.__file__).read_text())
    imported = {alias.name for node in ast.walk(tree) if isinstance(node, ast.Import) for alias in node.names}
    imported |= {node.module for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)}

    assert imported <= {"collections", "dataclasses", "enum"}
