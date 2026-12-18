import { OutboxRelay, Publisher, SqlDb, SqlTx, jsonLogger } from '../src';

/** In-memory stand-in for the outbox table: enough to check what the relay publishes and marks sent. */
function fakeDb(rows: { id: string; destination: string }[]) {
  const sent = new Set<string>();
  const tx: SqlTx = {
    $queryRawUnsafe: async <T>() =>
      rows
        .filter((r) => !sent.has(r.id))
        .map((r) => ({ ...r, aggregate_id: 'a1', type: 'T', payload: {}, created_at: new Date() })) as T,
    $executeRawUnsafe: async (q: string, ids?: unknown) => {
      if (q.includes('sent_at = now()')) (ids as string[]).forEach((id) => sent.add(id));
      return 0;
    },
  };
  const db: SqlDb = { ...tx, $transaction: (fn) => fn(tx) };
  return { db, sent };
}

describe('OutboxRelay', () => {
  it('publishes unsent rows once and marks them sent', async () => {
    const { db, sent } = fakeDb([{ id: '1', destination: 'kafka:orders.events' }, { id: '2', destination: 'sqs:reserve-funds' }]);
    const published: string[] = [];
    const publisher: Publisher = { publish: async (_d, e) => void published.push(e.id), close: async () => undefined };
    const relay = new OutboxRelay(db, publisher, jsonLogger('test'));
    expect(await relay.tick()).toBe(2);
    expect(await relay.tick()).toBe(0);
    expect(published).toEqual(['1', '2']);
    expect([...sent]).toEqual(['1', '2']);
  });

  it('keeps SQS flowing while Kafka is down and retries Kafka later', async () => {
    const { db, sent } = fakeDb([{ id: 'k1', destination: 'kafka:orders.events' }, { id: 's1', destination: 'sqs:reserve-funds' }]);
    let kafkaUp = false;
    const publisher: Publisher = {
      publish: async (d) => {
        if (d.startsWith('kafka') && !kafkaUp) throw new Error('broker down');
      },
      close: async () => undefined,
    };
    const relay = new OutboxRelay(db, publisher, jsonLogger('test'));
    await expect(relay.tick()).rejects.toThrow('broker down');
    expect([...sent]).toEqual(['s1']);
    kafkaUp = true;
    expect(await relay.tick()).toBe(1);
    expect([...sent].sort()).toEqual(['k1', 's1']);
  });
});
