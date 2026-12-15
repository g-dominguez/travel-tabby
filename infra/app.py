import os
from pathlib import Path

import aws_cdk as cdk

from stacks.app_stage import DEMO, PROD, Domain, TravelTabbyStage
from stacks.claude_budget import ClaudeBudgetStack
from stacks.email_receiving import EmailReceivingStack
from stacks.github_oidc import GitHubOidcStack

REPO_ROOT = Path(__file__).resolve().parent.parent
WEB_DIST = REPO_ROOT / "web" / "dist"
API_SRC = REPO_ROOT / "api" / "src"

if not (WEB_DIST / "index.html").exists():
    raise SystemExit(f"{WEB_DIST} has no build. Run `make build-web` first (`make synth` and `make deploy` do).")

app = cdk.App()

env = cdk.Environment(account=os.environ.get("CDK_DEFAULT_ACCOUNT"), region="us-east-1")

# Deployed by hand from a laptop (CI can't change the role it deploys with); CI deploys everything else.
# The prefix is GitHub's immutable subject for this repo (owner and repo IDs included):
# `gh api repos/g-dominguez/travel-tabby/actions/oidc/customization/sub`.
GitHubOidcStack(
    app,
    "GitHubOidc",
    env=env,
    subject_prefix="repo:g-dominguez@55823402/travel-tabby@1484006769",
    branch="main",
)

# Bought by hand in Route 53, which created the hosted zone (#16):
# `aws route53 list-hosted-zones`.
DOMAIN = Domain(name="travel-tabby.com", hosted_zone_id="Z04673507SY78UN5YBNU")

# One per account, not per stage: prod and demo call the same model. CI deploys it with the stages.
ClaudeBudgetStack(app, "ClaudeBudget", env=env)

# One per account, not per stage: SES allows one active receipt rule set per region,
# and only prod receives email (ADR 0007). CI deploys it with the stages.
EmailReceivingStack(app, "EmailReceiving", env=env, domain=DOMAIN, api_src=API_SRC)

for config in (PROD, DEMO):
    TravelTabbyStage(
        app, config.name.title(), env=env, config=config, domain=DOMAIN, web_dist=WEB_DIST, api_src=API_SRC
    )

app.synth()
