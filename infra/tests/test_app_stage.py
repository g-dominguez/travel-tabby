from pathlib import Path

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

from stacks.app_stage import DEMO, PROD, AppStack, StageConfig

API_SRC = Path(__file__).resolve().parents[2] / "api" / "src"
CACHING_DISABLED_POLICY_ID = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"


@pytest.fixture(scope="module")
def web_dist(tmp_path_factory) -> Path:
    dist = tmp_path_factory.mktemp("dist")
    (dist / "index.html").write_text("<!doctype html><title>test</title>")
    return dist


def synth(config: StageConfig, web_dist: Path) -> Template:
    app = cdk.App()
    stack = AppStack(
        app,
        "TravelTabby",
        env=cdk.Environment(account="111111111111", region="us-east-1"),
        config=config,
        web_dist=web_dist,
        api_src=API_SRC,
    )
    return Template.from_stack(stack)


@pytest.fixture(scope="module")
def prod(web_dist) -> Template:
    return synth(PROD, web_dist)


@pytest.fixture(scope="module")
def demo(web_dist) -> Template:
    return synth(DEMO, web_dist)


def test_prod_and_demo_have_the_same_resources(prod: Template, demo: Template):
    def shape(template: Template) -> set[tuple[str, str]]:
        return {(logical_id, r["Type"]) for logical_id, r in template.to_json()["Resources"].items()}

    assert shape(prod) == shape(demo)


def test_table_uses_pk_and_sk_keys(prod: Template):
    prod.has_resource_properties(
        "AWS::DynamoDB::GlobalTable",
        {
            "KeySchema": [
                {"AttributeName": "pk", "KeyType": "HASH"},
                {"AttributeName": "sk", "KeyType": "RANGE"},
            ],
            "BillingMode": "PAY_PER_REQUEST",
        },
    )


def test_prod_table_is_protected_and_backed_up(prod: Template):
    prod.has_resource(
        "AWS::DynamoDB::GlobalTable",
        {
            "DeletionPolicy": "Retain",
            "Properties": Match.object_like(
                {
                    "Replicas": [
                        Match.object_like(
                            {
                                "DeletionProtectionEnabled": True,
                                "PointInTimeRecoverySpecification": {"PointInTimeRecoveryEnabled": True},
                            }
                        )
                    ]
                }
            ),
        },
    )


def test_demo_table_can_be_torn_down(demo: Template):
    demo.has_resource("AWS::DynamoDB::GlobalTable", {"DeletionPolicy": "Delete"})


def test_api_function_runs_the_python_handler_with_table_and_stage(prod: Template):
    prod.has_resource_properties(
        "AWS::Lambda::Function",
        {
            "Runtime": "python3.13",
            "Handler": "travel_tabby_api.handler.handler",
            "Architectures": ["arm64"],
            "Environment": {"Variables": {"TABLE_NAME": Match.any_value(), "STAGE": "prod"}},
        },
    )


def test_every_function_logs_to_a_group_with_limited_retention(prod: Template):
    resources = prod.to_json()["Resources"]
    functions = {i: r for i, r in resources.items() if r["Type"] == "AWS::Lambda::Function"}
    log_groups = {i: r for i, r in resources.items() if r["Type"] == "AWS::Logs::LogGroup"}

    assert functions, "expected Lambda functions"
    for logical_id, function in functions.items():
        log_group_ref = function["Properties"].get("LoggingConfig", {}).get("LogGroup", {}).get("Ref")
        assert log_group_ref in log_groups, f"{logical_id} has no managed log group"
        assert log_groups[log_group_ref]["Properties"].get("RetentionInDays"), f"{log_group_ref} keeps logs forever"


def test_api_is_served_under_api_path_without_caching(prod: Template):
    prod.has_resource_properties(
        "AWS::CloudFront::Distribution",
        {
            "DistributionConfig": Match.object_like(
                {
                    "CacheBehaviors": [
                        Match.object_like(
                            {
                                "PathPattern": "/api/*",
                                "CachePolicyId": CACHING_DISABLED_POLICY_ID,
                                "ViewerProtocolPolicy": "https-only",
                            }
                        )
                    ],
                    "DefaultRootObject": "index.html",
                }
            )
        },
    )


def test_site_bucket_is_private(prod: Template):
    prod.has_resource_properties(
        "AWS::S3::Bucket",
        {
            "PublicAccessBlockConfiguration": {
                "BlockPublicAcls": True,
                "BlockPublicPolicy": True,
                "IgnorePublicAcls": True,
                "RestrictPublicBuckets": True,
            }
        },
    )
