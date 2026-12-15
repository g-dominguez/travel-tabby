"""Receives email at in.<domain>, for forwarded booking confirmations (ADR 0007, #74, #76)."""

from pathlib import Path

from aws_cdk import Duration, RemovalPolicy, Stack
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_route53 as route53
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_ses as ses
from aws_cdk import aws_ses_actions as ses_actions
from aws_cdk import custom_resources as cr
from constructs import Construct

from stacks.app_stage import LOG_RETENTION, PROD, Domain, allow_claude

RECEIVING_SUBDOMAIN = "in"
RULE_SET_NAME = "travel-tabby-inbound"
KEY_PREFIX = "inbound/"
"""SES saves each email at this prefix plus its message ID."""
INBOUND_TIMEOUT = Duration.seconds(60)


def receiving_host(domain: Domain) -> str:
    """Where forwarding addresses live. Prod's domain only: the demo receives no email (ADR 0007)."""
    return f"{RECEIVING_SUBDOMAIN}.{PROD.host(domain)}"


class EmailReceivingStack(Stack):
    """SES receiving for in.<domain>: save each email to S3, then hand it to a function
that makes an Expense Draft from it on prod's table.

    One per account, not per stage, like ClaudeBudget: an account can have only one
    active receipt rule set per region. Uses SES's classic receipt rules, not Mail
    Manager, whose endpoint for an MX record costs $50 a month (ADR 0007).
    """

    def __init__(self, scope: Construct, construct_id: str, *, domain: Domain, api_src: Path, **kwargs) -> None:
        super().__init__(scope, construct_id, **kwargs)
        host = receiving_host(domain)

        # Raw emails hold booking details, so they're private, encrypted, and gone within a day.
        # The function deletes each one as soon as it's handled; the lifecycle rule catches the rest.
        bucket = s3.Bucket(
            self,
            "Inbox",
            block_public_access=s3.BlockPublicAccess.BLOCK_ALL,
            encryption=s3.BucketEncryption.S3_MANAGED,
            enforce_ssl=True,
            lifecycle_rules=[s3.LifecycleRule(expiration=Duration.days(1))],
            # Removable with the stack: by then the lifecycle rule has emptied it.
            removal_policy=RemovalPolicy.DESTROY,
        )

        # The API's own code (api/.../inbound_email.py), so a forward is read by the same extract() as a paste.
        function = lambda_.Function(
            self,
            "InboundEmail",
            runtime=lambda_.Runtime.PYTHON_3_13,
            architecture=lambda_.Architecture.ARM_64,
            handler="travel_tabby_api.inbound_email.handler",
            code=lambda_.Code.from_asset(str(api_src), exclude=["**/__pycache__"]),
            memory_size=256,
            # One model call (at most about 24 s, api/.../claude.py) per Trip the email is sent to.
            timeout=INBOUND_TIMEOUT,
            environment={
                "BUCKET": bucket.bucket_name,
                "KEY_PREFIX": KEY_PREFIX,
                # This stack is one per account, so CDK can't hand it prod's table: it reads the name when it runs.
                "TABLE_NAME_PARAMETER": PROD.table_name_parameter,
            },
            log_group=_log_group(self, "InboundEmailLogs"),
        )
        # Read each email, then delete it. Nothing else in the bucket.
        function.add_to_role_policy(
            iam.PolicyStatement(
                actions=["s3:GetObject", "s3:DeleteObject"], resources=[bucket.arn_for_objects(f"{KEY_PREFIX}*")]
            )
        )
        function.add_to_role_policy(
            iam.PolicyStatement(
                actions=["ssm:GetParameter"],
                resources=[self.format_arn(service="ssm", resource="parameter", resource_name=PROD.table_name_parameter.lstrip("/"))],
            )
        )
        # Prod's table only, by its name's pattern (its exact name isn't known here), and only what the function does:
        # look up the address, the Trip and an existing draft; count toward the daily limit; save the draft.
        function.add_to_role_policy(
            iam.PolicyStatement(
                actions=["dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:PutItem"],
                resources=[self.format_arn(service="dynamodb", resource="table", resource_name=PROD.table_name_pattern())],
            )
        )
        allow_claude(self, function)

        rule_set = ses.ReceiptRuleSet(
            self,
            "RuleSet",
            receipt_rule_set_name=RULE_SET_NAME,
            rules=[
                ses.ReceiptRuleOptions(
                    receipt_rule_name="forwarded-bookings",
                    # SES matches the envelope recipients. A domain here means every address at it.
                    recipients=[host],
                    # Without scanning there's no spam or virus verdict to check.
                    scan_enabled=True,
                    tls_policy=ses.TlsPolicy.REQUIRE,
                    actions=[
                        # In order: save the email, then call the function (asynchronously; SES retries).
                        ses_actions.S3(bucket=bucket, object_key_prefix=KEY_PREFIX),
                        ses_actions.Lambda(function=function, invocation_type=ses_actions.LambdaInvocationType.EVENT),
                    ],
                )
            ],
        )

        # CloudFormation can create a rule set but not switch it on, and CDK has no helper for it.
        # This calls SES on deploy to make it the active one, and switches receiving off if it's deleted.
        activate = cr.AwsSdkCall(
            service="SES",
            action="setActiveReceiptRuleSet",
            parameters={"RuleSetName": RULE_SET_NAME},
            physical_resource_id=cr.PhysicalResourceId.of(RULE_SET_NAME),
        )
        active = cr.AwsCustomResource(
            self,
            "ActiveRuleSet",
            on_create=activate,
            on_update=activate,
            # No name means no active rule set. Deleted before the rule set, which SES requires.
            on_delete=cr.AwsSdkCall(service="SES", action="setActiveReceiptRuleSet", parameters={}),
            # SetActiveReceiptRuleSet acts on the account, not on one rule set's ARN.
            policy=cr.AwsCustomResourcePolicy.from_statements(
                [iam.PolicyStatement(actions=["ses:SetActiveReceiptRuleSet"], resources=["*"])]
            ),
            install_latest_aws_sdk=False,
            log_group=_log_group(self, "ActiveRuleSetLogs"),
        )
        active.node.add_dependency(rule_set)

        # Sending isn't affected: the domain itself still has no MX record.
        zone = route53.PublicHostedZone.from_public_hosted_zone_attributes(
            self, "Zone", hosted_zone_id=domain.hosted_zone_id, zone_name=domain.name
        )
        route53.MxRecord(
            self,
            "Mx",
            zone=zone,
            record_name=host,
            values=[route53.MxRecordValue(host_name=f"inbound-smtp.{self.region}.amazonaws.com", priority=10)],
        )


def _log_group(scope: Construct, construct_id: str) -> logs.LogGroup:
    return logs.LogGroup(scope, construct_id, retention=LOG_RETENTION, removal_policy=RemovalPolicy.DESTROY)
