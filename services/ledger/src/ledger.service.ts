import { Inject, Injectable } from '@nestjs/common';
import { EventEnvelope, SqlTx, Topics, jsonLogger, outboxMessage, writeOutbox } from '@saga/messaging';
import type Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { PrismaService } from './prisma.service';
import { REDIS } from './redis';

interface Payload {
  orderId: string;
  userId: string;
  amountMinor: number;
}

const BALANCE_KEY = 'ledger:balance';
const log = jsonLogger('ledger');

/** Which accounts each event debits and credits. Every posting is balanced by construction. */
export function postingFor(type: string, p: Payload): { debit: string; credit: string } | null {
  switch (type) {
    case 'FundsReserved':
      return { debit: `customer:${p.userId}`, credit: 'holds' };
    case 'OrderConfirmed':
      return { debit: 'holds', credit: 'merchant:settlement' };
    case 'HoldReleased':
      return { debit: 'holds', credit: `customer:${p.userId}` };
    default:
      return null;
  }
}

@Injectable()
export class LedgerService {
  constructor(
    private readonly db: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Posts the double-entry lines for one event. The (event_id, account) unique key backs up the Redis dedupe. */
  async post(envelope: EventEnvelope): Promise<void> {
    const p = envelope.payload as unknown as Payload;
    const posting = postingFor(envelope.type, p);
    if (!posting) return;
    const lines = [
      { id: randomUUID(), eventId: envelope.id, orderId: p.orderId, account: posting.debit, debitMinor: p.amountMinor, creditMinor: 0 },
      { id: randomUUID(), eventId: envelope.id, orderId: p.orderId, account: posting.credit, debitMinor: 0, creditMinor: p.amountMinor },
    ];
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.ledgerLine.createMany({ data: lines, skipDuplicates: true });
      if (count === 0) return;
      await writeOutbox(tx as unknown as SqlTx, [
        outboxMessage(`kafka:${Topics.ledger}`, 'LedgerPosted', p.orderId, {
          orderId: p.orderId,
          sourceEventId: envelope.id,
          sourceType: envelope.type,
          debit: posting.debit,
          credit: posting.credit,
          amountMinor: p.amountMinor,
        }),
      ]);
    });
    await this.redis.del(BALANCE_KEY);
    log.log('ledger posted', { event: 'ledger.posted', orderId: p.orderId, type: envelope.type, amountMinor: p.amountMinor });
  }

  /** Trial balance, served from a short Redis read cache. */
  async balance(): Promise<{ cache: 'hit' | 'miss'; body: unknown }> {
    const cached = await this.redis.get(BALANCE_KEY);
    if (cached) return { cache: 'hit', body: JSON.parse(cached) };
    const rows = await this.db.$queryRawUnsafe<{ account: string; debits: bigint; credits: bigint; lines: bigint }[]>(
      `SELECT account, COALESCE(SUM(debit_minor),0)::bigint AS debits, COALESCE(SUM(credit_minor),0)::bigint AS credits, COUNT(*)::bigint AS lines
       FROM ledger_lines GROUP BY account ORDER BY account`,
    );
    const accounts = rows.map((r) => ({ account: r.account, debitsMinor: Number(r.debits), creditsMinor: Number(r.credits), lines: Number(r.lines) }));
    const debitsMinor = accounts.reduce((s, a) => s + a.debitsMinor, 0);
    const creditsMinor = accounts.reduce((s, a) => s + a.creditsMinor, 0);
    const body = {
      debitsMinor,
      creditsMinor,
      balanced: debitsMinor === creditsMinor,
      lines: accounts.reduce((s, a) => s + a.lines, 0),
      accounts,
    };
    await this.redis.set(BALANCE_KEY, JSON.stringify(body), 'EX', 5);
    return { cache: 'miss', body };
  }

  async linesFor(orderId: string) {
    const lines = await this.db.ledgerLine.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });
    return { orderId, lines: lines.map((l) => ({ account: l.account, debitMinor: l.debitMinor, creditMinor: l.creditMinor })) };
  }
}
