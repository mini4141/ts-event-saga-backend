import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { Kafka, Producer } from 'kafkajs';
import { MessagingConfig, kafkaClient, queueUrl, snsClient, sqsClient, topicArn } from './clients';
import type { Destination, EventEnvelope } from './events';

const KAFKA_DEADLINE_MS = Number(process.env.KAFKA_PUBLISH_DEADLINE_MS ?? 4000);

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms))),
  ]);
}

export interface Publisher {
  publish(destination: Destination, envelope: EventEnvelope): Promise<void>;
  close(): Promise<void>;
}

/** Sends an envelope to Kafka, SQS or SNS depending on the destination prefix. */
export class MessagePublisher implements Publisher {
  private producer?: Producer;
  private readonly kafka: Kafka;
  private readonly sqs: SQSClient;
  private readonly sns: SNSClient;

  constructor(private readonly cfg: MessagingConfig) {
    this.kafka = kafkaClient(cfg);
    this.sqs = sqsClient(cfg);
    this.sns = snsClient(cfg);
  }

  async publish(destination: Destination, envelope: EventEnvelope): Promise<void> {
    const [kind, name] = destination.split(':', 2) as ['kafka' | 'sqs' | 'sns', string];
    const body = JSON.stringify(envelope);
    if (kind === 'kafka') {
      let producer: Producer | undefined;
      try {
        // hard deadline: with the broker gone kafkajs can wait on a dead socket for half a minute,
        // which would hold the outbox transaction and stall the SQS rows behind it
        producer = await withTimeout(this.kafkaProducer(), KAFKA_DEADLINE_MS, 'kafka connect');
        await withTimeout(producer.send({
          topic: name,
          acks: -1,
          messages: [
            { key: envelope.aggregateId, value: body, headers: { 'event-id': envelope.id, 'event-type': envelope.type } },
          ],
        }), KAFKA_DEADLINE_MS, 'kafka send');
      } catch (err) {
        // drop the producer so the next attempt reconnects once the broker is back
        const stale = producer ?? this.producer;
        this.producer = undefined;
        void stale?.disconnect().catch(() => undefined);
        throw err;
      }
    } else if (kind === 'sqs') {
      await this.sqs.send(new SendMessageCommand({ QueueUrl: await queueUrl(this.sqs, this.cfg, name), MessageBody: body }));
    } else {
      await this.sns.send(
        new PublishCommand({
          TopicArn: topicArn(this.cfg, name),
          Message: body,
          MessageAttributes: { type: { DataType: 'String', StringValue: envelope.type } },
        }),
      );
    }
  }

  private async kafkaProducer(): Promise<Producer> {
    if (!this.producer) {
      const producer = this.kafka.producer({ idempotent: true, maxInFlightRequests: 1, allowAutoTopicCreation: false });
      await producer.connect();
      this.producer = producer;
    }
    return this.producer;
  }

  async close(): Promise<void> {
    await this.producer?.disconnect().catch(() => undefined);
    this.sqs.destroy();
    this.sns.destroy();
  }
}
