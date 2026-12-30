import { SetMetadata } from '@nestjs/common';
import type { ApiKeyScope, Permission } from '@tenantforge/shared';

/**
 * Where a route without a tenant context gets a tenant from, if it needs one. In none of these does
 * the client decide: an id it sends is looked up among its own memberships.
 *
 * - none: no tenant is involved
 * - own_memberships: all of the user's memberships, or the first of them
 * - requested_membership: the membership the client names, if the user has it
 * - invitation: the invitation that the secret token belongs to
 * - new: the route creates the tenant, with an id made by the server
 */
export type OpenTenantSource =
  | 'none'
  | 'own_memberships'
  | 'requested_membership'
  | 'invitation'
  | 'new';

/** Who may call a route. Every route declares one; the AuthGuard refuses a route that does not. */
export type Access =
  | { kind: 'public'; tenant: OpenTenantSource }
  | { kind: 'login'; tenant: OpenTenantSource }
  | { kind: 'member' }
  | { kind: 'permission'; permission: Permission }
  | { kind: 'api_key'; scope?: ApiKeyScope };

export const ACCESS = Symbol('ACCESS');

/** No login needed. */
export const Public = (tenant: OpenTenantSource) =>
  SetMetadata(ACCESS, { kind: 'public', tenant } satisfies Access);

/** Any signed-in user, also without a workspace. There is no tenant context. */
export const LoginOnly = (tenant: OpenTenantSource) =>
  SetMetadata(ACCESS, { kind: 'login', tenant } satisfies Access);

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
