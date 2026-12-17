"""What a Traveler sends to add or change one of their own Checklist items, and the Conductor a Group Item (ADR 0009)."""

from dataclasses import dataclass
from typing import Any

from travel_tabby_api.trip_details import BadRequest, expect_fields, required

# The most characters a Checklist item holds: a to-do is a line, not a note.
TEXT_LIMIT = 200


@dataclass(frozen=True)
class Details:
    text: str
    """Without spaces around it, and never empty."""
    shared: bool


@dataclass(frozen=True)
class Change(Details):
    ticked: bool


def item(body: Any) -> Details:
    """A new item: its text and whether it's Shared. It starts unticked."""
    expect_fields(body, {"text", "shared"})
    return Details(text=_text(body), shared=_flag(body, "shared"))


def change(body: Any) -> Change:
    """All of an item again, its tick included: the tick is part of the item."""
    expect_fields(body, {"text", "shared", "ticked"})
    return Change(text=_text(body), shared=_flag(body, "shared"), ticked=_flag(body, "ticked"))


def group_item(body: Any) -> str:
    """A Group Item's text, new or changed: the Conductor writes only that."""
    expect_fields(body, {"text"})
    return _text(body)


def tick(body: Any) -> bool:
    """Whether a Traveler has done their copy of a Group Item."""
    expect_fields(body, {"ticked"})
    return _flag(body, "ticked")


def _text(body: dict) -> str:
    text = required(body, "text")
    if not isinstance(text, str):
        raise BadRequest("text must be text")
    text = text.strip()
    if not text:
        raise BadRequest("text can't be empty")
    if len(text) > TEXT_LIMIT:
        raise BadRequest(f"text must be {TEXT_LIMIT} characters or fewer")
    return text


def _flag(body: dict, field: str) -> bool:
    value = required(body, field)
    if not isinstance(value, bool):
        raise BadRequest(f"{field} must be true or false")
    return value
