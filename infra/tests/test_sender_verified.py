"""The deploy step that waits for SES to verify the sign-in sender."""

import importlib.util
from pathlib import Path

import pytest

SOURCE = Path(__file__).resolve().parents[1] / "stacks" / "sender_verified" / "index.py"


@pytest.fixture
def waiter(monkeypatch):
    spec = importlib.util.spec_from_file_location("sender_verified", SOURCE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fake_ses(monkeypatch, module, *, verified: bool):
    class FakeSes:
        def get_email_identity(self, EmailIdentity):
            assert EmailIdentity == "travel-tabby.com"
            return {"VerifiedForSendingStatus": verified}

    monkeypatch.setattr(module, "_ses", lambda: FakeSes())


def event(request_type: str) -> dict:
    return {"RequestType": request_type, "ResourceProperties": {"Identity": "travel-tabby.com"}}


def test_keeps_waiting_while_ses_has_not_verified_the_sender(waiter, monkeypatch):
    fake_ses(monkeypatch, waiter, verified=False)

    assert waiter.is_complete(event("Create"), None) == {"IsComplete": False}


def test_finishes_once_ses_has_verified_the_sender(waiter, monkeypatch):
    fake_ses(monkeypatch, waiter, verified=True)

    assert waiter.is_complete(event("Create"), None) == {"IsComplete": True}


def test_deleting_does_not_wait(waiter):
    assert waiter.is_complete(event("Delete"), None) == {"IsComplete": True}
