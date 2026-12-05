# Travel Tabby: common tasks. Run `make install` once, then `make test`.

DYNAMODB_ENDPOINT ?= http://localhost:8000
DYNAMODB_IMAGE := amazon/dynamodb-local:3.3.2
DYNAMODB_CONTAINER := travel-tabby-dynamodb
CDK := cd infra && npx cdk

.PHONY: install test test-api test-infra test-web dynamodb dynamodb-stop build-web synth deploy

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

## Deploy the guardrails and both stages. CI runs this on pushes to main; needs BUDGET_ALERT_EMAIL.
deploy: build-web
	$(CDK) deploy Guardrails "Prod/*" "Demo/*" --require-approval never
