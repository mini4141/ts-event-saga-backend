import { ReceiveMessageCommand } from '@aws-sdk/client-sqs';
import { MessagePublisher, OutboxRelay, Queues, SqlDb, bootstrapLocalMessaging, jsonLogger, messagingConfig, queueUrl, sqsClient } from '@saga/messaging';
import type { StartedTestContainer } from 'testcontainers';
import { localstack, postgresWithSchema } from '../../../tests/support/containers';
import type { OrdersService as Svc } from '../src/orders.service';
import type { PrismaService as Db } from '../src/prisma.service';

describe('orders service (PostgreSQL + LocalStack)', () => {
  const containers: StartedTestContainer[] = [];
  let db: Db;
  let orders: Svc;

  beforeAll(async () => {
    const { pg, url } = await postgresWithSchema('orders');
    const ls = await localstack();
    containers.push(pg, ls);
    process.env.DATABASE_URL = url;
    process.env.KAFKA_BROKERS = 'localhost:1'; // nothing listens: Kafka rows stay unsent
    await bootstrapLocalMessaging(messagingConfig('test')).catch(() => undefined); // queues are created before the Kafka step fails
    const { PrismaService } = await import('../src/prisma.service');
    const { OrdersService } = await import('../src/orders.service');
    db = new PrismaService();
    orders = new OrdersService(db);
  });

  afterAll(async () => {
    await db?.$disconnect();
    await Promise.all(containers.map((c) => c.stop()));
  });

  it('writes the order and its outbox rows in one transaction, and the relay sends ReserveFunds to SQS', async () => {
    const { id } = await orders.place('demo', { amountMinor: 1250, currency: 'EUR', cardLast4: '4242' });
    const outbox = await db.outbox.findMany({ where: { aggregateId: id } });
    expect(outbox.map((o) => o.type).sort()).toEqual(['OrderPlaced', 'ReserveFunds']);

    const cfg = messagingConfig('test');
    const relay = new OutboxRelay(db as unknown as SqlDb, new MessagePublisher(cfg), jsonLogger('test'));
    await relay.tick().catch(() => undefined); // the Kafka row fails, the SQS row goes out

    const sqs = sqsClient(cfg);
    const res = await sqs.send(new ReceiveMessageCommand({ QueueUrl: await queueUrl(sqs, cfg, Queues.reserveFunds), WaitTimeSeconds: 5 }));
    const body = JSON.parse(res.Messages![0].Body!);
    expect(body).toMatchObject({ type: 'ReserveFunds', aggregateId: id, payload: { amountMinor: 1250 } });
    expect((await db.outbox.findFirst({ where: { aggregateId: id, type: 'OrderPlaced' } }))!.sentAt).toBeNull();
  });
});
