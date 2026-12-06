"""One deployment of Travel Tabby. Prod and demo are two copies of this stage that differ only by StageConfig."""

from dataclasses import dataclass
from pathlib import Path

import aws_cdk as cdk
from aws_cdk import Duration, RemovalPolicy, Stack
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_cloudfront as cloudfront
from aws_cdk import aws_cloudfront_origins as origins
from aws_cdk import aws_cognito as cognito
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_route53 as route53
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_s3_deployment as s3deploy
from aws_cdk import aws_ses as ses
from aws_cdk import aws_ssm as ssm
from aws_cdk.aws_apigatewayv2_authorizers import HttpUserPoolAuthorizer
from aws_cdk.aws_apigatewayv2_integrations import HttpLambdaIntegration
from constructs import Construct

LOG_RETENTION = logs.RetentionDays.ONE_MONTH
REFRESH_TOKEN_VALIDITY = Duration.days(365)
"""How long a device stays signed in."""


@dataclass(frozen=True)
class Domain:
    """The app's domain and the Route 53 hosted zone that serves its DNS.

    The domain is bought by hand (Route 53 creates the zone then); everything
    in the zone is defined here.
    """

    name: str
    hosted_zone_id: str


@dataclass(frozen=True)
class StageConfig:
    name: str
    """Lowercase stage name, e.g. "prod". Reported by the health check."""
    keep_data: bool
    """Protect the table and user pool: keep them if the stack is deleted, block deletes, keep backups."""
    subdomain: str | None
    """This stage's part of the domain: None for the domain itself, "demo" for demo.<domain>."""

    @property
    def conductor_emails_parameter(self) -> str:
        """SSM parameter holding this stage's Conductor allow-list (comma-separated emails).

        Set by hand, outside the repo, so no email address is committed:
        aws ssm put-parameter --type String --name <this> --value 'a@example.com'
        """
        return f"/travel-tabby/{self.name}/conductor-emails"

    def host(self, domain: Domain) -> str:
        return domain.name if self.subdomain is None else f"{self.subdomain}.{domain.name}"


PROD = StageConfig(name="prod", keep_data=True, subdomain=None)
DEMO = StageConfig(name="demo", keep_data=False, subdomain="demo")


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
        AppStack(self, "TravelTabby", config=config, domain=domain, web_dist=web_dist, api_src=api_src)


class AppStack(Stack):
    """Sign-in, table, API and website for one stage.

    The website and the API share one CloudFront domain: /api/* goes to API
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

        user_pool, web_client = _sign_in(self, config, domain)

        table = dynamodb.TableV2(
            self,
            "Table",
            partition_key=dynamodb.Attribute(name="pk", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="sk", type=dynamodb.AttributeType.STRING),
            billing=dynamodb.Billing.on_demand(),
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=config.keep_data
            ),
            deletion_protection=config.keep_data,
            removal_policy=RemovalPolicy.RETAIN if config.keep_data else RemovalPolicy.DESTROY,
        )

        api_function = lambda_.Function(
            self,
            "ApiFunction",
            runtime=lambda_.Runtime.PYTHON_3_13,
            architecture=lambda_.Architecture.ARM_64,
            handler="travel_tabby_api.handler.handler",
            code=lambda_.Code.from_asset(str(api_src), exclude=["**/__pycache__"]),
            memory_size=256,
            timeout=Duration.seconds(10),
            environment={
                "TABLE_NAME": table.table_name,
                "STAGE": config.name,
                # A dynamic reference: CloudFormation reads the parameter while it
                # deploys, so the allow-list never appears in the repo or template.
                "CONDUCTOR_EMAILS": ssm.StringParameter.from_string_parameter_attributes(
                    self,
                    "ConductorEmails",
                    parameter_name=config.conductor_emails_parameter,
                    force_dynamic_reference=True,
                ).string_value,
            },
            log_group=_log_group(self, "ApiFunctionLogs"),
        )
        table.grant(api_function, "dynamodb:DescribeTable")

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

        distribution = cloudfront.Distribution(
            self,
            "Distribution",
            comment=f"Travel Tabby ({config.name})",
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

        s3deploy.BucketDeployment(
            self,
            "SiteDeployment",
            sources=[
                s3deploy.Source.asset(str(web_dist)),
                # What the web app needs to talk to Cognito, filled in at deploy time.
                s3deploy.Source.json_data(
                    "config.json",
                    {
                        "region": self.region,
                        "userPoolId": user_pool.user_pool_id,
                        "userPoolClientId": web_client.user_pool_client_id,
                    },
                ),
            ],
            destination_bucket=site_bucket,
            distribution=distribution,
            distribution_paths=["/*"],
            memory_limit=512,
            log_group=_log_group(self, "SiteDeploymentLogs"),
        )

        cdk.CfnOutput(self, "SiteUrl", value=f"https://{distribution.distribution_domain_name}")
        cdk.CfnOutput(self, "UserPoolId", value=user_pool.user_pool_id)


def _sign_in(scope: Construct, config: StageConfig, domain: Domain) -> tuple[cognito.UserPool, cognito.UserPoolClient]:
    """Invite-only, passwordless sign-in: a one-time code by email.

    Email codes need Cognito's Essentials feature plan and an SES identity to
    send from (see docs/adr/0004). The identity is this stage's host, verified
    with DKIM records in the hosted zone.
    """
    host = config.host(domain)
    zone = route53.PublicHostedZone.from_public_hosted_zone_attributes(
        scope, "Zone", hosted_zone_id=domain.hosted_zone_id, zone_name=domain.name
    )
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
            # are created without one, so email codes are the only way in.
            allowed_first_auth_factors=cognito.AllowedFirstAuthFactors(password=True, email_otp=True),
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
    # The pool only names the sender by its address, so make the order explicit:
    # sender and DKIM records first, so SES can start verifying the domain.
    user_pool.node.add_dependency(sender, *dkim_records)

    web_client = user_pool.add_client(
        "WebClient",
        generate_secret=False,  # a browser can't keep a secret
        auth_flows=cognito.AuthFlow(user=True),  # choice-based sign-in (USER_AUTH); refresh is always allowed
        disable_o_auth=True,  # the app has its own sign-in screens, not Cognito's hosted pages
        prevent_user_existence_errors=True,
        refresh_token_validity=REFRESH_TOKEN_VALIDITY,
        id_token_validity=Duration.hours(1),
        access_token_validity=Duration.hours(1),
        enable_token_revocation=True,
        # People can read their profile but not change it, email included.
        write_attributes=cognito.ClientAttributes().with_standard_attributes(fullname=True),
    )
    return user_pool, web_client


def _log_group(scope: Construct, construct_id: str) -> logs.LogGroup:
    return logs.LogGroup(scope, construct_id, retention=LOG_RETENTION, removal_policy=RemovalPolicy.DESTROY)
