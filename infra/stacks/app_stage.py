"""One deployment of Travel Tabby. Prod and demo are two copies of this stage that differ only by StageConfig."""

from dataclasses import dataclass
from pathlib import Path

import aws_cdk as cdk
from aws_cdk import Duration, RemovalPolicy, Stack
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_certificatemanager as acm
from aws_cdk import aws_cloudfront as cloudfront
from aws_cdk import aws_cloudfront_origins as origins
from aws_cdk import aws_cognito as cognito
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_route53 as route53
from aws_cdk import aws_route53_targets as route53_targets
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_s3_deployment as s3deploy
from aws_cdk import aws_scheduler as scheduler
from aws_cdk import aws_scheduler_targets as scheduler_targets
from aws_cdk import aws_ses as ses
from aws_cdk import aws_ssm as ssm
from aws_cdk.aws_apigatewayv2_authorizers import HttpUserPoolAuthorizer
from aws_cdk import custom_resources as cr
from aws_cdk.aws_apigatewayv2_integrations import HttpLambdaIntegration
from constructs import Construct

LOG_RETENTION = logs.RetentionDays.ONE_MONTH
SENDER_VERIFIED_SRC = Path(__file__).resolve().parent / "sender_verified"
DEMO_SIGN_IN_SRC = Path(__file__).resolve().parent / "demo_sign_in"
SITE_ASSETS = "assets"
"""Where Vite puts the bundle, each file named after its content (web/dist/assets)."""
ASSETS_CACHE_CONTROL = [
    s3deploy.CacheControl.set_public(),
    s3deploy.CacheControl.max_age(Duration.days(365)),
    s3deploy.CacheControl.immutable(),
]
PAGE_CACHE_CONTROL = [s3deploy.CacheControl.no_cache()]
"""Browsers may keep a copy but must ask whether it's still current before using it."""
REFRESH_TOKEN_VALIDITY = Duration.days(365)
"""How long a device stays signed in."""
API_TIMEOUT = Duration.seconds(28)
"""Under API Gateway's 30-second limit for an HTTP API, so the API's own answer always gets back."""

# The one model the API may call: Claude Haiku 4.5 through the US cross-Region inference
# profile (ADR 0006). Must match MODEL_ID in api/src/travel_tabby_api/claude.py (a test checks).
CLAUDE_PROFILE_ID = "us.anthropic.claude-haiku-4-5-20251001-v1:0"
CLAUDE_MODEL_ID = "anthropic.claude-haiku-4-5-20251001-v1:0"
# The Regions the profile can route a call to, as GetInferenceProfile listed them on 2026-12-13.
CLAUDE_PROFILE_REGIONS = ("us-east-1", "us-east-2", "us-west-2")
# The model's own name on the bill: the SERVICE that Cost Explorer's GetDimensionValues listed on
# 2026-12-14, once the first charge posted. Each Claude model on Bedrock is billed under its own name,
# not "Amazon Bedrock". The Claude budget (stacks/claude_budget.py) counts only this one, so a new
# model needs its name here too, or the budget stops counting it without any error.
CLAUDE_BILLING_SERVICE = "Claude Haiku 4.5 (Amazon Bedrock Edition)"

APP_STACK_ID = "TravelTabby"


@dataclass(frozen=True)
class Domain:
    """The app's domain and the Route 53 hosted zone that serves its DNS.

    The domain is bought by hand (Route 53 creates the zone then); everything
    in the zone is defined here.
    """

    name: str
    hosted_zone_id: str


@dataclass(frozen=True)
class DemoUsers:
    """The demo stage's three fixed users, signed in by the "Try as" buttons: the Conductor, a
    Traveler, and a second Traveler, so a visitor (and the end-to-end test) can see a debt
    between two Travelers from both sides (ADR 0012, #156).

    Their addresses are on the demo stage's own host, so they belong to no
    real person. The app never emails them (the buttons need no code), though
    a code requested for one by hand goes to a host with no mailbox.
    """

    conductor: str
    traveler: str
    second_traveler: str

    @property
    def emails(self) -> tuple[str, str, str]:
        return (self.conductor, self.traveler, self.second_traveler)


