# Travel Tabby 🐱🧳

A small web app for tracking shared group-trip expenses. The trip organizer (the **Conductor**) fronts the costs and logs each expense and its split; each member signs in to see what they owe, what they've paid, and what's left.

**Status:** early build. See [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md) for the design.

**Stack:** React + Tailwind (TypeScript) · S3 + CloudFront · Cognito · API Gateway + Lambda (Python) · DynamoDB · AWS CDK (Python) · GitHub Actions

## Layout

```
api/     Lambda handlers (Python)
infra/   AWS CDK app: prod and demo stages, GitHub deploy role
web/     React frontend (Vite + Tailwind)
```

## Development

Needs [uv](https://docs.astral.sh/uv/), Node.js, and Docker (for example [Colima](https://github.com/abiosoft/colima): `colima start`).

```sh
make install   # Python and npm dependencies
make test      # all tests; starts DynamoDB Local in Docker for the API tests
make synth     # build the frontend and synthesize the CloudFormation templates
```

Pushes to `main` deploy both stages from GitHub Actions, then run the smoke tests.

**Smoke tests.** A few [Playwright](https://playwright.dev/) tests (`web/e2e/`) drive the deployed demo in a real browser on a phone-sized screen: the demo Conductor adds Expenses and records a Repayment, then the demo Traveler checks their Balance and Expenses. They sign in with the "Try as" buttons, name everything they add "Smoke test …" and delete it afterwards, so they're safe to run any time. To run them yourself (AWS credentials let it look up the demo's address; or set `DEMO_URL`):

```sh
npx --workspace web playwright install chromium   # once
make smoke
```

## Sign-in setup

Sign-in is invite-only: a one-time code by email ([ADR 0004](docs/adr/0004-cognito-essentials-and-ses-for-email-codes.md)). Two things live outside the repo.

**Conductor allow-list.** Each stage reads who may create Trips from SSM Parameter Store at deploy time, so no email address is committed. Set it once per stage before the first deploy (comma-separate several):

```sh
aws ssm put-parameter --region us-east-1 --type String --name /travel-tabby/prod/conductor-emails --value 'you@example.com'
```

Changing it later takes effect on the next deploy.

**People.** Travelers get their sign-in account when the Conductor adds them to a Trip in the app: no password, and no invite email. Only the Conductor themselves needs one made by hand, once per stage, before they can sign in and create the first Trip (the stage's `UserPoolId` is a stack output). It's the same call the app makes:

```sh
aws cognito-idp admin-create-user --region us-east-1 --user-pool-id <UserPoolId> \
  --username friend@example.com --message-action SUPPRESS \
  --user-attributes Name=email,Value=friend@example.com Name=email_verified,Value=true
```

**Demo sign-in.** The demo stage also has two made-up users, `conductor@demo.<domain>` and `traveler@demo.<domain>`, created by the deploy. Its sign-in screen has "Try as Conductor" and "Try as Traveler" buttons that sign in as them without an email code, through Cognito's custom sign-in (`infra/stacks/demo_sign_in/`). They're the only way in: a visitor can add any real email as a Traveler, so the demo pool doesn't allow email codes at all, and its sign-in screen doesn't offer one. The demo Conductor is added to the demo allow-list automatically. Prod has none of this: no demo users, no buttons, and its Cognito app client refuses the custom sign-in flow.

**Demo data.** The demo is filled with a made-up Trip (`api/src/travel_tabby_api/demo_seed.py`) that goes through the API's own checks. Every night at 3 a.m. Pacific, a scheduled function wipes the demo table, recreates either demo user if a visitor deleted it, writes the seed again, and deletes every other account in the demo's user pool (the ones visitors made by adding Travelers). To reset it now, after a first deploy for example, run `make reset-demo` with AWS credentials. The reset refuses to run on any stage but demo, and prod doesn't deploy it.

## Credits

The party-cats picture on the Balance screen (`web/src/assets/party-cats.webp`) is AI-generated, made with Google Gemini.
