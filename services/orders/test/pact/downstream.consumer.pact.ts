import { MatchersV3, PactV4 } from '@pact-foundation/pact';
import type { TokenClient } from '@saga/auth';
import { join } from 'node:path';
import { DownstreamClients } from '../../src/clients';

const { like, eachLike, regex, integer } = MatchersV3;
const dir = join(__dirname, '..', '..', '..', '..', 'pacts');
const ORDER = '0f8b1e7a-8b7c-4a43-9f61-2f9b3a7d6c11';
const tokens = { get: async () => 'consumer-test-token' } as unknown as TokenClient;
const bearer = { authorization: regex('^Bearer .+$', 'Bearer consumer-test-token') };

describe('orders -> payments contract', () => {
  const pact = new PactV4({ consumer: 'orders', provider: 'payments', dir, logLevel: 'warn' });

  it('reads the hold of an order', () =>
    pact
      .addInteraction()
      .given('a hold exists for the order', { orderId: ORDER })
      .uponReceiving('a request for the hold of an order')
      .withRequest('GET', `/api/payments/holds/${ORDER}`, (b) => b.headers(bearer))
      .willRespondWith(200, (b) =>
        b.jsonBody({
          orderId: like(ORDER),
          status: regex('^(HELD|CAPTURED|RELEASED|DECLINED)$', 'HELD'),
          amountMinor: integer(1250),
          currency: like('EUR'),
          cardLast4: like('4242'),
          capturedAt: like('2026-12-18T10:00:00.000Z'),
        }),
      )
      .executeTest(async (server) => {
        const hold = await new DownstreamClients(tokens, server.url, 'unused').hold(ORDER);
        expect(hold).toMatchObject({ orderId: ORDER, status: 'HELD', amountMinor: 1250 });
      }));
});

describe('orders -> ledger contract', () => {
  const pact = new PactV4({ consumer: 'orders', provider: 'ledger', dir, logLevel: 'warn' });

  it('reads the ledger lines of an order', () =>
    pact
      .addInteraction()
      .given('ledger lines exist for the order', { orderId: ORDER })
      .uponReceiving('a request for the ledger lines of an order')
      .withRequest('GET', `/api/ledger/orders/${ORDER}/lines`, (b) => b.headers(bearer))
      .willRespondWith(200, (b) =>
        b.jsonBody({
          orderId: like(ORDER),
          lines: eachLike({ account: like('holds'), debitMinor: integer(0), creditMinor: integer(1250) }),
        }),
      )
      .executeTest(async (server) => {
        const lines = await new DownstreamClients(tokens, 'unused', server.url).ledgerLines(ORDER);
        expect(lines[0]).toMatchObject({ account: 'holds', creditMinor: 1250 });
      }));
});
