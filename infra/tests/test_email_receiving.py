import json
from pathlib import Path

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Template

from stacks.app_stage import DEMO, PROD, AppStack, Domain
from stacks.email_receiving import KEY_PREFIX, RULE_SET_NAME, EmailReceivingStack

DOMAIN = Domain(name="example.com", hosted_zone_id="Z0TEST")
API_SRC = Path(__file__).resolve().parents[2] / "api" / "src"
RECEIPT_TYPES = ("AWS::SES::ReceiptRuleSet", "AWS::SES::ReceiptRule")


@pytest.fixture(scope="module")
def template() -> Template:
    app = cdk.App()
    stack = EmailReceivingStack(
        app, "EmailReceiving", env=cdk.Environment(account="111111111111", region="us-east-1"), domain=DOMAIN,
        api_src=API_SRC,
    )
    return Template.from_stack(stack)


def one(template: Template, resource_type: str) -> dict:
    resources = template.find_resources(resource_type)
    assert len(resources) == 1, resources
    (resource,) = resources.values()
    return resource["Properties"]


def rule(template: Template) -> dict:
    return one(template, "AWS::SES::ReceiptRule")["Rule"]


def test_one_rule_set_with_one_rule_for_prods_receiving_host_only(template):
    assert one(template, "AWS::SES::ReceiptRuleSet") == {"RuleSetName": RULE_SET_NAME}
    assert rule(template)["Recipients"] == ["in.example.com"]


def test_rule_is_on_scans_for_spam_and_viruses_and_requires_tls(template):
    r = rule(template)
    assert r["Enabled"] is True
    assert r["ScanEnabled"] is True
    assert r["TlsPolicy"] == "Require"


def ref_id(value: dict) -> str:
    """The logical ID a Ref or Fn::GetAtt points at."""
    return value["Ref"] if "Ref" in value else value["Fn::GetAtt"][0]


def objects_under(value: dict) -> tuple[str, str]:
    """(bucket logical ID, key pattern) from an `<bucket ARN>/<pattern>` join."""
    bucket_arn, pattern = value["Fn::Join"][1]
    return ref_id(bucket_arn), pattern


def test_rule_saves_to_the_bucket_then_calls_the_function_without_waiting(template):
    s3_action, lambda_action = rule(template)["Actions"]
    assert ref_id(s3_action["S3Action"]["BucketName"]).startswith("Inbox")
    assert s3_action["S3Action"]["ObjectKeyPrefix"] == KEY_PREFIX
    assert ref_id(lambda_action["LambdaAction"]["FunctionArn"]).startswith("InboundEmail")
    assert lambda_action["LambdaAction"]["InvocationType"] == "Event"


def test_deploy_makes_the_rule_set_active_and_deactivates_it_on_delete(template):
    (resource,) = template.find_resources("Custom::AWS").values()
    props = {k: json.loads(v) for k, v in resource["Properties"].items() if k in ("Create", "Update", "Delete")}
    for request in ("Create", "Update"):
        assert props[request]["service"] == "SES"
        assert props[request]["action"] == "setActiveReceiptRuleSet"
        assert props[request]["parameters"] == {"RuleSetName": RULE_SET_NAME}
    # No name switches receiving off.
    assert props["Delete"]["action"] == "setActiveReceiptRuleSet"
    assert props["Delete"]["parameters"] == {}
    # Created after the rule set and its rule, so deleted before them: SES won't delete the active set.
    rule_set_id, rule_id = (
        next(iter(template.find_resources(t))) for t in ("AWS::SES::ReceiptRuleSet", "AWS::SES::ReceiptRule")
    )
    assert {rule_set_id, rule_id} <= set(resource["DependsOn"])


def test_inbox_bucket_is_private_encrypted_and_empties_itself_after_a_day(template):
    props = template.find_resources("AWS::S3::Bucket")
    (bucket,) = props.values()
    p = bucket["Properties"]
    assert p["PublicAccessBlockConfiguration"] == {
        "BlockPublicAcls": True,
        "BlockPublicPolicy": True,
        "IgnorePublicAcls": True,
        "RestrictPublicBuckets": True,
    }
    assert p["BucketEncryption"]["ServerSideEncryptionConfiguration"] == [
        {"ServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"}}
    ]
    assert p["LifecycleConfiguration"]["Rules"] == [{"ExpirationInDays": 1, "Status": "Enabled"}]


def test_only_ses_from_this_account_can_write_emails_to_the_inbox(template):
    statements = one(template, "AWS::S3::BucketPolicy")["PolicyDocument"]["Statement"]
    (put,) = [s for s in statements if s["Effect"] == "Allow"]
    assert put["Action"] == "s3:PutObject"
    assert put["Principal"] == {"Service": "ses.amazonaws.com"}
    assert put["Condition"] == {"StringEquals": {"aws:SourceAccount": {"Ref": "AWS::AccountId"}}}
    assert objects_under(put["Resource"])[1] == f"/{KEY_PREFIX}*"


