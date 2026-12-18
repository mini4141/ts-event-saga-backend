# Event saga payments backend: outbox, SQS/SNS and Kafka on EKS

## The problem

A payment touches several services: the order, the card hold, the ledger. Any of them can fail halfway, and a
message broker can go down at the worst moment. The two failures that hurt are a payment that is half done (money
held for an order that will never complete) and an event that is lost or applied twice (a ledger that no longer
balances). This project builds a small payments backend whose whole point is to prove both cases are handled.

## What it does

Three NestJS services own their own data in PostgreSQL (one schema each):

- **orders** accepts an order and runs an **orchestrated saga** as an explicit state machine
  (`PENDING -> FUNDS_RESERVED -> CONFIRMED`, or `COMPENSATING -> CANCELLED`).
- **payments** places, captures and releases holds against a mock card network.
- **ledger** posts balanced double-entry lines for every money event.

Commands (`ReserveFunds`, `CaptureFunds`, `ReleaseHold`) and replies travel over **SQS**; a payment decline is fanned
out by **SNS** to the orders and analytics queues; domain events go to **Kafka**. Every write goes through a
**transactional outbox**: the business row and the message row commit together, and a relay publishes with
`FOR UPDATE SKIP LOCKED`. Consumers are **idempotent** (Redis `SET NX` on the event id, plus a unique key in the
ledger). **Keycloak** issues tokens (authorization code with PKCE for the admin page, client credentials between
services) and every route checks the JWT and its realm roles. An analytics sink writes each saga step into
**ClickHouse** for p50/p95 step timings.

## Architecture

```mermaid
flowchart LR
  U[Admin page] -->|OIDC + PKCE| KC[Keycloak]
  U --> IG[NGINX ingress]
  IG --> OR[orders + saga]
  OR -->|SQS commands| PA[payments]
  PA -->|SQS replies| OR
  PA -->|SNS PaymentDeclined| SQ[SQS fan-out] --> OR
  PA --> CN[mock card network]
  OR & PA & LE -->|outbox relay| K[(Kafka)]
  K --> LE[ledger]
  K --> AN[analytics sink] --> CH[(ClickHouse)]
  OR & PA & LE --> PG[(PostgreSQL / RDS)]
  OR & PA & LE --> R[(Redis)]
```

On AWS: EKS (two t3.medium nodes, public subnets, no NAT gateway), RDS PostgreSQL, real SQS and SNS, ECR, Secrets
Manager (the services read the database URL at start-up through IAM roles for service accounts), Fluent Bit to
CloudWatch Logs, all from Terraform. Kafka, Redis, ClickHouse and Keycloak run as single pods.

## The two headline drills

**1. A declined payment compensates cleanly.** A card ending `0002` is authorised (funds held), then the capture is
declined. Payments publishes `PaymentDeclined` to SNS; orders moves the saga to `COMPENSATING` and sends
`ReleaseHold`; the hold is released and the order ends `CANCELLED`. The ledger posts the reservation and its
release, so the order nets to zero.

![Saga timeline of the declined order](../proof/phase1-local/screenshots/02-saga-timeline.png)

**2. A Kafka outage loses nothing and duplicates nothing.** The broker is stopped and 20 orders are placed. The saga
keeps moving over SQS (the relay keeps each destination's order but no longer lets a dead Kafka block the SQS
commands), while the Kafka events wait in the outbox and the relay backs off. When Kafka returns, the drill checks
that **the messages added to each topic equal the outbox rows written**, that every ledger event produced exactly two
lines, and that the trial balance holds.

```
orders.events: outbox rows written 100, messages added to the topic 100 -> OK
payments.events: outbox rows written 40, messages added to the topic 40 -> OK
ledger.events: outbox rows written 40, messages added to the topic 40 -> OK
ledger lines: 212 (expected 2 per posting event: 212); events posted other than exactly twice: 0
PASS: no event lost, none duplicated, ledger balanced
```

## Quality and delivery

- **Tests by layer:** Jest unit (state machine, relay, JWT guard), Testcontainers against real PostgreSQL, Kafka,
  LocalStack and Redis, **Pact** contracts (orders as consumer of payments and ledger; providers verified with
  their real controller and JWT guard), Playwright for the admin page (Keycloak login) and the API decline path.
