import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { MessagePublisher, OutboxRelay, SqlDb, Topics, jsonLogger, messagingConfig, onceOnly, startKafkaConsumer } from '@saga/messaging';
import type Redis from 'ioredis';
import type { Consumer } from 'kafkajs';
import { LedgerService } from './ledger.service';
import { PrismaService } from './prisma.service';
import { REDIS } from './redis';

/** Background work: Kafka consumer group `ledger` over the order and payment events, plus the outbox relay. */
@Injectable()
export class MessagingRuntime implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = jsonLogger('ledger');
  private relay?: OutboxRelay;
  private consumer?: Consumer;
  private publisher?: MessagePublisher;

  constructor(
    private readonly db: PrismaService,
    private readonly ledger: LedgerService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.WORKERS === 'off') return;
    const cfg = messagingConfig('ledger');
    this.publisher = new MessagePublisher(cfg);
    this.relay = new OutboxRelay(this.db as unknown as SqlDb, this.publisher, this.log);
    this.relay.start();
    this.consumer = await startKafkaConsumer(
      cfg,
      'ledger',
      [Topics.orders, Topics.payments],
      (env) => onceOnly(this.redis, 'ledger', env, (e) => this.ledger.post(e), this.log).then(() => undefined),
      this.log,
    );
  }

  async onApplicationShutdown(): Promise<void> {
    this.relay?.stop();
    await this.consumer?.disconnect();
    await this.publisher?.close();
  }
}
