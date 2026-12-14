"""An AWS Budget that counts only what the Claude model on Bedrock costs (ADR 0006)."""

from aws_cdk import Stack
from aws_cdk import aws_budgets as budgets
from aws_cdk import aws_ssm as ssm
from constructs import Construct

from stacks.app_stage import CLAUDE_BILLING_SERVICE

MONTHLY_LIMIT_USD = 5
ALERT_EMAIL_PARAMETER = "/travel-tabby/budget-alert-email"
"""SSM parameter holding the address the alerts go to. Set by hand, so no address is committed:

    aws ssm put-parameter --type String --name /travel-tabby/budget-alert-email --value 'you@example.com'
"""


class ClaudeBudgetStack(Stack):
    """One $5-a-month budget for Claude's charges, with email alerts.

    A budget covers the whole account, so there's one of these, not one per stage:
    prod and demo share the model, and both stages' calls land in it.

    The account's own whole-account budget doesn't do this job. It counts
    everything (a $16 domain renewal fills it), so it can't warn about the model.
    """

    def __init__(self, scope: Construct, construct_id: str, **kwargs) -> None:
        super().__init__(scope, construct_id, **kwargs)

        # A dynamic reference: CloudFormation reads the parameter while it deploys,
        # so the address never appears in the repo or the template.
        alert_email = ssm.StringParameter.from_string_parameter_attributes(
            self, "AlertEmail", parameter_name=ALERT_EMAIL_PARAMETER, force_dynamic_reference=True
        ).string_value
        subscribers = [budgets.CfnBudget.SubscriberProperty(subscription_type="EMAIL", address=alert_email)]

        def alert(notification_type: str, percent: int) -> budgets.CfnBudget.NotificationWithSubscribersProperty:
            return budgets.CfnBudget.NotificationWithSubscribersProperty(
                notification=budgets.CfnBudget.NotificationProperty(
                    notification_type=notification_type,
                    comparison_operator="GREATER_THAN",
                    threshold=percent,
                    threshold_type="PERCENTAGE",
                ),
                subscribers=subscribers,
            )

        budgets.CfnBudget(
            self,
            "ClaudeMonthly",
            budget=budgets.CfnBudget.BudgetDataProperty(
                budget_name="travel-tabby-claude-monthly",
                budget_type="COST",
                time_unit="MONTHLY",
                budget_limit=budgets.CfnBudget.SpendProperty(amount=MONTHLY_LIMIT_USD, unit="USD"),
                # Only the model's charges. The name must match the bill exactly:
                # a filter on a name that's never billed matches nothing and never fires.
                filter_expression=budgets.CfnBudget.ExpressionProperty(
                    dimensions=budgets.CfnBudget.ExpressionDimensionValuesProperty(
                        key="SERVICE", values=[CLAUDE_BILLING_SERVICE]
                    )
                ),
            ),
            notifications_with_subscribers=[
                alert("ACTUAL", 80),  # an early warning, at $4
                alert("ACTUAL", 100),  # past $5
                alert("FORECASTED", 100),  # on course to pass $5 by the end of the month
            ],
        )
