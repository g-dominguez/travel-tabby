"""Who is calling, from the identity claims API Gateway has already verified.

API Gateway's JWT authorizer checks the token's signature, issuer, audience
and expiry before any handler runs, then passes the token's claims along in
the request. Handlers trust those claims and never see the raw token.
"""

import os
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Caller:
    sub: str | None
    """Cognito's ID for this person's sign-in account."""
    email: str
    email_verified: bool
    """Cognito has confirmed this person owns the email. Only then does it count."""
    is_conductor: bool
    """On this stage's Conductor allow-list: may create Trips."""


def caller_from(event: dict[str, Any]) -> Caller | None:
    """The signed-in person, or None when the request carries no verified identity."""
    claims = event["requestContext"].get("authorizer", {}).get("jwt", {}).get("claims")
    email = (claims or {}).get("email")
    if not email:
        return None
    # API Gateway passes every claim as a string, so the boolean arrives as "true".
    email_verified = str(claims.get("email_verified")).lower() == "true"
    return Caller(
        sub=claims.get("sub"),
        email=email,
        email_verified=email_verified,
        is_conductor=email_verified and email.lower() in conductor_emails(),
    )


def conductor_emails() -> set[str]:
    """This stage's Conductor allow-list, from the CONDUCTOR_EMAILS setting:
    comma-separated, lowercased, so a hand-typed value matches however it's written."""
    entries = os.environ.get("CONDUCTOR_EMAILS", "").split(",")
    return {entry.strip().lower() for entry in entries if entry.strip()}