@dataclass(frozen=True)
class StageConfig:
    name: str
    """Lowercase stage name, e.g. "prod". Reported by the health check."""
    keep_data: bool
    """Protect the table and user pool: keep them if the stack is deleted, block deletes, keep backups."""
    subdomain: str | None
    """This stage's part of the domain: None for the domain itself, "demo" for demo.<domain>."""
    try_as_buttons: bool = False
    """Deploy the demo users and the "Try as" sign-in that skips the email code (#13),
    and the seed data with its nightly reset (#14), which needs those users."""
    trusted_by_scout: bool = False
    """Publish the user pool and web client IDs in SSM, so Travel Scout's stack can trust this
    stage's sign-in (ADR 0011). Only prod: Scout must never trust the demo pool."""
    sample_scout: bool = False
    """Give the web app's Scout switch made-up Briefs bundled with the app, so nothing calls Scout
    (#137, ADR 0011). Only the demo: it shows what Scout does without spending its daily limits."""

    @property
    def conductor_emails_parameter(self) -> str:
        """SSM parameter holding this stage's Conductor allow-list (comma-separated emails).

        Set by hand, outside the repo, so no email address is committed:
        aws ssm put-parameter --type String --name <this> --value 'a@example.com'
        """
        return f"/travel-tabby/{self.name}/conductor-emails"

    @property
    def scout_api_url_parameter(self) -> str:
        """SSM parameter holding Travel Scout's chat API address, for the Scout tab (#131, ADR 0011).
        Read only on the stage Scout trusts. Set by hand from Scout's ChatApiUrl output, so the
        address isn't in the repo:
        aws ssm put-parameter --type String --name <this> --value 'https://....execute-api.us-east-1.amazonaws.com'
        """
        return f"/travel-tabby/{self.name}/scout-api-url"

    @property
    def table_name_parameter(self) -> str:
        """SSM parameter the stage writes its table's name to, for code outside the stage that
        needs the table: the email function (stacks/email_receiving.py), which is one per account."""
        return f"/travel-tabby/{self.name}/table-name"

    @property
    def user_pool_id_parameter(self) -> str:
        """SSM parameter the stage writes its user pool's ID to, for Travel Scout (ADR 0011)."""
        return f"/travel-tabby/{self.name}/user-pool-id"

    @property
    def web_client_id_parameter(self) -> str:
        """SSM parameter the stage writes its web app client's ID to, for Travel Scout (ADR 0011)."""
        return f"/travel-tabby/{self.name}/web-client-id"

    def table_name_pattern(self) -> str:
        """Matches this stage's table name and no other, for IAM: CloudFormation names it
        <stack name>-Table<hash>-<random>, and the stack name is <Stage>-TravelTabby."""
        return f"{self.name.title()}-{APP_STACK_ID}-Table*"

    def host(self, domain: Domain) -> str:
        return domain.name if self.subdomain is None else f"{self.subdomain}.{domain.name}"

    def demo_users(self, domain: Domain) -> DemoUsers | None:
        if not self.try_as_buttons:
            return None
        host = self.host(domain)
        return DemoUsers(conductor=f"conductor@{host}", traveler=f"traveler@{host}", second_traveler=f"traveler2@{host}")


PROD = StageConfig(name="prod", keep_data=True, subdomain=None, trusted_by_scout=True)
DEMO = StageConfig(name="demo", keep_data=False, subdomain="demo", try_as_buttons=True, sample_scout=True)


def site_config(
    *,
    region: str,
    user_pool_id: str,
    client_id: str,
    demo_users: DemoUsers | None,
    scout_api_url: str | None = None,
    scout_demo: bool = False,
) -> dict:
    """What the web app reads from /config.json. "demoUsers" is there only on a stage with "Try as" buttons,
    "scoutApiUrl" only on the stage Travel Scout trusts (the web app ignores it next to demo users), and
    "scoutDemo" only on the stage that shows a sample Scout."""
    config = {"region": region, "userPoolId": user_pool_id, "userPoolClientId": client_id}
    if demo_users:
        config["demoUsers"] = {
            "conductor": demo_users.conductor,
            "traveler": demo_users.traveler,
            "secondTraveler": demo_users.second_traveler,
        }
    if scout_api_url:
        config["scoutApiUrl"] = scout_api_url
    if scout_demo:
        config["scoutDemo"] = True
    return config


