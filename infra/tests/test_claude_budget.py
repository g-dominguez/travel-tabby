import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Template

from stacks.claude_budget import ClaudeBudgetStack


@pytest.fixture(scope="module")
def budget() -> dict:
    app = cdk.App()
    stack = ClaudeBudgetStack(app, "ClaudeBudget", env=cdk.Environment(account="111111111111", region="us-east-1"))
    budgets = Template.from_stack(stack).find_resources("AWS::Budgets::Budget")
    assert len(budgets) == 1
    (resource,) = budgets.values()
    return resource["Properties"]


def test_is_a_five_dollar_monthly_cost_budget(budget):
    data = budget["Budget"]
    assert data["BudgetType"] == "COST"
    assert data["TimeUnit"] == "MONTHLY"
    assert data["BudgetLimit"] == {"Amount": 5, "Unit": "USD"}


def test_counts_only_the_claude_model_by_its_name_on_the_bill(budget):
    assert budget["Budget"]["FilterExpression"] == {
        "Dimensions": {"Key": "SERVICE", "Values": ["Claude Haiku 4.5 (Amazon Bedrock Edition)"]}
    }


def test_emails_at_80_and_100_percent_spent_and_100_percent_forecast(budget):
    alerts = {
        (n["Notification"]["NotificationType"], n["Notification"]["Threshold"])
        for n in budget["NotificationsWithSubscribers"]
    }
    assert alerts == {("ACTUAL", 80), ("ACTUAL", 100), ("FORECASTED", 100)}
    for n in budget["NotificationsWithSubscribers"]:
        assert n["Notification"]["ThresholdType"] == "PERCENTAGE"


def test_alert_email_comes_from_ssm_not_the_repo(budget):
    for n in budget["NotificationsWithSubscribers"]:
        assert n["Subscribers"] == [
            {"SubscriptionType": "EMAIL", "Address": "{{resolve:ssm:/travel-tabby/budget-alert-email}}"}
        ]
