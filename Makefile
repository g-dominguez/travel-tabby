# Travel Tabby: common tasks. Run `make install` once, then `make test`.

DYNAMODB_ENDPOINT ?= http://localhost:8000
DYNAMODB_IMAGE := amazon/dynamodb-local:3.3.2
DYNAMODB_CONTAINER := travel-tabby-dynamodb
CDK := cd infra && npx cdk

.PHONY: install test test-api test-infra test-web eval dynamodb dynamodb-stop build-web synth deploy reset-demo smoke screenshots

## Install Python (uv) and JavaScript (npm) dependencies from the lock files.
install:
	uv sync --all-packages --locked
	npm ci

## Run every test. Starts DynamoDB Local first if it isn't already running.
test: dynamodb test-api test-infra test-web

test-api:
	cd api && DYNAMODB_ENDPOINT=$(DYNAMODB_ENDPOINT) uv run pytest

test-infra:
	cd infra && uv run pytest

test-web:
	npm run typecheck --workspace web
	npm run test --workspace web

## Score the real model on the sample Booking Confirmations (ADR 0006). By hand only, never in CI:
## it calls Bedrock (a few cents a run) with your AWS credentials, and prints a per-field score.
eval:
	cd api && AWS_REGION=us-east-1 uv run python tests/eval_extraction.py

## Start DynamoDB Local in Docker (in memory), unless something already answers on the endpoint (as in CI).
dynamodb:
	@curl -s -o /dev/null $(DYNAMODB_ENDPOINT) || { \
		docker start $(DYNAMODB_CONTAINER) >/dev/null 2>&1 || \
		docker run -d --name $(DYNAMODB_CONTAINER) -p 8000:8000 $(DYNAMODB_IMAGE) -jar DynamoDBLocal.jar -inMemory >/dev/null; \
		for i in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null $(DYNAMODB_ENDPOINT) && break; sleep 1; done; \
	}

dynamodb-stop:
	docker rm -f $(DYNAMODB_CONTAINER)

build-web:
	npm run build --workspace web

## Synthesize the CloudFormation templates (no AWS changes).
synth: build-web
	$(CDK) synth --quiet

## Deploy both stages, the Claude budget and email receiving. CI runs this on pushes to main.
## Writes the stacks' outputs to infra/cdk-outputs.json: CI's smoke tests find the demo's address there.
deploy: build-web
	$(CDK) deploy ClaudeBudget EmailReceiving "Prod/*" "Demo/*" --require-approval never --outputs-file cdk-outputs.json

## Reset the deployed demo to its seed data now, instead of waiting for the nightly run.
## Needs AWS credentials for the account. Prints the reset's one-line summary.
DEMO_RESET_FUNCTION = aws cloudformation describe-stacks --region us-east-1 --stack-name Demo-TravelTabby \
	--query "Stacks[0].Outputs[?OutputKey=='DemoResetFunctionName'].OutputValue" --output text
reset-demo:
	aws lambda invoke --region us-east-1 --cli-read-timeout 90 \
		--function-name "$(shell $(DEMO_RESET_FUNCTION))" /dev/stdout

## Run the Playwright smoke tests against the deployed demo (CI runs them after each deploy).
## Looks up the demo's address from its stack, so it needs AWS credentials, unless DEMO_URL is set.
## The first time, install the browser: npx --workspace web playwright install chromium
DEMO_SITE_URL = aws cloudformation describe-stacks --region us-east-1 --stack-name Demo-TravelTabby \
	--query "Stacks[0].Outputs[?OutputKey=='SiteUrl'].OutputValue" --output text
smoke:
	DEMO_URL="$${DEMO_URL:-$$($(DEMO_SITE_URL))}" npm run smoke --workspace web

## Retake the README's screenshots (docs/screenshots/) from the deployed demo. Read-only.
## Run `make reset-demo` first so they show the seed data, not what visitors added.
screenshots:
	cd web && DEMO_URL="$${DEMO_URL:-$$($(DEMO_SITE_URL))}" node scripts/readme-screenshots.mjs