class TravelTabbyStage(cdk.Stage):
    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        *,
        config: StageConfig,
        domain: Domain,
        web_dist: Path,
        api_src: Path,
        **kwargs,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)
        AppStack(self, APP_STACK_ID, config=config, domain=domain, web_dist=web_dist, api_src=api_src)


class AppStack(Stack):
    """Sign-in, table, API and website for one stage.

    The website and the API share one CloudFront distribution, served at the
    stage's host (travel-tabby.com, demo.travel-tabby.com): /api/* goes to API
    Gateway, everything else to the S3 bucket. Same origin, so no CORS and no
    API URL to inject into the frontend.
    """

    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        *,
        config: StageConfig,
        domain: Domain,
        web_dist: Path,
        api_src: Path,
        **kwargs,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)

        host = config.host(domain)
        zone = route53.PublicHostedZone.from_public_hosted_zone_attributes(
            self, "Zone", hosted_zone_id=domain.hosted_zone_id, zone_name=domain.name
        )
        demo_users = config.demo_users(domain)
        user_pool, web_client = _sign_in(self, config, host, zone, demo_users)

        table = dynamodb.TableV2(
            self,
            "Table",
            partition_key=dynamodb.Attribute(name="pk", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="sk", type=dynamodb.AttributeType.STRING),
            billing=dynamodb.Billing.on_demand(),
            # "Which Trips is this signed-in person on, newest first?" (see api/.../store.py).
            # Keys only: the API then fetches the Trips themselves by key.
            global_secondary_indexes=[
                dynamodb.GlobalSecondaryIndexPropsV2(
                    index_name="ByEmail",
                    partition_key=dynamodb.Attribute(name="gsi1pk", type=dynamodb.AttributeType.STRING),
                    sort_key=dynamodb.Attribute(name="gsi1sk", type=dynamodb.AttributeType.STRING),
                    projection_type=dynamodb.ProjectionType.KEYS_ONLY,
                )
            ],
            # Daily extraction counters (EXTRACTIONS#<day>) carry expiresAt, and DynamoDB deletes them
            # by itself some time after that, at no cost. No other item has it, so nothing else expires.
            time_to_live_attribute="expiresAt",
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=config.keep_data
            ),
            deletion_protection=config.keep_data,
            removal_policy=RemovalPolicy.RETAIN if config.keep_data else RemovalPolicy.DESTROY,
        )

        ssm.StringParameter(
            self,
            "TableNameParameter",
            parameter_name=config.table_name_parameter,
            string_value=table.table_name,
            description=f"The Travel Tabby {config.name} table's name, for the email function",
        )

        if config.trusted_by_scout:
            # Travel Scout reads these to accept this pool's sign-ins. Replacing the pool or the
            # client changes the IDs and breaks Scout's sign-in until it redeploys (ADR 0011).
            ssm.StringParameter(
                self,
                "UserPoolIdParameter",
                parameter_name=config.user_pool_id_parameter,
                string_value=user_pool.user_pool_id,
                description=f"The Travel Tabby {config.name} user pool's ID, for Travel Scout",
            )
            ssm.StringParameter(
                self,
                "WebClientIdParameter",
                parameter_name=config.web_client_id_parameter,
                string_value=web_client.user_pool_client_id,
                description=f"The Travel Tabby {config.name} web app client's ID, for Travel Scout",
            )

        conductor_emails = ssm.StringParameter.from_string_parameter_attributes(
            self,
            "ConductorEmails",
            parameter_name=config.conductor_emails_parameter,
            force_dynamic_reference=True,
        ).string_value
        if demo_users:
            # The demo Conductor may create Trips like any allow-listed Conductor.
            conductor_emails = cdk.Fn.join(",", [conductor_emails, demo_users.conductor])

        api_function = lambda_.Function(
            self,
            "ApiFunction",
            runtime=lambda_.Runtime.PYTHON_3_13,
            architecture=lambda_.Architecture.ARM_64,
            handler="travel_tabby_api.handler.handler",
            code=lambda_.Code.from_asset(str(api_src), exclude=["**/__pycache__"]),
            memory_size=256,
            # Reading a Booking Confirmation waits on a model call of a few seconds. API Gateway gives up
            # on the function after 30 s (CloudFront after 30 s too), so it must answer before then:
            # the Bedrock client's own timeouts (api/.../claude.py) end a stuck call well inside this.
            timeout=API_TIMEOUT,
            environment={
                "TABLE_NAME": table.table_name,
                "STAGE": config.name,
                # Where the API creates sign-in accounts for the Travelers the Conductor adds.
                "USER_POOL_ID": user_pool.user_pool_id,
                # A dynamic reference: CloudFormation reads the parameter while it
                # deploys, so the allow-list never appears in the repo or template.
                "CONDUCTOR_EMAILS": conductor_emails,
            },
            log_group=_log_group(self, "ApiFunctionLogs"),
        )
        # Only the item operations the API uses. A transaction (TransactWriteItems) is
        # authorized part by part: each Put, Update, Delete or ConditionCheck in it needs its
        # own action, so creating a Trip needs just PutItem (#110).
        table.grant(
            api_function,
            "dynamodb:DescribeTable",
            "dynamodb:GetItem",
            "dynamodb:BatchGetItem",
            "dynamodb:Query",
            "dynamodb:PutItem",
            "dynamodb:UpdateItem",
            "dynamodb:DeleteItem",  # deleting an Expense, or saving or discarding an Expense Draft
            # A Traveler's own Personal Note or Checklist item is written with a check, in the
            # same transaction, that its author is still on the Trip and active.
            "dynamodb:ConditionCheckItem",
            "dynamodb:BatchWriteItem",  # deleting a Traveler's Personal Notes and Checklist items with them
        )

        # Adding a Traveler creates their sign-in account (no invite email) or,
        # if they already have one, looks it up. Nothing else, and only in this pool.
        user_pool.grant(api_function, "cognito-idp:AdminCreateUser", "cognito-idp:AdminGetUser")

        allow_claude(self, api_function)

        if demo_users:
            _demo_reset(self, config=config, table=table, user_pool=user_pool, demo_users=demo_users, api_src=api_src)

        integration = HttpLambdaIntegration("ApiIntegration", api_function)
        http_api = apigw.HttpApi(
            self,
            "Api",
            description=f"Travel Tabby API ({config.name})",
            # Every route needs a valid ID token from this stage's user pool,
            # checked by API Gateway before the Lambda function runs...
            default_authorizer=HttpUserPoolAuthorizer("SignedIn", user_pool, user_pool_clients=[web_client]),
        )
        http_api.add_routes(path="/api/{proxy+}", methods=[apigw.HttpMethod.ANY], integration=integration)
        # ...except the health check, which stays public.
        http_api.add_routes(
            path="/api/health",
            methods=[apigw.HttpMethod.GET],
            integration=integration,
            authorizer=apigw.HttpNoneAuthorizer(),
        )

        site_bucket = s3.Bucket(
            self,
            "SiteBucket",
            block_public_access=s3.BlockPublicAccess.BLOCK_ALL,
            encryption=s3.BucketEncryption.S3_MANAGED,
            enforce_ssl=True,
        )

        # The HTTPS certificate for this stage's host. CloudFront only takes
        # certificates from us-east-1, where the stacks deploy. ACM proves we own
        # the host with a DNS record it adds to the zone, and keeps that record to
        # renew the certificate by itself before it expires.
        certificate = acm.Certificate(
            self,
            "Certificate",
            domain_name=host,
            validation=acm.CertificateValidation.from_dns(zone),
        )

        distribution = cloudfront.Distribution(
            self,
            "Distribution",
            comment=f"Travel Tabby ({config.name})",
            domain_names=[host],
            certificate=certificate,
            # Refuse browsers that can only speak TLS older than 1.2.
            minimum_protocol_version=cloudfront.SecurityPolicyProtocol.TLS_V1_2_2025,
            default_root_object="index.html",
            price_class=cloudfront.PriceClass.PRICE_CLASS_100,
            default_behavior=cloudfront.BehaviorOptions(
                origin=origins.S3BucketOrigin.with_origin_access_control(site_bucket),
                viewer_protocol_policy=cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            ),
            additional_behaviors={
                "/api/*": cloudfront.BehaviorOptions(
                    origin=origins.HttpOrigin(f"{http_api.api_id}.execute-api.{self.region}.{self.url_suffix}"),
                    viewer_protocol_policy=cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
                    allowed_methods=cloudfront.AllowedMethods.ALLOW_ALL,
                    cache_policy=cloudfront.CachePolicy.CACHING_DISABLED,
                    origin_request_policy=cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
                ),
            },
        )

        # Point the host at CloudFront: an alias record, which (unlike a CNAME)
        # also works for the bare domain. One for IPv4 (A), one for IPv6 (AAAA).
        alias = route53.RecordTarget.from_alias(route53_targets.CloudFrontTarget(distribution))
        route53.ARecord(self, "SiteAddress", zone=zone, record_name=host, target=alias)
        route53.AaaaRecord(self, "SiteAddressIpv6", zone=zone, record_name=host, target=alias)

        # Where the Scout tab finds Scout's API (#131): only on the stage Scout trusts, read at deploy.
        # The deploy fails if the parameter is missing, like the Conductor allow-list.
        scout_api_url = (
            ssm.StringParameter.from_string_parameter_attributes(
                self, "ScoutApiUrl", parameter_name=config.scout_api_url_parameter, force_dynamic_reference=True
            ).string_value
            if config.trusted_by_scout
            else None
        )

        # The built app's bundle (Vite names each file after its content, e.g. index-DcM6qjKk.js),
        # kept by browsers for a year: a new build makes new names, so a kept copy is never stale.
        # Old bundles stay in the bucket (no prune), so a page loaded before a deploy can still fetch its own.
        # Both deployments run on one shared CDK function, so they share its log group too.
        deployment_logs = _log_group(self, "SiteDeploymentLogs")
        assets = s3deploy.BucketDeployment(
            self,
            "SiteAssetsDeployment",
            sources=[s3deploy.Source.asset(str(web_dist))],
            exclude=["*"],
            include=[f"{SITE_ASSETS}/*"],
            prune=False,
            destination_bucket=site_bucket,
            cache_control=ASSETS_CACHE_CONTROL,
            memory_limit=512,
            log_group=deployment_logs,
        )
        # Everything else (index.html, config.json, the manifest, the service worker, icons) keeps its
        # name across builds, so browsers must check for a new copy before using theirs (#49). That's
        # how an update reaches a phone: the next time the app loads, it gets the new index.html,
        # which names the new bundle.
        site = s3deploy.BucketDeployment(
            self,
            "SiteDeployment",
            exclude=[f"{SITE_ASSETS}/*"],  # the bundle's own deployment owns these; excluded, they're never pruned here
            cache_control=PAGE_CACHE_CONTROL,
            sources=[
                s3deploy.Source.asset(str(web_dist)),
                # What the web app needs to talk to Cognito, filled in at deploy time.
                s3deploy.Source.json_data(
                    "config.json",
                    site_config(
                        region=self.region,
                        user_pool_id=user_pool.user_pool_id,
                        client_id=web_client.user_pool_client_id,
                        demo_users=demo_users,
                        scout_api_url=scout_api_url,
                        scout_demo=config.sample_scout,
                    ),
                ),
            ],
            destination_bucket=site_bucket,
            distribution=distribution,
            distribution_paths=["/*"],
            memory_limit=512,
            log_group=deployment_logs,
        )
        # The new bundle is in place before any page that names it.
        site.node.add_dependency(assets)

        cdk.CfnOutput(self, "SiteUrl", value=f"https://{host}")
        # CloudFront's own address for the site, still served: handy to tell a DNS problem from a site problem.
        cdk.CfnOutput(self, "DistributionUrl", value=f"https://{distribution.distribution_domain_name}")
        cdk.CfnOutput(self, "UserPoolId", value=user_pool.user_pool_id)


