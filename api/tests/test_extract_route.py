"""Filling the Add Expense form from a pasted Booking Confirmation (issue #65, ADR 0006).

POST /api/trips/{id}/expenses/extract reads the pasted text with extract() (#64)
and answers with the checked draft. It saves nothing: the Conductor checks the
form and presses Save, as for any Expense.

The model is faked, so these tests check the route's rules: who may call it,
how long a paste may be, how many a Trip gets a day, and what the demo allows.
"""

import json
from pathlib import Path

import pytest
from botocore.exceptions import ClientError
from conftest import Api, FakeAccounts

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
THEO = {"sub": "sub-1", "email": "theo@example.com", "email_verified": "true"}

EUROPE = {
    "name": "Europe 2027",
    "startDate": "2027-06-01",
    "endDate": "2027-06-15",
    "currency": "USD",
    "howToPay": "Venmo @owner",
    "conductorName": "Olivia",
}

CONFIRMATION = """\
Your stay is confirmed!
Harbor View Inn, 12 Example Quay, Port Imaginary
Booking reference: HV-48213
Guests: 4
Total charged: $1,234.50
Charged on 2027-02-14
"""

REPLY = {
    "description": {"value": "Harbor View Inn", "source": "Harbor View Inn, 12 Example Quay, Port Imaginary"},
    "dateCharged": {"value": "2027-02-14", "source": "Charged on 2027-02-14"},
    "total": {"value": 123450, "source": "Total charged: $1,234.50"},
    "currency": {"value": "USD", "source": "Total charged: $1,234.50"},
    "category": {"value": "Lodging", "source": "Your stay is confirmed!"},
    "bookingRef": {"value": "HV-48213", "source": "Booking reference: HV-48213"},
    "partySize": {"value": 4, "source": "Guests: 4"},
}


class FakeModel:
    """Stands in for Claude on Bedrock: a canned reply, and a record of what it was sent."""

    def __init__(self) -> None:
        self.reply = json.dumps(REPLY)
        self.calls: list[str] = []
        self.error: Exception | None = None

    def __call__(self, text: str) -> str:
        self.calls.append(text)
        if self.error:
            raise self.error
        return self.reply


@pytest.fixture(autouse=True)
def conductors(monkeypatch):
    monkeypatch.setenv("CONDUCTOR_EMAILS", "owner@example.com")


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel()
    monkeypatch.setattr("travel_tabby_api.claude.claude", fake)
    return fake


@pytest.fixture
def trip_id(api: Api, accounts: FakeAccounts) -> str:
    """A Trip in USD with Olivia (the Conductor) and Theo."""
    trip_id = api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]
    api("POST", f"/api/trips/{trip_id}/travelers", claims=OWNER, body={"name": "Theo", "email": "theo@example.com"})
    return trip_id


def extract(api: Api, trip_id: str, claims: dict = OWNER, **body):
    return api("POST", f"/api/trips/{trip_id}/expenses/extract", claims=claims, body=body)


def test_the_conductor_gets_each_value_with_the_line_it_came_from(api: Api, trip_id: str, model: FakeModel):
    answer = extract(api, trip_id, text=CONFIRMATION)

    assert answer.status == 200
    assert answer.body == {
        "description": {"value": "Harbor View Inn", "source": "Harbor View Inn, 12 Example Quay, Port Imaginary", "flag": None},
        "dateCharged": {"value": "2027-02-14", "source": "Charged on 2027-02-14", "flag": None},
        "total": {"value": 123450, "source": "Total charged: $1,234.50", "flag": None},
        "currency": {"value": "USD", "source": "Total charged: $1,234.50", "flag": None},
        "category": {"value": "Lodging", "source": "Your stay is confirmed!", "flag": None},
        "bookingRef": {"value": "HV-48213", "source": "Booking reference: HV-48213", "flag": None},
        "partySize": {"value": 4, "source": "Guests: 4", "flag": None},
        "flags": [],
    }
    assert model.calls == [CONFIRMATION]


def test_text_over_20000_characters_is_refused_before_any_model_call(api: Api, trip_id: str, model: FakeModel):
    answer = extract(api, trip_id, text="x" * 20_001)

    assert answer.status == 400
    assert answer.body == {"error": "A Booking Confirmation can be at most 20,000 characters"}
    assert model.calls == []


@pytest.mark.parametrize("body", [{}, {"text": 42}, {"text": "   "}])
def test_a_paste_must_be_some_text(api: Api, trip_id: str, model: FakeModel, body: dict):
    answer = api("POST", f"/api/trips/{trip_id}/expenses/extract", claims=OWNER, body=body)

    assert answer.status == 400
    assert answer.body == {"error": "Paste the text of a Booking Confirmation"}
    assert model.calls == []


def test_only_the_conductor_can_fill_from_a_confirmation(api: Api, trip_id: str, model: FakeModel):
    answer = extract(api, trip_id, claims=THEO, text=CONFIRMATION)

    assert answer.status == 403
    assert model.calls == []


def test_filling_from_a_confirmation_saves_nothing(api: Api, trip_id: str, model: FakeModel):
    extract(api, trip_id, text=CONFIRMATION)

    assert api("GET", f"/api/trips/{trip_id}/expenses", claims=OWNER).body == {"expenses": []}


