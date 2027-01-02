import json
from pathlib import Path

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

from stacks.app_stage import API_TIMEOUT, CLAUDE_PROFILE_ID, DEMO, PROD, AppStack, DemoUsers, Domain, StageConfig, site_config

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


SCOUT_PARAMETERS = ("UserPoolIdParameter", "WebClientIdParameter")
"""Prod's only resources the demo doesn't have: the sign-in IDs it publishes for Travel Scout."""


def test_demo_has_prods_resources_plus_only_its_demo_sign_in_and_reset(prod: Template, demo: Template):
    def shape(template: Template) -> set[tuple[str, str]]:
        return {(logical_id, r["Type"]) for logical_id, r in template.to_json()["Resources"].items()}

    def is_demo_only(logical_id: str) -> bool:
        if logical_id.startswith(("DemoSignIn", "DemoReset")):
            return True
        # The permissions that let Cognito run the demo sign-in steps.
        resource = resources[logical_id]
        return resource["Type"] == "AWS::Lambda::Permission" and str(
            resource["Properties"]["FunctionName"]
        ).startswith("{'Fn::GetAtt': ['DemoSignIn")

    resources = demo.to_json()["Resources"]
    extra = shape(demo) - shape(prod)
    prod_only = shape(prod) - shape(demo)
    assert len(prod_only) == len(SCOUT_PARAMETERS), prod_only
    assert all(id.startswith(SCOUT_PARAMETERS) and kind == "AWS::SSM::Parameter" for id, kind in prod_only), prod_only
    assert extra, "expected the demo sign-in resources"
    assert all(is_demo_only(logical_id) for logical_id, _ in extra), extra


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


def parameters(template: Template) -> dict[str, dict]:
    """The stage's SSM parameters, by name."""
    return {
        p["Properties"]["Name"]: p["Properties"] for p in template.find_resources("AWS::SSM::Parameter").values()
    }


def test_each_stage_publishes_its_table_name_for_the_email_function(prod: Template, demo: Template):
    for template, stage in ((prod, "prod"), (demo, "demo")):
        parameter = parameters(template)[f"/travel-tabby/{stage}/table-name"]
        assert parameter["Value"]["Ref"].startswith("Table")


def test_prod_publishes_its_user_pool_and_web_client_ids_for_travel_scout(prod: Template):
    published = parameters(prod)
    pool_id = published["/travel-tabby/prod/user-pool-id"]["Value"]["Ref"]
    client_id = published["/travel-tabby/prod/web-client-id"]["Value"]["Ref"]
    (pool,) = prod.find_resources("AWS::Cognito::UserPool")
    # The pool's one client is the web app's, the one config.json names, so that's the one Scout trusts.
    (web_client,) = prod.find_resources("AWS::Cognito::UserPoolClient")
    assert (pool_id, client_id) == (pool, web_client)


def test_demo_publishes_no_sign_in_ids_so_scout_never_trusts_the_demo_pool(demo: Template):
    assert set(parameters(demo)) == {"/travel-tabby/demo/table-name"}


def test_the_email_functions_name_pattern_matches_prods_table_and_not_demos():
    from fnmatch import fnmatch

    from stacks.app_stage import DEMO, PROD

    # The live prod table's name, as CloudFormation made it (checked 2026-12-14).
    assert fnmatch("Prod-TravelTabby-TableCD117FA1-84ZO0T8YY6KQ", PROD.table_name_pattern())
    assert not fnmatch("Demo-TravelTabby-TableCD117FA1-ABCDEFGHIJKL", PROD.table_name_pattern())
    assert DEMO.table_name_pattern() != PROD.table_name_pattern()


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


@pytest.mark.parametrize("stage", ["prod", "demo"])
def test_every_function_logs_to_a_group_with_limited_retention(stage: str, request):
    resources = request.getfixturevalue(stage).to_json()["Resources"]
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


@pytest.mark.parametrize(("stage", "host"), [("prod", "example.com"), ("demo", "demo.example.com")])
def test_each_stage_is_served_over_https_at_its_own_host(stage: str, host: str, request):
    template: Template = request.getfixturevalue(stage)
    template.has_resource_properties(
        "AWS::CertificateManager::Certificate",
        {
            "DomainName": host,
            "ValidationMethod": "DNS",
            "DomainValidationOptions": [{"DomainName": host, "HostedZoneId": "Z0TEST"}],
        },
    )
    template.has_resource_properties(
        "AWS::CloudFront::Distribution",
        {
            "DistributionConfig": Match.object_like(
                {
                    "Aliases": [host],
                    "ViewerCertificate": {
                        "AcmCertificateArn": {"Ref": Match.string_like_regexp("^Certificate")},
                        "MinimumProtocolVersion": "TLSv1.2_2025",
                        "SslSupportMethod": "sni-only",
                    },
                }
            )
        },
    )