def _sign_in(
    scope: Construct, config: StageConfig, host: str, zone: route53.IHostedZone, demo_users: DemoUsers | None
) -> tuple[cognito.UserPool, cognito.UserPoolClient]:
    """Invite-only, passwordless sign-in: a one-time code by email.

    Email codes need Cognito's Essentials feature plan and an SES identity to
    send from (see docs/adr/0004). The identity is this stage's host, verified
    with DKIM records in the hosted zone.

    With demo users, the "Try as" buttons are the only way in: the pool lets
    them, and only them, in without a code, and sends no codes at all. A
    visitor can add any real email as a Traveler, so a demo that sent codes
    could be used to email strangers (#43).
    """
    sender = ses.EmailIdentity(scope, "SignInSender", identity=ses.Identity.domain(host))
    # DKIM: three DNS records that let SES sign mail as this host. They also
    # prove to SES that we own the domain, which verifies the identity.
    # SES gives each record's full name, so it's passed as-is (the same way
    # CDK's own hosted-zone helper does; that helper only covers a whole zone).
    dkim_records = [
        route53.CfnRecordSet(
            scope,
            f"SignInSenderDkim{n}",
            hosted_zone_id=zone.hosted_zone_id,
            name=getattr(sender, f"dkim_dns_token_name{n}"),
            type="CNAME",
            resource_records=[getattr(sender, f"dkim_dns_token_value{n}")],
            ttl="1800",
        )
        for n in (1, 2, 3)
    ]
    removal = RemovalPolicy.RETAIN if config.keep_data else RemovalPolicy.DESTROY

    user_pool = cognito.UserPool(
        scope,
        "UserPool",
        feature_plan=cognito.FeaturePlan.ESSENTIALS,
        self_sign_up_enabled=False,
        sign_in_aliases=cognito.SignInAliases(email=True),
        sign_in_case_sensitive=False,
        sign_in_policy=cognito.SignInPolicy(
            # Cognito requires PASSWORD in the list. Nobody has a password: users
            # are created without one, so email codes are the only way in
            # (or, with demo users, the "Try as" buttons, and no codes).
            allowed_first_auth_factors=cognito.AllowedFirstAuthFactors(password=True, email_otp=demo_users is None),
        ),
        # If someone changes their email, keep the old one active until the new
        # one is verified.
        auto_verify=cognito.AutoVerifiedAttrs(email=True),
        keep_original=cognito.KeepOriginalAttrs(email=True),
        account_recovery=cognito.AccountRecovery.NONE,
        email=cognito.UserPoolEmail.with_ses(
            from_email=f"no-reply@{host}",
            from_name="Travel Tabby",
            ses_verified_domain=host,
        ),
        deletion_protection=config.keep_data,
        removal_policy=removal,
    )
    # Cognito rejects a sender SES hasn't verified yet, and verification takes
    # minutes after the DKIM records appear. So the pool waits for it.
    sender_verified = _wait_until_verified(scope, sender_host=host)
    sender_verified.node.add_dependency(sender, *dkim_records)
    user_pool.node.add_dependency(sender_verified)

    web_client = user_pool.add_client(
        "WebClient",
        generate_secret=False,  # a browser can't keep a secret
        # Choice-based sign-in (USER_AUTH), which email codes use; refresh is
        # always allowed. With demo users it's custom sign-in (CUSTOM_AUTH, the
        # "Try as" buttons) instead, so Cognito refuses to start an email code.
        auth_flows=cognito.AuthFlow(user=demo_users is None, custom=demo_users is not None),
        disable_o_auth=True,  # the app has its own sign-in screens, not Cognito's hosted pages
        prevent_user_existence_errors=True,
        refresh_token_validity=REFRESH_TOKEN_VALIDITY,
        id_token_validity=Duration.hours(1),
        access_token_validity=Duration.hours(1),
        enable_token_revocation=True,
        # People can read their profile but not change it, email included.
        write_attributes=cognito.ClientAttributes().with_standard_attributes(fullname=True),
    )
    if demo_users:
        _demo_sign_in(scope, user_pool, demo_users)
    return user_pool, web_client


