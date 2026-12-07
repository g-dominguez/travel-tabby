from pathlib import Path

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

from stacks.app_stage import DEMO, PROD, AppStack, Domain, StageConfig

API_SRC = Path(__file__).resolve().parents[2] / "api" / "src"
DOMAIN = Domain(name="example.com", hosted_zone_id="Z0TEST")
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
        domain=DOMAIN,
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


def test_prod_user_pool_is_invite_only_with_email_codes(prod: Template):
    prod.has_resource_properties(
        "AWS::Cognito::UserPool",
        {
            "UserPoolTier": "ESSENTIALS",  # email one-time codes need it (ADR 0004)
            "AdminCreateUserConfig": {"AllowAdminCreateUserOnly": True},  # no self-signup
            "Policies": Match.object_like({"SignInPolicy": {"AllowedFirstAuthFactors": ["PASSWORD", "EMAIL_OTP"]}}),
            "UsernameAttributes": ["email"],
            "EmailConfiguration": Match.object_like(
                {"EmailSendingAccount": "DEVELOPER", "From": "Travel Tabby <no-reply@example.com>"}
            ),
        },
    )


def test_a_changed_email_stays_unverified_until_proven(prod: Template):
    prod.has_resource_properties(
        "AWS::Cognito::UserPool",
        {"UserAttributeUpdateSettings": {"AttributesRequireVerificationBeforeUpdate": ["email"]}},
    )


def test_prod_user_pool_is_protected(prod: Template):
    prod.has_resource(
        "AWS::Cognito::UserPool",
        {"DeletionPolicy": "Retain", "Properties": Match.object_like({"DeletionProtection": "ACTIVE"})},
    )


def test_demo_user_pool_can_be_torn_down(demo: Template):
    demo.has_resource(
        "AWS::Cognito::UserPool",
        {"DeletionPolicy": "Delete", "Properties": Match.object_like({"DeletionProtection": "INACTIVE"})},
    )


def test_web_client_signs_in_with_codes_and_stays_signed_in_a_year(prod: Template):
    prod.has_resource_properties(
        "AWS::Cognito::UserPoolClient",
        {
            "GenerateSecret": False,
            "ExplicitAuthFlows": ["ALLOW_USER_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
            "RefreshTokenValidity": 365 * 24 * 60,
            "TokenValidityUnits": Match.object_like({"RefreshToken": "minutes"}),
            "PreventUserExistenceErrors": "ENABLED",
            "EnableTokenRevocation": True,
        },
    )


def test_people_cannot_change_their_own_email(prod: Template):
    clients = prod.find_resources("AWS::Cognito::UserPoolClient")
    (client,) = clients.values()
    assert "email" not in client["Properties"]["WriteAttributes"]


def test_api_routes_need_a_token_except_health(prod: Template):
    prod.has_resource_properties(
        "AWS::ApiGatewayV2::Authorizer",
        {
            "AuthorizerType": "JWT",
            "IdentitySource": ["$request.header.Authorization"],
            "JwtConfiguration": {
                "Audience": [{"Ref": Match.string_like_regexp("WebClient")}],
                "Issuer": Match.any_value(),
            },
        },
    )
    prod.has_resource_properties(
        "AWS::ApiGatewayV2::Route", {"RouteKey": "ANY /api/{proxy+}", "AuthorizationType": "JWT"}
    )
    prod.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "GET /api/health", "AuthorizationType": "NONE"})


def test_conductor_allow_list_comes_from_ssm_not_the_repo(prod: Template, demo: Template):
    for template, stage in ((prod, "prod"), (demo, "demo")):
        template.has_resource_properties(
            "AWS::Lambda::Function",
            {
                "Environment": {
                    "Variables": Match.object_like(
                        {"CONDUCTOR_EMAILS": f"{{{{resolve:ssm:/travel-tabby/{stage}/conductor-emails}}}}"}
                    )
                }
            },
        )


