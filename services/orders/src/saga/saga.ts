/**
 * The orchestrated saga as a pure state machine. The orders service persists the state in `orders.status` and the
 * step timeline in the `saga` table; this module only decides what happens next.
 *
 *   PENDING --FundsReserved--> FUNDS_RESERVED --FundsCaptured--> CONFIRMED
 *      |                            |
 *   PaymentDeclined           PaymentDeclined --> COMPENSATING --HoldReleased--> CANCELLED
 *      v
 *   CANCELLED (nothing was held)
 */
export type SagaState = 'PENDING' | 'FUNDS_RESERVED' | 'COMPENSATING' | 'CONFIRMED' | 'CANCELLED';
export type SagaInput = 'FundsReserved' | 'FundsCaptured' | 'PaymentDeclined' | 'HoldReleased';
export type StepName = 'RESERVE_FUNDS' | 'CAPTURE_FUNDS' | 'CONFIRM_ORDER' | 'RELEASE_HOLD' | 'CANCEL_ORDER';
export type StepStatus = 'STARTED' | 'DONE' | 'FAILED';
export type Command = 'CaptureFunds' | 'ReleaseHold';
export type DomainEvent = 'OrderConfirmed' | 'OrderCancelled';

export interface Transition {
  next: SagaState;
  complete: { step: StepName; status: Exclude<StepStatus, 'STARTED'> }[];
  start: StepName[];
  commands: Command[];
  events: DomainEvent[];
}

const none = { complete: [], start: [], commands: [], events: [] };

const table: Partial<Record<SagaState, Partial<Record<SagaInput, Transition>>>> = {
  PENDING: {
    FundsReserved: {
      ...none,
      next: 'FUNDS_RESERVED',
      complete: [{ step: 'RESERVE_FUNDS', status: 'DONE' }],
      start: ['CAPTURE_FUNDS'],
      commands: ['CaptureFunds'],
    },
    PaymentDeclined: {
      ...none,
      next: 'CANCELLED',
      complete: [
        { step: 'RESERVE_FUNDS', status: 'FAILED' },
        { step: 'CANCEL_ORDER', status: 'DONE' },
      ],
      events: ['OrderCancelled'],
    },
  },
  FUNDS_RESERVED: {
    FundsCaptured: {
      ...none,
      next: 'CONFIRMED',
      complete: [
        { step: 'CAPTURE_FUNDS', status: 'DONE' },
        { step: 'CONFIRM_ORDER', status: 'DONE' },
      ],
      events: ['OrderConfirmed'],
    },
    PaymentDeclined: {
      ...none,
      next: 'COMPENSATING',
      complete: [{ step: 'CAPTURE_FUNDS', status: 'FAILED' }],
      start: ['RELEASE_HOLD'],
      commands: ['ReleaseHold'],
    },
  },
  COMPENSATING: {
    HoldReleased: {
      ...none,
      next: 'CANCELLED',
      complete: [
        { step: 'RELEASE_HOLD', status: 'DONE' },
        { step: 'CANCEL_ORDER', status: 'DONE' },
      ],
      events: ['OrderCancelled'],
    },
  },
};

/** Returns the transition, or null when the input does not apply in this state (late or duplicate message). */
export function transition(state: SagaState, input: SagaInput): Transition | null {
  return table[state]?.[input] ?? null;
}

export const isSagaInput = (type: string): type is SagaInput =>
  ['FundsReserved', 'FundsCaptured', 'PaymentDeclined', 'HoldReleased'].includes(type);
