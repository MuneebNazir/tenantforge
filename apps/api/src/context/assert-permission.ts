import { ForbiddenException } from '@nestjs/common';
import { hasPermission, type Permission, type Role } from '@tenantforge/shared';

/** For the PermissionGuard, and for services when the rule depends on the data. */
export function assertPermission(role: Role, permission: Permission): void {
  if (!hasPermission(role, permission)) {
    throw new ForbiddenException(
      permission === 'owners:manage'
        ? 'Only an owner can manage owners'
        : 'Your role does not allow this',
      { errorCode: 'PERMISSION_DENIED' },
    );
  }
}
