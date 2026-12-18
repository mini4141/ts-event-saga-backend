import { createClient } from '@clickhouse/client';
import { AuthError, remoteKeys, verifyBearer } from '@saga/auth';
import { EventEnvelope, Queues, SqsConsumer, Topics, jsonLogger, messagingConfig, startKafkaConsumer } from '@saga/messaging';
import { IncomingMessage, ServerResponse, createServer } from 'node:http';

/**
 * Analytics sink: every Kafka event (and the SNS-fanned payment declines from SQS) lands in ClickHouse.
 * `SagaStepCompleted` events also go to `saga_steps`, which drives the p50/p95 step report.
 * ReplacingMergeTree keyed on the event id absorbs redeliveries; queries read with FINAL.
 */
const log = jsonLogger('analytics-sink');
const ch = createClient({
  url: process.env.CLICKHOUSE_URL ?? 'http://localhost:8123',
  username: process.env.CLICKHOUSE_USER ?? 'default',
  password: process.env.CLICKHOUSE_PASSWORD ?? '',
  database: 'default',
});
const keys = remoteKeys();

async function migrate(): Promise<void> {
  await ch.command({
    query: `CREATE TABLE IF NOT EXISTS events (
      event_id UUID, type LowCardinality(String), aggregate_id String, source LowCardinality(String), ts DateTime64(3, 'UTC')
    ) ENGINE = ReplacingMergeTree ORDER BY (source, type, event_id)`,
  });
  await ch.command({
    query: `CREATE TABLE IF NOT EXISTS saga_steps (
      event_id UUID, order_id UUID, step LowCardinality(String), status LowCardinality(String), ms UInt32, ts DateTime64(3, 'UTC')
    ) ENGINE = ReplacingMergeTree ORDER BY (order_id, step, event_id)`,
  });
}

const chTime = (iso: string) => iso.replace('T', ' ').replace('Z', '');

async function record(env: EventEnvelope, source: string): Promise<void> {
  const ts = chTime(env.occurredAt);
  await ch.insert({
    table: 'events',
    values: [{ event_id: env.id, type: env.type, aggregate_id: env.aggregateId, source, ts }],
    format: 'JSONEachRow',
  });
  if (env.type === 'SagaStepCompleted') {
    const p = env.payload as { orderId: string; step: string; status: string; ms: number };
    await ch.insert({
      table: 'saga_steps',
      values: [{ event_id: env.id, order_id: p.orderId, step: p.step, status: p.status, ms: Math.max(0, Math.round(p.ms)), ts }],
      format: 'JSONEachRow',
    });
  }
}

async function query<T>(sql: string, params: Record<string, unknown> = {}): Promise<T[]> {
  const rs = await ch.query({ query: sql, query_params: params, format: 'JSONEachRow' });
  return rs.json<T>();
}

const routes: Record<string, (url: URL) => Promise<unknown>> = {
  '/api/analytics/steps': () =>
    query(`SELECT step, status, count() AS n, round(quantile(0.5)(ms)) AS p50_ms, round(quantile(0.95)(ms)) AS p95_ms, max(ms) AS max_ms
           FROM saga_steps FINAL GROUP BY step, status ORDER BY step, status`),
  '/api/analytics/events': () =>
    query(`SELECT source, type, count() AS n FROM events FINAL GROUP BY source, type ORDER BY source, type`),
  '/api/analytics/timeline': (url) =>
    query(`SELECT step, status, ms, toString(ts) AS ts FROM saga_steps FINAL WHERE order_id = {id:UUID} ORDER BY ts`, {
      id: url.searchParams.get('orderId'),
    }),
};

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://local');
  const json = (status: number, body: unknown): void => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (url.pathname === '/healthz') return json(200, { status: 'ok' });
  const route = routes[url.pathname];
  if (!route || req.method !== 'GET') return json(404, { message: 'not found' });
  try {
    await verifyBearer(req.headers.authorization, ['analytics:read'], keys);
    json(200, await route(url));
  } catch (err) {
    if (err instanceof AuthError) return json(err.status, { message: err.message });
    log.error('query failed', { error: err instanceof Error ? err.message : String(err) });
    json(500, { message: 'query failed' });
  }
}

async function main(): Promise<void> {
  await migrate();
  const cfg = messagingConfig('analytics-sink');
  await startKafkaConsumer(cfg, 'analytics', [Topics.orders, Topics.payments, Topics.ledger], (e) => record(e, 'kafka'), log);
  new SqsConsumer(cfg, Queues.analyticsPaymentEvents, (e) => record(e, 'sns'), log).start();
  const port = Number(process.env.PORT ?? 3004);
  createServer((req, res) => void handle(req, res)).listen(port, () => log.log('analytics sink listening', { port }));
}

main().catch((err) => {
  log.error('analytics sink failed to start', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
