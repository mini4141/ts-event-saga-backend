import { Topics, jsonLogger, kafkaClient, messagingConfig, onceOnly, startKafkaConsumer } from '@saga/messaging';
import Redis from 'ioredis';
import type { Consumer } from 'kafkajs';
import { randomUUID } from 'node:crypto';
import { GenericContainer, StartedTestContainer } from 'testcontainers';
import { eventually, kafka, postgresWithSchema } from '../../../tests/support/containers';
import type { LedgerService as Svc } from '../src/ledger.service';
import type { PrismaService as Db } from '../src/prisma.service';

describe('ledger service (PostgreSQL + Kafka + Redis)', () => {
  const containers: StartedTestContainer[] = [];
  let db: Db;
  let redis: Redis;
  let consumer: Consumer;

  beforeAll(async () => {
    const [{ pg, url }, k, r] = await Promise.all([
      postgresWithSchema('ledger'),
      kafka(),
      new GenericContainer('redis:7.4-alpine').withExposedPorts(6379).start(),
    ]);
    containers.push(pg, k, r);
    process.env.DATABASE_URL = url;
    redis = new Redis(r.getMappedPort(6379), r.getHost());
    const { PrismaService } = await import('../src/prisma.service');
    const { LedgerService } = await import('../src/ledger.service');
    db = new PrismaService();
    const ledger: Svc = new LedgerService(db, redis);
    const cfg = messagingConfig('test');
    const admin = kafkaClient(cfg).admin();
    await admin.connect();
    await admin.createTopics({ waitForLeaders: true, topics: [{ topic: Topics.payments }, { topic: Topics.ledger }] });
    await admin.disconnect();
    consumer = await startKafkaConsumer(cfg, 'ledger-test', [Topics.payments], (e) =>
      onceOnly(redis, 'ledger', e, (x) => ledger.post(x), jsonLogger('test')).then(() => undefined),
      jsonLogger('test'),
    );
  });

  afterAll(async () => {
    await consumer?.disconnect();
    redis?.disconnect();
    await db?.$disconnect();
    await Promise.all(containers.map((c) => c.stop()));
  });

  it('posts one balanced pair for an event delivered twice', async () => {
    const orderId = randomUUID();
    const event = {
      id: randomUUID(),
      type: 'FundsReserved',
      aggregateId: orderId,
      occurredAt: new Date().toISOString(),
      payload: { orderId, userId: 'demo', amountMinor: 700, currency: 'EUR' },
    };
    const producer = kafkaClient(messagingConfig('test')).producer();
    await producer.connect();
    const msg = { key: orderId, value: JSON.stringify(event) };
    await producer.send({ topic: Topics.payments, messages: [msg, msg] });
    await producer.disconnect();

    await eventually(async () => (await redis.get('dedupe-skipped:ledger')) === '1');
    const lines = await db.ledgerLine.findMany({ where: { orderId } });
    expect(lines).toHaveLength(2);
    expect(lines.reduce((s, l) => s + l.debitMinor - l.creditMinor, 0)).toBe(0);
  });
});
