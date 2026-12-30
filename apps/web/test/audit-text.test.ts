import { describe, expect, it } from '@jest/globals';
import { AUDIT_ACTIONS, type AuditAction, type AuditLogEntry } from '@tenantforge/shared';
import { describeEntry } from '@/lib/audit-text';

const entry = (
  action: AuditAction,
  metadata: Record<string, unknown> = {},
  targetId = 'user-1',
): AuditLogEntry => ({
  id: 'entry',
  action,
  actor: null,
  targetId,
  metadata,
  createdAt: '2026-01-01T00:00:00.000Z',
});
const names = new Map([['user-1', 'Ada']]);

describe('describeEntry', () => {
  it('has words for every action, also without metadata', () => {
    for (const action of AUDIT_ACTIONS) {
      const described = describeEntry(entry(action), names);
      expect(described.action).not.toBe(action);
      expect(described.details).not.toMatch(/undefined|null/);
    }
  });

  it('names people, roles and keys', () => {
    const details = (...args: Parameters<typeof entry>) => describeEntry(entry(...args), names).details;
    expect(details('member.role_changed', { from: 'MEMBER', to: 'ADMIN' })).toBe(
      'Ada: Member → Admin',
    );
    expect(details('member.removed', { role: 'ADMIN' }, 'gone')).toBe('A former member, Admin');
    expect(details('workspace.renamed', { from: 'A', to: 'B' })).toBe('A → B');
    expect(details('invitation.created', { email: 'a@b.test', role: 'OWNER' })).toBe('a@b.test, Owner');
    expect(details('api_key.created', { name: 'CI', prefix: 'tf_live_abcd' })).toBe(
      'CI, tf_live_abcd…',
    );
  });
});
