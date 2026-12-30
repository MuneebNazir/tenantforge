import { SetMetadata } from '@nestjs/common';
import type { ApiKeyScope, Permission } from '@tenantforge/shared';

/** Who may call a route. Every route declares one; the AuthGuard refuses a route that does not. */
export type Access =
  | { kind: 'public' }
  | { kind: 'login' }
  | { kind: 'member' }
  | { kind: 'permission'; permission: Permission }
  | { kind: 'api_key'; scope?: ApiKeyScope };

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

/** For /v1: any valid API key, whatever its scopes. The session cookie is not accepted. */
export const ApiKeyOnly = () => SetMetadata(ACCESS, { kind: 'api_key' } satisfies Access);

/** For /v1: API keys that have the scope. */
export const RequireScope = (scope: ApiKeyScope) =>
  SetMetadata(ACCESS, { kind: 'api_key', scope } satisfies Access);
