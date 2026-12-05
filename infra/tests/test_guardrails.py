import aws_cdk as cdk
from aws_cdk.assertions import Match, Template

from stacks.guardrails import GuardrailsStack


def test_budget_alerts_by_email_around_five_dollars_a_month():
    app = cdk.App()
    stack = GuardrailsStack(
        app,
        "Guardrails",
        env=cdk.Environment(account="111111111111", region="us-east-1"),
        alert_email="alerts@example.com",
    )

    Template.from_stack(stack).has_resource_properties(
        "AWS::Budgets::Budget",
        {
            "Budget": Match.object_like(
                {"BudgetLimit": {"Amount": 5, "Unit": "USD"}, "TimeUnit": "MONTHLY", "BudgetType": "COST"}
            ),
            "NotificationsWithSubscribers": Match.array_with(
                [
                    Match.object_like(
                        {"Subscribers": [{"SubscriptionType": "EMAIL", "Address": "alerts@example.com"}]}
                    )
                ]
            ),
        },
    )
