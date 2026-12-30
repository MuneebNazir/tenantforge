import type { Role } from './roles.js';

export const PERMISSIONS = [
  'tenant:read',
  'tenant:update',
  'tenant:delete',
  'members:read',
  'members:update',
  'members:remove',
  // Changing or removing an OWNER, granting OWNER, and handling invitations to become OWNER.
  'owners:manage',
  'invitations:read',
  'invitations:create',
  'invitations:revoke',
  'api_keys:read',
  'api_keys:create',
  'api_keys:rotate',
  'api_keys:revoke',
  'projects:read',
  'projects:create',
  'projects:update',
  'projects:delete',
  'usage:read',
  'audit_log:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MEMBER_PERMISSIONS = [
  'tenant:read',
  'members:read',
  'projects:read',
  'projects:create',
  'projects:update',
  'projects:delete',
  'usage:read',
] as const satisfies readonly Permission[];

const ADMIN_PERMISSIONS = [
  ...MEMBER_PERMISSIONS,
  'tenant:update',
  'members:update',
  'members:remove',
  'invitations:read',
  'invitations:create',
  'invitations:revoke',
  'api_keys:read',
  'api_keys:create',
  'api_keys:rotate',
  'api_keys:revoke',
  'audit_log:read',
] as const satisfies readonly Permission[];

/** The single source of truth for what each role may do. */
export const ROLE_PERMISSIONS: Readonly<Record<Role, ReadonlySet<Permission>>> = {
  OWNER: new Set(PERMISSIONS),
  ADMIN: new Set(ADMIN_PERMISSIONS),
  MEMBER: new Set(MEMBER_PERMISSIONS),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}
