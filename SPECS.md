# SPECS.md: TypeScript Event Saga Backend

## 1. Summary

A payments backend for a brokerage-style app. Three NestJS services own their own data: **orders** accepts an order, **payments** places and captures a hold against a mock card network, **ledger** posts double-entry lines. An orchestrator inside the orders service runs the saga: it sends commands over SQS, listens for replies, and publishes domain events to Kafka through a transactional outbox. Keycloak issues tokens for users and services, Redis dedupes events, and ClickHouse stores every saga step for analytics. Pact contracts, Playwright tests and a DORA report make quality visible.

Flow: `POST /orders` -> outbox `OrderPlaced` -> SQS `ReserveFunds` -> payments hold -> SQS reply -> Kafka `FundsReserved` -> ledger posts -> orders `CONFIRMED`. A declined payment runs `CancelOrder` and `ReleaseHold` as compensation.

**Demo story:**
1. Log in to the admin page through Keycloak and place 10 orders.
2. Watch each saga reach `CONFIRMED`; the ledger balances.
3. Force a decline on one card; the saga compensates and the order ends `CANCELLED`.
4. Stop Kafka, place 20 orders, start Kafka: all events arrive once, totals match.
5. Query ClickHouse for saga step durations; print the DORA table.
6. Repeat 1 to 3 on EKS.

## 2. Requirement coverage matrix

Each row is a requirement found in the mapped jobs, in generic words (no company names). `Covered by` points to code or config. `Proof` points to a file in `proof/`.

| Requirement | Covered by | Proof |
|---|---|---|
| TypeScript and Node.js backend, NestJS | `services/*` | `tests/jest-*.xml` |
| Distributed systems: idempotency, retries, failure handling | `libs/messaging`, Redis dedupe | `logs/kafka-outage-drill.txt` |
| Message queues and brokers (SQS/SNS, Kafka) | SQS commands, SNS fan-out, Kafka events | `logs/saga-happy.txt` |
| Outbox and saga patterns | `services/orders/src/saga`, `outbox` tables | `logs/saga-compensation.txt` |
| PostgreSQL schema, migrations, transactions, indexes | Prisma schemas and migrations | `logs/migrate.txt`, `logs/explain-orders.txt` |
| Unit, integration and contract tests | Jest, Testcontainers, Pact | `tests/` |
| Git and CI/CD | `.github/workflows/ci.yml` | `screenshots/05-ci.png` |
| Docker and Kubernetes deploy, debug, roll back | Dockerfiles, Helm chart, `helm rollback` | `logs/helm-rollback.txt` |
| OAuth2/OIDC, JWT, API gateway, roles | Keycloak realm, guards, ingress | `logs/authz-check.txt` |
| AWS (SQS/SNS, RDS, CloudWatch, EKS), Terraform | `infra/` | `phase2-cloud/resources.txt` |
| PostgreSQL, Redis, ClickHouse, Kubernetes for an AI-product style platform | ClickHouse analytics, Redis cache | `screenshots/03-saga-analytics.png` |
| Test automation frameworks and CI quality gates | Playwright, Pact gate in CI | `tests/playwright-report/` |
| Contract testing and event-driven testability | Pact files, event schemas | `logs/pact-verify.txt` |
| DORA-style delivery metrics | `tools/dora.ts` | `logs/dora.md` |
| AI-assisted testing practice | `docs/AI_USAGE.md` | `docs/AI_USAGE.md` |

Mapped jobs (internal, kept out of the repo): 1, 16, 51. Headline items: NestJS, Kafka plus SQS/SNS, outbox and saga, PostgreSQL, OIDC, contract tests, EKS.

## 3. Architecture

```mermaid
flowchart LR
  U[Admin page] -->|OIDC| KC[Keycloak]
  U --> IG[NGINX ingress]
  IG --> OR[orders + saga]
  OR -->|SQS ReserveFunds| PA[payments]
  PA -->|SQS reply| OR
  PA --> CN[mock card network]
  OR -->|outbox relay| K[(Kafka)]
  PA -->|outbox relay| K
  K --> LE[ledger]
  K --> AN[analytics sink]
  AN --> CH[(ClickHouse)]
  OR --> PG[(PostgreSQL)]
  PA --> PG
  LE --> PG
  OR & PA & LE --> R[(Redis)]
```

## 4. Repository layout

```
services/orders  payments  ledger  analytics-sink  card-mock
libs/messaging   (outbox relay, SQS and Kafka clients, idempotent consumer)
libs/auth        (JWT guard, role decorator)
apps/admin       (small static page for login and orders)
pacts/           contracts/  (event JSON schemas)
charts/  infra/  scripts/  tools/dora.ts  tests/e2e  docs/  proof/
```

## 5. Features (end-to-end)

