import { Injectable } from '@nestjs/common';
import { TokenClient } from '@saga/auth';

export interface HoldView {
  orderId: string;
  status: string;
  amountMinor: number;
  currency: string;
  cardLast4: string;
}

export interface LedgerLineView {
  account: string;
  debitMinor: number;
  creditMinor: number;
}

/** HTTP clients the orders service uses (the Pact consumer side): payments and ledger, with a service token. */
@Injectable()
export class DownstreamClients {
  constructor(
    private readonly tokens: TokenClient,
    private readonly paymentsUrl = process.env.PAYMENTS_URL ?? 'http://localhost:3002',
    private readonly ledgerUrl = process.env.LEDGER_URL ?? 'http://localhost:3003',
  ) {}

  async hold(orderId: string): Promise<HoldView | null> {
    return this.get<HoldView>(`${this.paymentsUrl}/api/payments/holds/${orderId}`);
  }

  async ledgerLines(orderId: string): Promise<LedgerLineView[]> {
    const body = await this.get<{ orderId: string; lines: LedgerLineView[] }>(`${this.ledgerUrl}/api/ledger/orders/${orderId}/lines`);
    return body?.lines ?? [];
  }

  private async get<T>(url: string): Promise<T | null> {
    const res = await fetch(url, { headers: { authorization: `Bearer ${await this.tokens.get()}`, accept: 'application/json' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
    return (await res.json()) as T;
  }
}
