import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import {
  MessagePublisher,
  OutboxRelay,
  Queues,
  SqlDb,
  SqsConsumer,
  jsonLogger,
  messagingConfig,
  onceOnly,
} from '@saga/messaging';
import type Redis from 'ioredis';
import { OrdersService } from './orders.service';
import { PrismaService } from './prisma.service';
import { REDIS } from './redis';

/** Background work: the outbox relay and the two SQS consumers (payment replies, SNS-fanned payment events). */
@Injectable()
export class MessagingRuntime implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = jsonLogger('orders');
  private relay?: OutboxRelay;
  private consumers: SqsConsumer[] = [];
  private publisher?: MessagePublisher;

  constructor(
    private readonly db: PrismaService,
    private readonly orders: OrdersService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.WORKERS === 'off') return;
    const cfg = messagingConfig('orders');
    this.publisher = new MessagePublisher(cfg);
    this.relay = new OutboxRelay(this.db as unknown as SqlDb, this.publisher, this.log);
    this.relay.start();
    const handle = (env: Parameters<OrdersService['apply']>[0]) =>
      onceOnly(this.redis, 'orders', env, (e) => this.orders.apply(e), this.log).then(() => undefined);
    this.consumers = [Queues.paymentReplies, Queues.ordersPaymentEvents].map((q) => new SqsConsumer(cfg, q, handle, this.log));
    this.consumers.forEach((c) => c.start());
  }

  async onApplicationShutdown(): Promise<void> {
    this.relay?.stop();
    this.consumers.forEach((c) => c.stop());
    await this.publisher?.close();
  }
}
