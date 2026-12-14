"""The demo's sample Booking Confirmations (issue #65, ADR 0006).

The demo's "Try a sample confirmation" buttons send one of these names, and the
API reads the text from here, so a visitor can see it work without an email of
their own to paste. (Pasting works on the demo too; the demo's daily cap on model
calls, in handler.py, is what bounds its cost.)

Each file is a copy of the eval fixture of the same name
(api/tests/fixtures/confirmations/), so the demo shows confirmations the model
was scored on. A test checks the copies still match.
"""

from pathlib import Path

NAMES = ("lodging-hotel", "flight-three-passengers", "boat-tour-for-six", "foreign-currency-hotel")


def text_of(name: object) -> str | None:
    """The sample's text, or None if there's no sample by that name.

    Looked up in NAMES first, so a name can never reach a file outside this folder.
    """
    if name not in NAMES:
        return None
    return (Path(__file__).parent / f"{name}.txt").read_text()
