"""Filling an Expense from a pasted Booking Confirmation (issue #64, ADR 0006).

The model is faked: each test hands extract() a function that returns a canned
reply, so these tests check only the plain-Python rules around the model call.
Whether the real model reads confirmations well is the eval's job (`make eval`).
"""

import json

import pytest

from botocore.exceptions import ClientError, EndpointConnectionError, ReadTimeoutError

from travel_tabby_api.extraction import Draft, Field, ModelUnavailable, TooLong, extract

CONFIRMATION = """\
Your stay is confirmed!
Harbor View Inn, 12 Example Quay, Port Imaginary
Booking reference: HV-48213
Guests: 4
Check-in: 2027-06-01
Total charged: $1,234.50
Charged on 2027-02-14
"""

GOOD_REPLY = {
    "description": {"value": "Harbor View Inn", "source": "Harbor View Inn, 12 Example Quay, Port Imaginary"},
    "dateCharged": {"value": "2027-02-14", "source": "Charged on 2027-02-14"},
    "total": {"value": 123450, "source": "Total charged: $1,234.50"},
    "currency": {"value": "USD", "source": "Total charged: $1,234.50"},
    "category": {"value": "Lodging", "source": "Your stay is confirmed!"},
    "bookingRef": {"value": "HV-48213", "source": "Booking reference: HV-48213"},
    "partySize": {"value": 4, "source": "Guests: 4"},
}


class FakeModel:
    """Stands in for Claude: returns a canned reply and remembers what it was sent."""

    def __init__(self, reply: object):
        self.reply = reply if isinstance(reply, str) else json.dumps(reply)
        self.calls: list[str] = []

    def __call__(self, text: str) -> str:
        self.calls.append(text)
        return self.reply


def reply_with(**fields: dict) -> dict:
    """GOOD_REPLY with some fields replaced."""
    return {**GOOD_REPLY, **fields}


def test_a_well_formed_reply_fills_every_field_with_its_source_line():
    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(GOOD_REPLY))

    assert draft == Draft(
        description=Field("Harbor View Inn", "Harbor View Inn, 12 Example Quay, Port Imaginary"),
        date_charged=Field("2027-02-14", "Charged on 2027-02-14"),
        total=Field(123450, "Total charged: $1,234.50"),
        currency=Field("USD", "Total charged: $1,234.50"),
        category=Field("Lodging", "Your stay is confirmed!"),
        booking_ref=Field("HV-48213", "Booking reference: HV-48213"),
        party_size=Field(4, "Guests: 4"),
    )
    assert draft.flags == ()


def test_text_over_20000_characters_is_refused_before_any_model_call():
    model = FakeModel(GOOD_REPLY)

    with pytest.raises(TooLong):
        extract("x" * 20001, trip_currency="USD", model=model)

    assert model.calls == []


def test_text_of_exactly_20000_characters_is_read():
    text = CONFIRMATION + " " * (20000 - len(CONFIRMATION))
    model = FakeModel(GOOD_REPLY)

    extract(text, trip_currency="USD", model=model)

    assert model.calls == [text]


BLANK = Field(None, None)
UNREADABLE = Draft(
    description=BLANK,
    date_charged=BLANK,
    total=BLANK,
    currency=BLANK,
    category=BLANK,
    booking_ref=BLANK,
    party_size=BLANK,
    flags=("Couldn't read this confirmation",),
)


@pytest.mark.parametrize(
    "reply",
    [
        "Sure! Here are the details you asked for.",
        "",
        json.dumps([GOOD_REPLY]),
        json.dumps({k: v for k, v in GOOD_REPLY.items() if k != "total"}),
        json.dumps(reply_with(total=123450)),
        json.dumps(reply_with(total={"value": 123450})),
    ],
    ids=["prose", "empty", "a list", "a field missing", "a field not an object", "a field without its source"],
)
def test_a_reply_that_isnt_the_expected_shape_leaves_every_field_blank_with_one_flag(reply: str):
    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft == UNREADABLE


NOT_IN_TEXT = "The line this came from isn't in the confirmation"


