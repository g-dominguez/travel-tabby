"""Lets GitHub Actions deploy Travel Tabby without long-lived AWS keys."""

from aws_cdk import CfnOutput, RemovalPolicy, Stack
from aws_cdk import aws_iam as iam
from constructs import Construct

GITHUB_OIDC_HOST = "token.actions.githubusercontent.com"


class GitHubOidcStack(Stack):
    """The account's GitHub OIDC provider and this project's deploy role.

    Deployed once by hand: CI can't create the role it deploys with.

    - The OIDC provider is one per account and may be shared by other repos later.
    - The deploy role can only be assumed by workflow runs on ``branch`` of the repo
      that ``subject_prefix`` names. Its only power is assuming the CDK bootstrap
      roles, which do the actual deploying.

    ``subject_prefix`` must match what GitHub puts in the token's ``sub`` claim:
    ``gh api repos/<owner>/<repo>/actions/oidc/customization/sub`` shows it. With
    immutable subjects it includes the owner and repo IDs
    (``repo:owner@123/name@456``), so a renamed or re-created repo can't deploy.
    """

    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        *,
        subject_prefix: str,
        branch: str,
        cdk_qualifier: str = "hnb659fds",
        **kwargs,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)

        provider = iam.OidcProviderNative(
            self,
            "GitHubProvider",
            url=f"https://{GITHUB_OIDC_HOST}",
            client_ids=["sts.amazonaws.com"],
            # Other repos in this account may come to rely on the provider,
            # so tearing down this stack must not delete it.
            removal_policy=RemovalPolicy.RETAIN,
        )

        deploy_role = iam.Role(
            self,
            "DeployRole",
            description=f"GitHub Actions deploy role for {subject_prefix} ({branch} branch only)",
            assumed_by=iam.OpenIdConnectPrincipal(
                provider,
                conditions={
                    "StringEquals": {
                        f"{GITHUB_OIDC_HOST}:aud": "sts.amazonaws.com",
                        # Matches pushes to the branch. A job that uses a GitHub
                        # `environment:` sends `<prefix>:environment:<name>`
                        # instead, which this deliberately rejects.
                        f"{GITHUB_OIDC_HOST}:sub": f"{subject_prefix}:ref:refs/heads/{branch}",
                    }
                },
            ),
        )

        deploy_role.add_to_policy(
            iam.PolicyStatement(
                sid="AssumeCdkBootstrapRoles",
                actions=["sts:AssumeRole"],
                resources=[
                    f"arn:{self.partition}:iam::{self.account}:role/cdk-{cdk_qualifier}-*-{self.account}-*"
                ],
            )
        )

        CfnOutput(
            self,
            "DeployRoleArn",
            value=deploy_role.role_arn,
            description="Set as the AWS_DEPLOY_ROLE_ARN repository variable in GitHub",
        )
