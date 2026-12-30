import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS, type Access } from '../context/access.js';
import { assertPermission } from '../context/assert-permission.js';
import { RequestContext } from '../context/request-context.js';

/**
 * Enforces @RequirePermission() with the matrix in packages/shared, and @RequireScope() with the
 * scopes of the API key. Runs after the AuthGuard.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly context: RequestContext,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const access = this.reflector.getAllAndOverride<Access>(ACCESS, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (access.kind === 'permission') {
      assertPermission(this.context.user.role, access.permission);
    }
    if (
      access.kind === 'api_key' &&
      access.scope &&
      !this.context.apiKey.scopes.includes(access.scope)
    ) {
      throw new ForbiddenException(`This API key does not have the scope ${access.scope}`, {
        errorCode: 'MISSING_SCOPE',
      });
    }
    return true;
  }
}
