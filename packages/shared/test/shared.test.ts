import { describe, expect, it } from '@jest/globals';
import {
  createApiKeySchema,
  emailSchema,
  hasPermission,
  PERMISSIONS,
  PLAN_LIMITS,
  planSchema,
  ROLE_PERMISSIONS,
  roleSchema,
  rotateApiKeySchema,
  slugSchema,
} from '../src/index.js';

describe('permission matrix', () => {
  it('gives OWNER every permission', () => {
    expect([...ROLE_PERMISSIONS.OWNER].sort()).toEqual([...PERMISSIONS].sort());
  });

  it('nests roles: MEMBER within ADMIN within OWNER', () => {
    expect(ROLE_PERMISSIONS.MEMBER.isSubsetOf(ROLE_PERMISSIONS.ADMIN)).toBe(true);
    expect(ROLE_PERMISSIONS.ADMIN.isSubsetOf(ROLE_PERMISSIONS.OWNER)).toBe(true);
  });

  it('reserves deleting the tenant for OWNER', () => {
    expect(hasPermission('OWNER', 'tenant:delete')).toBe(true);
    expect(hasPermission('ADMIN', 'tenant:delete')).toBe(false);
  });

  it('keeps MEMBER away from keys, invitations and the audit log', () => {
    expect(hasPermission('MEMBER', 'api_keys:read')).toBe(false);
    expect(hasPermission('MEMBER', 'invitations:create')).toBe(false);
    expect(hasPermission('MEMBER', 'audit_log:read')).toBe(false);
    expect(hasPermission('MEMBER', 'projects:read')).toBe(true);
  });
});

describe('plan limits', () => {
  it('allows 20 requests a minute on FREE and 100 on PRO', () => {
    expect(PLAN_LIMITS.FREE.requestsPerMinute).toBe(20);
    expect(PLAN_LIMITS.PRO.requestsPerMinute).toBe(100);
  });
});

describe('schemas', () => {
  it('normalises emails and rejects malformed ones', () => {
    expect(emailSchema.parse('  Owner@Acme.TEST ')).toBe('owner@acme.test');
    expect(emailSchema.safeParse('not-an-email').success).toBe(false);
  });

  it.each(['acme', 'acme-corp', 'team42'])('accepts the slug %s', (slug) => {
    expect(slugSchema.parse(slug)).toBe(slug);
  });

  it.each(['ab', '-acme', 'acme-', 'acme--corp', 'acme corp'])('rejects the slug "%s"', (slug) => {
    expect(slugSchema.safeParse(slug).success).toBe(false);
  });

  it('rejects unknown roles and plans', () => {
    expect(roleSchema.safeParse('ROOT').success).toBe(false);
    expect(planSchema.safeParse('ENTERPRISE').success).toBe(false);
  });
});

describe('API key input', () => {
  const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

  it('needs a name and at least one known scope, each listed once', () => {
    const valid = { name: 'CI', scopes: ['projects:read'] };
    expect(createApiKeySchema.parse(valid)).toEqual(valid);
    for (const scopes of [[], ['projects:delete'], ['projects:read', 'projects:read']]) {
      expect(createApiKeySchema.safeParse({ ...valid, scopes }).success).toBe(false);
    }
  });

  it('takes an expiry in the future only', () => {
    const parse = (expiresAt: string) =>
      createApiKeySchema.safeParse({ name: 'CI', scopes: ['projects:read'], expiresAt }).success;
    expect(parse(inAnHour())).toBe(true);
    expect(parse(new Date(Date.now() - 1000).toISOString())).toBe(false);
    expect(parse('tomorrow')).toBe(false);
  });

  it('limits the grace period to whole seconds, up to 7 days, and defaults to none', () => {
    expect(rotateApiKeySchema.parse(undefined)).toEqual({ gracePeriodSeconds: 0 });
    expect(rotateApiKeySchema.parse({})).toEqual({ gracePeriodSeconds: 0 });
    expect(rotateApiKeySchema.safeParse({ gracePeriodSeconds: 604_800 }).success).toBe(true);
    for (const gracePeriodSeconds of [-1, 1.5, 604_801, '60', null]) {
      expect(rotateApiKeySchema.safeParse({ gracePeriodSeconds }).success).toBe(false);
    }
  });
});
