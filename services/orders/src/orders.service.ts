import { Injectable, NotFoundException } from '@nestjs/common';
import {
  EventEnvelope,
  OutboxMessage,
  Queues,
  SqlTx,
  Topics,
  jsonLogger,
  outboxMessage,
  writeOutbox,
} from '@saga/messaging';
import { randomUUID } from 'node:crypto';
import { PrismaService } from './prisma.service';
import { SagaInput, SagaState, StepName, isSagaInput, transition } from './saga/saga';

export interface PlaceOrder {
  amountMinor: number;
  currency: string;
  cardLast4: string;
}

const log = jsonLogger('orders');

@Injectable()
export class OrdersService {
  constructor(private readonly db: PrismaService) {}

  /** Business row, first saga step and both outbox rows (Kafka event + SQS command) in one transaction. */
  async place(userId: string, input: PlaceOrder) {
    const id = randomUUID();
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.order.create({
        data: { id, userId, amountMinor: input.amountMinor, currency: input.currency, cardLast4: input.cardLast4, status: 'PENDING' },
      });
      await tx.sagaStep.create({ data: { orderId: id, step: 'RESERVE_FUNDS', status: 'STARTED', startedAt: now, updatedAt: now } });
      const data = { orderId: id, userId, ...input };
      await writeOutbox(tx as unknown as SqlTx, [
        outboxMessage(`kafka:${Topics.orders}`, 'OrderPlaced', id, data),
        outboxMessage(`sqs:${Queues.reserveFunds}`, 'ReserveFunds', id, data),
      ]);
    });
    log.log('order placed', { event: 'order.placed', orderId: id, amountMinor: input.amountMinor });
    return { id, status: 'PENDING' as SagaState };
  }

  /** Applies a payment reply or event to the saga. Locks the order row so concurrent replies serialise. */
  async apply(envelope: EventEnvelope): Promise<void> {
    if (!isSagaInput(envelope.type)) return;
    const input: SagaInput = envelope.type;
    const orderId = String(envelope.payload.orderId);
    await this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRawUnsafe<{ status: SagaState; user_id: string; amount_minor: number; currency: string; card_last4: string }[]>(
        'SELECT status, user_id, amount_minor, currency, card_last4 FROM orders WHERE id = $1::uuid FOR UPDATE',
        orderId,
      );
      const order = rows[0];
      if (!order) throw new Error(`unknown order ${orderId}`);
      const t = transition(order.status, input);
      if (!t) {
        log.warn('saga input ignored in this state', { event: 'saga.ignored', orderId, state: order.status, input });
        return;
      }
      const now = new Date();
      const out: OutboxMessage[] = [];
      for (const c of t.complete) {
        const existing = await tx.sagaStep.findUnique({ where: { orderId_step: { orderId, step: c.step } } });
        const startedAt = existing?.startedAt ?? now;
        await tx.sagaStep.upsert({
          where: { orderId_step: { orderId, step: c.step } },
          create: { orderId, step: c.step, status: c.status, startedAt, updatedAt: now },
          update: { status: c.status, updatedAt: now },
        });
        out.push(
          outboxMessage(`kafka:${Topics.orders}`, 'SagaStepCompleted', orderId, {
            orderId,
            step: c.step,
            status: c.status,
            ms: now.getTime() - startedAt.getTime(),
          }),
        );
      }
      for (const step of t.start) {
        await tx.sagaStep.create({ data: { orderId, step: step as StepName, status: 'STARTED', startedAt: now, updatedAt: now } });
      }
      const data = { orderId, userId: order.user_id, amountMinor: order.amount_minor, currency: order.currency, cardLast4: order.card_last4 };
      for (const c of t.commands) {
        const queue = c === 'CaptureFunds' ? Queues.captureFunds : Queues.releaseHold;
        out.push(outboxMessage(`sqs:${queue}`, c, orderId, data));
      }
      for (const e of t.events) out.push(outboxMessage(`kafka:${Topics.orders}`, e, orderId, data));
      await tx.order.update({ where: { id: orderId }, data: { status: t.next } });
      await writeOutbox(tx as unknown as SqlTx, out);
      log.log('saga transition', { event: 'saga.transition', orderId, from: order.status, input, to: t.next, commands: t.commands });
    });
  }

  list(limit: number) {
    return this.db.order.findMany({ orderBy: { createdAt: 'desc' }, take: Math.min(limit, 200) });
  }

  async get(id: string) {
    const order = await this.db.order.findUnique({ where: { id }, include: { steps: { orderBy: { startedAt: 'asc' } } } });
    if (!order) throw new NotFoundException(`order ${id} not found`);
    return order;
  }
}
