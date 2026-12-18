import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { JwtAuthGuard, ROLES_KEY } from '../src';

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const keys = createLocalJWKSet({ keys: [jwk] });
  const sign = (roles: string[]) =>
    new SignJWT({ realm_access: { roles } })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer('http://keycloak:8080/auth/realms/saga')
      .setExpirationTime('5m')
      .sign(privateKey);
  return { keys, sign };
}

function context(token: string, roles: string[]): { ctx: ExecutionContext; reflector: Reflector } {
  const handler = () => undefined;
  Reflect.defineMetadata(ROLES_KEY, roles, handler);
  const req = { headers: { authorization: `Bearer ${token}` } };
  const ctx = {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { ctx, reflector: new Reflector() };
}

describe('JwtAuthGuard', () => {
  it('lets a token with the required role through', async () => {
    const { keys, sign } = await setup();
    const { ctx, reflector } = context(await sign(['payments:write']), ['payments:write']);
    await expect(new JwtAuthGuard(reflector, keys).canActivate(ctx)).resolves.toBe(true);
  });

  it('rejects a token without payments:write with 403', async () => {
    const { keys, sign } = await setup();
    const { ctx, reflector } = context(await sign(['payments:read']), ['payments:write']);
    await expect(new JwtAuthGuard(reflector, keys).canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