def test_a_model_that_cant_be_reached_is_503_not_a_blank_form(api: Api, trip_id: str, model: FakeModel):
    model.error = ClientError({"Error": {"Code": "ThrottlingException", "Message": "slow down"}}, "Converse")

    answer = extract(api, trip_id, text=CONFIRMATION)

    assert answer.status == 503
    assert "try again in a minute" in answer.body["error"]


def test_a_trip_gets_30_extractions_a_day_and_the_31st_is_refused(api: Api, trip_id: str, model: FakeModel):
    answers = [extract(api, trip_id, text=CONFIRMATION).status for _ in range(30)]

    refused = extract(api, trip_id, text=CONFIRMATION)

    assert answers == [200] * 30
    assert refused.status == 429
    assert refused.body == {"error": "Daily limit reached, try tomorrow"}
    assert len(model.calls) == 30


def use_up_the_day(api: Api, trip_id: str) -> None:
    for _ in range(30):
        assert extract(api, trip_id, text=CONFIRMATION).status == 200


def test_the_daily_limit_is_per_trip(api: Api, trip_id: str, model: FakeModel):
    use_up_the_day(api, trip_id)
    other_trip = api("POST", "/api/trips", claims=OWNER, body=EUROPE | {"name": "Japan 2028"}).body["id"]

    assert extract(api, other_trip, text=CONFIRMATION).status == 200


def test_the_daily_limit_resets_the_next_day_in_utc(api: Api, trip_id: str, model: FakeModel, monkeypatch):
    monkeypatch.setattr("travel_tabby_api.handler._today", lambda: "2027-03-01")
    use_up_the_day(api, trip_id)

    monkeypatch.setattr("travel_tabby_api.handler._today", lambda: "2027-03-02")

    assert extract(api, trip_id, text=CONFIRMATION).status == 200


def test_a_paste_refused_for_its_length_doesnt_use_up_the_day(api: Api, trip_id: str, model: FakeModel):
    for _ in range(30):
        assert extract(api, trip_id, text="x" * 20_001).status == 400

    assert extract(api, trip_id, text=CONFIRMATION).status == 200


FIXTURES = Path(__file__).parent / "fixtures" / "confirmations"
SAMPLES = ["lodging-hotel", "flight-three-passengers", "boat-tour-for-six", "foreign-currency-hotel"]


@pytest.fixture
def demo(monkeypatch):
    monkeypatch.setenv("STAGE", "demo")


@pytest.mark.parametrize("sample", SAMPLES)
def test_the_demo_reads_a_sample_confirmation_by_name(api: Api, trip_id: str, model: FakeModel, demo, sample: str):
    answer = extract(api, trip_id, sample=sample)

    assert answer.status == 200
    # The samples are the eval's own fixtures, so the demo shows confirmations the model was scored on.
    assert model.calls == [(FIXTURES / f"{sample}.txt").read_text()]


def test_the_demo_reads_pasted_text_too(api: Api, trip_id: str, model: FakeModel, demo):
    answer = extract(api, trip_id, text=CONFIRMATION)

    assert answer.status == 200
    assert model.calls == [CONFIRMATION]


@pytest.mark.parametrize("sample", ["no-such-sample", "../handler", 42])
def test_the_demo_reads_only_its_own_samples(api: Api, trip_id: str, model: FakeModel, demo, sample):
    answer = extract(api, trip_id, sample=sample)

    assert answer.status == 400
    assert answer.body == {"error": "There's no sample confirmation by that name"}
    assert model.calls == []


def test_outside_the_demo_a_sample_name_isnt_a_paste(api: Api, trip_id: str, model: FakeModel):
    answer = extract(api, trip_id, sample="lodging-hotel")

    assert answer.status == 400
    assert model.calls == []


DEMO_LIMIT_REACHED = {"error": "The demo has read all the confirmations it can today, try tomorrow"}


def test_the_whole_demo_gets_10_model_calls_a_day_across_every_trip(api: Api, trip_id: str, model: FakeModel, demo):
    # Every demo visitor signs in as the same Conductor and can make new Trips, so the cap can't be per Trip or per person.
    other_trip = api("POST", "/api/trips", claims=OWNER, body=EUROPE | {"name": "Japan 2028"}).body["id"]
    answers = [extract(api, trip_id, text=CONFIRMATION).status for _ in range(5)]
    answers += [extract(api, other_trip, sample="lodging-hotel").status for _ in range(5)]

    refused = extract(api, other_trip, text=CONFIRMATION)

    assert answers == [200] * 10
    assert (refused.status, refused.body) == (429, DEMO_LIMIT_REACHED)
    assert len(model.calls) == 10


def test_the_demos_cap_resets_the_next_day_in_utc(api: Api, trip_id: str, model: FakeModel, demo, monkeypatch):
    monkeypatch.setattr("travel_tabby_api.handler._today", lambda: "2027-03-01")
    for _ in range(10):
        extract(api, trip_id, text=CONFIRMATION)
    assert extract(api, trip_id, text=CONFIRMATION).status == 429

    monkeypatch.setattr("travel_tabby_api.handler._today", lambda: "2027-03-02")

    assert extract(api, trip_id, text=CONFIRMATION).status == 200
