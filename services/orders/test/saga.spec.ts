import { transition } from '../src/saga/saga';

describe('saga state machine', () => {
  it('runs the happy path PENDING -> FUNDS_RESERVED -> CONFIRMED', () => {
    const reserved = transition('PENDING', 'FundsReserved')!;
    expect(reserved.next).toBe('FUNDS_RESERVED');
    expect(reserved.commands).toEqual(['CaptureFunds']);
    const confirmed = transition('FUNDS_RESERVED', 'FundsCaptured')!;
    expect(confirmed.next).toBe('CONFIRMED');
    expect(confirmed.events).toEqual(['OrderConfirmed']);
  });

  it('compensates a declined capture: release the hold, then cancel', () => {
    const declined = transition('FUNDS_RESERVED', 'PaymentDeclined')!;
    expect(declined.next).toBe('COMPENSATING');
    expect(declined.commands).toEqual(['ReleaseHold']);
    const released = transition('COMPENSATING', 'HoldReleased')!;
    expect(released.next).toBe('CANCELLED');
    expect(released.events).toEqual(['OrderCancelled']);
  });

  it('ignores a late or duplicate reply', () => {
    expect(transition('CONFIRMED', 'FundsReserved')).toBeNull();
  });
});
