"""All of Travel Tabby's money rules, as pure functions with no I/O.

Amounts are integer cents in the Trip Currency (ADR 0001): 1234 means $12.34.
Whole cents avoid the rounding errors floats bring (0.1 + 0.2 != 0.3).
Travelers are identified by plain string IDs, so this module knows nothing
about the store or the API.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Share:
    """The portion of one Expense owed by one Traveler."""

    traveler: str
    amount: int


@dataclass(frozen=True)
class Expense:
    """Just the money side of an Expense: its total, how it's split, and who paid it."""

    total: int
    shares: list[Share]
    payer: str


@dataclass(frozen=True)
class Repayment:
    """Money one Traveler sent another outside the app."""

    sender: str
    recipient: str
    amount: int


class InvalidShares(ValueError):
    """A set of Shares breaks a money rule. The message says which, in plain words."""


NO_SHARES = "An Expense needs at least one Share"


def even_split(total: int, included: list[str], payer: str) -> list[Share]:
    """Split a total evenly; Shares always sum exactly to the total.

    Everyone gets the rounded-down amount. The Payer's Share absorbs the
    leftover cents; if the Payer isn't included, the leftover goes one cent
    at a time to the included Travelers in the order given.
    """
    if not included:
        raise InvalidShares(NO_SHARES)
    each, leftover = divmod(total, len(included))
    if payer in included:
        return [Share(t, each + leftover if t == payer else each) for t in included]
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


def shares_paid_by(traveler: str, payer: str, expenses: list[Expense]) -> int:
    """The traveler's Shares in Expenses the payer paid: what they owe the payer before any netting."""
    return sum(s.amount for e in expenses if e.payer == payer for s in e.shares if s.traveler == traveler)


def sent(sender: str, recipient: str, repayments: list[Repayment]) -> int:
    """Everything the sender has repaid the recipient."""
    return sum(r.amount for r in repayments if r.sender == sender and r.recipient == recipient)


def pair_balance(a: str, b: str, expenses: list[Expense], repayments: list[Repayment]) -> int:
    """What A owes B, netted into one figure (ADR 0012): positive means A owes B, negative means
    B owes A, zero means they're settled up. Nothing is rerouted through anyone else."""
    owed = shares_paid_by(a, b, expenses) - shares_paid_by(b, a, expenses)
    return owed - sent(a, b, repayments) + sent(b, a, repayments)


@dataclass(frozen=True)
class DashboardTotals:
    """The Conductor's own side of every pair they're in (ADR 0012)."""

    total_charged: int  # every Expense the Conductor paid
    conductor_shares: int  # the Conductor's own trip cost: their Shares in any Expense
    owed_by_others: int  # everyone else's Shares in Expenses the Conductor paid
    received: int  # every Repayment sent to the Conductor
    outstanding: int  # what others still owe the Conductor; one person's overpayment doesn't offset another's debt


def dashboard_totals(expenses: list[Expense], repayments: list[Repayment], conductor: str) -> DashboardTotals:
    others = {s.traveler for e in expenses for s in e.shares} | {e.payer for e in expenses}
    others |= {r.sender for r in repayments} | {r.recipient for r in repayments}
    others.discard(conductor)
    lines = [pair_balance(other, conductor, expenses, repayments) for other in others]
    return DashboardTotals(
        total_charged=sum(e.total for e in expenses if e.payer == conductor),
        conductor_shares=sum(s.amount for e in expenses for s in e.shares if s.traveler == conductor),
        owed_by_others=sum(s.amount for e in expenses if e.payer == conductor for s in e.shares if s.traveler != conductor),
        received=sum(r.amount for r in repayments if r.recipient == conductor),
        outstanding=sum(line for line in lines if line > 0),
    )