def _demo_sign_in(scope: Construct, user_pool: cognito.UserPool, demo_users: DemoUsers) -> None:
    """The demo users, and the custom sign-in steps that let only them in without a code.

    Everything here is named DemoSignIn*, so a test can tell it apart from
    what every stage has.
    """
    # Each user's construct ID is its role: renaming one would make CloudFormation replace the user.
    for role, email in (
        ("Conductor", demo_users.conductor),
        ("Traveler", demo_users.traveler),
        ("SecondTraveler", demo_users.second_traveler),
    ):
        # Like a Traveler the Conductor adds (api/.../accounts.py): no password,
        # no invite email, the email already verified.
        cognito.CfnUserPoolUser(
            scope,
            f"DemoSignIn{role}",
            user_pool_id=user_pool.user_pool_id,
            username=email,
            message_action="SUPPRESS",
            user_attributes=[
                cognito.CfnUserPoolUser.AttributeTypeProperty(name="email", value=email),
                cognito.CfnUserPoolUser.AttributeTypeProperty(name="email_verified", value="true"),
            ],
        )

    steps = lambda_.Function(
        scope,
        "DemoSignInSteps",
        runtime=lambda_.Runtime.PYTHON_3_13,
        architecture=lambda_.Architecture.ARM_64,
        handler="index.handler",
        code=lambda_.Code.from_asset(str(DEMO_SIGN_IN_SRC), exclude=["**/__pycache__"]),
        timeout=Duration.seconds(5),
        environment={"DEMO_EMAILS": ",".join(demo_users.emails)},
        log_group=_log_group(scope, "DemoSignInStepsLogs"),
    )
    for operation in (
        cognito.UserPoolOperation.DEFINE_AUTH_CHALLENGE,
        cognito.UserPoolOperation.CREATE_AUTH_CHALLENGE,
        cognito.UserPoolOperation.VERIFY_AUTH_CHALLENGE_RESPONSE,
    ):
        user_pool.add_trigger(operation, steps)


