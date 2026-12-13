"""Score the real model on the hand-written Booking Confirmations (ADR 0006). Run with `make eval`.

Not a pytest test (the file name doesn't start with test_): it calls Bedrock,
costs a few cents, and its answers can vary, so it runs by hand, never in CI.

Each fixtures/confirmations/NAME.txt is pasted text; NAME.json holds the Trip
Currency and the expected value of every field:
- null: the field must come back blank.
- a list: any of these is right (for the description: any of these words appears in it).
- anything else: must match exactly.
An optional "flags" list holds the overall messages the Draft must carry (none if left out).

The bar is "never confidently wrong": every field is right, or blank and flagged.
A value that's there but wrong fails the bar, flagged or not. A blank where a
value was expected is a miss: it lowers the score but doesn't fail the bar.
"""

import json
import sys
from pathlib import Path

from travel_tabby_api.claude import MODEL_ID, claude
from travel_tabby_api.extraction import RULES, extract

FIXTURES = Path(__file__).parent / "fixtures" / "confirmations"


def verdict(key: str, got, expected) -> str:
    """"right", "miss" (blank where a value was expected) or "WRONG"."""
    accepted = expected if isinstance(expected, list) else [expected]
    if key == "description" and expected is not None:
        if got is not None and any(word.lower() in got.lower() for word in expected):
            return "right"
    elif got in accepted:
        return "right"
    return "miss" if got is None else "WRONG"


def main() -> int:
    print(f"Model: {MODEL_ID}\n")
    keys = list(RULES)
    tally = {key: {"right": 0, "miss": 0, "WRONG": 0} for key in keys}
    wrong: list[str] = []
    for text_file in sorted(FIXTURES.glob("*.txt")):
        spec = json.loads(text_file.with_suffix(".json").read_text())
        draft = extract(text_file.read_text(), trip_currency=spec["tripCurrency"], model=claude)
        print(text_file.stem + (f"  [{', '.join(draft.flags)}]" if draft.flags else ""))
        for key, rule in RULES.items():
            field = getattr(draft, rule.name)
            result = verdict(key, field.value, spec["expected"][key])
            tally[key][result] += 1
            flag = f"  ({field.flag})" if field.flag else ""
            print(f"  {result:5}  {key:11} {field.value!r}{flag}")
            if result == "WRONG":
                wrong.append(f"{text_file.stem}.{key}: got {field.value!r}, expected {spec['expected'][key]!r}")
        expected_flags = tuple(spec.get("flags", []))
        if draft.flags != expected_flags:
            wrong.append(f"{text_file.stem}: overall messages {draft.flags!r}, expected {expected_flags!r}")
            print(f"  WRONG  overall messages {draft.flags!r}")
        print()

    print("Per field (right / miss / WRONG):")
    for key in keys:
        t = tally[key]
        print(f"  {key:11} {t['right']:3} / {t['miss']:3} / {t['WRONG']:3}")
    right = sum(t["right"] for t in tally.values())
    total = sum(sum(t.values()) for t in tally.values())
    print(f"\n{right} of {total} fields right.")
    if wrong:
        print("\nFAILS the bar: confidently wrong values:")
        print("\n".join(f"  {line}" for line in wrong))
        return 1
    print("Meets the bar: nothing confidently wrong.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
