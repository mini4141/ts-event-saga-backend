import { JWTPayload, JWTVerifyGetKey, createRemoteJWKSet, jwtVerify } from 'jose';

export interface Principal extends JWTPayload {
  roles: string[];
  azp?: string;
  preferred_username?: string;
}

export class AuthError extends Error {
  constructor(
    readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
  }
}

/** Keycloak JWKS from `KEYCLOAK_JWKS_URL` (the in-cluster URL; keys are cached by jose). */
export function remoteKeys(): JWTVerifyGetKey {
  const url = process.env.KEYCLOAK_JWKS_URL ?? 'http://localhost:8080/auth/realms/saga/protocol/openid-connect/certs';
  return createRemoteJWKSet(new URL(url), { cooldownDuration: 30_000 });
}

/**
 * Verifies a Keycloak access token and checks realm roles. The issuer host differs between browser tokens (through
 * the gateway) and service tokens (in-cluster), so the issuer is checked by realm path, and the signature by JWKS.
 */
export async function verifyBearer(
  authorization: string | undefined,
  requiredRoles: string[],
  keys: JWTVerifyGetKey,
): Promise<Principal> {
  const realm = process.env.KEYCLOAK_REALM ?? 'saga';
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined;
  if (!token) throw new AuthError(401, 'missing bearer token');
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, keys, { algorithms: ['RS256'] }));
  } catch (err) {
    throw new AuthError(401, `invalid token: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!payload.iss?.endsWith(`/realms/${realm}`)) throw new AuthError(401, 'wrong issuer');
  const roles = ((payload.realm_access as { roles?: string[] } | undefined)?.roles ?? []) as string[];
  const missing = requiredRoles.filter((r) => !roles.includes(r));
  if (missing.length) throw new AuthError(403, `missing role(s): ${missing.join(', ')}`);
  return { ...payload, roles } as Principal;
}