### F1: Orders and saga orchestrator
- `POST /orders` stores the order and an `OrderPlaced` outbox row in one transaction; the saga state machine (`PENDING -> FUNDS_RESERVED -> CONFIRMED` or `CANCELLED`) is a table.
- **Accept:** an order reaches `CONFIRMED` and the saga table shows each step.

### F2: Payments over SQS
- Consumes `ReserveFunds` and `CaptureFunds` from SQS, calls the card mock, replies on a reply queue; SNS fans `PaymentDeclined` to SQS for orders and analytics.
- **Accept:** a test card ending `0002` is declined and the saga compensates.

### F3: Ledger over Kafka
- Consumes `FundsReserved` and `OrderConfirmed`, posts balanced debit and credit lines, dedupes on event id in Redis.
- **Accept:** sum of debits equals sum of credits after the drills.

### F4: Outbox relay and outage drill
- Relay polls unsent outbox rows with `FOR UPDATE SKIP LOCKED`, publishes, marks sent; retries with backoff.
- **Accept:** after the Kafka outage every event is delivered once (counts in the log).

### F5: Security
- Keycloak realm with users, roles and service clients; every route has a guard; ingress forwards only `/api/*`.
- **Accept:** a token without `payments:write` gets 403 from payments.

### F6: Analytics and quality
- Analytics sink writes saga steps to ClickHouse; a query reports p50 and p95 per step. `tools/dora.ts` prints DORA metrics.
- **Accept:** the step query and the DORA table are saved as proof.

## 6. Data model

- `orders(id, user_id, amount_minor, currency, status, created_at)`, `saga(order_id, step, status, updated_at)`
- `holds(id, order_id, card_last4, amount_minor, status)`, `ledger_lines(id, event_id, account, debit_minor, credit_minor)`
- `outbox(id, aggregate_id, type, payload jsonb, sent_at)` per service
- ClickHouse `saga_steps(order_id, step, status, ms, ts)`

## 7. Interfaces

- **REST (OpenAPI):** `POST /orders`, `GET /orders/{id}`, `GET /ledger/balance`, `GET /healthz`
- **SQS:** `reserve-funds`, `capture-funds`, `payment-replies`; **SNS:** `payment-events`
- **Kafka:** `orders.events`, `payments.events`, `ledger.events`

## 8. Test plan

| Layer | Test |
|---|---|
| Unit | Jest: saga transitions, outbox relay, guard |
| Integration | Testcontainers: PostgreSQL, Kafka, LocalStack; one test per service |
| Contract | Pact: orders (consumer) against payments and ledger (providers) |
| End-to-end | Playwright: login, place order, see `CONFIRMED`; API test for the decline path |
| Drills | `scripts/drill-compensation.sh`, `scripts/drill-kafka-outage.sh` |
| Chart | `helm lint`, `helm rollback` once |

## 9. Phase 1: Local

Docker Compose runs PostgreSQL, Kafka (KRaft), Redis, ClickHouse, Keycloak, LocalStack (SNS, SQS) and the services; kind runs the Helm chart once.

- [ ] `tests/`: Jest, Pact, Playwright reports
- [ ] `logs/`: saga-happy, saga-compensation, kafka-outage-drill, authz-check, pact-verify, explain-orders, dora.md, helm-rollback
- [ ] `screenshots/01-admin-orders.png`, `02-saga-timeline.png`, `03-saga-analytics.png`, `04-keycloak-login.png`, `05-ci.png`

## 10. Phase 2: Cloud (AWS)

| Local | AWS |
|---|---|
| LocalStack SNS/SQS | Amazon SNS and SQS |
| PostgreSQL container | RDS PostgreSQL |
| kind | EKS |
| local registry | ECR |
| stdout logs | CloudWatch Logs (Fluent Bit) |

`scripts/deploy.sh`:
1. `terraform apply` creates VPC (public subnets), EKS, ECR, RDS, SNS, SQS, Secrets Manager entries and IRSA roles.
2. Build, push and `helm upgrade --install` (Kafka, Redis, ClickHouse, Keycloak as pods).
3. Run Prisma migrations and seed users and cards.
4. Run the Playwright happy path and the compensation drill against the ingress URL.

- [ ] `screenshots/01-cloud-admin-orders.png`, `02-cloud-saga-analytics.png`
- [ ] `logs/cloud-saga.txt`, `logs/cloudwatch-sample.txt`, `resources.txt`

## 11. Phase 3: Destroy

`destroy.sh` uninstalls the releases, waits for the load balancer to go, empties ECR, then `terraform destroy`. `verify-destroyed.sh` checks for no EKS cluster, RDS instance, SQS queue, SNS topic, ECR repo, load balancer or EBS volume tagged for the project.

## 12. Out of scope

No real card network, no multi-currency FX, no partial captures, no UI beyond the admin page.