@pytest.mark.parametrize(("stage", "host"), [("prod", "example.com"), ("demo", "demo.example.com")])
def test_each_stages_host_points_at_its_distribution_over_ipv4_and_ipv6(stage: str, host: str, request):
    template: Template = request.getfixturevalue(stage)
    for record_type in ("A", "AAAA"):
        template.has_resource_properties(
            "AWS::Route53::RecordSet",
            {
                "Name": f"{host}.",
                "Type": record_type,
                "HostedZoneId": "Z0TEST",
                "AliasTarget": Match.object_like(
                    {"DNSName": {"Fn::GetAtt": [Match.string_like_regexp("^Distribution"), "DomainName"]}}
                ),
            },
        )


def test_site_url_is_the_stages_host_not_cloudfronts(demo: Template):
    demo.has_output("SiteUrl", {"Value": "https://demo.example.com"})


def test_browsers_keep_the_bundle_a_year_and_check_everything_else_on_each_load(prod: Template):
    deployments = {
        logical_id: (r["Properties"], r.get("DependsOn", []))
        for logical_id, r in prod.to_json()["Resources"].items()
        if r["Type"] == "Custom::CDKBucketDeployment"
    }
    (bundle_id,) = [i for i, (p, _) in deployments.items() if p.get("Include") == ["assets/*"]]
    (pages_id,) = [i for i in deployments if i != bundle_id]
    bundle, _ = deployments[bundle_id]
    pages, pages_after = deployments[pages_id]

    # Content-named files: kept a year, and old ones left in place for pages loaded before a deploy.
    assert bundle["Exclude"] == ["*"]
    assert bundle["SystemMetadata"] == {"cache-control": "public, max-age=31536000, immutable"}
    assert bundle["Prune"] is False
    # Everything else (index.html, config.json, manifest, service worker, icons): checked before each use.
    assert pages["Exclude"] == ["assets/*"]
    assert pages["SystemMetadata"] == {"cache-control": "no-cache"}
    assert pages["DistributionPaths"] == ["/*"]
    # A new index.html only goes up once the bundle it names is there.
    assert bundle_id in pages_after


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


def test_conductor_allow_list_comes_from_ssm_not_the_repo(prod: Template):
    prod.has_resource_properties(
        "AWS::Lambda::Function",
        {
            "Environment": {
                "Variables": Match.object_like({"CONDUCTOR_EMAILS": "{{resolve:ssm:/travel-tabby/prod/conductor-emails}}"})
            }
        },
    )


