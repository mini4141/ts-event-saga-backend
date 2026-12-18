import { CreateTopicCommand, SNSClient, SetSubscriptionAttributesCommand, SubscribeCommand } from '@aws-sdk/client-sns';
import {
  CreateQueueCommand,
  GetQueueAttributesCommand,
  GetQueueUrlCommand,
  SQSClient,
  SetQueueAttributesCommand,
} from '@aws-sdk/client-sqs';
import { Kafka, logLevel } from 'kafkajs';
import { Queues, SnsTopics, Topics } from './events';

/**
 * Messaging configuration from the environment. Locally `AWS_ENDPOINT_URL` points the AWS SDK at LocalStack;
 * in the cloud it is unset and the pod's IAM role (IRSA) supplies credentials.
 */
export interface MessagingConfig {
  kafkaBrokers: string[];
  clientId: string;
  queuePrefix: string;
  snsTopicArnBase: string;
  region: string;
}

export function messagingConfig(clientId: string): MessagingConfig {
  return {
    kafkaBrokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(','),
    clientId,
    queuePrefix: process.env.QUEUE_PREFIX ?? '',
    snsTopicArnBase: process.env.SNS_TOPIC_ARN_BASE ?? 'arn:aws:sns:ap-southeast-2:000000000000:',
    region: process.env.AWS_REGION ?? 'ap-southeast-2',
  };
}

export function kafkaClient(cfg: MessagingConfig): Kafka {
  return new Kafka({
    clientId: cfg.clientId,
    brokers: cfg.kafkaBrokers,
    logLevel: logLevel.NOTHING,
    connectionTimeout: 3000,
    requestTimeout: 5000,
    retry: { retries: 2, initialRetryTime: 300 },
  });
}

export const sqsClient = (cfg: MessagingConfig) => new SQSClient({ region: cfg.region });
export const snsClient = (cfg: MessagingConfig) => new SNSClient({ region: cfg.region });

const queueUrls = new Map<string, string>();

export async function queueUrl(sqs: SQSClient, cfg: MessagingConfig, name: string): Promise<string> {
  const full = cfg.queuePrefix + name;
  const cached = queueUrls.get(full);
  if (cached) return cached;
  const res = await sqs.send(new GetQueueUrlCommand({ QueueName: full }));
  queueUrls.set(full, res.QueueUrl!);
  return res.QueueUrl!;
}

export const topicArn = (cfg: MessagingConfig, name: string) => cfg.snsTopicArnBase + cfg.queuePrefix + name;

/**
 * Local only (LocalStack and the in-cluster Kafka): create queues, the SNS topic with its two SQS subscriptions,
 * and the Kafka topics. Every call is idempotent, so each service may run it at start-up.
 * In AWS, Terraform owns the queues and topic and this is never called.
 */
export async function bootstrapLocalMessaging(cfg: MessagingConfig): Promise<void> {
  const sqs = sqsClient(cfg);
  const sns = snsClient(cfg);
  for (const q of Object.values(Queues)) await sqs.send(new CreateQueueCommand({ QueueName: cfg.queuePrefix + q }));
  const { TopicArn } = await sns.send(new CreateTopicCommand({ Name: cfg.queuePrefix + SnsTopics.paymentEvents }));
  for (const q of [Queues.ordersPaymentEvents, Queues.analyticsPaymentEvents]) {
    const url = await queueUrl(sqs, cfg, q);
    const attrs = await sqs.send(new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ['QueueArn'] }));
    const queueArn = attrs.Attributes!.QueueArn!;
    await sqs.send(
      new SetQueueAttributesCommand({
        QueueUrl: url,
        Attributes: {
          Policy: JSON.stringify({
            Version: '2012-10-17',
            Statement: [{ Effect: 'Allow', Principal: '*', Action: 'sqs:SendMessage', Resource: queueArn }],
          }),
        },
      }),
    );
    const sub = await sns.send(new SubscribeCommand({ TopicArn, Protocol: 'sqs', Endpoint: queueArn }));
    await sns.send(
      new SetSubscriptionAttributesCommand({
        SubscriptionArn: sub.SubscriptionArn,
        AttributeName: 'RawMessageDelivery',
        AttributeValue: 'true',
      }),
    );
  }
  await ensureKafkaTopics(cfg);
}

/** Creates the Kafka topics if they are missing (every environment; topic auto-creation is not relied on). */
export async function ensureKafkaTopics(cfg: MessagingConfig): Promise<void> {
  const admin = kafkaClient(cfg).admin();
  await admin.connect();
  try {
    await admin.createTopics({
      waitForLeaders: true,
      topics: Object.values(Topics).map((topic) => ({ topic, numPartitions: 3, replicationFactor: 1 })),
    });
  } catch (err) {
    // several services start at once; losing the race to create a topic is fine
    if (!String(err).includes('already exists')) throw err;
  } finally {
    await admin.disconnect();
  }
}
