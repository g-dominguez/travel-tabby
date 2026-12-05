"""Lambda entry point for every /api/* request (API Gateway HTTP API, payload format 2.0).

Handlers stay thin: route the request, do the work, return a JSON response.
"""

import json
import os
from collections.abc import Callable
from functools import cache
from typing import Any

import boto3
from botocore.exceptions import ClientError

Event = dict[str, Any]
Response = dict[str, Any]


def handler(event: Event, context: object) -> Response:
    route = ROUTES.get((event["requestContext"]["http"]["method"], event["rawPath"]))
    if route is None:
        return _json(404, {"error": "not found"})
    return route(event)


def health(event: Event) -> Response:
    """Unauthenticated check that the API is up and can reach its table."""
    try:
        table = _dynamodb().describe_table(TableName=os.environ["TABLE_NAME"])["Table"]
    except ClientError:
        return _json(503, {"status": "error", "stage": os.environ["STAGE"], "table": "unreachable"})
    return _json(200, {"status": "ok", "stage": os.environ["STAGE"], "table": table["TableStatus"]})


ROUTES: dict[tuple[str, str], Callable[[Event], Response]] = {
    ("GET", "/api/health"): health,
}


@cache
def _dynamodb():
    # Reused across warm invocations. Tests point it at DynamoDB Local
    # with the standard AWS_ENDPOINT_URL_DYNAMODB variable.
    return boto3.client("dynamodb")


def _json(status: int, body: object) -> Response:
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json"},
        "body": json.dumps(body),
    }