def test_demo_allow_list_is_ssms_plus_the_demo_conductor(demo: Template):
    demo.has_resource_properties(
        "AWS::Lambda::Function",
        {
            "Environment": {
                "Variables": Match.object_like(
                    {"CONDUCTOR_EMAILS": "{{resolve:ssm:/travel-tabby/demo/conductor-emails}},conductor@demo.example.com"}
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
    dkim = {
        i
        for i, r in resources.items()
        if r["Type"] == "AWS::Route53::RecordSet" and r["Properties"]["Type"] == "CNAME"
    }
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
        "dynamodb:BatchWriteItem",
        "dynamodb:ConditionCheckItem",
        "dynamodb:DeleteItem",
        "dynamodb:DescribeTable",
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:Query",
        "dynamodb:UpdateItem",
    ]
    # The table and its index (Query on ByEmail needs the index's ARN).
    assert any("/index/*" in str(resource) for resource in _list(statements[0]["Resource"]))


# What each DynamoDB call in the API's code needs IAM to allow. A transaction (TransactWriteItems)
# is authorized part by part, so each part names its own action: a "ConditionCheck" part needs
# ConditionCheckItem even though nothing is written (#110). Scan is left out: only the demo
# reset's delete_everything() uses it, and that function has its own grant.
_DYNAMODB_CALLS = {
    "describe_table(": "dynamodb:DescribeTable",
    "get_item(": "dynamodb:GetItem",
    "batch_get_item(": "dynamodb:BatchGetItem",
    "query(": "dynamodb:Query",
    "put_item(": "dynamodb:PutItem",
    '"Put":': "dynamodb:PutItem",
    "update_item(": "dynamodb:UpdateItem",
    '"Update":': "dynamodb:UpdateItem",
    "delete_item(": "dynamodb:DeleteItem",
    '"Delete":': "dynamodb:DeleteItem",
    '"ConditionCheck":': "dynamodb:ConditionCheckItem",
    "batch_writer(": "dynamodb:BatchWriteItem",
}


def test_api_function_is_granted_every_dynamodb_action_its_code_uses(prod: Template):
    """API tests run against DynamoDB Local, which checks no permissions, so a missing grant
    only shows up once deployed (#110). This ties the grant to what the code calls."""
    code = "".join(path.read_text() for path in (API_SRC / "travel_tabby_api").glob("*.py"))
    used = {action for call, action in _DYNAMODB_CALLS.items() if call in code}
    granted = {
        action
        for policy in prod.find_resources("AWS::IAM::Policy").values()
        for statement in policy["Properties"]["PolicyDocument"]["Statement"]
        for action in _list(statement["Action"])
        if str(action).startswith("dynamodb:")
    }

    assert used - granted == set()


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


HAIKU_PROFILE = "arn:aws:bedrock:us-east-1:111111111111:inference-profile/us.anthropic.claude-haiku-4-5-20251001-v1:0"


@pytest.mark.parametrize("stage", ["prod", "demo"])
def test_api_function_can_call_only_claude_haiku_4_5_through_its_us_inference_profile(stage: str, request):
    template = request.getfixturevalue(stage)
    statements = [
        statement
        for policy in template.find_resources("AWS::IAM::Policy").values()
        for statement in policy["Properties"]["PolicyDocument"]["Statement"]
        if any(str(action).startswith("bedrock:") for action in _list(statement["Action"]))
    ]

    assert sorted(statements, key=lambda s: "Condition" in s) == [
        {"Action": "bedrock:InvokeModel", "Effect": "Allow", "Resource": HAIKU_PROFILE},
        {
            "Action": "bedrock:InvokeModel",
            "Effect": "Allow",
            # The model in each Region the profile routes to, and only when called through the profile.
            "Resource": [
                "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0",
                "arn:aws:bedrock:us-east-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0",
                "arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0",
            ],
            "Condition": {"StringEquals": {"bedrock:InferenceProfileArn": HAIKU_PROFILE}},
        },
    ]


def test_the_granted_model_is_the_one_the_api_calls():
    claude_py = (API_SRC / "travel_tabby_api" / "claude.py").read_text()

    assert f'MODEL_ID = "{CLAUDE_PROFILE_ID}"' in claude_py


def test_old_extraction_counters_expire_by_themselves(prod: Template):
    prod.has_resource_properties(
        "AWS::DynamoDB::GlobalTable",
        {"TimeToLiveSpecification": {"AttributeName": "expiresAt", "Enabled": True}},
    )


def test_the_api_answers_before_api_gateway_gives_up_on_it(prod: Template):
    # An HTTP API waits at most 30 seconds for its integration; CloudFront's origin read timeout is 30 by default.
    (api_function,) = [
        r["Properties"]
        for r in prod.find_resources("AWS::Lambda::Function").values()
        if r["Properties"].get("Handler") == "travel_tabby_api.handler.handler"
    ]
    assert api_function["Timeout"] < 30


def test_a_stuck_model_call_ends_inside_the_api_functions_timeout():
    from travel_tabby_api import claude

    worst_case = claude.MAX_ATTEMPTS * (claude.CONNECT_TIMEOUT_S + claude.READ_TIMEOUT_S)

    assert worst_case < API_TIMEOUT.to_seconds()


def test_api_function_knows_its_user_pool(prod: Template):
    (pool_id,) = prod.find_resources("AWS::Cognito::UserPool")
    prod.has_resource_properties(
        "AWS::Lambda::Function",
        {"Handler": "travel_tabby_api.handler.handler", "Environment": {"Variables": {"USER_POOL_ID": {"Ref": pool_id}}}},
    )


# Demo sign-in ("Try as" buttons): demo stage only.

DEMO_USERS = DemoUsers(
    conductor="conductor@demo.example.com", traveler="traveler@demo.example.com", second_traveler="traveler2@demo.example.com"
)


def test_only_demo_has_demo_users():
    assert PROD.demo_users(DOMAIN) is None
    assert DEMO.demo_users(DOMAIN) == DEMO_USERS


def test_demo_users_exist_with_verified_emails_and_no_invite(demo: Template):
    assert len(demo.find_resources("AWS::Cognito::UserPoolUser")) == 3
    for email in DEMO_USERS.emails:
        demo.has_resource_properties(
            "AWS::Cognito::UserPoolUser",
            {
                "Username": email,
                "MessageAction": "SUPPRESS",
                "UserAttributes": [{"Name": "email", "Value": email}, {"Name": "email_verified", "Value": "true"}],
            },
        )


def test_demo_pool_runs_the_demo_sign_in_steps_for_the_demo_users_only(demo: Template):
    functions = demo.find_resources(
        "AWS::Lambda::Function",
        {"Properties": {"Handler": "index.handler", "Environment": {"Variables": {"DEMO_EMAILS": Match.any_value()}}}},
    )
    ((function_id, function),) = functions.items()
    assert function["Properties"]["Environment"]["Variables"]["DEMO_EMAILS"] == (
        "conductor@demo.example.com,traveler@demo.example.com,traveler2@demo.example.com"
    )
    arn = {"Fn::GetAtt": [function_id, "Arn"]}
    demo.has_resource_properties(
        "AWS::Cognito::UserPool",
        {
            "LambdaConfig": {
                "DefineAuthChallenge": arn,
                "CreateAuthChallenge": arn,
                "VerifyAuthChallengeResponse": arn,
            }
        },
    )


def test_demo_web_client_allows_only_the_custom_sign_in_not_email_codes(demo: Template):
    # USER_AUTH is the flow email codes use; without it Cognito refuses to start one.
    demo.has_resource_properties(
        "AWS::Cognito::UserPoolClient",
        {"ExplicitAuthFlows": ["ALLOW_CUSTOM_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]},
    )


def test_demo_pool_cannot_send_a_sign_in_code(demo: Template):
    # A visitor can add any real email as a Traveler, so the demo pool must never
    # email it a code. PASSWORD has to be listed, and nobody has one (ADR 0004).
    demo.has_resource_properties(
        "AWS::Cognito::UserPool",
        {"Policies": Match.object_like({"SignInPolicy": {"AllowedFirstAuthFactors": ["PASSWORD"]}})},
    )


def test_prod_neither_deploys_nor_accepts_the_demo_sign_in(prod: Template):
    resources = prod.to_json()["Resources"]
    (pool,) = prod.find_resources("AWS::Cognito::UserPool").values()
    (client,) = prod.find_resources("AWS::Cognito::UserPoolClient").values()

    assert "LambdaConfig" not in pool["Properties"]  # no custom sign-in steps to run
    assert "ALLOW_CUSTOM_AUTH" not in client["Properties"]["ExplicitAuthFlows"]  # and Cognito refuses the flow
    assert not prod.find_resources("AWS::Cognito::UserPoolUser")
    assert not [i for i in resources if i.startswith("DemoSignIn")]
    assert "DEMO_EMAILS" not in str(resources)


def test_site_config_lists_the_demo_users_only_when_there_are_some():
    base = {"region": "us-east-1", "userPoolId": "pool", "userPoolClientId": "client"}

    assert site_config(region="us-east-1", user_pool_id="pool", client_id="client", demo_users=None) == base
    assert site_config(region="us-east-1", user_pool_id="pool", client_id="client", demo_users=DEMO_USERS) == {
        **base,
        "demoUsers": {
            "conductor": "conductor@demo.example.com",
            "traveler": "traveler@demo.example.com",
            "secondTraveler": "traveler2@demo.example.com",
        },
    }


def test_site_config_names_scouts_api_only_when_given_one():
    base = {"region": "us-east-1", "userPoolId": "pool", "userPoolClientId": "client"}

    assert site_config(region="us-east-1", user_pool_id="pool", client_id="client", demo_users=None) == base
    assert site_config(
        region="us-east-1", user_pool_id="pool", client_id="client", demo_users=None, scout_api_url="https://scout"
    ) == {**base, "scoutApiUrl": "https://scout"}


def _page_deployment(template: Template) -> dict:
    """The deployment that writes config.json (and every page but the bundle)."""
    (pages,) = [
        r["Properties"]
        for r in template.find_resources("Custom::CDKBucketDeployment").values()
        if r["Properties"].get("Exclude") == ["assets/*"]
    ]
    return pages


def test_prods_config_json_names_scouts_api_read_from_ssm_at_deploy(prod: Template):
    # The Scout tab (#131) finds Scout's API here. The address is set by hand in SSM, not in the repo.
    assert "{{resolve:ssm:/travel-tabby/prod/scout-api-url}}" in json.dumps(_page_deployment(prod))


def test_the_demo_never_learns_scouts_address(demo: Template):
    assert "scout-api-url" not in json.dumps(demo.to_json())


def _served_config_json(config: StageConfig, web_dist: Path) -> dict:
    """The config.json this stage's site serves, as synthesized (deploy-time values are CDK markers)."""
    app = cdk.App()
    AppStack(
        app,
        "TravelTabby",
        env=cdk.Environment(account="111111111111", region="us-east-1"),
        config=config,
        domain=DOMAIN,
        web_dist=web_dist,
        api_src=API_SRC,
    )
    (found,) = Path(app.synth().directory).glob("asset.*/config.json")
    return json.loads(found.read_text())


def test_the_demo_shows_a_sample_scout_and_prod_never_does(web_dist: Path):
    # The demo's Scout switch opens made-up Briefs bundled with the app (#137, ADR 0011).
    assert _served_config_json(DEMO, web_dist)["scoutDemo"] is True
    assert "scoutDemo" not in _served_config_json(PROD, web_dist)


def _list(value) -> list:
    return value if isinstance(value, list) else [value]


# Demo seed and nightly reset (#14): demo stage only.


def _reset_function(template: Template) -> tuple[str, dict]:
    (found,) = template.find_resources(
        "AWS::Lambda::Function", {"Properties": {"Handler": "travel_tabby_api.demo_seed.handler"}}
    ).items()
    return found


def test_demo_reset_runs_the_seed_code_on_the_demo_table_as_the_demo(demo: Template):
    (table_id,) = demo.find_resources("AWS::DynamoDB::GlobalTable")
    (pool_id,) = demo.find_resources("AWS::Cognito::UserPool")
    _, function = _reset_function(demo)

    assert function["Properties"]["Environment"]["Variables"] == {
        "TABLE_NAME": {"Ref": table_id},
        "STAGE": "demo",
        "USER_POOL_ID": {"Ref": pool_id},
        "DEMO_CONDUCTOR_EMAIL": "conductor@demo.example.com",
        "DEMO_TRAVELER_EMAIL": "traveler@demo.example.com",
        "DEMO_SECOND_TRAVELER_EMAIL": "traveler2@demo.example.com",
    }


def test_demo_reset_runs_every_night_at_3am_pacific(demo: Template):
    function_id, _ = _reset_function(demo)

    demo.has_resource_properties(
        "AWS::Scheduler::Schedule",
        {
            "ScheduleExpression": "cron(0 3 * * ? *)",
            "ScheduleExpressionTimezone": "America/Los_Angeles",
            "State": "ENABLED",
            "Target": Match.object_like(
                {"Arn": {"Fn::GetAtt": [function_id, "Arn"]}, "RetryPolicy": Match.object_like({"MaximumRetryAttempts": 2})}
            ),
        },
    )


def test_demo_reset_can_only_wipe_and_reseed_its_table_and_its_own_pool(demo: Template):
    (pool_id,) = demo.find_resources("AWS::Cognito::UserPool")
    (table_id,) = demo.find_resources("AWS::DynamoDB::GlobalTable")
    policies = demo.find_resources("AWS::IAM::Policy")
    (statements,) = [
        p["Properties"]["PolicyDocument"]["Statement"] for i, p in policies.items() if i.startswith("DemoResetFunction")
    ]
    by_service = {str(_list(s["Action"])[0]).split(":")[0]: s for s in statements}

    # Exactly what a real reset calls: an API test records them (test_demo_seed.py, #114).
    from travel_tabby_api.demo_seed import DYNAMODB_ACTIONS

    assert sorted(_list(by_service["dynamodb"]["Action"])) == sorted(DYNAMODB_ACTIONS)
    assert table_id in str(by_service["dynamodb"]["Resource"])
    assert sorted(_list(by_service["cognito-idp"]["Action"])) == [
        "cognito-idp:AdminCreateUser",
        "cognito-idp:AdminDeleteUser",  # visitors' accounts
        "cognito-idp:AdminGetUser",
        "cognito-idp:ListUsers",
    ]
    assert by_service["cognito-idp"]["Resource"] == {"Fn::GetAtt": [pool_id, "Arn"]}
    assert set(by_service) == {"dynamodb", "cognito-idp"}


def test_only_eventbridge_scheduler_for_this_account_can_start_a_reset(demo: Template):
    demo.has_resource_properties(
        "AWS::IAM::Role",
        {
            "AssumeRolePolicyDocument": {
                "Statement": [
                    Match.object_like(
                        {
                            "Principal": {"Service": "scheduler.amazonaws.com"},
                            "Condition": {"StringEquals": {"aws:SourceAccount": "111111111111"}},
                        }
                    )
                ],
                "Version": Match.any_value(),
            }
        },
    )


def test_prod_has_no_demo_reset(prod: Template):
    assert not prod.find_resources("AWS::Scheduler::Schedule")
    assert not prod.find_resources("AWS::Lambda::Function", {"Properties": {"Handler": "travel_tabby_api.demo_seed.handler"}})
    assert not [i for i in prod.to_json()["Resources"] if i.startswith("DemoReset")]
