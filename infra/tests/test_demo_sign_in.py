"""The demo stage's "Try as" sign-in: Cognito's custom sign-in steps, open only to the demo users."""

import importlib.util
from pathlib import Path

import pytest

SOURCE = Path(__file__).resolve().parents[1] / "stacks" / "demo_sign_in" / "index.py"
DEMO_CONDUCTOR = "conductor@demo.travel-tabby.com"
DEMO_TRAVELER = "traveler@demo.travel-tabby.com"
DEMO_SECOND_TRAVELER = "traveler2@demo.travel-tabby.com"


@pytest.fixture
def trigger(monkeypatch):
    monkeypatch.setenv("DEMO_EMAILS", f"{DEMO_CONDUCTOR},{DEMO_TRAVELER},{DEMO_SECOND_TRAVELER}")
    spec = importlib.util.spec_from_file_location("demo_sign_in", SOURCE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def event(step: str, *, email: str | None = DEMO_TRAVELER, verified: bool = True, session=(), **request) -> dict:
    """A Cognito trigger event for one step of the custom sign-in."""
    attributes = {} if email is None else {"email": email, "email_verified": str(verified).lower()}
    return {
        "triggerSource": f"{step}_Authentication",
        "request": {"userAttributes": attributes, "session": list(session), **request},
        "response": {},
    }


def passed(result: bool) -> dict:
    return {"challengeName": "CUSTOM_CHALLENGE", "challengeResult": result}


# Define: the steps of the sign-in.


@pytest.mark.parametrize("email", [DEMO_CONDUCTOR, DEMO_TRAVELER, DEMO_SECOND_TRAVELER, DEMO_TRAVELER.upper()])
def test_a_demo_user_is_asked_the_one_custom_challenge(trigger, email):
    response = trigger.handler(event("DefineAuthChallenge", email=email), None)["response"]

    assert response == {"challengeName": "CUSTOM_CHALLENGE", "issueTokens": False, "failAuthentication": False}


def test_a_demo_user_who_passed_the_challenge_is_signed_in(trigger):
    response = trigger.handler(event("DefineAuthChallenge", session=[passed(True)]), None)["response"]

    assert response == {"issueTokens": True, "failAuthentication": False}


def test_a_demo_user_who_failed_the_challenge_is_not_signed_in(trigger):
    response = trigger.handler(event("DefineAuthChallenge", session=[passed(False)]), None)["response"]

    assert response == {"issueTokens": False, "failAuthentication": True}


@pytest.mark.parametrize(
    "who",
    [
        {"email": "someone@example.com"},  # a real person with an account in the demo pool
        {"email": None},  # no email at all
        {"email": DEMO_TRAVELER, "verified": False},  # an unverified copy of a demo address
        {"email": DEMO_TRAVELER, "userNotFound": True},  # Cognito's stand-in for an unknown user
    ],
)
def test_nobody_else_can_use_the_demo_sign_in(trigger, who):
    response = trigger.handler(event("DefineAuthChallenge", **who), None)["response"]

    assert response == {"issueTokens": False, "failAuthentication": True}


def test_nobody_else_is_signed_in_even_after_a_passed_challenge(trigger):
    request = event("DefineAuthChallenge", email="someone@example.com", session=[passed(True)])

    assert trigger.handler(request, None)["response"]["issueTokens"] is False


# Create: the challenge itself. Nothing to prove and nothing sent (no code, no email),
# but Cognito refuses the sign-in if either set of challenge parameters is empty: its
# docs ask for "one or more key-value pairs", and the live demo failed with empty ones.


def test_the_challenge_has_parameters_but_no_secret(trigger):
    response = trigger.handler(event("CreateAuthChallenge", challengeName="CUSTOM_CHALLENGE"), None)["response"]

    assert response == {
        "publicChallengeParameters": {"challenge": "demo"},
        "privateChallengeParameters": {"challenge": "demo"},
        "challengeMetadata": "DEMO",
    }


# Verify: any answer passes for a demo user (the button sends one), none for anyone else.


def test_a_demo_user_passes_the_challenge(trigger):
    request = event("VerifyAuthChallengeResponse", challengeAnswer="demo")

    assert trigger.handler(request, None)["response"] == {"answerCorrect": True}


def test_anyone_else_fails_the_challenge(trigger):
    request = event("VerifyAuthChallengeResponse", email="someone@example.com", challengeAnswer="demo")

    assert trigger.handler(request, None)["response"] == {"answerCorrect": False}


def test_an_unexpected_trigger_is_refused(trigger):
    with pytest.raises(ValueError):
        trigger.handler({"triggerSource": "PreSignUp_SignUp", "request": {}, "response": {}}, None)


def test_with_no_demo_users_configured_nobody_gets_in(trigger, monkeypatch):
    monkeypatch.setenv("DEMO_EMAILS", "")

    response = trigger.handler(event("DefineAuthChallenge", email=""), None)["response"]

    assert response["failAuthentication"] is True


# Logging: each step says what it saw and decided, so a failed sign-in can be explained
# from the logs. It never logs an email address or anything a client sent.


def logged(capsys) -> list[dict]:
    import json

    return [json.loads(line) for line in capsys.readouterr().out.splitlines()]


def test_each_step_logs_what_it_saw_and_decided(trigger, capsys):
    trigger.handler(event("DefineAuthChallenge", session=[passed(True)]), None)

    (line,) = logged(capsys)
    assert line == {
        "step": "DefineAuthChallenge_Authentication",
        "demoUser": True,
        "emailVerified": "true",
        "userNotFound": None,
        "session": [{"challengeName": "CUSTOM_CHALLENGE", "challengeResult": True, "challengeMetadata": None}],
        "requestKeys": ["session", "userAttributes"],
        "response": {"issueTokens": True, "failAuthentication": False},
    }


def test_logs_never_hold_an_email_or_the_answer(trigger, capsys):
    trigger.handler(event("DefineAuthChallenge", email="someone@example.com"), None)
    trigger.handler(event("VerifyAuthChallengeResponse", challengeAnswer="secret-answer"), None)

    out = capsys.readouterr().out
    assert "@" not in out
    assert "secret-answer" not in out
