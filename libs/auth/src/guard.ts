import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { JWTVerifyGetKey } from 'jose';
import { AuthError, verifyBearer } from './verify';

export const ROLES_KEY = 'roles';
export const PUBLIC_KEY = 'public';
export const JWKS = Symbol('JWKS');

/** Realm roles a route needs, e.g. `@Roles('payments:write')`. */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);
/** Opt a route out of authentication (health checks). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/** Global guard: every route needs a valid Keycloak JWT plus the roles named with `@Roles`. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(JWKS) private readonly keys: JWTVerifyGetKey,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;
    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, targets) ?? [];
    const req = context.switchToHttp().getRequest();
    try {
      req.user = await verifyBearer(req.headers.authorization, roles, this.keys);
      return true;
    } catch (err) {
      if (err instanceof AuthError && err.status === 403) throw new ForbiddenException(err.message);
      throw new UnauthorizedException(err instanceof Error ? err.message : 'unauthorized');
    }
  }
}
