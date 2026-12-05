# Travel Tabby 🐱🧳

A small web app for tracking shared group-trip expenses. The trip organizer (the **Conductor**) fronts the costs and logs each expense and its split; each member signs in to see what they owe, what they've paid, and what's left.

**Status:** early build. See [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md) for the design.

**Stack:** React + Tailwind (TypeScript) · S3 + CloudFront · Cognito · API Gateway + Lambda (Python) · DynamoDB · AWS CDK (Python) · GitHub Actions

## Layout

```
api/     Lambda handlers (Python)
infra/   AWS CDK app: prod and demo stages, budget guardrail, GitHub deploy role
web/     React frontend (Vite + Tailwind)
```

## Development

Needs [uv](https://docs.astral.sh/uv/), Node.js, and Docker (for example [Colima](https://github.com/abiosoft/colima): `colima start`).

```sh
make install   # Python and npm dependencies
make test      # all tests; starts DynamoDB Local in Docker for the API tests
make synth     # build the frontend and synthesize the CloudFormation templates
```

Pushes to `main` deploy both stages from GitHub Actions.
