import type { Destination, EventEnvelope, OutboxMessage } from './events';
import type { Log } from './logger';
import type { Publisher } from './publisher';

/** The slice of a Prisma client (or interactive transaction) the outbox needs. */
export interface SqlTx {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}
export interface SqlDb extends SqlTx {
  $transaction<T>(fn: (tx: SqlTx) => Promise<T>, options?: { maxWait?: number; timeout?: number }): Promise<T>;
}

/** Writes outbox rows inside the caller's transaction, next to the business rows. */
export async function writeOutbox(tx: SqlTx, messages: OutboxMessage[]): Promise<void> {
  for (const m of messages) {
    await tx.$executeRawUnsafe(
      'INSERT INTO outbox (id, aggregate_id, type, destination, payload) VALUES ($1::uuid, $2, $3, $4, $5::jsonb)',
      m.id,
      m.aggregateId,
      m.type,
      m.destination,
      JSON.stringify(m.payload),
    );
  }
}

interface OutboxRow {
  id: string;
  aggregate_id: string;
  type: string;
  destination: Destination;
  payload: Record<string, unknown>;
  created_at: Date;
}

export interface RelayOptions {
  batchSize?: number;
  intervalMs?: number;
  maxBackoffMs?: number;
}

/**
 * Polls unsent outbox rows with FOR UPDATE SKIP LOCKED (several replicas can run it), publishes them in order and
 * marks each one sent in the same transaction. When one destination fails (Kafka down), its rows wait while other
 * destinations (SQS commands) keep flowing; the rows sent are committed and the relay backs off exponentially.
 * The failed rows are retried on the next tick, so nothing is lost. A crash between
 * publish and commit can publish a row twice, which the idempotent consumers absorb.
 */
export class OutboxRelay {
  private timer?: NodeJS.Timeout;
  private failures = 0;
  private running = false;
  readonly stats = { published: 0, failedAttempts: 0 };

  constructor(
    private readonly db: SqlDb,
    private readonly publisher: Publisher,
    private readonly log: Log,
    private readonly opts: RelayOptions = {},
  ) {}

  /** One pass. Returns how many rows were published; throws if a publish failed. */
  async tick(): Promise<number> {
    const batch = this.opts.batchSize ?? 50;
    let failure: unknown;
    const sent = await this.db.$transaction(
      async (tx) => {
        const rows = await tx.$queryRawUnsafe<OutboxRow[]>(
          `SELECT id, aggregate_id, type, destination, payload, created_at FROM outbox
           WHERE sent_at IS NULL ORDER BY created_at, id LIMIT $1 FOR UPDATE SKIP LOCKED`,
          batch,
        );
        const ids: string[] = [];
        const blocked = new Set<string>();
        for (const row of rows) {
          // keep order per destination: once a destination fails, its later rows wait for the next tick
          if (blocked.has(row.destination)) continue;
          const envelope: EventEnvelope = {
            id: row.id,
            type: row.type,
            aggregateId: row.aggregate_id,
            occurredAt: row.created_at.toISOString(),
            payload: row.payload,
          };
          try {
            await this.publisher.publish(row.destination, envelope);
            ids.push(row.id);
          } catch (err) {
            failure = err;
            blocked.add(row.destination);
            await tx.$executeRawUnsafe('UPDATE outbox SET attempts = attempts + 1 WHERE id = $1::uuid', row.id);
          }
        }
        if (ids.length) await tx.$executeRawUnsafe('UPDATE outbox SET sent_at = now() WHERE id = ANY($1::uuid[])', ids);
        return ids.length;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    this.stats.published += sent;
    if (failure) throw failure;
    return sent;
  }

  start(): void {
    const base = this.opts.intervalMs ?? 200;
    const loop = async () => {
      if (!this.running) return;
      let delay = base;
      try {
        const n = await this.tick();
        if (this.failures > 0) this.log.log('outbox relay recovered', { event: 'outbox.recovered', afterFailures: this.failures });
        this.failures = 0;
        if (n > 0) delay = 0;
      } catch (err) {
        this.failures += 1;
        this.stats.failedAttempts += 1;
        delay = Math.min(this.opts.maxBackoffMs ?? 5_000, base * 2 ** this.failures);
        this.log.warn('outbox publish failed, backing off', {
          event: 'outbox.publish_failed',
          attempt: this.failures,
          backoffMs: delay,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      this.timer = setTimeout(loop, delay);
    };
    this.running = true;
    this.timer = setTimeout(loop, base);
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }
}
