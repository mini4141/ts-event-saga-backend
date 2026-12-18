import { APIRequestContext, expect } from '@playwright/test';

export async function serviceToken(request: APIRequestContext, clientId: string, secret: string): Promise<string> {
  const res = await request.post('/auth/realms/saga/protocol/openid-connect/token', {
    form: { grant_type: 'client_credentials', client_id: clientId, client_secret: secret },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).access_token;
}

export const env = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (load .env first)`);
  return v;
};
