"""Makes a deploy wait until SES has verified a sending identity.

Cognito refuses to create a user pool whose email sender isn't verified yet,
and SES verifies a new domain only after it sees the DKIM records, which takes
a few minutes. CloudFormation calls on_event once, then CDK's provider
framework calls is_complete every 30 seconds until it returns True.
"""

from functools import cache

import boto3


def on_event(event, context):
    return {"PhysicalResourceId": event["ResourceProperties"]["Identity"]}


def is_complete(event, context):
    if event["RequestType"] == "Delete":
        return {"IsComplete": True}
    identity = _ses().get_email_identity(EmailIdentity=event["ResourceProperties"]["Identity"])
    return {"IsComplete": identity["VerifiedForSendingStatus"]}


@cache
def _ses():
    return boto3.client("sesv2")
