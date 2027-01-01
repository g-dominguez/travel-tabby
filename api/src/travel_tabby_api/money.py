"""All of Travel Tabby's money rules, as pure functions with no I/O.

Amounts are integer cents in the Trip Currency (ADR 0001): 1234 means $12.34.
Whole cents avoid the rounding errors floats bring (0.1 + 0.2 != 0.3).
Travelers are identified by plain string IDs, so this module knows nothing
about the store or the API.
"""

from collections import defaultdict
from dataclasses import dataclass
from enum import StrEnum


@dataclass(frozen=True)
class Share:
    """The portion of one Expense owed by one Traveler."""

    traveler: str
    amount: int


@dataclass(frozen=True)
class Expense:
    """Just the money side of an Expense: its total and how it's split."""

    total: int
    shares: list[Share]


@dataclass(frozen=True)
class Repayment:
    """Money one Traveler sent the Conductor outside the app."""

    traveler: str
    amount: int


class InvalidShares(ValueError):
    """A set of Shares breaks a money rule. The message says which, in plain words."""


NO_SHARES = "An Expense needs at least one Share"


def even_split(total: int, included: list[str], conductor: str) -> list[Share]:
    """Split a total evenly; Shares always sum exactly to the total.

    Everyone gets the rounded-down amount. The Conductor's Share absorbs the
    leftover cents; if the Conductor isn't included, the leftover goes one cent
    at a time to the included Travelers in the order given.
    """
    if not included:
        raise InvalidShares(NO_SHARES)
    each, leftover = divmod(total, len(included))
    if conductor in included:
        return [Share(t, each + leftover if t == conductor else each) for t in included]
    return [Share(t, each + 1 if i < leftover else each) for i, t in enumerate(included)]


def validate_shares(total: int, shares: list[Share]) -> None:
    """Raise InvalidShares if these Shares can't be saved for an Expense of this total."""
    if not shares:
        raise InvalidShares(NO_SHARES)
    seen: set[str] = set()
    for share in shares:
        if share.traveler in seen:
            raise InvalidShares(f"{share.traveler} has more than one Share")
        seen.add(share.traveler)
        # bool is a subclass of int in Python (True == 1), so rule it out explicitly.
        if not isinstance(share.amount, int) or isinstance(share.amount, bool):
            raise InvalidShares(f"{share.traveler}'s Share must be a whole number of cents, not {share.amount!r}")
        if share.amount < 0:
            raise InvalidShares(f"{share.traveler}'s Share is negative ({share.amount} cents)")
    added = sum(share.amount for share in shares)
    if added != total:
        raise InvalidShares(f"Shares add up to {added} cents, but the total is {total} cents")


def balance(shares: list[int], repayments: list[int]) -> int:
    """What one Traveler still owes the Conductor: their Shares minus their Repayments.

    Repayments count against the whole Balance, never a particular Expense.
    A negative Balance is a Credit.
    """
    return sum(shares) - sum(repayments)


class RepaymentStatus(StrEnum):
    """Derived from a Traveler's Balance and Repayments, never set by hand."""

    UNPAID = "Unpaid"
    PARTIALLY_PAID = "Partially paid"
    PAID = "Paid"
    CREDIT = "Credit"


def repayment_status(shares: list[int], repayments: list[int]) -> RepaymentStatus | None:
    """One Traveler's status. None when they have no Shares and no Repayments yet."""
    owed = balance(shares, repayments)
    if owed < 0:
        return RepaymentStatus.CREDIT
    if owed > 0:
        return RepaymentStatus.PARTIALLY_PAID if repayments else RepaymentStatus.UNPAID
    return RepaymentStatus.PAID if shares else None


@dataclass(frozen=True)
class TravelerBalance:
    total_shares: int
    total_repaid: int
    balance: int  # negative is a Credit
    status: RepaymentStatus | None  # None until they have a Share or a Repayment


def balance_for(
    traveler: str, expenses: list[Expense], repayments: list[Repayment], conductor: str
) -> TravelerBalance | None:
    """One Traveler's position, worked out from the Trip's whole Expenses and Repayments.

    None for the Conductor: everything is owed to them (ADR 0002), so they have no Balance.
    """
    if traveler == conductor:
        return None
    shares = [s.amount for e in expenses for s in e.shares if s.traveler == traveler]
    repaid = [r.amount for r in repayments if r.traveler == traveler]
    return TravelerBalance(
        total_shares=sum(shares),
        total_repaid=sum(repaid),
        balance=balance(shares, repaid),
        status=repayment_status(shares, repaid),
    )


@dataclass(frozen=True)
class DashboardTotals:
    total_charged: int  # every Expense total
    conductor_shares: int  # the Conductor's own trip cost
    owed_by_others: int  # every other Traveler's Shares
    received: int  # every Repayment
    outstanding: int  # what Travelers still owe; a Credit doesn't offset someone else's debt


def dashboard_totals(expenses: list[Expense], repayments: list[Repayment], conductor: str) -> DashboardTotals:
    shares_by_traveler: dict[str, list[int]] = defaultdict(list)
    for expense in expenses:
        for share in expense.shares:
            shares_by_traveler[share.traveler].append(share.amount)
    repaid_by_traveler: dict[str, list[int]] = defaultdict(list)
    for repayment in repayments:
        repaid_by_traveler[repayment.traveler].append(repayment.amount)

    # The Conductor has Shares but no Balance.
    others = (set(shares_by_traveler) | set(repaid_by_traveler)) - {conductor}
    balances = [balance(shares_by_traveler[t], repaid_by_traveler[t]) for t in others]
    return DashboardTotals(
        total_charged=sum(expense.total for expense in expenses),
        conductor_shares=sum(shares_by_traveler[conductor]),
        owed_by_others=sum(sum(shares_by_traveler[t]) for t in others),
        received=sum(repayment.amount for repayment in repayments),
        outstanding=sum(b for b in balances if b > 0),
    )