def test_only_ses_from_this_account_can_call_the_function(template):
    (permission,) = [
        p["Properties"]
        for p in template.find_resources("AWS::Lambda::Permission").values()
        if p["Properties"]["Principal"] == "ses.amazonaws.com"
    ]
    assert ref_id(permission["FunctionName"]).startswith("InboundEmail")
    assert permission["SourceAccount"] == {"Ref": "AWS::AccountId"}


def inbound_email_function(template: Template) -> tuple[str, dict]:
    (found,) = [
        (logical_id, f) for logical_id, f in template.find_resources("AWS::Lambda::Function").items()
        if logical_id.startswith("InboundEmail")
    ]
    return found


def function_statements(template: Template) -> list[dict]:
    _, function = inbound_email_function(template)
    role = ref_id(function["Properties"]["Role"])
    return [
        s
        for policy in template.find_resources("AWS::IAM::Policy").values()
        if policy["Properties"]["Roles"] == [{"Ref": role}]
        for s in policy["Properties"]["PolicyDocument"]["Statement"]
    ]


def statement_for(template: Template, action_prefix: str) -> dict:
    (statement,) = [
        s for s in function_statements(template)
        if all(a.startswith(action_prefix) for a in (s["Action"] if isinstance(s["Action"], list) else [s["Action"]]))
    ]
    return statement


def test_function_runs_the_apis_inbound_email_code(template):
    _, function = inbound_email_function(template)
    assert function["Properties"]["Handler"] == "travel_tabby_api.inbound_email.handler"
    assert function["Properties"]["Timeout"] == 60


def test_function_can_only_read_and_delete_emails_in_the_inbox(template):
    statement = statement_for(template, "s3:")
    assert sorted(statement["Action"]) == ["s3:DeleteObject", "s3:GetObject"]
    bucket, pattern = objects_under(statement["Resource"])
    assert bucket.startswith("Inbox") and pattern == f"/{KEY_PREFIX}*"


def joined(value) -> str:
    """An ARN built with Fn::Join, with its pseudo parameters written as ${...}."""
    parts = value["Fn::Join"][1]
    return "".join(p if isinstance(p, str) else "${" + p["Ref"] + "}" for p in parts)


def test_function_reads_only_prods_table_name_parameter(template):
    statement = statement_for(template, "ssm:")
    assert statement["Action"] == "ssm:GetParameter"
    assert joined(statement["Resource"]).endswith(":parameter/travel-tabby/prod/table-name")


def test_function_reaches_only_prods_table_and_only_the_item_calls_it_makes(template):
    statement = statement_for(template, "dynamodb:")
    assert sorted(statement["Action"]) == ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:UpdateItem"]
    assert joined(statement["Resource"]).endswith(":table/Prod-TravelTabby-Table*")


def test_function_may_call_the_model_only_through_its_inference_profile(template):
    resources = [s["Resource"] for s in function_statements(template) if s["Action"] == "bedrock:InvokeModel"]
    assert len(resources) == 2
    assert "inference-profile/us.anthropic.claude-haiku-4-5" in json.dumps(resources)
    (direct,) = [s for s in function_statements(template) if s["Action"] == "bedrock:InvokeModel" and "Condition" in s]
    assert "bedrock:InferenceProfileArn" in direct["Condition"]["StringEquals"]


def test_function_knows_where_the_emails_are(template):
    _, function = inbound_email_function(template)
    variables = function["Properties"]["Environment"]["Variables"]
    assert ref_id(variables["BUCKET"]).startswith("Inbox")
    assert variables["KEY_PREFIX"] == KEY_PREFIX
    assert variables["TABLE_NAME_PARAMETER"] == "/travel-tabby/prod/table-name"


def test_mx_record_points_the_receiving_host_at_ses_in_us_east_1(template):
    template.has_resource_properties(
        "AWS::Route53::RecordSet",
        {
            "Name": "in.example.com.",
            "Type": "MX",
            "HostedZoneId": "Z0TEST",
            "ResourceRecords": ["10 inbound-smtp.us-east-1.amazonaws.com"],
        },
    )
    assert len(template.find_resources("AWS::Route53::RecordSet")) == 1


def test_every_function_logs_to_a_group_kept_a_month(template):
    for function in template.find_resources("AWS::Lambda::Function").values():
        assert "LoggingConfig" in function["Properties"], function
    for group in template.find_resources("AWS::Logs::LogGroup").values():
        assert group["Properties"]["RetentionInDays"] == 30


@pytest.mark.parametrize("config", [PROD, DEMO], ids=["prod", "demo"])
def test_neither_stage_has_its_own_receipt_rules(config, tmp_path):
    (tmp_path / "index.html").write_text("<!doctype html><title>test</title>")
    app = cdk.App()
    stack = AppStack(
        app,
        "TravelTabby",
        env=cdk.Environment(account="111111111111", region="us-east-1"),
        config=config,
        domain=DOMAIN,
        web_dist=tmp_path,
        api_src=API_SRC,
    )
    template = Template.from_stack(stack)
    for resource_type in RECEIPT_TYPES:
        assert template.find_resources(resource_type) == {}
