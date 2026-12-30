import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS, type Access } from '../context/access.js';
import { assertPermission } from '../context/assert-permission.js';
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
    if (access.kind === 'permission') {
      assertPermission(this.context.principal.role, access.permission);
    }
    return true;
  }
}
