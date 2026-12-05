import os

import aws_cdk as cdk

from stacks.github_oidc import GitHubOidcStack

app = cdk.App()

env = cdk.Environment(account=os.environ.get("CDK_DEFAULT_ACCOUNT"), region="us-east-1")

# Deployed once by hand from a laptop; CI deploys everything else with the role it creates.
GitHubOidcStack(app, "GitHubOidc", env=env, repo="g-dominguez/travel-tabby", branch="main")

app.synth()
