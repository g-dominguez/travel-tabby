"""Sign-in accounts in this stage's Cognito user pool.

A Traveler signs in with an emailed one-time code, so each needs a Cognito
user. The Conductor adds Travelers by email; this module makes sure that
email has a user, without sending Cognito's own invite email. One person
has one account, whichever Trips they're on.
"""

import os
from functools import cache

import boto3


def account_for(email: str) -> str:
    """The Cognito user ID ("sub") for this email, creating the user if there's none yet.

    Same as the README's admin-create-user recipe: no password (email codes
    are the only way in), no invite email, and the email already verified,
    which the API requires before it shows anyone a Trip (ADR 0005).
    """
    cognito = _cognito()
    pool = os.environ["USER_POOL_ID"]
    try:
        user = cognito.admin_create_user(
            UserPoolId=pool,
            Username=email,
            MessageAction="SUPPRESS",
            UserAttributes=[{"Name": "email", "Value": email}, {"Name": "email_verified", "Value": "true"}],
        )["User"]
        return _sub(user["Attributes"])
    except cognito.exceptions.UsernameExistsException:
        # Already on another Trip (or added by hand): reuse their account.
        return _sub(cognito.admin_get_user(UserPoolId=pool, Username=email)["UserAttributes"])


def _sub(attributes: list[dict]) -> str:
    return next(a["Value"] for a in attributes if a["Name"] == "sub")


@cache
def _cognito():
    # Reused across warm invocations.
    return boto3.client("cognito-idp")
