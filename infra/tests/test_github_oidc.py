import aws_cdk as cdk
from aws_cdk.assertions import Match, Template

from stacks.github_oidc import GitHubOidcStack


def synth() -> Template:
    app = cdk.App()
    stack = GitHubOidcStack(
        app,
        "GitHubOidc",
        env=cdk.Environment(account="111111111111", region="us-east-1"),
        subject_prefix="repo:example-owner@1/example-repo@2",
        branch="main",
    )
    return Template.from_stack(stack)


def test_creates_github_oidc_provider_for_sts():
    synth().has_resource_properties(
        "AWS::IAM::OIDCProvider",
        {
            "Url": "https://token.actions.githubusercontent.com",
            "ClientIdList": ["sts.amazonaws.com"],
        },
    )


def test_provider_survives_stack_deletion():
    synth().has_resource("AWS::IAM::OIDCProvider", {"DeletionPolicy": "Retain"})


def test_only_the_main_branch_of_the_repo_can_assume_the_deploy_role():
    roles = synth().find_resources("AWS::IAM::Role")
    assert len(roles) == 1
    (role,) = roles.values()
    (statement,) = role["Properties"]["AssumeRolePolicyDocument"]["Statement"]

    assert statement["Action"] == "sts:AssumeRoleWithWebIdentity"
    assert statement["Condition"] == {
        "StringEquals": {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub": "repo:example-owner@1/example-repo@2:ref:refs/heads/main",
        }
    }


def test_deploy_role_can_only_assume_cdk_bootstrap_roles():
    synth().has_resource_properties(
        "AWS::IAM::Policy",
        {
            "PolicyDocument": {
                "Statement": [
                    {
                        "Sid": "AssumeCdkBootstrapRoles",
                        "Effect": "Allow",
                        "Action": "sts:AssumeRole",
                        "Resource": Match.any_value(),
                    }
                ]
            }
        },
    )
    template = synth().to_json()
    (policy,) = [r for r in template["Resources"].values() if r["Type"] == "AWS::IAM::Policy"]
    resource = policy["Properties"]["PolicyDocument"]["Statement"][0]["Resource"]
    assert "role/cdk-hnb659fds-*-111111111111-*" in str(resource)


def test_outputs_the_deploy_role_arn():
    synth().has_output("DeployRoleArn", {})
