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


def delete_all_except(keep: set[str]) -> int:
    """Delete every user in the pool whose email isn't in `keep`; return how many went.

    For the demo's nightly reset only: visitors add Travelers with real emails,
    and their accounts shouldn't outlive the night. Emails compare without case.
    """
    cognito = _cognito()
    pool = os.environ["USER_POOL_ID"]
    kept = {email.lower() for email in keep}
    doomed = [
        user["Username"]
        for page in cognito.get_paginator("list_users").paginate(UserPoolId=pool)
        for user in page["Users"]
        if _email(user["Attributes"]) not in kept
    ]
    deleted = 0
    for username in doomed:
        try:
            cognito.admin_delete_user(UserPoolId=pool, Username=username)
            deleted += 1
        except cognito.exceptions.UserNotFoundException:
            pass  # already gone (deleted by its owner since the listing)
    return deleted


def _email(attributes: list[dict]) -> str:
    return next((a["Value"].lower() for a in attributes if a["Name"] == "email"), "")


def _sub(attributes: list[dict]) -> str:
    return next(a["Value"] for a in attributes if a["Name"] == "sub")


@cache
def _cognito():
    # Reused across warm invocations.
    return boto3.client("cognito-idp")
