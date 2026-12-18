import Ajv from 'ajv';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { postingFor } from '../src/ledger.service';

describe('ledger postings', () => {
  it('debits and credits different accounts for every handled event', () => {
    const p = { orderId: 'o1', userId: 'u1', amountMinor: 500 };
    for (const type of ['FundsReserved', 'OrderConfirmed', 'HoldReleased']) {
      const posting = postingFor(type, p)!;
      expect(posting.debit).not.toEqual(posting.credit);
    }
    expect(postingFor('OrderPlaced', p)).toBeNull();
  });

  it('accepts a FundsReserved event that matches the published JSON schema', () => {
    const schema = JSON.parse(readFileSync(join(__dirname, '../../../contracts/funds-reserved.schema.json'), 'utf8'));
    const validate = new Ajv().compile(schema);
    const event = {
      id: '6f1c2a7e-3a51-4bde-9a43-0b7e0b7f5d10',
      type: 'FundsReserved',
      aggregateId: '0f8b1e7a-8b7c-4a43-9f61-2f9b3a7d6c11',
      occurredAt: '2026-12-18T10:00:00.000Z',
      payload: { orderId: '0f8b1e7a-8b7c-4a43-9f61-2f9b3a7d6c11', userId: 'demo', amountMinor: 1250, currency: 'EUR', cardLast4: '4242' },
    };
    expect(validate(event)).toBe(true);
  });
});
