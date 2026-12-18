import { Injectable, NotFoundException } from '@nestjs/common';
import {
  EventEnvelope,
  OutboxMessage,
  Queues,
  SnsTopics,
  SqlTx,
  Topics,
  jsonLogger,
  outboxMessage,
  writeOutbox,
} from '@saga/messaging';
import { randomUUID } from 'node:crypto';
import { CardNetwork } from './card-network';
import { PrismaService } from './prisma.service';

interface Command {
  orderId: string;
  userId: string;
  amountMinor: number;
  currency: string;
  cardLast4: string;
}

const log = jsonLogger('payments');

/** Handles the saga commands from SQS. Each result is written as a hold change plus outbox rows in one transaction. */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: PrismaService,
    private readonly cards: CardNetwork,
  ) {}

  async handle(envelope: EventEnvelope): Promise<void> {
    const cmd = envelope.payload as unknown as Command;
    if (envelope.type === 'ReserveFunds') return this.reserve(cmd);
    if (envelope.type === 'CaptureFunds') return this.capture(cmd);
    if (envelope.type === 'ReleaseHold') {
      await this.release(cmd.orderId);
      return;
    }
    log.warn('unknown command', { type: envelope.type });
  }

  private async reserve(cmd: Command): Promise<void> {
    if (await this.db.hold.findUnique({ where: { orderId: cmd.orderId } })) return; // already handled
    const result = await this.cards.authorize(cmd.cardLast4, cmd.amountMinor);
    const status = result.approved ? 'HELD' : 'DECLINED';
    await this.db.$transaction(async (tx) => {
      await tx.hold.create({
        data: {
          id: randomUUID(),
          orderId: cmd.orderId,
          userId: cmd.userId,
          cardLast4: cmd.cardLast4,
          amountMinor: cmd.amountMinor,
          currency: cmd.currency,
          status,
        },
      });
      await writeOutbox(tx as unknown as SqlTx, result.approved ? this.reply('FundsReserved', cmd) : this.declined(cmd, 'reserve', result.reason));
    });
    log.log('reserve handled', { event: 'payments.reserve', orderId: cmd.orderId, status });
  }

  private async capture(cmd: Command): Promise<void> {
    const hold = await this.db.hold.findUnique({ where: { orderId: cmd.orderId } });
    if (hold?.status !== 'HELD') return;
    const result = await this.cards.capture(cmd.cardLast4, cmd.amountMinor);
    await this.db.$transaction(async (tx) => {
      if (result.approved) await tx.hold.update({ where: { orderId: cmd.orderId }, data: { status: 'CAPTURED' } });
      await writeOutbox(tx as unknown as SqlTx, result.approved ? this.reply('FundsCaptured', cmd) : this.declined(cmd, 'capture', result.reason));
    });
    log.log('capture handled', { event: 'payments.capture', orderId: cmd.orderId, approved: result.approved });
  }

  /** Compensation: release a held amount. Also used by the manual release endpoint. */
  async release(orderId: string): Promise<{ orderId: string; status: string }> {
    const hold = await this.db.hold.findUnique({ where: { orderId } });
    if (!hold) throw new NotFoundException(`no hold for order ${orderId}`);
    if (hold.status !== 'HELD') return { orderId, status: hold.status };
    await this.db.$transaction(async (tx) => {
      await tx.hold.update({ where: { orderId }, data: { status: 'RELEASED' } });
      await writeOutbox(tx as unknown as SqlTx, this.reply('HoldReleased', hold));
    });
    log.log('hold released', { event: 'payments.release', orderId });
    return { orderId, status: 'RELEASED' };
  }

  async hold(orderId: string) {
    const hold = await this.db.hold.findUnique({ where: { orderId } });
    if (!hold) throw new NotFoundException(`no hold for order ${orderId}`);
    return { orderId: hold.orderId, status: hold.status, amountMinor: hold.amountMinor, currency: hold.currency, cardLast4: hold.cardLast4 };
  }

  /** A reply goes to the orchestrator over SQS and, as a domain event, to Kafka for the ledger and analytics. */
  private reply(type: string, c: Command): OutboxMessage[] {
    const data = { orderId: c.orderId, userId: c.userId, amountMinor: c.amountMinor, currency: c.currency, cardLast4: c.cardLast4 };
    return [outboxMessage(`kafka:${Topics.payments}`, type, c.orderId, data), outboxMessage(`sqs:${Queues.paymentReplies}`, type, c.orderId, data)];
  }

  /** A decline is fanned out by SNS to the orders and analytics queues, and recorded on Kafka. */
  private declined(c: Command, stage: string, reason?: string): OutboxMessage[] {
    const data = { orderId: c.orderId, userId: c.userId, amountMinor: c.amountMinor, currency: c.currency, stage, reason: reason ?? 'declined' };
    return [outboxMessage(`kafka:${Topics.payments}`, 'PaymentDeclined', c.orderId, data), outboxMessage(`sns:${SnsTopics.paymentEvents}`, 'PaymentDeclined', c.orderId, data)];
  }
}
