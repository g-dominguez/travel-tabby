"""Turning a forwarded email into an Expense Draft (issue #76, ADR 0007).

SES saves each email to S3, then calls the handler with its headers and verdicts.
The handler decides whether to accept it (only the Trip's Conductor, sending to the
Trip's current Forwarding Address, with DMARC, spam and virus checks passed), and
makes a draft from the body of one it accepts. Anything else is dropped silently.

S3 and the model are faked; the table is DynamoDB Local. Drafts are read back
through the store, as the review screen will.
"""

import io
import json
from email.message import EmailMessage

import pytest
from botocore.exceptions import ClientError
from conftest import Api, FakeAccounts

from travel_tabby_api import extraction, forwarding, inbound_email, store

OWNER = {"sub": "owner-sub", "email": "owner@example.com", "email_verified": "true"}
EUROPE = {
    "name": "Europe 2027",
    "startDate": "2027-06-01",
    "endDate": "2027-06-15",
    "currency": "USD",
    "howToPay": "Venmo @owner",
    "conductorName": "Olivia",
}
MESSAGE_ID = "o3vrnil0e2ic28trm7dfhrc2v0clambda4nbp0g1"
RECEIVED = "2027-02-14T18:30:00.000Z"
SUBJECT = "Fwd: Your stay is confirmed"

CONFIRMATION = """\
---------- Forwarded message ---------
From: Harbor View Inn <stays@harborview.example>
Date: Sun, Feb 14, 2027 at 9:12 AM
Subject: Your stay is confirmed

Your stay is confirmed!
Harbor View Inn, 12 Example Quay, Port Imaginary
Booking reference: HV-48213
Guests: 4
Total charged: $1,234.50
"""

