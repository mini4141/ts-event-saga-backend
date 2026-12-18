import { INestApplication, Type } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Verifier } from '@pact-foundation/pact';
import { JWKS, JwtAuthGuard } from '@saga/auth';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { join } from 'node:path';

/**
 * Boots one service's controller with its real JWT guard (keys from a local JWKS) and a stubbed domain service,
 * then replays the consumer's pact against it. The request filter swaps in a token carrying the given roles.
 */
export async function verifyProvider(opts: {
  provider: string;
  controller: Type<unknown>;
  service: Type<unknown>;
  stub: Record<string, unknown>;
  roles: string[];
  stateHandlers: Record<string, (params?: Record<string, unknown>) => Promise<void>>;
}): Promise<void> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'pact', alg: 'RS256' };
  const token = await new SignJWT({ realm_access: { roles: opts.roles }, azp: 'orders-svc' })
    .setProtectedHeader({ alg: 'RS256', kid: 'pact' })
    .setIssuer('http://keycloak:8080/auth/realms/saga')
    .setExpirationTime('10m')
    .sign(privateKey);

  const moduleRef = await Test.createTestingModule({
    controllers: [opts.controller],
    providers: [
      { provide: opts.service, useValue: opts.stub },
      { provide: JWKS, useValue: createLocalJWKSet({ keys: [jwk] }) },
      { provide: APP_GUARD, useClass: JwtAuthGuard },
    ],
  }).compile();
  const app: INestApplication = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();
  try {
    await new Verifier({
      provider: opts.provider,
      providerBaseUrl: url.replace('[::1]', '127.0.0.1'),
      pactUrls: [join(__dirname, '..', '..', 'pacts', `orders-${opts.provider}.json`)],
      stateHandlers: opts.stateHandlers,
      requestFilter: (req, _res, next) => {
        req.headers.authorization = `Bearer ${token}`;
        next();
      },
      logLevel: 'warn',
    }).verifyProvider();
  } finally {
    await app.close();
  }
}
