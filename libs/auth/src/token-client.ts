/** OAuth 2.0 client credentials against Keycloak, for service-to-service calls. Caches the token until shortly before expiry. */
export class TokenClient {
  private token?: { value: string; expiresAt: number };

  constructor(
    private readonly tokenUrl = process.env.KEYCLOAK_TOKEN_URL ?? '',
    private readonly clientId = process.env.KEYCLOAK_CLIENT_ID ?? '',
    private readonly clientSecret = process.env.KEYCLOAK_CLIENT_SECRET ?? '',
  ) {}

  async get(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.value;
    const res = await fetch(this.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.clientId,
        client_secret: this.clientSecret,
      }),
    });
    if (!res.ok) throw new Error(`token request failed: ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
    return body.access_token;
  }
}
