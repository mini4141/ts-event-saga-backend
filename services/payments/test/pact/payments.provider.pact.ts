import { verifyProvider } from '../../../../tests/support/provider';
import { PaymentsController } from '../../src/payments.controller';
import { PaymentsService } from '../../src/payments.service';

describe('payments honours the orders contract', () => {
  it('verifies pacts/orders-payments.json', async () => {
    const holds = new Map<string, unknown>();
    await verifyProvider({
      provider: 'payments',
      controller: PaymentsController,
      service: PaymentsService,
      roles: ['payments:read'],
      stub: { hold: async (orderId: string) => holds.get(orderId) },
      stateHandlers: {
        'a hold exists for the order': async (params) => {
          const orderId = String(params?.orderId);
          holds.set(orderId, { orderId, status: 'HELD', amountMinor: 1250, currency: 'EUR', cardLast4: '4242' });
        },
      },
    });
  });
});