DEMO_RESET_TIME = scheduler.ScheduleExpression.cron(
    hour="3", minute="0", time_zone=cdk.TimeZone.AMERICA_LOS_ANGELES
)
"""Every night at 3 a.m. Pacific, when the demo is quietest."""


def _demo_reset(
    scope: Construct,
    *,
    config: StageConfig,
    table: dynamodb.TableV2,
    user_pool: cognito.UserPool,
    demo_users: DemoUsers,
    api_src: Path,
) -> None:
    """Put the demo table back to its seed data every night (api/.../demo_seed.py),
    and delete every sign-in account in the demo pool but the demo users.

    It's the API's own code, so the seed goes through the API's own checks.
    Run it by hand with `make reset-demo`. Everything here is named DemoReset*.
    """
    reset = lambda_.Function(
        scope,
        "DemoResetFunction",
        runtime=lambda_.Runtime.PYTHON_3_13,
        architecture=lambda_.Architecture.ARM_64,
        handler="travel_tabby_api.demo_seed.handler",
        code=lambda_.Code.from_asset(str(api_src), exclude=["**/__pycache__"]),
        memory_size=256,
        timeout=Duration.minutes(1),
        environment={
            "TABLE_NAME": table.table_name,
            "STAGE": config.name,  # the reset refuses to run unless this is "demo"
            "USER_POOL_ID": user_pool.user_pool_id,
            "DEMO_CONDUCTOR_EMAIL": demo_users.conductor,
            "DEMO_TRAVELER_EMAIL": demo_users.traveler,
            "DEMO_SECOND_TRAVELER_EMAIL": demo_users.second_traveler,
        },
        log_group=_log_group(scope, "DemoResetFunctionLogs"),
    )
    table.grant(
        reset,
        "dynamodb:Scan",  # find every item to wipe
        "dynamodb:BatchWriteItem",  # delete them
        "dynamodb:PutItem",  # write the seed (a transaction is authorized item by item)
        # Saving a linked Expense also updates its Stop or Plan, in the same transaction, to
        # mark it taken (store._link). Without this, the reset fails after the wipe.
        "dynamodb:UpdateItem",
        # Seeded Personal Notes, Checklist items and ticks are each written with a check, in the
        # same transaction, that their author is an active Traveler (#114).
        "dynamodb:ConditionCheckItem",
    )
    user_pool.grant(
        reset,
        # Recreate a demo user a visitor deleted; look one up if it's there.
        "cognito-idp:AdminCreateUser",
        "cognito-idp:AdminGetUser",
        # Delete the accounts visitors made by adding Travelers.
        "cognito-idp:ListUsers",
        "cognito-idp:AdminDeleteUser",
    )

    # What the schedule runs as. Only EventBridge Scheduler working for this
    # account may use it, so no other account's schedule can borrow it.
    schedule_role = iam.Role(
        scope,
        "DemoResetScheduleRole",
        assumed_by=iam.ServicePrincipal(
            "scheduler.amazonaws.com", conditions={"StringEquals": {"aws:SourceAccount": Stack.of(scope).account}}
        ),
    )
    scheduler.Schedule(
        scope,
        "DemoResetSchedule",
        description="Reset the Travel Tabby demo to its seed data",
        schedule=DEMO_RESET_TIME,
        # Retried twice if Lambda can't take it (throttled, say); the role gets lambda:InvokeFunction on this function only.
        target=scheduler_targets.LambdaInvoke(reset, role=schedule_role, retry_attempts=2),
    )
    cdk.CfnOutput(scope, "DemoResetFunctionName", value=reset.function_name)


