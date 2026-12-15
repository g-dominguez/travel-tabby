"""The stub that logs each forwarded email's sender and verdicts, then deletes it (#74)."""

import importlib.util
import json
from pathlib import Path

import pytest

SOURCE = Path(__file__).resolve().parents[1] / "stacks" / "inbound_email" / "index.py"
SUBJECT = "Your booking ABC123 is confirmed"


@pytest.fixture
def stub(monkeypatch):
    spec = importlib.util.spec_from_file_location("inbound_email", SOURCE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setenv("BUCKET", "inbox-bucket")
    monkeypatch.setenv("KEY_PREFIX", "inbound/")
    return module


def ses_event() -> dict:
    """Shaped like SES's Lambda event for a receipt rule (headers and verdicts, no body)."""
    return {
        "Records": [
            {
                "eventSource": "aws:ses",
                "ses": {
                    "mail": {
                        "messageId": "o3vrnil0e2ic28trm7dfhrc2v0clambda4nbp0g1",
                        "source": "bounce@example.com",
                        "headers": [{"name": "Subject", "value": SUBJECT}],
                        "commonHeaders": {
                            "from": ["Pat Conductor <Pat@Example.com>"],
                            "to": ["trip-abc@in.example.com"],
                            "subject": SUBJECT,
                        },
                    },
                    "receipt": {
                        "recipients": ["trip-abc@in.example.com"],
                        "spfVerdict": {"status": "PASS"},
                        "dkimVerdict": {"status": "PASS"},
                        "dmarcVerdict": {"status": "PASS"},
                        "spamVerdict": {"status": "PASS"},
                        "virusVerdict": {"status": "PASS"},
                    },
                },
            }
        ]
    }


@pytest.fixture
def deleted(monkeypatch, stub) -> list[dict]:
    calls = []

    class FakeS3:
        def delete_object(self, **kwargs):
            calls.append(kwargs)

    monkeypatch.setattr(stub, "_s3", lambda: FakeS3())
    return calls


def test_logs_message_id_recipients_sender_address_and_every_verdict(stub, deleted, capsys):
    stub.handler(ses_event(), None)
    logged = json.loads(capsys.readouterr().out)
    assert logged == {
        "messageId": "o3vrnil0e2ic28trm7dfhrc2v0clambda4nbp0g1",
        "recipients": ["trip-abc@in.example.com"],
        "from": ["Pat@Example.com"],
        "spfVerdict": "PASS",
        "dkimVerdict": "PASS",
        "dmarcVerdict": "PASS",
        "spamVerdict": "PASS",
        "virusVerdict": "PASS",
    }


def test_never_logs_the_subject(stub, deleted, capsys):
    stub.handler(ses_event(), None)
    assert "ABC123" not in capsys.readouterr().out


def test_deletes_the_saved_email_after_logging(stub, deleted, capsys):
    stub.handler(ses_event(), None)
    assert deleted == [{"Bucket": "inbox-bucket", "Key": "inbound/o3vrnil0e2ic28trm7dfhrc2v0clambda4nbp0g1"}]


def test_a_missing_verdict_is_logged_as_none(stub, deleted, capsys):
    event = ses_event()
    del event["Records"][0]["ses"]["receipt"]["virusVerdict"]
    stub.handler(event, None)
    assert json.loads(capsys.readouterr().out)["virusVerdict"] is None
