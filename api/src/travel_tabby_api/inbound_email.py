"""Turn a forwarded Booking Confirmation into an Expense Draft (ADR 0007, #76).

SES saves each email to S3, then calls handler() with the email's headers and
verdicts (not its body). This is where untrusted email is let in or turned away:
an email is accepted only if it was sent to a Trip's current Forwarding Address,
comes from that Trip's Conductor, and passed DMARC and the spam and virus scans.
Anything else is dropped without a reply, and only the reason is logged.

An accepted email always makes a draft, even a blank one, so nothing the Conductor
forwards is silently lost. The draft holds what extract() read from the body (the
same code as paste), the subject and when it arrived: never the email itself, which
is deleted from S3 once handled.
"""

import json
import os
import re
from datetime import UTC, datetime
from email import message_from_bytes, policy
from email.utils import parseaddr
from functools import cache
from html.parser import HTMLParser

import boto3

from travel_tabby_api import claude, extraction, forwarding, store


REQUIRED_VERDICTS = ("dmarcVerdict", "spamVerdict", "virusVerdict")
"""SES's checks an email must pass. DMARC, not DKIM: DKIM can pass for a domain that isn't the From: address's."""

DAILY_LIMIT = "Daily limit reached, fill it in by hand"
UNREADABLE = "Couldn't read this email"


def handler(event, context):
    if "TABLE_NAME" not in os.environ:
        # This function belongs to the account, not to a stage, so CDK can't hand it prod's table.
        # Prod publishes the name in SSM; read once per container, then the store finds it as usual.
        os.environ["TABLE_NAME"] = _ssm().get_parameter(Name=os.environ["TABLE_NAME_PARAMETER"])["Parameter"]["Value"]
    for record in event["Records"]:
        mail, receipt = record["ses"]["mail"], record["ses"]["receipt"]
        for recipient in receipt["recipients"]:
            # What happened only: never who sent it, the address, the subject or the body.
            print(json.dumps({"messageId": mail["messageId"]} | _receive(mail, receipt, recipient)))
        # Only once every recipient is handled. An error above skips this, so a retry still finds the email.
        _s3().delete_object(Bucket=os.environ["BUCKET"], Key=_key(mail))


def _receive(mail: dict, receipt: dict, recipient: str) -> dict:
    """Make a draft from the email for the Trip at `recipient`, or drop it. Says which, for the log."""
    trip = _accepted_by(mail, receipt, recipient)
    if isinstance(trip, str):
        return {"dropped": trip}
    if not store.has_expense_draft(trip.id, mail["messageId"]):  # else a retry: don't read it (or count it) twice
        store.add_expense_draft(trip.id, _draft(mail, trip))
    return {"draftOnTrip": trip.id}


def _accepted_by(mail: dict, receipt: dict, recipient: str) -> store.Trip | str:
    """The Trip that accepts this email, or why none does. Every check must pass (ADR 0007)."""
    if not all(receipt.get(verdict, {}).get("status") == "PASS" for verdict in REQUIRED_VERDICTS):
        return "failed SES's checks"
    trip_id = forwarding.trip_for(recipient)  # the envelope recipient, not the To: header
    if trip_id is None:
        return "not a current Forwarding Address"
    trip = store.get_trip(trip_id)
    if trip is None or not _from_conductor(mail, trip):
        return "not from the Trip's Conductor"
    return trip


def _draft(mail: dict, trip: store.Trip) -> store.ExpenseDraft:
    """An accepted email always makes a draft: extracted, or blank and flagged saying why."""
    text = body_text(_s3().get_object(Bucket=os.environ["BUCKET"], Key=_key(mail))["Body"].read())
    if text is None or not text.strip() or len(text) > extraction.MAX_TEXT:
        view = _blank(UNREADABLE)  # no model call, so not counted toward the daily limit
    elif not store.count_extraction(trip.id, _today(), extraction.EXTRACTIONS_PER_DAY):
        view = _blank(DAILY_LIMIT)
    else:
        # ModelUnavailable is let through: the invocation fails and Lambda tries it again later.
        view = extraction.view(extraction.extract(text, trip.currency, claude.claude))
    return store.ExpenseDraft(
        id=mail["messageId"],
        fields={name: field for name, field in view.items() if name != "flags"},
        flags=tuple(view["flags"]),
        subject=mail.get("commonHeaders", {}).get("subject", ""),
        received_at=mail["timestamp"],
    )


def _blank(flag: str) -> dict:
    """A draft with every field blank, for the Conductor to fill in by hand."""
    blank = {"value": None, "source": None, "flag": None}
    return {key: blank for key in extraction.RULES} | {"flags": [flag]}


def _today() -> str:
    """Today's date in UTC, as YYYY-MM-DD: the day the Trip's daily limit counts toward."""
    return datetime.now(UTC).date().isoformat()


def _key(mail: dict) -> str:
    """Where SES saved the email in the bucket."""
    return os.environ["KEY_PREFIX"] + mail["messageId"]


def _from_conductor(mail: dict, trip: store.Trip) -> bool:
    """Whether the email's one From: address is the Trip's Conductor's email, ignoring capitals."""
    senders = mail.get("commonHeaders", {}).get("from", [])
    if len(senders) != 1:
        return False
    sender = parseaddr(senders[0])[1].lower()
    return any(t.is_conductor and t.email and t.email.lower() == sender for t in trip.travelers)


def body_text(raw: bytes) -> str | None:
    """The email's body as text, or None if it has none. Attachments are ignored."""
    part = message_from_bytes(raw, policy=policy.default).get_body(preferencelist=("plain", "html"))
    if part is None:
        return None
    try:
        content = part.get_content()
    except (LookupError, UnicodeError):  # a character set Python doesn't know, or bytes that aren't in it
        return None
    return _html_text(content) if part.get_content_subtype() == "html" else content


BLOCKS = {"br", "p", "div", "tr", "li", "table", "ul", "ol", "blockquote", "hr", "h1", "h2", "h3", "h4", "h5", "h6"}
"""Tags that start a new line of text. Table cells (td, th) are separated by a space instead,
so "Total charged:" and "$1,234.50" in two cells of one row stay on one line."""


class _TextOf(HTMLParser):
    """The text an HTML email shows: tags dropped, entities like &amp; turned into characters."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.pieces: list[str] = []
        self.hidden = 0  # inside <style>, <script> or <head>: not shown, so not text

    def handle_starttag(self, tag, attrs):
        if tag in ("style", "script", "head"):
            self.hidden += 1
        elif tag in BLOCKS:
            self.pieces.append("\n")
        elif tag in ("td", "th"):
            self.pieces.append(" ")

    def handle_endtag(self, tag):
        if tag in ("style", "script", "head"):
            self.hidden = max(0, self.hidden - 1)
        elif tag in BLOCKS:
            self.pieces.append("\n")

    def handle_data(self, data):
        if not self.hidden:
            # As a browser does: any run of spaces and line breaks in the HTML shows as one space.
            self.pieces.append(re.sub(r"\s+", " ", data.replace("\xa0", " ")))


def _html_text(html: str) -> str:
    parser = _TextOf()
    parser.feed(html)
    parser.close()
    lines = (" ".join(line.split()) for line in "".join(parser.pieces).splitlines())
    return "\n".join(line for line in lines if line)


@cache
def _s3():
    return boto3.client("s3")


@cache
def _ssm():
    return boto3.client("ssm")
