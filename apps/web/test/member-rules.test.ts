import { describe, expect, it } from '@jest/globals';
import {
  grantableRoles,
  mayChangeRole,
  mayRemove,
  mayResend,
  mayRevoke,
} from '@/lib/member-rules';

describe('member rules', () => {
  it('lets only an owner give the owner role', () => {
    expect(grantableRoles('OWNER')).toEqual(['OWNER', 'ADMIN', 'MEMBER']);
    expect(grantableRoles('ADMIN')).toEqual(['ADMIN', 'MEMBER']);
  });

  it.each([
    { actor: 'OWNER', role: 'OWNER', allowed: true },
    { actor: 'OWNER', role: 'MEMBER', allowed: true },
    { actor: 'ADMIN', role: 'OWNER', allowed: false },
    { actor: 'ADMIN', role: 'ADMIN', allowed: true },
    { actor: 'ADMIN', role: 'MEMBER', allowed: true },
    { actor: 'MEMBER', role: 'OWNER', allowed: false },
    { actor: 'MEMBER', role: 'MEMBER', allowed: false },
  ] as const)('$actor handling $role: $allowed', ({ actor, role, allowed }) => {
    for (const rule of [mayChangeRole, mayRemove]) {
      expect(rule(actor, { role, isSelf: false })).toBe(allowed);
      expect(rule(actor, { role, isSelf: true })).toBe(false);
    }
    expect(mayResend(actor, role)).toBe(allowed);
    expect(mayRevoke(actor, role)).toBe(allowed);
  });
});
