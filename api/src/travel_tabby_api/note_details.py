"""What a Traveler sends to add or edit a Personal Note (ADR 0009, ADR 0010): its text, and whether it's Shared."""

from dataclasses import dataclass
from typing import Any

from travel_tabby_api.trip_details import BadRequest, expect_fields, required

# The most characters a Personal Note holds, like the other free-text notes.
TEXT_LIMIT = 2000


@dataclass(frozen=True)
class Details:
    text: str
    """Without spaces or blank lines around it, and never empty."""
    shared: bool


def note(body: Any) -> Details:
    expect_fields(body, {"text", "shared"})
    text = required(body, "text")
    if not isinstance(text, str):
        raise BadRequest("text must be text")
    text = text.strip()
    if not text:
        raise BadRequest("text can't be empty")
    if len(text) > TEXT_LIMIT:
        raise BadRequest(f"text must be {TEXT_LIMIT} characters or fewer")
    shared = required(body, "shared")
    if not isinstance(shared, bool):
        raise BadRequest("shared must be true or false")
    return Details(text=text, shared=shared)
