# Operating Travel Tabby

How to deploy the app from scratch, set up sign-in, and look after the demo. For what the app is and how it's built, see the [README](../README.md).

Everything runs in one AWS account, in `us-east-1` (CloudFront only takes certificates from there).

## First-time deploy

Only these steps are done by hand. Everything else is in the CDK app (`infra/`).

1. **Buy the domain in Route 53.** Route 53 creates its hosted zone. Put the domain and the zone's ID in `DOMAIN` in `infra/app.py` (`aws route53 list-hosted-zones` shows the ID). Each stage then gets its own host (`travel-tabby.com` and `demo.travel-tabby.com`), certificate and DNS records from CDK.
2. **Bootstrap CDK** in the account, once: `cd infra && npx cdk bootstrap`.
3. **Deploy the GitHub deploy role**, by hand, because CI can't create the role it deploys with: `cd infra && npx cdk deploy GitHubOidc`. It only trusts workflow runs on `main` of this repository.
4. **Set two GitHub repository variables:** `AWS_DEPLOY_ROLE_ARN`, from the `GitHubOidc` stack's `DeployRoleArn` output, and `AWS_REGION` (`us-east-1`).
5. **Set each stage's Conductor allow-list, and the budget alert email,** in SSM (below).
6. **Push to `main`.** CI tests, deploys both stages, then runs the [smoke tests](#smoke-tests) against the demo.
7. **Create the first Conductor's sign-in account** on prod (below), and run `make reset-demo` once to fill the demo.

Costs: two AWS Budgets watch spending. The account's own whole-account budget (about $5 a month) is managed outside this repo. The `ClaudeBudget` stack adds a $5-a-month budget that counts only the Claude model's charges on Bedrock ([ADR 0006](adr/0006-fill-expenses-from-booking-confirmations.md)), and emails at $4 spent, at $5 spent, and when the month is forecast to pass $5. It's one budget for the whole account, so prod and demo share it. Its email address comes from SSM, so it's never committed. Set it once before the first deploy:

```sh
aws ssm put-parameter --region us-east-1 --type String --name /travel-tabby/budget-alert-email --value 'you@example.com'
```

The budget finds the model's charges by the model's name on the bill (`CLAUDE_BILLING_SERVICE` in `infra/stacks/app_stage.py`), not by "Amazon Bedrock". Each Claude model is billed under its own name, so moving to a new model means updating that name too, or the budget stops counting without any error. `aws ce get-dimension-values --dimension SERVICE --time-period Start=<first of month>,End=<tomorrow>` lists the names once the new model's first charge posts.

Every function's logs are kept for a month. In a normal month the app costs about $0.50, for the hosted zone. The domain renews once a year.

## Receiving email

Prod receives forwarded booking emails at any address on `in.<domain>` ([ADR 0007](adr/0007-forward-booking-emails-as-expense-drafts.md)). The demo receives none. The `EmailReceiving` stack is one per account, like `ClaudeBudget`, because SES allows only one active receipt rule set per region. It holds:

- an MX record for `in.<domain>` pointing at `inbound-smtp.us-east-1.amazonaws.com` (the domain itself still has no MX record),
- an SES receipt rule set using classic receipt rules, not Mail Manager (Mail Manager's endpoint for an MX record costs $50 a month). One rule for `in.<domain>` requires TLS, scans for spam and viruses, saves the raw email to a private S3 bucket, then calls the inbound email function,
- a deploy step that makes that rule set the active one, since CloudFormation can't. Deleting the stack switches email receiving off,
- the bucket, which deletes everything after a day; the function deletes each email as soon as it has handled it,
- the inbound email function (`api/src/travel_tabby_api/inbound_email.py`), which turns an email into an Expense Draft on prod's table.

**How the function finds prod's table.** The stack is one per account, and CDK can't pass a resource from the `Prod` stage into it. So each stage writes its table's name to SSM (`/travel-tabby/<stage>/table-name`), and the function reads prod's when it starts. Its IAM grant names the table by pattern (`table/Prod-TravelTabby-Table*`), because the exact name isn't known when CDK builds the template. On a brand-new account, email that arrives before `Prod` is first deployed fails and is retried.

**What it accepts.** An email is accepted only if it was sent to a Trip's current Forwarding Address (SES's envelope recipients), its `From:` is that Trip's Conductor's email, and SES's DMARC, spam and virus verdicts are all `PASS`. Anything else is dropped without a reply. Each email logs one line per recipient: its message ID with either `draftOnTrip` or `dropped` and the reason. The sender, the address, the subject and the body are never logged.

**What a draft holds.** An accepted email always makes a draft: the fields extract() read from its body, or every field blank with "Couldn't read this email" (no body, an empty one, or over 20,000 characters) or "Daily limit reached, fill it in by hand" (the Trip's 30 a day, shared with paste). It holds the subject and when it arrived, never the email. DynamoDB deletes an untouched draft 30 days after it arrived. When the model can't be reached, the function fails and Lambda retries it (twice, by default). The email stays in S3 until then, and the draft's ID is SES's message ID, so a retry never makes a second draft.

To watch a real forward: `aws logs tail --region us-east-1 --follow` on the `EmailReceiving` stack's `InboundEmailLogs` log group.

## Sign-in

Sign-in is invite-only: a one-time code by email ([ADR 0004](adr/0004-cognito-essentials-and-ses-for-email-codes.md)). Two things live outside the repo.

**Conductor allow-list.** Each stage reads who may create Trips from SSM Parameter Store at deploy time, so no email address is committed. Set it once per stage before the first deploy (comma-separate several):

```sh
aws ssm put-parameter --region us-east-1 --type String --name /travel-tabby/prod/conductor-emails --value 'you@example.com'
```

Changing it later takes effect on the next deploy.

**Travel Scout's address (prod only).** Prod's `config.json` tells the Scout switch (#131, ADR 0011) where Scout's chat API is. It's read from SSM at deploy time, so the deploy fails if it's missing. Set it once from Scout's `ChatApiUrl` stack output:

```sh
aws ssm put-parameter --region us-east-1 --type String --name /travel-tabby/prod/scout-api-url --value 'https://<id>.execute-api.us-east-1.amazonaws.com'
```

Scout keeps its own allow-list (`/travel-scout/planner-emails`, in Scout's repo). The switch shows only for a Conductor Scout lets in. The demo has no Scout address, so nothing there calls Scout.

**People.** Travelers get their sign-in account when the Conductor adds them to a Trip in the app: no password, and no invite email. Only the Conductor needs one made by hand, once per stage, before they can sign in and create the first Trip (the stage's `UserPoolId` is a stack output). It's the same call the app makes:

```sh
aws cognito-idp admin-create-user --region us-east-1 --user-pool-id <UserPoolId> \
  --username you@example.com --message-action SUPPRESS \
  --user-attributes Name=email,Value=you@example.com Name=email_verified,Value=true
```

## The demo

**Demo sign-in.** The demo stage also has three made-up users, `conductor@demo.<domain>`, `traveler@demo.<domain>` and `traveler2@demo.<domain>`, created by the deploy. Its sign-in screen has "Try as Conductor", "Try as Traveler" and "Try as another Traveler" buttons that sign in as them without an email code, through Cognito's custom sign-in (`infra/stacks/demo_sign_in/`). They're the only way in: a visitor can add any real email as a Traveler, so the demo pool doesn't allow email codes at all, and its sign-in screen doesn't offer one. The demo Conductor is added to the demo allow-list automatically. Prod has none of this: no demo users, no buttons, and its Cognito app client refuses the custom sign-in flow.

**Demo data.** The demo is filled with a made-up Trip, its itinerary, its money, and its Travelers' Personal Notes, Checklist items and Group Item ticks (`api/src/travel_tabby_api/demo_seed.py`), all of which go through the API's own checks. The money includes Expenses Travelers paid and a Repayment between two Travelers (ADR 0012), none of them with the Conductor in. The demo Traveler is Jamie and the second one is Priya, so the two see both sides of the line between them. Every visitor signs in as the same three demo users, so what one writes, the next sees until the reset. Every night at 3 a.m. Pacific, a scheduled function wipes the demo table, recreates any demo user a visitor deleted, writes the seed again, and deletes every other account in the demo's user pool (the ones visitors made by adding Travelers). To reset it now, run `make reset-demo` with AWS credentials. The reset refuses to run on any stage but demo, and prod doesn't deploy it.

## Smoke tests

A few [Playwright](https://playwright.dev/) tests (`web/e2e/`) drive the deployed demo in a real browser on a phone-sized screen: the demo Conductor adds Expenses and records a Repayment, then the demo Traveler checks their line with the Conductor and their Expenses. Another test has the demo Traveler write a Private note, tick a Group Item and share a Checklist item, then checks the Conductor sees only what was shared. A third has the demo Traveler log a dinner split with the second demo Traveler, who sees "You owe Jamie"; the demo Traveler records a Repayment from them and sees "Settled up", and the Conductor never sees the dinner. They sign in with the "Try as" buttons, name everything they add "Smoke test …", "End-to-end …" or "Traveler money …" and delete it afterwards (the Repayment through the API, since a Traveler's screens have no Delete for one), so they're safe to run any time. CI runs them after every deploy. To run them yourself (AWS credentials let it look up the demo's address; or set `DEMO_URL`):

```sh
npx --workspace web playwright install chromium   # once
make smoke
```

## README screenshots

`make screenshots` retakes the README's screenshots (`docs/screenshots/`) from the deployed demo, on a phone-sized screen. It only opens screens and saves nothing. Run `make reset-demo` first, so they show the seed data rather than whatever visitors added.
