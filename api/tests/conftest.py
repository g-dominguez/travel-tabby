"""API test harness.

Each test calls the real Lambda handler in-process, against DynamoDB Local.
A request can carry already-verified identity claims: in production, API
Gateway's JWT authorizer checks the token and hands the handler exactly these
claims, so tests skip the token and pass the claims directly.

Tests check only what goes in and what comes out: status and JSON body.
"""

import json
import os
import urllib.error
import urllib.request
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import Any

import boto3
import pytest

DYNAMODB_ENDPOINT = os.environ.get("DYNAMODB_ENDPOINT", "http://localhost:8000")


@dataclass(frozen=True)
class ApiResponse:
    status: int
    body: Any


Api = Callable[..., ApiResponse]


@pytest.fixture(scope="session")
def dynamodb_local() -> None:
    """Needed only by tests that touch the table, so pure unit tests run without Docker."""
    try:
        urllib.request.urlopen(DYNAMODB_ENDPOINT, timeout=2)
    except urllib.error.HTTPError:
        pass  # DynamoDB Local answers a bare GET with 400: it's up.
    except OSError:
        pytest.exit(
            f"DynamoDB Local isn't reachable at {DYNAMODB_ENDPOINT}. Run tests with `make test`, which starts it.",
            returncode=1,
        )
    os.environ.update(
        AWS_ENDPOINT_URL_DYNAMODB=DYNAMODB_ENDPOINT,
        AWS_ACCESS_KEY_ID="local",
        AWS_SECRET_ACCESS_KEY="local",
        AWS_DEFAULT_REGION="us-east-1",
        STAGE="test",
    )


@pytest.fixture
def table(dynamodb_local: None) -> Iterator[str]:
    """A fresh, empty table per test, with the same keys as the deployed one."""
    name = f"test-{uuid.uuid4().hex}"
    client = boto3.client("dynamodb")
    client.create_table(
        TableName=name,
        BillingMode="PAY_PER_REQUEST",
        AttributeDefinitions=[
            {"AttributeName": "pk", "AttributeType": "S"},
            {"AttributeName": "sk", "AttributeType": "S"},
            {"AttributeName": "gsi1pk", "AttributeType": "S"},
            {"AttributeName": "gsi1sk", "AttributeType": "S"},
        ],
        KeySchema=[
            {"AttributeName": "pk", "KeyType": "HASH"},
            {"AttributeName": "sk", "KeyType": "RANGE"},
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "ByEmail",
                "KeySchema": [
                    {"AttributeName": "gsi1pk", "KeyType": "HASH"},
                    {"AttributeName": "gsi1sk", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "KEYS_ONLY"},
            }
        ],
    )
    os.environ["TABLE_NAME"] = name
    yield name
    client.delete_table(TableName=name)


@pytest.fixture
def api(table: str) -> Api:
    """Call the API: api("GET", "/api/health", claims={"sub": "..."}, headers={"x-preview-as": "..."})."""
    from travel_tabby_api.handler import handler

    def call(
        method: str,
        path: str,
        *,
        claims: dict[str, str] | None = None,
        body: Any = None,
        headers: dict[str, str] | None = None,
    ) -> ApiResponse:
        request_context: dict[str, Any] = {"http": {"method": method, "path": path}}
        if claims is not None:
            request_context["authorizer"] = {"jwt": {"claims": claims, "scopes": None}}
        event = {
            "version": "2.0",
            "routeKey": "ANY /api/{proxy+}",
            "rawPath": path,
            # API Gateway lowercases every header name before the handler sees it.
            "headers": {"content-type": "application/json"} | {k.lower(): v for k, v in (headers or {}).items()},
            "requestContext": request_context,
            "body": None if body is None else json.dumps(body),
            "isBase64Encoded": False,
        }
        response = handler(event, None)
        return ApiResponse(response["statusCode"], json.loads(response["body"]))

    return call


class FakeAccounts:
    """Stands in for Cognito: one sign-in account per email, each with its own ID (Cognito's "sub").

    The real adapter's calls to Cognito are tested in test_accounts.py.
    """

    def __init__(self) -> None:
        self.ids: dict[str, str] = {}

    def account_for(self, email: str) -> str:
        return self.ids.setdefault(email.lower(), f"sub-{len(self.ids) + 1}")

    def delete_all_except(self, keep: set[str]) -> int:
        kept = {email.lower() for email in keep}
        doomed = [email for email in self.ids if email not in kept]
        for email in doomed:
            del self.ids[email]
        return len(doomed)


@pytest.fixture
def accounts(monkeypatch) -> FakeAccounts:
    fake = FakeAccounts()
    monkeypatch.setattr("travel_tabby_api.accounts.account_for", fake.account_for)
    monkeypatch.setattr("travel_tabby_api.accounts.delete_all_except", fake.delete_all_except)
    return fake
