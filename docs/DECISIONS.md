# Decisions

One line each: date, decision, reason.

- 2026-12-18: AWS profile is the shared `deployer`, region ap-southeast-2 (CLAUDE.md §4).
- 2026-12-18: Node 22.22 in the Docker image and CI (spec). The host has Node 24.12 and pnpm 12.3.4 already installed; they run the tests locally, nothing new was installed with winget.
- 2026-12-18: pnpm 12 workspace with `minimumReleaseAge: 1440` (pnpm's supply-chain check): AWS SDK packages are pinned to `^3.1180.0` so the lockfile never holds a release younger than a day. The pnpm store is `.local/pnpm-store` inside the repo (gitignored), so the global store does not grow.
- 2026-12-18: NestJS 11.2 (spec says 11; npm latest is 12). Prisma 6.19 (classic `prisma-client-js` generator, output per service in `generated/prisma` so three clients coexist in one pnpm workspace); Prisma 7/8 need driver adapters and a config file, not worth it here.
- 2026-12-18: One PostgreSQL database `saga` with one schema per service (`?schema=orders|payments|ledger`); each service runs `prisma migrate deploy` on start. The partial index `outbox(created_at, id) WHERE sent_at IS NULL` is added by hand to the generated migration.
- 2026-12-18: Saga decline happens at capture (card ending 0002): funds are held first, the capture is declined, so compensation really has a hold to release. Card 0001 is declined at authorisation (no hold, order cancelled directly).
- 2026-12-18: Outbox rows carry a destination (`kafka:<topic>`, `sqs:<queue>`, `sns:<topic>`), so one relay per service handles Kafka events, SQS commands and SNS fan-out. When one destination fails its rows wait and the others keep flowing: during the Kafka outage the saga keeps moving over SQS and only the Kafka events queue up.
- 2026-12-18: Consumers dedupe with Redis `SET NX` on (consumer, event id), released if the handler fails; the ledger also has a unique (event_id, account) key. Analytics uses ClickHouse ReplacingMergeTree keyed on the event id and reads with FINAL.
- 2026-12-18: Keycloak 26.4 (official image) under `/auth`; JWTs are checked by signature (JWKS) and realm path of the issuer, because browser tokens (through the gateway host) and service tokens (in-cluster host) carry different issuer hosts. Realm `sslRequired: none` so the showcase works over plain HTTP on the load balancer.
- 2026-12-18: The realm file in the repo is a template; client secrets and the demo password are generated into the gitignored `.env` locally and into a Kubernetes Secret in the cloud.
- 2026-12-18: LocalStack 4.9.2, the last community image that starts without an auth token (newer calendar-versioned images need an account). `SQS_ENDPOINT_STRATEGY=path` and `LOCALSTACK_HOST` so the queue URLs it returns are reachable from other containers.
- 2026-12-18: Kafka is the official apache/kafka 3.9.1 image (KRaft, single node): kafkajs 2.2.4 uses protocol versions Kafka 4 removed. Topics are created by the services' local bootstrap (auto-create is off).
- 2026-12-18: One Node image for all five TypeScript services (one workspace, one lockfile); the container picks the service by working directory. Host ports 18480 (gateway), 15480 (Postgres), 19480 (Kafka), 16480 (Redis), 18481 (ClickHouse), 14566 (LocalStack): 3000, 5432 and 8080 are taken on this PC.
- 2026-12-18: Analytics sink is a plain Node service (KafkaJS + SQS consumer + a small HTTP API for the step report), not NestJS: the spec names NestJS for the three domain services only.
