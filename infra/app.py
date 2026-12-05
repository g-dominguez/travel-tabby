import os
from pathlib import Path

import aws_cdk as cdk

from stacks.app_stage import DEMO, PROD, TravelTabbyStage
from stacks.github_oidc import GitHubOidcStack

REPO_ROOT = Path(__file__).resolve().parent.parent
WEB_DIST = REPO_ROOT / "web" / "dist"
API_SRC = REPO_ROOT / "api" / "src"

if not (WEB_DIST / "index.html").exists():
    raise SystemExit(f"{WEB_DIST} has no build. Run `make build-web` first (`make synth` and `make deploy` do).")

app = cdk.App()

env = cdk.Environment(account=os.environ.get("CDK_DEFAULT_ACCOUNT"), region="us-east-1")

# Deployed once by hand from a laptop; CI deploys everything else with the role it creates.
GitHubOidcStack(app, "GitHubOidc", env=env, repo="g-dominguez/travel-tabby", branch="main")

for config in (PROD, DEMO):
    TravelTabbyStage(app, config.name.title(), env=env, config=config, web_dist=WEB_DIST, api_src=API_SRC)

app.synth()
