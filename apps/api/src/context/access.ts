import { SetMetadata } from '@nestjs/common';
import type { Permission } from '@tenantforge/shared';

/** Who may call a route. Every route declares one; the AuthGuard refuses a route that does not. */
export type Access =
  | { kind: 'public' }
  | { kind: 'login' }
  | { kind: 'member' }
  | { kind: 'permission'; permission: Permission };

export const ACCESS = Symbol('ACCESS');

/** No login needed. */
export const Public = () => SetMetadata(ACCESS, { kind: 'public' } satisfies Access);

/** Any signed-in user, also without a workspace. There is no tenant context. */
export const LoginOnly = () => SetMetadata(ACCESS, { kind: 'login' } satisfies Access);

/** Any member of the active tenant, whatever their role. */
export const MemberOnly = () => SetMetadata(ACCESS, { kind: 'member' } satisfies Access);

/** Members of the active tenant whose role has the permission. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(ACCESS, { kind: 'permission', permission } satisfies Access);