- **CI quality gate:** Pact verification runs before any image is built. A deliberately broken contract on a branch
  failed the pipeline (image and e2e jobs skipped); the fix turned it green.
- **DORA metrics:** `tools/dora.ts` reads this repository's GitHub Actions runs and `incident` issues and prints
  deployment frequency, lead time, change failure rate and time to restore.
- **Kubernetes:** one Helm chart for kind (everything in-cluster) and EKS (managed data and messaging); a failed
  upgrade and `helm rollback` are captured on kind.

![Admin page](../proof/phase1-local/screenshots/01-admin-orders.png)

![Saga step durations from ClickHouse](../proof/phase1-local/screenshots/03-saga-analytics.png)

## Stack and the requirement each item answers

| Requirement | How it is met |
|---|---|
| TypeScript/Node.js backend with NestJS | three NestJS 11 services, strict TypeScript, OpenAPI via `@nestjs/swagger` |
| Distributed systems: idempotency, retries, failure handling | outbox relay with backoff and per-destination ordering, Redis dedupe, unique ledger key, Kafka outage drill |
| Message queues and brokers | SQS commands and replies, SNS fan-out, Kafka domain events (KafkaJS) |
| Outbox and saga patterns | transactional outbox in every service, orchestrated saga with compensation |
| PostgreSQL schema, migrations, transactions, indexes | Prisma schema per service, migrations, row locks, partial index on unsent outbox rows |
| OAuth2/OIDC, JWT, API gateway, roles | Keycloak realm, PKCE and client credentials, role guards, NGINX ingress as gateway |
| Docker, Kubernetes, Helm, rollback | one image, Compose, kind, EKS, Helm chart, `helm rollback` |
| AWS and Terraform | EKS, RDS, SQS, SNS, ECR, Secrets Manager, IRSA, CloudWatch Logs |
| Redis, ClickHouse | idempotency keys and a read cache; saga analytics |
| Test automation, CI quality gates, contract testing | Jest, Testcontainers, Pact (gate before the build), Playwright, GitHub Actions |
| DORA metrics | `tools/dora.ts` over the GitHub API |

## What was hard

- **A dead broker can stall the healthy one.** The first outage drill showed the whole saga frozen: with the broker
  gone, a Kafka send could hang for about 30 seconds inside the relay's transaction, and the SQS commands queued
  behind it waited too. Fix: a hard deadline per publish and per-destination ordering, so a failing destination only
  holds back its own rows.
- **Proving "exactly once" instead of claiming it.** The drill compares topic end offsets with outbox row counts and
  counts ledger lines per event, so a lost or duplicated message would show up as a number, not a log line.
- **One issuer, many hosts.** Browser tokens come through the gateway host and service tokens from the in-cluster
  Keycloak host, so the guard validates the signature through JWKS and the realm by path, not the full issuer URL.
- **Plain HTTP in the cloud.** The admin page's PKCE hash used `crypto.subtle`, which browsers only expose on HTTPS
  or localhost; on the load balancer's plain HTTP the login button silently did nothing. A small SHA-256 fallback
  keeps the S256 challenge without a certificate.
- **Local AWS stand-ins.** LocalStack returns queue URLs with its own host; it has to advertise the address other
  containers can reach. Newer LocalStack images need an account, so the last community image is pinned.

## Cloud cost

The AWS stack lived for about 45 minutes (first `terraform apply` to the end of `terraform destroy`): EKS control
plane, two t3.medium nodes, RDS db.t4g.micro, one classic load balancer, plus pennies of SQS, SNS, ECR, Secrets
Manager and CloudWatch Logs. Roughly **USD 0.40** at ap-southeast-2 on-demand prices. No NAT gateway, no
multi-AZ database, no domain. `scripts/verify-destroyed.sh` confirms nothing billable is left.

![The admin page on EKS](../proof/phase2-cloud/screenshots/01-cloud-admin-orders.png)

## Reproduce

```bash
pnpm install
bash scripts/dev-up.sh                 # Compose stack + seed; admin page on http://localhost:18480
bash scripts/test-all.sh               # every test layer and the drills
bash scripts/kind-helm.sh              # Helm on kind, failed upgrade, rollback
bash scripts/deploy.sh                 # AWS (profile deployer): Terraform, ECR, EKS, cloud proof
bash scripts/destroy.sh && bash scripts/verify-destroyed.sh
```