def test_a_value_whose_source_line_isnt_in_the_pasted_text_is_blank_and_flagged():
    reply = reply_with(total={"value": 99900, "source": "Total charged: $999.00"})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.total == Field(None, None, NOT_IN_TEXT)
    assert draft.description == Field("Harbor View Inn", "Harbor View Inn, 12 Example Quay, Port Imaginary")


def test_a_value_without_a_source_line_is_blank_and_flagged():
    reply = reply_with(bookingRef={"value": "HV-48213", "source": None})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.booking_ref == Field(None, None, NOT_IN_TEXT)


def test_a_source_line_that_differs_only_in_spacing_is_accepted():
    reply = reply_with(bookingRef={"value": "HV-48213", "source": "  Booking   reference:\tHV-48213 "})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.booking_ref == Field("HV-48213", "  Booking   reference:\tHV-48213 ")


def test_a_value_the_model_didnt_find_is_blank_and_flagged_as_not_found():
    reply = reply_with(total={"value": None, "source": None})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.total == Field(None, None, "Not found in the confirmation")


@pytest.mark.parametrize("total", [0, -12345, 1234.5, 123450.0, "123450", True], ids=repr)
def test_a_total_that_isnt_whole_cents_above_zero_is_blank_and_flagged(total):
    reply = reply_with(total={"value": total, "source": "Total charged: $1,234.50"})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.total == Field(None, "Total charged: $1,234.50", "Couldn't read a total")


@pytest.mark.parametrize("category", ["Hotels", "lodging", "", 3])
def test_a_category_that_isnt_one_of_the_five_is_blank_and_flagged(category):
    reply = reply_with(category={"value": category, "source": "Your stay is confirmed!"})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.category == Field(None, "Your stay is confirmed!", "Couldn't tell the Category")


@pytest.mark.parametrize("date_charged", ["14 Feb 2027", "2027-02-30", "2027-2-14", 20270214])
def test_a_date_charged_that_isnt_a_real_date_is_blank_and_flagged(date_charged):
    reply = reply_with(dateCharged={"value": date_charged, "source": "Charged on 2027-02-14"})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.date_charged == Field(None, "Charged on 2027-02-14", "Couldn't read the date charged")


@pytest.mark.parametrize("party_size", [0, -4, 4.5, "4", "four", True])
def test_a_party_size_that_isnt_a_whole_number_above_zero_is_blank_and_flagged(party_size):
    reply = reply_with(partySize={"value": party_size, "source": "Guests: 4"})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.party_size == Field(None, "Guests: 4", "Couldn't read how many people it's for")


EURO_CONFIRMATION = """\
Ferry booking confirmed
Total paid: EUR 450.00
"""