REPLY = {
    "description": {"value": "Harbor View Inn", "source": "Harbor View Inn, 12 Example Quay, Port Imaginary"},
    "dateCharged": {"value": "2027-02-14", "source": "Date: Sun, Feb 14, 2027 at 9:12 AM"},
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


class FakeS3:
    """The inbox bucket: raw emails by key, and a record of what was deleted."""

    def __init__(self) -> None:
        self.objects: dict[tuple[str, str], bytes] = {}
        self.deleted: list[dict] = []

    def get_object(self, *, Bucket: str, Key: str) -> dict:
        return {"Body": io.BytesIO(self.objects[(Bucket, Key)])}

    def delete_object(self, *, Bucket: str, Key: str) -> None:
        self.deleted.append({"Bucket": Bucket, "Key": Key})
        self.objects.pop((Bucket, Key), None)


@pytest.fixture(autouse=True)
def conductors(monkeypatch):
    monkeypatch.setenv("CONDUCTOR_EMAILS", "owner@example.com")


@pytest.fixture
def model(monkeypatch) -> FakeModel:
    fake = FakeModel()
    monkeypatch.setattr("travel_tabby_api.claude.claude", fake)
    return fake


@pytest.fixture
def s3(monkeypatch) -> FakeS3:
    fake = FakeS3()
    monkeypatch.setenv("BUCKET", "inbox-bucket")
    monkeypatch.setenv("KEY_PREFIX", "inbound/")
    monkeypatch.setattr(inbound_email, "_s3", lambda: fake)
    return fake


@pytest.fixture
def trip_id(api: Api, accounts: FakeAccounts) -> str:
    """A Trip in USD whose Conductor is owner@example.com."""
    return api("POST", "/api/trips", claims=OWNER, body=EUROPE).body["id"]


@pytest.fixture
def address(trip_id: str) -> str:
    """The Trip's Forwarding Address, with forwarding turned on."""
    return forwarding.replace(trip_id)


def raw_email(body: str = CONFIRMATION, *, sender: str = "Olivia <owner@example.com>") -> bytes:
    message = EmailMessage()
    message["From"] = sender
    message["To"] = "trip@in.travel-tabby.com"
    message["Subject"] = SUBJECT
    message.set_content(body)
    return bytes(message)


def ses_event(
    recipients: list[str], *, sender: str = "Olivia <owner@example.com>", message_id: str = MESSAGE_ID, **verdicts: str
) -> dict:
    """Shaped like SES's Lambda event for a receipt rule (headers and verdicts, no body)."""
    statuses = {"spf": "PASS", "dkim": "PASS", "dmarc": "PASS", "spam": "PASS", "virus": "PASS"} | verdicts
    return {
        "Records": [
            {
                "eventSource": "aws:ses",
                "ses": {
                    "mail": {
                        "timestamp": RECEIVED,
                        "messageId": message_id,
                        "source": "bounce@example.com",
                        "commonHeaders": {"from": [sender], "to": ["trip@in.travel-tabby.com"], "subject": SUBJECT},
                    },
                    "receipt": {
                        "recipients": recipients,
                        **{f"{name}Verdict": {"status": status} for name, status in statuses.items()},
                    },
                },
            }
        ]
    }


def receive(s3: FakeS3, event: dict, raw: bytes | None = None) -> None:
    """SES saves the email, then calls the handler."""
    message_id = event["Records"][0]["ses"]["mail"]["messageId"]
    s3.objects[("inbox-bucket", f"inbound/{message_id}")] = raw_email() if raw is None else raw
    inbound_email.handler(event, None)


def test_an_email_from_the_conductor_to_the_trips_address_becomes_a_draft(
    s3: FakeS3, model: FakeModel, trip_id: str, address: str
):
    receive(s3, ses_event([address]))

    (draft,) = store.expense_drafts(trip_id)
    assert draft.id == MESSAGE_ID
    assert draft.subject == SUBJECT
    assert draft.received_at == RECEIVED
    assert draft.fields["description"] == {"value": "Harbor View Inn", "source": REPLY["description"]["source"], "flag": None}
    assert draft.fields["total"] == {"value": 123450, "source": "Total charged: $1,234.50", "flag": None}
    assert draft.fields["dateCharged"]["value"] == "2027-02-14"
    assert draft.flags == ()


def logged(capsys) -> list[dict]:
    return [json.loads(line) for line in capsys.readouterr().out.splitlines()]


def test_an_email_to_a_replaced_address_is_dropped_and_only_the_reason_logged(
    s3: FakeS3, model: FakeModel, trip_id: str, address: str, capsys
):
    forwarding.replace(trip_id)

    receive(s3, ses_event([address]))

    assert store.expense_drafts(trip_id) == []
    assert model.calls == []
    assert logged(capsys) == [{"messageId": MESSAGE_ID, "dropped": "not a current Forwarding Address"}]


def test_the_conductors_address_matches_whatever_its_capitals(s3: FakeS3, model: FakeModel, trip_id: str, address: str):
    receive(s3, ses_event([address], sender="Olivia <Owner@Example.COM>"))

    assert len(store.expense_drafts(trip_id)) == 1


@pytest.mark.parametrize(
    "senders",
    [
        ["Theo <theo@example.com>"],
        ["owner@example.com.evil.example"],
        ["Olivia <owner@example.com>", "Theo <theo@example.com>"],
        [],
    ],
)
def test_an_email_not_from_the_conductor_alone_is_dropped(
    s3: FakeS3, model: FakeModel, trip_id: str, address: str, capsys, senders: list[str]
):
    event = ses_event([address])
    event["Records"][0]["ses"]["mail"]["commonHeaders"]["from"] = senders

    receive(s3, event)

    assert store.expense_drafts(trip_id) == []
    assert model.calls == []
    assert logged(capsys) == [{"messageId": MESSAGE_ID, "dropped": "not from the Trip's Conductor"}]


@pytest.mark.parametrize(
    "verdicts",
    [
        {"dmarc": "FAIL"},  # DKIM still passes: a DKIM pass alone isn't enough
        {"dmarc": "GRAY"},  # the sender's domain publishes no DMARC policy
        {"spam": "FAIL"},
        {"virus": "FAIL"},
        {"spam": "PROCESSING_FAILED"},
    ],
)
def test_an_email_that_fails_dmarc_or_a_spam_or_virus_check_is_dropped(
    s3: FakeS3, model: FakeModel, trip_id: str, address: str, capsys, verdicts: dict
):
    receive(s3, ses_event([address], **verdicts))

    assert store.expense_drafts(trip_id) == []
    assert model.calls == []
    assert logged(capsys) == [{"messageId": MESSAGE_ID, "dropped": "failed SES's checks"}]


def test_an_email_missing_a_verdict_is_dropped(s3: FakeS3, model: FakeModel, trip_id: str, address: str):
    event = ses_event([address])
    del event["Records"][0]["ses"]["receipt"]["dmarcVerdict"]

    receive(s3, event)

    assert store.expense_drafts(trip_id) == []


SAVED = {"Bucket": "inbox-bucket", "Key": f"inbound/{MESSAGE_ID}"}


def test_an_accepted_email_is_deleted_once_its_draft_is_made(s3: FakeS3, model: FakeModel, trip_id: str, address: str):
    receive(s3, ses_event([address]))

    assert s3.deleted == [SAVED]


def test_a_dropped_email_is_deleted_too(s3: FakeS3, model: FakeModel, trip_id: str, address: str):
    receive(s3, ses_event([address], sender="Theo <theo@example.com>"))

    assert s3.deleted == [SAVED]


def test_a_model_that_cant_be_reached_fails_the_call_so_it_is_retried(
    s3: FakeS3, model: FakeModel, trip_id: str, address: str
):
    model.error = ClientError({"Error": {"Code": "ThrottlingException", "Message": "slow down"}}, "Converse")

    with pytest.raises(extraction.ModelUnavailable):
        receive(s3, ses_event([address]))

    assert store.expense_drafts(trip_id) == []
    assert s3.deleted == []


def test_a_retried_email_never_makes_a_second_draft(s3: FakeS3, model: FakeModel, trip_id: str, address: str):
    receive(s3, ses_event([address]))
    receive(s3, ses_event([address]))

    assert [draft.id for draft in store.expense_drafts(trip_id)] == [MESSAGE_ID]
    assert len(model.calls) == 1


BLANK = {"value": None, "source": None, "flag": None}
FIELDS = ("description", "dateCharged", "total", "currency", "category", "bookingRef", "partySize")


def test_a_forward_counts_toward_the_trips_daily_limit_like_a_paste(
    api: Api, s3: FakeS3, model: FakeModel, trip_id: str, address: str
):
    for n in range(29):
        assert api("POST", f"/api/trips/{trip_id}/expenses/extract", claims=OWNER, body={"text": "x"}).status == 200

    receive(s3, ses_event([address]))

    assert api("POST", f"/api/trips/{trip_id}/expenses/extract", claims=OWNER, body={"text": "x"}).status == 429


def test_over_the_daily_limit_the_draft_is_still_made_blank_and_flagged_without_a_model_call(
    api: Api, s3: FakeS3, model: FakeModel, trip_id: str, address: str
):
    for n in range(30):
        api("POST", f"/api/trips/{trip_id}/expenses/extract", claims=OWNER, body={"text": "x"})
    model.calls.clear()

    receive(s3, ses_event([address]))

    (draft,) = store.expense_drafts(trip_id)
    assert draft.fields == {name: BLANK for name in FIELDS}
    assert draft.flags == ("Daily limit reached, fill it in by hand",)
    assert model.calls == []
    assert s3.deleted == [SAVED]


def attachment_only() -> bytes:
    message = EmailMessage()
    message["From"] = "owner@example.com"
    message.add_attachment(b"%PDF-1.7", maintype="application", subtype="pdf", filename="booking.pdf")
    return bytes(message)


@pytest.mark.parametrize(
    "raw",
    [
        pytest.param(raw_email("   \n\n  "), id="empty body"),
        pytest.param(raw_email("x" * 20_001), id="over 20,000 characters"),
        pytest.param(attachment_only(), id="only a PDF attachment"),
        pytest.param(
            b'From: owner@example.com\r\nContent-Type: text/plain; charset="x-made-up"\r\n\r\nTotal: $12\r\n',
            id="a character set nobody knows",
        ),
    ],
)
def test_a_body_that_cant_be_read_still_makes_a_blank_flagged_draft_without_a_model_call(
    api: Api, s3: FakeS3, model: FakeModel, trip_id: str, address: str, raw: bytes
):
    receive(s3, ses_event([address]), raw)

    (draft,) = store.expense_drafts(trip_id)
    assert draft.fields == {name: BLANK for name in FIELDS}
    assert draft.flags == ("Couldn't read this email",)
    assert model.calls == []
    assert s3.deleted == [SAVED]


def test_an_email_to_two_trips_makes_a_draft_on_each_and_drops_a_stray_address(
    api: Api, s3: FakeS3, model: FakeModel, trip_id: str, address: str, capsys
):
    other_trip = api("POST", "/api/trips", claims=OWNER, body=EUROPE | {"name": "Japan 2028"}).body["id"]
    other_address = forwarding.replace(other_trip)

    receive(s3, ses_event([address, "trip-nope2345@in.travel-tabby.com", other_address]))

    assert [d.id for d in store.expense_drafts(trip_id)] == [MESSAGE_ID]
    assert [d.id for d in store.expense_drafts(other_trip)] == [MESSAGE_ID]
    assert {"messageId": MESSAGE_ID, "dropped": "not a current Forwarding Address"} in logged(capsys)
    assert s3.deleted == [SAVED]


def test_an_accepted_email_logs_which_trip_got_the_draft_and_nothing_about_the_email(
    s3: FakeS3, model: FakeModel, trip_id: str, address: str, capsys
):
    receive(s3, ses_event([address]))

    assert logged(capsys) == [{"messageId": MESSAGE_ID, "draftOnTrip": trip_id}]


def test_the_function_finds_prods_table_through_the_parameter_prod_publishes(
    monkeypatch, s3: FakeS3, model: FakeModel, table: str, trip_id: str, address: str
):
    asked = []

    class FakeSsm:
        def get_parameter(self, *, Name: str) -> dict:
            asked.append(Name)
            return {"Parameter": {"Value": table}}

    monkeypatch.delenv("TABLE_NAME")
    monkeypatch.setenv("TABLE_NAME_PARAMETER", "/travel-tabby/prod/table-name")
    monkeypatch.setattr(inbound_email, "_ssm", lambda: FakeSsm())

    receive(s3, ses_event([address]))

    assert asked == ["/travel-tabby/prod/table-name"]
    assert len(store.expense_drafts(trip_id)) == 1
