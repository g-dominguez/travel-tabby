"""Fill an Expense from a pasted Booking Confirmation with one model call (ADR 0006).

The model only reads the text and proposes values. Plain Python decides what
is kept: a value that fails a check comes back blank and flagged, never
guessed or fixed up. That check is the prompt-injection boundary, because
whatever the email says, the worst outcome is a wrong value in a form the
Conductor reviews before pressing Save.

The model is passed in as a function from the pasted text to its raw reply,
so tests use a fake one and the real Bedrock call lives in one adapter.
"""

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import date

from botocore.exceptions import BotoCoreError, ClientError

from travel_tabby_api.expense_details import BOOKING_REF_MAX, CATEGORIES, DESCRIPTION_MAX

MAX_TEXT = 20_000
"""Longer pastes are refused before any model call: a cap on cost per paste (ADR 0006)."""

EXTRACTIONS_PER_DAY = 30
"""Per Trip, pastes and forwards together, counted from the start of each day in UTC:
a cap on what a Trip can spend on the model (ADR 0006, ADR 0007)."""

Model = Callable[[str], str]
"""Takes the pasted text (and nothing else) and returns the model's raw reply."""


class TooLong(ValueError):
    """The pasted text is over MAX_TEXT characters, so it wasn't sent to the model."""


class ModelUnavailable(Exception):
    """The model call failed for a technical reason (busy, access, network), not because of the text.

    Raised instead of returning a blank Draft, so a technical failure never looks like
    "Not found in the confirmation". The API answers it with 503: try again later.
    """

    MESSAGE = (
        "Couldn't reach the model to read this confirmation. This isn't a problem with the confirmation: "
        "try again in a minute, or fill in the form by hand."
    )

    def __init__(self) -> None:
        super().__init__(self.MESSAGE)


@dataclass(frozen=True)
class Field:
    value: str | int | None
    source: str | None
    """The line of the Booking Confirmation the value came from."""
    flag: str | None = None


@dataclass(frozen=True)
class Draft:
    description: Field
    date_charged: Field
    total: Field
    """Whole cents, like every amount in the app."""
    currency: Field
    category: Field
    booking_ref: Field
    party_size: Field
    flags: tuple[str, ...] = ()


def _whole_number_above_zero(value: object) -> bool:
    # bool is a subclass of int in Python (True == 1), so rule it out explicitly.
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _real_date(value: object) -> bool:
    """A real calendar date written YYYY-MM-DD, the way the rest of the API takes dates."""
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def _text_up_to(limit: int) -> Callable[[object], bool]:
    """Text that isn't blank and is short enough for the Add Expense endpoint to save."""
    return lambda value: isinstance(value, str) and bool(value.strip()) and len(value) <= limit


def _currency_code(value: object) -> bool:
    """Three capital letters, like USD. "usd" or "$" isn't turned into one: that would be a guess."""
    return isinstance(value, str) and re.fullmatch(r"[A-Z]{3}", value) is not None


@dataclass(frozen=True)
class _Rule:
    name: str
    """The Draft field this reply key fills."""
    keep: Callable[[object], bool]
    """Whether a value the model found can be kept exactly as it is. Nothing is fixed up."""
    failed: str
    """The flag shown when it can't."""


# One rule per key of the model's reply (the API's camelCase), in the order the form shows them.
RULES = {
    "description": _Rule("description", _text_up_to(DESCRIPTION_MAX), "Couldn't read a description"),
    "dateCharged": _Rule("date_charged", _real_date, "Couldn't read the date charged"),
    "total": _Rule("total", _whole_number_above_zero, "Couldn't read a total"),
    "currency": _Rule("currency", _currency_code, "Couldn't tell the currency"),
    "category": _Rule("category", lambda value: value in CATEGORIES, "Couldn't tell the Category"),
    "bookingRef": _Rule("booking_ref", _text_up_to(BOOKING_REF_MAX), "Couldn't read the booking reference"),
    "partySize": _Rule("party_size", _whole_number_above_zero, "Couldn't read how many people it's for"),
}
UNREADABLE = "Couldn't read this confirmation"
NOT_A_BOOKING = "This doesn't look like a booking confirmation"
NOT_FOUND = "Not found in the confirmation"
NOT_IN_TEXT = "The line this came from isn't in the confirmation"


