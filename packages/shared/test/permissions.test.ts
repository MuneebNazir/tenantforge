import { describe, expect, it } from '@jest/globals';
import { hasPermission, type Permission, PERMISSIONS, type Role, ROLES } from '../src/index.js';

// Written out by hand, not derived from the matrix: a change to a role has to be made twice.
// The Record type makes a missing permission a compile error.
const EXPECTED: Record<Permission, Record<Role, boolean>> = {
  'tenant:read': { OWNER: true, ADMIN: true, MEMBER: true },
  'tenant:update': { OWNER: true, ADMIN: true, MEMBER: false },
  'tenant:delete': { OWNER: true, ADMIN: false, MEMBER: false },
  'members:read': { OWNER: true, ADMIN: true, MEMBER: true },
  'members:update': { OWNER: true, ADMIN: true, MEMBER: false },
  'members:remove': { OWNER: true, ADMIN: true, MEMBER: false },
  'owners:manage': { OWNER: true, ADMIN: false, MEMBER: false },
  'invitations:read': { OWNER: true, ADMIN: true, MEMBER: false },
  'invitations:create': { OWNER: true, ADMIN: true, MEMBER: false },
  'invitations:revoke': { OWNER: true, ADMIN: true, MEMBER: false },
  'api_keys:read': { OWNER: true, ADMIN: true, MEMBER: false },
  'api_keys:create': { OWNER: true, ADMIN: true, MEMBER: false },
  'api_keys:rotate': { OWNER: true, ADMIN: true, MEMBER: false },
  'api_keys:revoke': { OWNER: true, ADMIN: true, MEMBER: false },
  'projects:read': { OWNER: true, ADMIN: true, MEMBER: true },
  'projects:create': { OWNER: true, ADMIN: true, MEMBER: true },
  'projects:update': { OWNER: true, ADMIN: true, MEMBER: true },
  'projects:delete': { OWNER: true, ADMIN: true, MEMBER: true },
  'usage:read': { OWNER: true, ADMIN: true, MEMBER: true },
  'audit_log:read': { OWNER: true, ADMIN: true, MEMBER: false },
};

describe('permission matrix', () => {
  it('has an expected value for every permission and role', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...PERMISSIONS].sort());
    for (const cells of Object.values(EXPECTED)) {
      expect(Object.keys(cells).sort()).toEqual([...ROLES].sort());
    }
  });

  const cells = Object.entries(EXPECTED).flatMap(([permission, roles]) =>
    Object.entries(roles).map(([role, allowed]) => ({ permission, role, allowed })),
  ) as { permission: Permission; role: Role; allowed: boolean }[];

  it.each(cells)('$role $permission: $allowed', ({ role, permission, allowed }) => {
    expect(hasPermission(role, permission)).toBe(allowed);
  });
});