def allow_claude(stack: Stack, function: lambda_.Function) -> None:
    """Let the function call one model, only through its inference profile. No wildcard for the model.

    Calling through a cross-Region profile needs the profile itself, plus the model in every
    Region the profile may route to. The condition allows the model in those Regions only
    when the call comes through this profile, so the function can't call the model directly.
    """
    profile_arn = f"arn:aws:bedrock:{stack.region}:{stack.account}:inference-profile/{CLAUDE_PROFILE_ID}"
    function.add_to_role_policy(
        iam.PolicyStatement(actions=["bedrock:InvokeModel"], resources=[profile_arn])
    )
    function.add_to_role_policy(
        iam.PolicyStatement(
            actions=["bedrock:InvokeModel"],
            resources=[f"arn:aws:bedrock:{region}::foundation-model/{CLAUDE_MODEL_ID}" for region in CLAUDE_PROFILE_REGIONS],
            conditions={"StringEquals": {"bedrock:InferenceProfileArn": profile_arn}},
        )
    )


def _log_group(scope: Construct, construct_id: str) -> logs.LogGroup:
    return logs.LogGroup(scope, construct_id, retention=LOG_RETENTION, removal_policy=RemovalPolicy.DESTROY)


def _wait_until_verified(scope: Construct, *, sender_host: str) -> cdk.CustomResource:
    """A deploy step that finishes only once SES reports the sender verified (up to 30 minutes)."""

    def handler(construct_id: str, entry: str) -> lambda_.Function:
        return lambda_.Function(
            scope,
            construct_id,
            runtime=lambda_.Runtime.PYTHON_3_13,
            architecture=lambda_.Architecture.ARM_64,
            handler=f"index.{entry}",
            code=lambda_.Code.from_asset(str(SENDER_VERIFIED_SRC), exclude=["**/__pycache__"]),
            timeout=Duration.seconds(30),
            log_group=_log_group(scope, f"{construct_id}Logs"),
        )

    on_event = handler("SenderVerifiedOnEvent", "on_event")
    is_complete = handler("SenderVerifiedIsComplete", "is_complete")
    is_complete.add_to_role_policy(
        iam.PolicyStatement(
            actions=["ses:GetEmailIdentity"],
            resources=[Stack.of(scope).format_arn(service="ses", resource="identity", resource_name=sender_host)],
        )
    )
    provider = cr.Provider(
        scope,
        "SenderVerifiedProvider",
        on_event_handler=on_event,
        is_complete_handler=is_complete,
        query_interval=Duration.seconds(30),
        total_timeout=Duration.minutes(30),
        log_group=_log_group(scope, "SenderVerifiedProviderLogs"),
    )
    return cdk.CustomResource(
        scope, "SenderVerified", service_token=provider.service_token, properties={"Identity": sender_host}
    )
