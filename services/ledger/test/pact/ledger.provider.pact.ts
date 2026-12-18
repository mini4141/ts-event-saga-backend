import { verifyProvider } from '../../../../tests/support/provider';
import { LedgerController } from '../../src/ledger.controller';
import { LedgerService } from '../../src/ledger.service';

describe('ledger honours the orders contract', () => {
  it('verifies pacts/orders-ledger.json', async () => {
    const lines = new Map<string, unknown>();
    await verifyProvider({
      provider: 'ledger',
      controller: LedgerController,
      service: LedgerService,
      roles: ['ledger:read'],
      stub: { linesFor: async (orderId: string) => lines.get(orderId) },
      stateHandlers: {
        'ledger lines exist for the order': async (params) => {
          const orderId = String(params?.orderId);
          lines.set(orderId, {
            orderId,
            lines: [
              { account: 'customer:demo', debitMinor: 1250, creditMinor: 0 },
              { account: 'holds', debitMinor: 0, creditMinor: 1250 },
            ],
          });
        },
      },
    });
  });
});
