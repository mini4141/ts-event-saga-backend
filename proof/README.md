# Proof index

Every artifact on one line with what it proves. All of it is produced by scripts (`scripts/capture-proof.sh`,
`scripts/kind-helm.sh`, `scripts/deploy.sh`, `scripts/verify-destroyed.sh`); account ids, tokens and IPs are redacted.

## Phase 1: local (Docker Compose, kind)

### Tests
- `phase1-local/tests/jest-unit.xml`: Jest unit tests: saga state machine, outbox relay (incl. Kafka down while SQS flows), JWT guard (403 without `payments:write`), ledger postings and event schema.
- `phase1-local/tests/jest-integration.xml`: Testcontainers: orders (PostgreSQL + LocalStack SQS), payments (PostgreSQL + LocalStack), ledger (PostgreSQL + Kafka + Redis, duplicate delivery posted once).
- `phase1-local/tests/jest-pact-consumer.xml`, `jest-pact-provider.xml`: Pact: orders as consumer of payments and ledger; both providers verified with their real controllers and JWT guard.
- `phase1-local/tests/playwright-junit.xml`, `playwright-report/`: Playwright: Keycloak login on the admin page, orders reach CONFIRMED; API decline path compensates; 403/401 checks.

### Logs
- `phase1-local/logs/test-all.txt`: one run of `scripts/test-all.sh`: lint, unit, Pact, Testcontainers, Playwright and the three drills, all green.
- `phase1-local/logs/saga-happy.txt`: 10 orders, each saga RESERVE_FUNDS -> CAPTURE_FUNDS -> CONFIRM_ORDER with step durations; ledger balanced.
- `phase1-local/logs/saga-compensation.txt`: headline 1: card ...0002 is authorised, the capture is declined, SNS fans the decline out, the hold is released and the order is CANCELLED; the same timeline read back from ClickHouse.
- `phase1-local/logs/kafka-outage-drill.txt`: headline 2: Kafka stopped, 20 orders placed (saga keeps moving over SQS, Kafka rows wait in the outbox, relay backs off), Kafka started; offsets added to each topic equal the outbox rows written (exactly once), two ledger lines per event, ledger balanced.
- `phase1-local/logs/authz-check.txt`: OIDC/JWT and roles through the gateway: 401 without or with a bad token, 403 without the role, 200 with it, unknown `/api/*` paths not forwarded.
- `phase1-local/logs/pact-verify.txt`: provider verification output for payments and ledger.
- `phase1-local/logs/pact-gate-failure.txt`: a contract the provider does not honour (branch `demo/broken-contract`) fails CI before the Docker build; the fix turned the branch green again.
- `phase1-local/logs/migrate.txt`: Prisma migrations applied per service schema (orders, payments, ledger) and their tables.
- `phase1-local/logs/explain-orders.txt`: query plans: the orders list uses `orders_status_created_at_idx`, the relay uses the partial index `outbox_unsent_idx` with `FOR UPDATE SKIP LOCKED`.
- `phase1-local/logs/dora.md`: DORA metrics computed from this repository's GitHub Actions runs and the `incident` issue.
- `phase1-local/logs/helm-rollback.txt`: Helm chart on kind behind the NGINX ingress: install, a saga through the ingress, a broken upgrade that fails, `helm rollback`, the order still served.

### Screenshots
- `phase1-local/screenshots/01-admin-orders.png`: admin page after login: orders CONFIRMED and one CANCELLED, ledger trial balance, analytics.
- `phase1-local/screenshots/02-saga-timeline.png`: saga timeline of the declined order (CAPTURE_FUNDS failed, RELEASE_HOLD, CANCEL_ORDER) with the released hold and the reversing ledger lines.
- `phase1-local/screenshots/03-saga-analytics.png`: p50/p95 per saga step and event counts by source, from ClickHouse (the long RESERVE/CAPTURE tails come from the orders placed during the Kafka outage drill, which waited for the broker).
- `phase1-local/screenshots/04-keycloak-login.png`: Keycloak login page of the `saga` realm (authorization code + PKCE).
- `phase1-local/screenshots/05-ci.png`: the GitHub Actions run on main: test, image and e2e jobs green.

## Phase 2: cloud (AWS EKS, ap-southeast-2)

- `phase2-cloud/resources.txt`: Terraform state list and describe output: EKS 1.35 (2 x t3.medium), RDS PostgreSQL 16 db.t4g.micro (private, single AZ), six SQS queues, the SNS topic with its two SQS subscriptions, ECR image, Secrets Manager secret, IRSA annotations, the ingress load balancer, every pod.
- `phase2-cloud/logs/cloud-saga.txt`: on EKS with real SQS/SNS and RDS: 10 orders CONFIRMED, then a declined capture compensated (hold RELEASED, order CANCELLED), the timeline read back from ClickHouse, ledger balanced.
- `phase2-cloud/logs/cloud-authz-check.txt`: the same 401/403/200 checks through the NGINX ingress on the load balancer.
- `phase2-cloud/logs/cloud-e2e.txt`, `phase2-cloud/tests/`: Playwright against the cloud ingress: Keycloak login on the admin page, API decline path, 403 without `payments:write` (3 passed).
- `phase2-cloud/logs/cloudwatch-sample.txt`: CloudWatch Logs from Fluent Bit (IRSA): one stream per pod and the orders service's `saga.transition` events.
- `phase2-cloud/logs/orders-pod.txt`: the orders pod's own log (migrations from the Secrets Manager URL, relay, saga transitions).
- `phase2-cloud/screenshots/01-cloud-admin-orders.png`: the admin page served by EKS after the Keycloak login: orders, a compensated order's timeline, ledger balanced.
- `phase2-cloud/screenshots/02-cloud-saga-analytics.png`: saga step p50/p95 from ClickHouse on EKS; `PaymentDeclined` arrived both via Kafka and via SNS -> SQS.

The first cloud Playwright run failed: the admin page's PKCE hash used `crypto.subtle`, which browsers only provide on HTTPS or localhost, and the showcase runs on plain HTTP. A pure-JS SHA-256 fallback fixed it and the rerun is the one kept. Fluent Bit first got AccessDenied because Git Bash rewrote the log group name passed to Helm; fixed in `deploy.sh`.

## Phase 3: destroy

- `phase3-destroy/destroy.txt`: `scripts/destroy.sh`: Helm releases uninstalled (the ingress load balancer goes first), ECR emptied, `terraform destroy` (39 resources), second pass 0.
- `phase3-destroy/verify-destroyed.txt`: `scripts/verify-destroyed.sh` exit 0: no EKS cluster, RDS instance, SQS queue, SNS topic, ECR repository, VPC, load balancer, EBS volume, EC2 instance, NAT gateway, secret or log group left; the tagging API lists nothing.
