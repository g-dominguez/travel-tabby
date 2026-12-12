"""The demo stage's "Try as" sign-in, as Cognito custom sign-in triggers.

Cognito's custom sign-in (CUSTOM_AUTH) runs three steps, each a call to this
function: Define decides what happens next, Create makes the challenge, and
Verify checks the answer. Here there's one challenge with nothing to prove:
it lets in the fixed demo users, and nobody else, without an email code.

Deployed in the demo stage only. Anyone with an account in the demo pool
other than the demo users (the owner trying it out, say) still needs a code.
"""

import json
import os


def handler(event: dict, context) -> dict:
    step = event["triggerSource"]
    request, response = event["request"], event["response"]
    is_demo_user = _is_demo_user(request)

    if step == "DefineAuthChallenge_Authentication":
        session = request.get("session") or []
        if not is_demo_user or (session and not session[-1].get("challengeResult")):
            response.update(issueTokens=False, failAuthentication=True)
        elif session:
            response.update(issueTokens=True, failAuthentication=False)
        else:
            response.update(challengeName="CUSTOM_CHALLENGE", issueTokens=False, failAuthentication=False)
    elif step == "CreateAuthChallenge_Authentication":
        # Nothing to ask, but Cognito refuses the sign-in if either set is empty
        # (its docs: "one or more key-value pairs"). Neither holds a secret.
        response.update(
            publicChallengeParameters={"challenge": "demo"},
            privateChallengeParameters={"challenge": "demo"},
            challengeMetadata="DEMO",
        )
    elif step == "VerifyAuthChallengeResponse_Authentication":
        # Checked again here rather than trusted from Define: fail closed.
        response.update(answerCorrect=is_demo_user)
    else:
        raise ValueError(f"Not a demo sign-in step: {step}")
    _log(step, request, is_demo_user, response)
    return event


def _log(step: str, request: dict, is_demo_user: bool, response: dict) -> None:
    """One line per step: what Cognito sent and what we answered, so a refused
    sign-in can be explained from the logs. No email address (anyone in the demo
    pool, a real person included, passes through here) and no answer."""
    print(
        json.dumps(
            {
                "step": step,
                "demoUser": is_demo_user,
                "emailVerified": (request.get("userAttributes") or {}).get("email_verified"),
                "userNotFound": request.get("userNotFound"),
                "session": [
                    {key: entry.get(key) for key in ("challengeName", "challengeResult", "challengeMetadata")}
                    for entry in request.get("session") or []
                ],
                "requestKeys": sorted(request),
                "response": response,
            }
        )
    )


def _is_demo_user(request: dict) -> bool:
    if request.get("userNotFound"):
        return False
    attributes = request.get("userAttributes") or {}
    email = attributes.get("email", "").strip().lower()
    return attributes.get("email_verified") == "true" and email in _demo_emails()


def _demo_emails() -> set[str]:
    entries = os.environ.get("DEMO_EMAILS", "").split(",")
    return {entry.strip().lower() for entry in entries if entry.strip()}
