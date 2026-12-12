"""The Cognito adapter: an email in, that person's one sign-in account out.

Cognito is replaced with botocore's Stubber, which checks each request is
exactly the one expected (and valid for the real API) and plays back a
response. What Cognito really does with these requests was checked by hand
on prod (README, "People"); the deploy check confirms it again.
"""

from collections.abc import Iterator

import boto3
import pytest
from botocore.stub import Stubber
from travel_tabby_api import accounts

POOL = "us-east-1_pool"


@pytest.fixture
def cognito(monkeypatch) -> Iterator[Stubber]:
    client = boto3.client("cognito-idp", region_name="us-east-1", aws_access_key_id="x", aws_secret_access_key="x")
    monkeypatch.setenv("USER_POOL_ID", POOL)
    monkeypatch.setattr(accounts, "_cognito", lambda: client)
    with Stubber(client) as stubber:
        yield stubber
        stubber.assert_no_pending_responses()


def test_a_new_email_gets_an_account_without_any_email_sent(cognito: Stubber):
    cognito.add_response(
        "admin_create_user",
        {"User": {"Username": "theo@example.com", "Attributes": [{"Name": "sub", "Value": "sub-theo"}]}},
        expected_params={
            "UserPoolId": POOL,
            "Username": "theo@example.com",
            # SUPPRESS: Cognito sends no invite. The Conductor shares the app link themselves.
            "MessageAction": "SUPPRESS",
            # Verified up front, so the first sign-in code goes straight to this address.
            "UserAttributes": [{"Name": "email", "Value": "theo@example.com"}, {"Name": "email_verified", "Value": "true"}],
        },
    )

    assert accounts.account_for("theo@example.com") == "sub-theo"


def test_an_email_that_already_has_an_account_reuses_it(cognito: Stubber):
    cognito.add_client_error("admin_create_user", service_error_code="UsernameExistsException")
    cognito.add_response(
        "admin_get_user",
        {"Username": "theo@example.com", "UserAttributes": [{"Name": "email", "Value": "theo@example.com"}, {"Name": "sub", "Value": "sub-theo"}]},
        expected_params={"UserPoolId": POOL, "Username": "theo@example.com"},
    )

    assert accounts.account_for("theo@example.com") == "sub-theo"


def test_any_other_cognito_failure_is_raised(cognito: Stubber):
    cognito.add_client_error("admin_create_user", service_error_code="TooManyRequestsException")

    with pytest.raises(Exception, match="TooManyRequestsException"):
        accounts.account_for("theo@example.com")


def user(username: str, email: str) -> dict:
    """A user as ListUsers returns it. With email sign-in, the username is an ID, not the email."""
    return {"Username": username, "Attributes": [{"Name": "sub", "Value": username}, {"Name": "email", "Value": email}]}


def test_delete_all_except_removes_every_other_account_on_every_page(cognito: Stubber):
    cognito.add_response(
        "list_users",
        {"Users": [user("id-1", "conductor@demo.example.com"), user("id-2", "stranger@example.org")], "PaginationToken": "next"},
        expected_params={"UserPoolId": POOL},
    )
    cognito.add_response(
        "list_users",
        {"Users": [user("id-3", "Traveler@Demo.example.com"), user("id-4", "someone@example.net")]},
        expected_params={"UserPoolId": POOL, "PaginationToken": "next"},
    )
    for username in ("id-2", "id-4"):
        cognito.add_response("admin_delete_user", {}, expected_params={"UserPoolId": POOL, "Username": username})

    deleted = accounts.delete_all_except({"conductor@demo.example.com", "traveler@demo.example.com"})

    assert deleted == 2


def test_delete_all_except_deletes_nothing_when_only_the_kept_accounts_are_there(cognito: Stubber):
    cognito.add_response(
        "list_users", {"Users": [user("id-1", "conductor@demo.example.com")]}, expected_params={"UserPoolId": POOL}
    )

    assert accounts.delete_all_except({"conductor@demo.example.com"}) == 0


def test_delete_all_except_tolerates_an_account_already_gone(cognito: Stubber):
    cognito.add_response("list_users", {"Users": [user("id-2", "stranger@example.org")]}, expected_params={"UserPoolId": POOL})
    cognito.add_client_error("admin_delete_user", service_error_code="UserNotFoundException")

    assert accounts.delete_all_except(set()) == 0
