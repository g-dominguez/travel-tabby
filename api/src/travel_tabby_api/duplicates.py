"""Spotting an Expense Draft that may be a booking already on the Trip (issue #77).

Only a warning for the Conductor, never a block: one booking can rightly make two
charges, such as a deposit and then the balance (ADR 0007).
"""

from travel_tabby_api import store


def duplicate_of(draft: store.ExpenseDraft, expenses: list[store.Expense], drafts: list[store.ExpenseDraft]) -> dict | None:
    """What the draft looks like a copy of: an Expense, or else another draft, with the same
    booking reference, matched exactly once spaces are trimmed off both ends. None if nothing
    matches, and always None for a blank reference.

    A draft is named by its description, or by its email's subject when it has none."""
    ref = _ref(draft.fields["bookingRef"]["value"])
    if not ref:
        return None  # a blank reference says nothing about which booking it is
    for expense in expenses:
        if _ref(expense.booking_ref) == ref:
            return {"kind": "expense", "description": expense.description}
    for other in drafts:
        if other.id != draft.id and _ref(other.fields["bookingRef"]["value"]) == ref:
            return {"kind": "draft", "description": other.fields["description"]["value"] or other.subject}
    return None


def _ref(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""
