import { randomUUID } from 'node:crypto';

/** Every message on Kafka, SQS and SNS carries this envelope. `id` is the dedupe key for consumers. */
export interface EventEnvelope<T = Record<string, unknown>> {
  id: string;
  type: string;
  aggregateId: string;
  occurredAt: string;
  payload: T;
}

/** Where an outbox row goes: `kafka:<topic>`, `sqs:<queue name>` or `sns:<topic name>`. */
export type Destination = `kafka:${string}` | `sqs:${string}` | `sns:${string}`;

export interface OutboxMessage {
  id: string;
  aggregateId: string;
  type: string;
  destination: Destination;
  payload: Record<string, unknown>;
}

export function outboxMessage(
  destination: Destination,
  type: string,
  aggregateId: string,
  payload: Record<string, unknown>,
): OutboxMessage {
  return { id: randomUUID(), aggregateId, type, destination, payload };
}

export const Topics = {
  orders: 'orders.events',
  payments: 'payments.events',
  ledger: 'ledger.events',
} as const;

export const Queues = {
  reserveFunds: 'reserve-funds',
  captureFunds: 'capture-funds',
  releaseHold: 'release-hold',
  paymentReplies: 'payment-replies',
  ordersPaymentEvents: 'orders-payment-events',
  analyticsPaymentEvents: 'analytics-payment-events',
} as const;

export const SnsTopics = { paymentEvents: 'payment-events' } as const;
