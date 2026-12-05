"""One deployment of Travel Tabby. Prod and demo are two copies of this stage that differ only by StageConfig."""

from dataclasses import dataclass
from pathlib import Path

import aws_cdk as cdk
from aws_cdk import Duration, RemovalPolicy, Stack
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_cloudfront as cloudfront
from aws_cdk import aws_cloudfront_origins as origins
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_s3_deployment as s3deploy
from aws_cdk.aws_apigatewayv2_integrations import HttpLambdaIntegration
from constructs import Construct

LOG_RETENTION = logs.RetentionDays.ONE_MONTH


@dataclass(frozen=True)
class StageConfig:
    name: str
    """Lowercase stage name, e.g. "prod". Reported by the health check."""
    keep_data: bool
    """Protect the table: keep it if the stack is deleted, block deletes, keep backups."""


PROD = StageConfig(name="prod", keep_data=True)
DEMO = StageConfig(name="demo", keep_data=False)


class TravelTabbyStage(cdk.Stage):
    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        *,
        config: StageConfig,
        web_dist: Path,
        api_src: Path,
        **kwargs,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)
        AppStack(self, "TravelTabby", config=config, web_dist=web_dist, api_src=api_src)


class AppStack(Stack):
    """Table, API and website for one stage.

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
        web_dist: Path,
        api_src: Path,
        **kwargs,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)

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
            environment={"TABLE_NAME": table.table_name, "STAGE": config.name},
            log_group=_log_group(self, "ApiFunctionLogs"),
        )
        table.grant(api_function, "dynamodb:DescribeTable")

        http_api = apigw.HttpApi(self, "Api", description=f"Travel Tabby API ({config.name})")
        http_api.add_routes(
            path="/api/{proxy+}",
            methods=[apigw.HttpMethod.ANY],
            integration=HttpLambdaIntegration("ApiIntegration", api_function),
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
            sources=[s3deploy.Source.asset(str(web_dist))],
            destination_bucket=site_bucket,
            distribution=distribution,
            distribution_paths=["/*"],
            memory_limit=512,
            log_group=_log_group(self, "SiteDeploymentLogs"),
        )

        cdk.CfnOutput(self, "SiteUrl", value=f"https://{distribution.distribution_domain_name}")


def _log_group(scope: Construct, construct_id: str) -> logs.LogGroup:
    return logs.LogGroup(scope, construct_id, retention=LOG_RETENTION, removal_policy=RemovalPolicy.DESTROY)
