import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import {
  EventEnvelope,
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
import { PaymentsService } from './payments.service';
import { PrismaService } from './prisma.service';
import { REDIS } from './redis';

/** Background work: the outbox relay and one SQS consumer per command queue. */
@Injectable()
export class MessagingRuntime implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = jsonLogger('payments');
  private relay?: OutboxRelay;
  private consumers: SqsConsumer[] = [];
  private publisher?: MessagePublisher;

  constructor(
    private readonly db: PrismaService,
    private readonly payments: PaymentsService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.WORKERS === 'off') return;
    const cfg = messagingConfig('payments');
    this.publisher = new MessagePublisher(cfg);
    this.relay = new OutboxRelay(this.db as unknown as SqlDb, this.publisher, this.log);
    this.relay.start();
    const handle = (env: EventEnvelope) =>
      onceOnly(this.redis, 'payments', env, (e) => this.payments.handle(e), this.log).then(() => undefined);
    this.consumers = [Queues.reserveFunds, Queues.captureFunds, Queues.releaseHold].map((q) => new SqsConsumer(cfg, q, handle, this.log));
    this.consumers.forEach((c) => c.start());
  }

  async onApplicationShutdown(): Promise<void> {
    this.relay?.stop();
    this.consumers.forEach((c) => c.stop());
    await this.publisher?.close();
  }
}
