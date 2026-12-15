"""Stub for forwarded booking emails (#74): logs who sent it and SES's verdicts, then deletes it.

SES saves each email to S3, then calls this function with the email's headers and
verdicts (not its body). Proving the sender check works with a real forward is all
it does for now; turning emails into Expense Drafts comes later (ADR 0007).

It logs the sender's address and the verdicts, never the subject or the body,
so the logs hold no booking details.
"""

import json
import os
from email.utils import parseaddr
from functools import cache

import boto3

VERDICTS = ("spfVerdict", "dkimVerdict", "dmarcVerdict", "spamVerdict", "virusVerdict")


def handler(event, context):
    for record in event["Records"]:
        ses = record["ses"]
        mail, receipt = ses["mail"], ses["receipt"]
        print(json.dumps(summary(mail, receipt)))
        _s3().delete_object(Bucket=os.environ["BUCKET"], Key=os.environ["KEY_PREFIX"] + mail["messageId"])


def summary(mail: dict, receipt: dict) -> dict:
    """What gets logged: only the fields the sender check will need."""
    senders = mail.get("commonHeaders", {}).get("from", [])
    return {
        "messageId": mail["messageId"],
        "recipients": receipt["recipients"],
        "from": [parseaddr(sender)[1] for sender in senders],
        **{verdict: receipt.get(verdict, {}).get("status") for verdict in VERDICTS},
    }


@cache
def _s3():
    return boto3.client("s3")
