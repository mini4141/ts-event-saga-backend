# ts-event-saga-backend

[![ci](https://github.com/mini4141/ts-event-saga-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/mini4141/ts-event-saga-backend/actions/workflows/ci.yml)

Payment flows span several services and fail halfway. Three NestJS services (orders, payments, ledger) run an
orchestrated saga: commands go over SQS, domain events over Kafka, every write publishes through a transactional
outbox, and consumers are idempotent. Two behaviours are proven end to end: a declined payment that compensates
cleanly, and a Kafka outage that loses no event and duplicates none.

## Architecture

```mermaid
flowchart LR
  U[Admin page] -->|OIDC auth code + PKCE| KC[Keycloak]
  U --> IG[NGINX gateway / ingress]
  IG -->|/api/orders| OR[orders + saga orchestrator]
  OR -->|SQS reserve-funds, capture-funds, release-hold| PA[payments]
  PA -->|SQS payment-replies| OR
  PA -->|SNS payment-events: PaymentDeclined| Q1[SQS orders-payment-events] --> OR
  PA --> CN[card mock]
  OR -->|outbox relay| K[(Kafka)]
  PA -->|outbox relay| K
  K --> LE[ledger]
  LE -->|outbox relay| K
  K --> AN[analytics sink]
  PA -->|SNS| Q2[SQS analytics-payment-events] --> AN
  AN --> CH[(ClickHouse)]
  OR & PA & LE --> PG[(PostgreSQL: one schema per service)]
  OR & PA & LE --> R[(Redis: dedupe, read cache)]
```

Saga: `POST /orders` writes the order, the first saga step and two outbox rows (`OrderPlaced` to Kafka,
`ReserveFunds` to SQS) in one transaction. Payments holds the funds, orders asks for the capture, and the order ends
`CONFIRMED`. A card ending `0002` is authorised and then declined at capture: payments publishes `PaymentDeclined`
to SNS, orders runs the compensation (`ReleaseHold`), the hold is released and the order ends `CANCELLED`.

| Path | What |
|---|---|
| `services/orders` | NestJS, Prisma: orders, saga state machine (`src/saga/saga.ts`), SQS consumers |
| `services/payments` | NestJS, Prisma: holds, SQS command consumers, card network client |
| `services/ledger` | NestJS, Prisma: double-entry lines from Kafka, Redis-cached trial balance |
| `services/analytics-sink` | Kafka and SQS to ClickHouse, step duration report |
| `services/card-mock` | mock card network (`0001` declines authorisation, `0002` declines capture) |
| `libs/messaging` | outbox writer and relay, Kafka/SQS/SNS publisher, idempotent consumers |
| `libs/auth` | Keycloak JWT guard, roles decorator, client-credentials token client |
| `apps/admin` | static admin page (PKCE login, orders, timeline, ledger, analytics) and the local gateway config |
| `contracts/`, `pacts/` | event JSON schemas, Pact files (orders against payments and ledger) |
| `charts/saga`, `infra/` | Helm chart (kind and EKS), Terraform (VPC, EKS, RDS, SQS/SNS, ECR, Secrets Manager, IRSA, CloudWatch) |
| `tools/dora.ts` | DORA metrics from this repository's GitHub Actions runs and `incident` issues |

## Quickstart (local)

Needs Docker Desktop, Node 22+ and pnpm.

```bash
pnpm install
bash scripts/dev-up.sh          # builds the image, starts Compose, seeds 10 orders; admin page on http://localhost:18480
bash scripts/test-all.sh        # lint, unit, Pact, Testcontainers, Playwright, both drills
bash scripts/drill-compensation.sh
bash scripts/drill-kafka-outage.sh
bash scripts/dev-down.sh
```

The demo user is `demo`; its password and every client secret are generated into the gitignored `.env`.
OpenAPI: `http://localhost:18480/api/orders/docs` (and `/api/payments/docs`, `/api/ledger/docs`); exported specs in `docs/openapi/`.

## Deploy and destroy (AWS)

```bash
bash scripts/deploy.sh            # terraform apply, image to ECR, Helm on EKS, smoke tests and cloud proof
bash scripts/destroy.sh           # helm uninstall, wait for the load balancer, terraform destroy
bash scripts/verify-destroyed.sh  # exits non-zero if anything billable is left
```

Uses the AWS profile `deployer`, region `ap-southeast-2`. Everything is tagged `Project=ts-event-saga-backend`.

## Proof and write-up

- [proof/README.md](proof/README.md): every artifact and what it proves
- [docs/PORTFOLIO.md](docs/PORTFOLIO.md): the write-up
- [docs/DECISIONS.md](docs/DECISIONS.md), [docs/AI_USAGE.md](docs/AI_USAGE.md)
