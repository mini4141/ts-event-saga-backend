import { ReceiveMessageCommand } from '@aws-sdk/client-sqs';
import { MessagePublisher, OutboxRelay, Queues, SqlDb, bootstrapLocalMessaging, jsonLogger, messagingConfig, queueUrl, sqsClient } from '@saga/messaging';
import { randomUUID } from 'node:crypto';
import type { StartedTestContainer } from 'testcontainers';
import { localstack, postgresWithSchema } from '../../../tests/support/containers';
import type { CardNetwork } from '../src/card-network';
import type { PaymentsService as Svc } from '../src/payments.service';
import type { PrismaService as Db } from '../src/prisma.service';

describe('payments service (PostgreSQL + LocalStack)', () => {
  const containers: StartedTestContainer[] = [];
  let db: Db;
  let payments: Svc;

  beforeAll(async () => {
    const { pg, url } = await postgresWithSchema('payments');
    const ls = await localstack();
    containers.push(pg, ls);
    process.env.DATABASE_URL = url;
    process.env.KAFKA_BROKERS = 'localhost:1';
    await bootstrapLocalMessaging(messagingConfig('test')).catch(() => undefined);
    const { PrismaService } = await import('../src/prisma.service');
    const { PaymentsService } = await import('../src/payments.service');
    const approve = async () => ({ approved: true });
    db = new PrismaService();
    payments = new PaymentsService(db, { authorize: approve, capture: approve } as unknown as CardNetwork);
  });

  afterAll(async () => {
    await db?.$disconnect();
    await Promise.all(containers.map((c) => c.stop()));
  });

  it('holds funds for ReserveFunds and replies FundsReserved over SQS', async () => {
    const orderId = randomUUID();
    await payments.handle({
      id: randomUUID(),
      type: 'ReserveFunds',
      aggregateId: orderId,
      occurredAt: new Date().toISOString(),
      payload: { orderId, userId: 'demo', amountMinor: 900, currency: 'EUR', cardLast4: '4242' },
    });
    expect((await db.hold.findUnique({ where: { orderId } }))!.status).toBe('HELD');

    const cfg = messagingConfig('test');
    await new OutboxRelay(db as unknown as SqlDb, new MessagePublisher(cfg), jsonLogger('test')).tick().catch(() => undefined);
    const sqs = sqsClient(cfg);
    const res = await sqs.send(new ReceiveMessageCommand({ QueueUrl: await queueUrl(sqs, cfg, Queues.paymentReplies), WaitTimeSeconds: 5 }));
    expect(JSON.parse(res.Messages![0].Body!)).toMatchObject({ type: 'FundsReserved', payload: { orderId, amountMinor: 900 } });
  });
});
