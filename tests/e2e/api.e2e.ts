import { expect, test } from '@playwright/test';
import { env, serviceToken } from './helpers';

test('a declined capture compensates: hold released, order CANCELLED', async ({ request }) => {
  const token = await serviceToken(request, 'test-runner', env('TEST_RUNNER_SECRET'));
  const headers = { authorization: `Bearer ${token}` };
  const placed = await request.post('/api/orders', { headers, data: { amountMinor: 4200, currency: 'EUR', cardLast4: '0002' } });
  expect(placed.status()).toBe(201);
  const { id } = await placed.json();
  await expect
    .poll(async () => (await (await request.get(`/api/orders/${id}`, { headers })).json()).status, { timeout: 30_000 })
    .toBe('CANCELLED');
  const order = await (await request.get(`/api/orders/${id}?expand=payment`, { headers })).json();
  expect(order.steps.map((s: { step: string; status: string }) => `${s.step}:${s.status}`)).toEqual(
    expect.arrayContaining(['CAPTURE_FUNDS:FAILED', 'RELEASE_HOLD:DONE', 'CANCEL_ORDER:DONE']),
  );
  expect(order.hold.status).toBe('RELEASED');
});

test('payments rejects a token without payments:write with 403', async ({ request }) => {
  const writer = await serviceToken(request, 'test-runner', env('TEST_RUNNER_SECRET'));
  const reader = await serviceToken(request, 'readonly-client', env('READONLY_SECRET'));
  const placed = await request.post('/api/orders', { headers: { authorization: `Bearer ${writer}` }, data: { amountMinor: 1500, currency: 'EUR', cardLast4: '4242' } });
  const { id } = await placed.json();
  const denied = await request.post(`/api/payments/holds/${id}/release`, { headers: { authorization: `Bearer ${reader}` } });
  expect(denied.status()).toBe(403);
  const noToken = await request.get(`/api/payments/holds/${id}`);
  expect(noToken.status()).toBe(401);
});
