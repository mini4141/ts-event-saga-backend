# AI usage

Claude Code wrote most of this repository from `SPECS.md` and `CLAUDE.md`, working through the phases in order.

How its output was checked:

- Every layer runs, not just compiles: Jest unit tests, Testcontainers tests against real PostgreSQL, Kafka,
  LocalStack and Redis, Pact consumer and provider verification, Playwright against the running stack, and two drills
  that assert on database rows, Kafka offsets and the ledger balance rather than on log text.
- Failures found this way were fixed in the code, not in the tests: a Kafka publish that could hang for half a
  minute and stall the SQS commands behind it (now a hard deadline per publish), gateway upstreams that went stale
  when containers were recreated, and a Keycloak redirect built with the wrong port.
- The Pact gate runs before the Docker build in CI; one deliberately broken contract on a branch shows it failing.
- AI-assisted testing practice: the model proposed the drill assertions (offsets added to each topic equal the outbox
  rows written; exactly two ledger lines per event); a human-readable log of each run is kept in `proof/`.
