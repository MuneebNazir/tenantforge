import { hasPermission, type Role, ROLES } from '@tenantforge/shared';

/**
 * What the members page offers, by the rules the API enforces: only an owner handles owners, and
 * nobody changes their own role.
 */

const mayTouch = (actor: Role, target: Role) =>
  target !== 'OWNER' || hasPermission(actor, 'owners:manage');

/** The roles this person may give to others, by changing a member or by inviting. */
export const grantableRoles = (actor: Role): Role[] => ROLES.filter((role) => mayTouch(actor, role));

interface Target {
  role: Role;
  isSelf: boolean;
}

export const mayChangeRole = (actor: Role, { role, isSelf }: Target): boolean =>
  !isSelf && hasPermission(actor, 'members:update') && mayTouch(actor, role);

export const mayRemove = (actor: Role, { role, isSelf }: Target): boolean =>
  !isSelf && hasPermission(actor, 'members:remove') && mayTouch(actor, role);

/** `role` is the one that the invitation gives. */
export const mayResend = (actor: Role, role: Role): boolean =>
  hasPermission(actor, 'invitations:create') && mayTouch(actor, role);

export const mayRevoke = (actor: Role, role: Role): boolean =>
  hasPermission(actor, 'invitations:revoke') && mayTouch(actor, role);