def extract(text: str, trip_currency: str, model: Model) -> Draft:
    """Read a Booking Confirmation into a Draft for the Conductor to check.

    Raises TooLong, before any model call, for text over MAX_TEXT characters, and
    ModelUnavailable when the call itself fails. Never raises because of what the model replied.
    """
    if len(text) > MAX_TEXT:
        raise TooLong(f"A Booking Confirmation can be at most {MAX_TEXT:,} characters")
    try:
        raw = model(text)
    # Errors from AWS's SDK only: a bug in our own code should still fail loudly, not pass as "try again".
    except (ClientError, BotoCoreError) as error:
        raise ModelUnavailable() from error
    reply = _parsed(raw)
    if reply is None:
        return Draft(**{rule.name: Field(None, None) for rule in RULES.values()}, flags=(UNREADABLE,))
    pasted = _squashed(text)

    def checked(key: str, rule: _Rule) -> Field:
        value, source = reply[key]["value"], reply[key]["source"]
        if value is None:
            return Field(None, None, NOT_FOUND)
        # A model can invent a value along with a quote to match, so the quote must really be there.
        if not isinstance(source, str) or not source.strip() or _squashed(source) not in pasted:
            return Field(None, None, NOT_IN_TEXT)
        if not rule.keep(value):
            return Field(None, source, rule.failed)
        return Field(value, source)

    fields = {rule.name: checked(key, rule) for key, rule in RULES.items()}
    # One plain message instead of seven "Not found" notes, so a wrong paste is obvious.
    flags = (NOT_A_BOOKING,) if all(field.flag == NOT_FOUND for field in fields.values()) else ()
    return Draft(**fields | _currency_flags(fields["currency"], fields["total"], trip_currency), flags=flags)


def view(draft: Draft) -> dict:
    """Each value with the line it came from and any flag, under the API's names for the Expense's fields."""
    fields = {key: getattr(draft, rule.name) for key, rule in RULES.items()}
    return {key: {"value": f.value, "source": f.source, "flag": f.flag} for key, f in fields.items()} | {
        "flags": list(draft.flags)
    }


def _currency_flags(currency: Field, total: Field, trip_currency: str) -> dict[str, Field]:
    """Flag a currency other than the Trip Currency, and the total with it. Nothing is converted (ADR 0001).

    A total whose currency is unknown is flagged too: "450.00" alone could be in any currency.
    """
    if currency.value == trip_currency:
        if _shows_currency(currency.source, trip_currency):
            return {}
        return {
            "currency": replace(currency, flag=f"Check the currency: the confirmation doesn't show {trip_currency}"),
            "total": replace(total, flag="Check the currency of this total") if total.value is not None else total,
        }
    if currency.value is None:
        return {"total": replace(total, flag="Check the currency of this total")} if total.value is not None else {}
    flagged = {"currency": replace(currency, flag=f"Not the Trip Currency ({trip_currency}). Nothing is converted")}
    if total.value is not None:
        flagged["total"] = replace(total, flag=f"This total is in {currency.value}, not {trip_currency}")
    return flagged


def _shows_currency(line: str | None, code: str) -> bool:
    """Whether the line the currency came from shows it outright: the code itself, or "$" for USD.

    Several currencies write "$" (CAD, AUD, MXN...), so a bare "$" counts only as USD,
    a choice made for Trips that are mostly booked with US vendors.
    """
    return line is not None and (code in line or (code == "USD" and "$" in line))


def _squashed(text: str) -> str:
    """Text with every run of spaces, tabs and line breaks made one space, so spacing doesn't matter."""
    return " ".join(text.split())


def _parsed(reply: str) -> dict | None:
    """The reply as {key: {"value": ..., "source": ...}} for every key, or None if it isn't that shape."""
    try:
        parsed = json.loads(reply)
    except ValueError:
        return None
    if not isinstance(parsed, dict):
        return None
    for key in RULES:
        item = parsed.get(key)
        if not isinstance(item, dict) or "value" not in item or "source" not in item:
            return None
    return parsed
