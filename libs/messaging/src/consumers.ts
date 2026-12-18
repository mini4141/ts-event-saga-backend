import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { Consumer } from 'kafkajs';
import type Redis from 'ioredis';
import { MessagingConfig, kafkaClient, queueUrl, sqsClient } from './clients';
import type { EventEnvelope } from './events';
import type { Log } from './logger';

export type Handler = (envelope: EventEnvelope) => Promise<void>;

/**
 * Runs `fn` at most once per (consumer, event id). The Redis key is claimed with SET NX before the work and released
 * if the work fails, so a redelivery after a failure is processed again while a duplicate delivery is skipped.
 */
export async function onceOnly(
  redis: Redis,
  consumer: string,
  envelope: EventEnvelope,
  fn: Handler,
  log: Log,
): Promise<boolean> {
  const key = `dedupe:${consumer}:${envelope.id}`;
  const claimed = await redis.set(key, '1', 'EX', 7 * 24 * 3600, 'NX');
  if (!claimed) {
    await redis.incr(`dedupe-skipped:${consumer}`);
    log.log('duplicate event skipped', { event: 'consumer.duplicate', consumer, eventId: envelope.id, type: envelope.type });
    return false;
  }
  try {
    await fn(envelope);
    return true;
  } catch (err) {
    await redis.del(key);
    throw err;
  }
}

/** Long-polls one SQS queue and deletes a message only after its handler succeeded (at-least-once). */
export class SqsConsumer {
  private running = false;
  private readonly sqs: SQSClient;

  constructor(
    private readonly cfg: MessagingConfig,
    private readonly queue: string,
    private readonly handler: Handler,
    private readonly log: Log,
  ) {
    this.sqs = sqsClient(cfg);
  }

  start(): void {
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        const url = await queueUrl(this.sqs, this.cfg, this.queue);
        const res = await this.sqs.send(
          new ReceiveMessageCommand({ QueueUrl: url, MaxNumberOfMessages: 10, WaitTimeSeconds: 5, VisibilityTimeout: 30 }),
        );
        for (const m of res.Messages ?? []) {
          try {
            await this.handler(JSON.parse(m.Body!) as EventEnvelope);
            await this.sqs.send(new DeleteMessageCommand({ QueueUrl: url, ReceiptHandle: m.ReceiptHandle! }));
          } catch (err) {
            this.log.error('sqs handler failed; message will be redelivered', {
              event: 'sqs.handler_failed',
              queue: this.queue,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      } catch (err) {
        this.log.warn('sqs receive failed', { queue: this.queue, error: err instanceof Error ? err.message : String(err) });
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }
}

/** Kafka consumer group over the given topics; offsets are committed after the handler returns. */
export async function startKafkaConsumer(
  cfg: MessagingConfig,
  groupId: string,
  topics: string[],
  handler: Handler,
  log: Log,
): Promise<Consumer> {
  const consumer = kafkaClient({ ...cfg }).consumer({ groupId, retry: { retries: 10 } });
  consumer.on(consumer.events.CRASH, (e) => {
    log.warn('kafka consumer crashed', { error: String(e.payload.error), restart: e.payload.restart });
    // a crash kafkajs will not retry leaves the service healthy but deaf: exit so the container restarts
    if (!e.payload.restart) process.exit(1);
  });
  await consumer.connect();
  await consumer.subscribe({ topics, fromBeginning: true });
  await consumer.run({
    eachMessage: async ({ topic, message }) => {
      const envelope = JSON.parse(message.value!.toString()) as EventEnvelope;
      try {
        await handler(envelope);
      } catch (err) {
        log.error('kafka handler failed', { topic, eventId: envelope.id, error: err instanceof Error ? err.message : String(err) });
        throw err;
      }
    },
  });
  return consumer;
}
