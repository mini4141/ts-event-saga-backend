import { Injectable } from '@nestjs/common';

export interface CardResult {
  approved: boolean;
  reason?: string;
}

/** Client for the mock card network (services/card-mock). No real card network is ever called. */
@Injectable()
export class CardNetwork {
  private readonly baseUrl = process.env.CARD_NETWORK_URL ?? 'http://localhost:3005';

  authorize(cardLast4: string, amountMinor: number): Promise<CardResult> {
    return this.call('authorize', cardLast4, amountMinor);
  }

  capture(cardLast4: string, amountMinor: number): Promise<CardResult> {
    return this.call('capture', cardLast4, amountMinor);
  }

  private async call(op: string, cardLast4: string, amountMinor: number): Promise<CardResult> {
    const res = await fetch(`${this.baseUrl}/${op}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cardLast4, amountMinor }),
    });
    if (!res.ok) throw new Error(`card network ${op} -> ${res.status}`);
    return (await res.json()) as CardResult;
  }
}