def test_each_stage_sends_codes_from_its_own_verified_host(prod: Template, demo: Template):
    prod.has_resource_properties("AWS::SES::EmailIdentity", {"EmailIdentity": "example.com"})
    demo.has_resource_properties("AWS::SES::EmailIdentity", {"EmailIdentity": "demo.example.com"})
    demo.has_resource_properties(
        "AWS::Cognito::UserPool",
        {"EmailConfiguration": Match.object_like({"From": "Travel Tabby <no-reply@demo.example.com>"})},
    )


def test_sender_is_verified_with_dkim_records_in_the_hosted_zone(prod: Template):
    prod.resource_properties_count_is("AWS::Route53::RecordSet", {"Type": "CNAME", "HostedZoneId": "Z0TEST"}, 3)


def test_user_pool_waits_until_ses_has_verified_the_sender(prod: Template):
    resources = prod.to_json()["Resources"]
    (pool_id,) = [i for i, r in resources.items() if r["Type"] == "AWS::Cognito::UserPool"]
    (waiter_id,) = [i for i, r in resources.items() if r["Type"] == "AWS::CloudFormation::CustomResource"]
    assert waiter_id in resources[pool_id].get("DependsOn", [])
    assert resources[waiter_id]["Properties"]["Identity"] == "example.com"
    dkim = {i for i, r in resources.items() if r["Type"] == "AWS::Route53::RecordSet"}
    assert dkim <= set(resources[waiter_id].get("DependsOn", []))


def test_table_has_an_email_index_for_finding_a_persons_trips(prod: Template):
    prod.has_resource_properties(
        "AWS::DynamoDB::GlobalTable",
        {
            "GlobalSecondaryIndexes": [
                {
                    "IndexName": "ByEmail",
                    "KeySchema": [
                        {"AttributeName": "gsi1pk", "KeyType": "HASH"},
                        {"AttributeName": "gsi1sk", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "KEYS_ONLY"},
                }
            ]
        },
    )


def test_api_function_can_use_only_the_item_operations_it_needs(prod: Template):
    statements = [
        statement
        for policy in prod.find_resources("AWS::IAM::Policy").values()
        for statement in policy["Properties"]["PolicyDocument"]["Statement"]
        if any(str(action).startswith("dynamodb:") for action in _list(statement["Action"]))
    ]

    assert len(statements) == 1
    assert sorted(_list(statements[0]["Action"])) == [
        "dynamodb:BatchGetItem",
        "dynamodb:DeleteItem",
        "dynamodb:DescribeTable",
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:Query",
        "dynamodb:UpdateItem",
    ]
    # The table and its index (Query on ByEmail needs the index's ARN).
    assert any("/index/*" in str(resource) for resource in _list(statements[0]["Resource"]))


def test_api_function_can_only_create_and_look_up_users_in_its_own_pool(prod: Template):
    resources = prod.to_json()["Resources"]
    (pool_id,) = [i for i, r in resources.items() if r["Type"] == "AWS::Cognito::UserPool"]
    statements = [
        statement
        for policy in prod.find_resources("AWS::IAM::Policy").values()
        for statement in policy["Properties"]["PolicyDocument"]["Statement"]
        if any(str(action).startswith("cognito-idp:") for action in _list(statement["Action"]))
    ]

    assert len(statements) == 1
    assert sorted(_list(statements[0]["Action"])) == ["cognito-idp:AdminCreateUser", "cognito-idp:AdminGetUser"]
    assert statements[0]["Resource"] == {"Fn::GetAtt": [pool_id, "Arn"]}


def test_api_function_knows_its_user_pool(prod: Template):
    (pool_id,) = prod.find_resources("AWS::Cognito::UserPool")
    prod.has_resource_properties(
        "AWS::Lambda::Function",
        {"Handler": "travel_tabby_api.handler.handler", "Environment": {"Variables": {"USER_POOL_ID": {"Ref": pool_id}}}},
    )


def _list(value) -> list:
    return value if isinstance(value, list) else [value]
