import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasPermission } from '@tenantforge/shared';
import { ACCESS, type Access } from '../context/access.js';
import { RequestContext } from '../context/request-context.js';

/** Enforces @RequirePermission() with the matrix in packages/shared. Runs after the AuthGuard. */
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
    if (
      access.kind === 'permission' &&
      !hasPermission(this.context.principal.role, access.permission)
    ) {
      throw new ForbiddenException('Your role does not allow this', {
        errorCode: 'PERMISSION_DENIED',
      });
    }
    return true;
  }
}