def test_a_currency_that_isnt_the_trip_currency_is_kept_but_flagged_and_so_is_the_total():
    reply = reply_with(
        total={"value": 45000, "source": "Total paid: EUR 450.00"},
        currency={"value": "EUR", "source": "Total paid: EUR 450.00"},
    )

    draft = extract(EURO_CONFIRMATION + CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.currency == Field("EUR", "Total paid: EUR 450.00", "Not the Trip Currency (USD). Nothing is converted")
    assert draft.total == Field(45000, "Total paid: EUR 450.00", "This total is in EUR, not USD")


@pytest.mark.parametrize("currency", ["$", "usd", "Dollars", 840], ids=repr)
def test_a_currency_that_isnt_a_three_letter_code_is_blank_and_flagged(currency):
    reply = reply_with(currency={"value": currency, "source": "Total charged: $1,234.50"})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.currency == Field(None, "Total charged: $1,234.50", "Couldn't tell the currency")


@pytest.mark.parametrize(
    "currency",
    [{"value": "$", "source": "Total charged: $1,234.50"}, {"value": None, "source": None}],
    ids=["unreadable", "not found"],
)
def test_a_total_whose_currency_is_unknown_is_kept_but_flagged(currency):
    reply = reply_with(currency=currency)

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.total == Field(123450, "Total charged: $1,234.50", "Check the currency of this total")


@pytest.mark.parametrize(
    "key, name, value, flag",
    [
        ("description", "description", "", "Couldn't read a description"),
        ("description", "description", "   ", "Couldn't read a description"),
        ("description", "description", "x" * 201, "Couldn't read a description"),
        ("description", "description", 12, "Couldn't read a description"),
        ("bookingRef", "booking_ref", "", "Couldn't read the booking reference"),
        ("bookingRef", "booking_ref", "x" * 1001, "Couldn't read the booking reference"),
        ("bookingRef", "booking_ref", 48213, "Couldn't read the booking reference"),
    ],
)
def test_text_that_is_empty_or_too_long_to_save_is_blank_and_flagged(key, name, value, flag):
    source = GOOD_REPLY[key]["source"]
    reply = reply_with(**{key: {"value": value, "source": source}})

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert getattr(draft, name) == Field(None, source, flag)


BARE_AMOUNT = """\
Wavecrest Surf School
Booking: WSS-0921
Total paid: 180.00
"""


def test_the_trip_currency_is_flagged_when_the_confirmation_doesnt_show_its_code_or_dollar_sign():
    reply = reply_with(
        total={"value": 18000, "source": "Total paid: 180.00"},
        currency={"value": "USD", "source": "Total paid: 180.00"},
    )

    draft = extract(BARE_AMOUNT + CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.currency == Field("USD", "Total paid: 180.00", "Check the currency: the confirmation doesn't show USD")
    assert draft.total == Field(18000, "Total paid: 180.00", "Check the currency of this total")


@pytest.mark.parametrize("line", ["Total charged: $1,234.50", "Total charged: USD 1,234.50", "Total charged: US$1,234.50"])
def test_a_dollar_sign_or_the_code_itself_is_enough_to_show_us_dollars(line):
    reply = reply_with(total={"value": 123450, "source": line}, currency={"value": "USD", "source": line})

    draft = extract(line + "\n" + CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.currency == Field("USD", line)
    assert draft.total == Field(123450, line)


def test_a_dollar_sign_alone_doesnt_show_another_trip_currency():
    reply = reply_with(currency={"value": "CAD", "source": "Total charged: $1,234.50"})

    draft = extract(CONFIRMATION, trip_currency="CAD", model=FakeModel(reply))

    assert draft.currency.flag == "Check the currency: the confirmation doesn't show CAD"
    assert draft.total.flag == "Check the currency of this total"


NOTHING_FOUND = {key: {"value": None, "source": None} for key in GOOD_REPLY}


def test_a_confirmation_with_nothing_found_in_it_gets_one_message_saying_so():
    draft = extract("Summer deals are here! Use code SUNNY27.", trip_currency="USD", model=FakeModel(NOTHING_FOUND))

    assert draft.flags == ("This doesn't look like a booking confirmation",)
    assert draft.total == Field(None, None, "Not found in the confirmation")


def test_a_confirmation_with_something_found_gets_no_overall_message():
    reply = {**NOTHING_FOUND, "bookingRef": GOOD_REPLY["bookingRef"]}

    draft = extract(CONFIRMATION, trip_currency="USD", model=FakeModel(reply))

    assert draft.flags == ()


class BrokenModel:
    """Stands in for a model call that fails for a technical reason, before any reply."""

    def __init__(self, error: Exception):
        self.error = error

    def __call__(self, text: str) -> str:
        raise self.error


@pytest.mark.parametrize(
    "error",
    [
        ClientError({"Error": {"Code": "ThrottlingException", "Message": "Too many requests"}}, "Converse"),
        ClientError({"Error": {"Code": "AccessDeniedException", "Message": "Not allowed"}}, "Converse"),
        ReadTimeoutError(endpoint_url="https://bedrock-runtime.us-east-1.amazonaws.com"),
        EndpointConnectionError(endpoint_url="https://bedrock-runtime.us-east-1.amazonaws.com"),
    ],
    ids=["throttled", "access denied", "timed out", "unreachable"],
)
def test_a_failed_model_call_says_it_isnt_a_problem_with_the_confirmation(error):
    with pytest.raises(ModelUnavailable) as raised:
        extract(CONFIRMATION, trip_currency="USD", model=BrokenModel(error))

    assert str(raised.value) == (
        "Couldn't reach the model to read this confirmation. This isn't a problem with the confirmation: "
        "try again in a minute, or fill in the form by hand."
    )
