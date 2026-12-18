# Event contracts

JSON Schemas for the messages on Kafka (`orders.events`, `payments.events`, `ledger.events`), SQS and SNS. Every message
uses the same envelope (`id`, `type`, `aggregateId`, `occurredAt`, `payload`); `id` is the outbox row id and the
dedupe key for consumers. The ledger unit test validates a `FundsReserved` event against its schema; the HTTP
contracts between services are Pact files in `../pacts/`.
