# Progress

## Baseline (operations guide, "Disk stays the same")

Recorded 2026-12-18 before any build, on drive C:

- Free space: **46.15 GB**
- `docker system df`: images 3 (2.842 GB: pgvector/pgvector:pg17, alpine/ollama:0.33.2, timescale/timescaledb), containers 3, local volumes 10 (648.7 MB), build cache 0 B
- Containers present: `roblox-trend-analytics-postgres-1`, `casebook-embeddings`, `casebook-vector-db` (not this project's; never touched)
- Networks present: `bridge`, `host`, `none`, `kind`, `casebook_default`, `roblox-trend-analytics_default`
- Volumes present: 10 (not this project's)
- kind clusters: none
- Global caches at baseline: pnpm store 4.0 GB, `%LOCALAPPDATA%\ms-playwright` 5.8 GB, npm cache 2.2 GB, `~/.cache` 372 MB.
- Caches: the pnpm store and Playwright browsers for this project live in the gitignored `.local/` folder, so the global pnpm store (`%LOCALAPPDATA%\pnpm\store`) does not grow.

Cloud window: started 2026-12-18T05:11:44Z (first terraform apply), destroyed and verified 2026-12-18T05:52:51Z (41 min)

## Requirement coverage (SPECS §2)

- [x] TypeScript and Node.js backend, NestJS
- [x] Distributed systems: idempotency, retries, failure handling
- [x] Message queues and brokers (SQS/SNS, Kafka)
- [x] Outbox and saga patterns
- [x] PostgreSQL schema, migrations, transactions, indexes
- [x] Unit, integration and contract tests
- [x] Git and CI/CD
- [x] Docker and Kubernetes deploy, debug, roll back
- [x] OAuth2/OIDC, JWT, API gateway, roles
- [x] AWS (SQS/SNS, RDS, CloudWatch, EKS), Terraform
- [x] PostgreSQL, Redis, ClickHouse, Kubernetes for an AI-product style platform
- [x] Test automation frameworks and CI quality gates
- [x] Contract testing and event-driven testability
- [x] DORA-style delivery metrics
- [x] AI-assisted testing practice

## Phase 0: scaffold

- [x] Repo layout (SPECS §4), README, PROGRESS, DECISIONS, .gitignore, .gitattributes, .env.example, CI workflow

## Phase 1: local (SPECS §9)

- [x] `tests/`: Jest, Pact, Playwright reports
- [x] `logs/`: saga-happy, saga-compensation, kafka-outage-drill, authz-check, pact-verify, explain-orders, dora.md, helm-rollback
- [x] `screenshots/01-admin-orders.png`, `02-saga-timeline.png`, `03-saga-analytics.png`, `04-keycloak-login.png`, `05-ci.png`

Phase 1 gate: `scripts/test-all.sh` green (proof/phase1-local/logs/test-all.txt), CI green on main, proof index complete.

## Phase 2: cloud (SPECS §10)

- [x] `screenshots/01-cloud-admin-orders.png`, `02-cloud-saga-analytics.png`
- [x] `logs/cloud-saga.txt`, `logs/cloudwatch-sample.txt`, `resources.txt`

## Phase 3: destroy (SPECS §11)

- [x] `destroy.sh` uninstalls the releases, waits for the load balancer, empties ECR, `terraform destroy`
- [x] `verify-destroyed.sh`: no EKS cluster, RDS instance, SQS queue, SNS topic, ECR repo, load balancer or EBS volume for the project

## Phase 4: write-up

- [x] `docs/PORTFOLIO.md`

## Disk check (after cleanup)

- Docker back to baseline: 3 images, 10 volumes, 0 B build cache; kind cluster deleted; repo build output removed.
- `docker_data.vhdx` compacted 27.78 GB -> 7.25 GB (fstrim + diskpart).
- Free space 45.49 GB vs baseline 46.15 GB: within 2 GB, PASS.
