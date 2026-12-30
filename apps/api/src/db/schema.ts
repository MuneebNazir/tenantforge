import { PLANS, ROLES } from '@tenantforge/shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  customType,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** Created by docker/postgres/init. `existing()` keeps drizzle-kit from trying to create it. */
export const tfApp = pgRole('tf_app').existing();

const citext = customType<{ data: string }>({ dataType: () => 'citext' });
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => timestamptz('created_at').notNull().defaultNow();
// Descending indexes below say NULLS FIRST because that is what ORDER BY ... DESC asks for;
// Drizzle's default (NULLS LAST) would not match and the index could not serve the sort.

export const planEnum = pgEnum('plan', PLANS);
export const roleEnum = pgEnum('role', ROLES);

/*
 * Request context, set per transaction by DbService.
 *
 * current_setting(..., true) is NULL if the setting was never used on this connection, but it is
 * '' once an earlier transaction-local value has ended. NULLIF covers the second case: without it
 * ''::uuid would raise an error on a pooled connection instead of matching no rows.
 */
const currentTenantId = sql`NULLIF(current_setting('app.tenant_id', true), '')::uuid`;
const currentUserId = sql`NULLIF(current_setting('app.user_id', true), '')::uuid`;

/** The standard policy: rows of the current tenant only, for reads and for writes. */
const tenantIsolation = (table: string) =>
  pgPolicy(`${table}_tenant_isolation`, {
    for: 'all',
    to: tfApp,
    using: sql`tenant_id = ${currentTenantId}`,
    withCheck: sql`tenant_id = ${currentTenantId}`,
  });

// ---------------------------------------------------------------------------------------------
// Global tables: no tenant, no RLS. Only GlobalDbService touches them.
// ---------------------------------------------------------------------------------------------

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: citext('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamptz('expires_at').notNull(),
    revokedAt: timestamptz('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('refresh_tokens_user_id_idx').on(t.userId),
    index('refresh_tokens_family_id_idx').on(t.familyId),
  ],
);

// ---------------------------------------------------------------------------------------------
// Tenant tables: RLS on every one. A new table here needs .enableRLS() and a policy;
// test/db/catalog.test.ts fails otherwise.
// ---------------------------------------------------------------------------------------------

export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    slug: citext('slug').notNull().unique(),
    plan: planEnum('plan').notNull().default('FREE'),
    createdAt: createdAt(),
  },
  () => [
    // The membership branch applies only when no tenant is set (DbService.withUser). Otherwise a
    // user's other workspaces would be visible inside withTenant.
    pgPolicy('tenants_select', {
      for: 'select',
      to: tfApp,
      using: sql`id = ${currentTenantId} OR (${currentTenantId} IS NULL AND EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = tenants.id AND m.user_id = ${currentUserId}))`,
    }),
    pgPolicy('tenants_insert', {
      for: 'insert',
      to: tfApp,
      withCheck: sql`id = ${currentTenantId}`,
    }),
    pgPolicy('tenants_update', {
      for: 'update',
      to: tfApp,
      using: sql`id = ${currentTenantId}`,
      withCheck: sql`id = ${currentTenantId}`,
    }),
    pgPolicy('tenants_delete', {
      for: 'delete',
      to: tfApp,
      using: sql`id = ${currentTenantId}`,
    }),
  ],
).enableRLS();

const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' });

export const memberships = pgTable(
  'memberships',
  {
    tenantId: tenantId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: roleEnum('role').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId] }),
    index('memberships_user_id_idx').on(t.userId),
    tenantIsolation('memberships'),
    // "My workspaces": a user's own memberships, only when no tenant is set.
    pgPolicy('memberships_select_own', {
      for: 'select',
      to: tfApp,
      using: sql`${currentTenantId} IS NULL AND user_id = ${currentUserId}`,
    }),
  ],
).enableRLS();

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantId(),
    email: citext('email').notNull(),
    role: roleEnum('role').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => users.id),
    expiresAt: timestamptz('expires_at').notNull(),
    acceptedAt: timestamptz('accepted_at'),
    revokedAt: timestamptz('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('invitations_tenant_id_email_pending_idx')
      .on(t.tenantId, t.email)
      .where(sql`accepted_at IS NULL AND revoked_at IS NULL`),
    index('invitations_tenant_id_created_at_idx').on(t.tenantId, t.createdAt.desc().nullsFirst()),
    tenantIsolation('invitations'),
  ],
).enableRLS();

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    scopes: text('scopes').array().notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    expiresAt: timestamptz('expires_at'),
    revokedAt: timestamptz('revoked_at'),
    lastUsedAt: timestamptz('last_used_at'),
    rotatedFrom: uuid('rotated_from'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('api_keys_tenant_id_id_unique').on(t.tenantId, t.id),
    index('api_keys_tenant_id_created_at_idx').on(t.tenantId, t.createdAt.desc().nullsFirst()),
    // Composite, so a key can only be rotated from a key of the same tenant.
    foreignKey({
      name: 'api_keys_rotated_from_fk',
      columns: [t.tenantId, t.rotatedFrom],
      foreignColumns: [t.tenantId, t.id],
    }),
    tenantIsolation('api_keys'),
  ],
).enableRLS();

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    // The user or the API key that created it: always exactly one of the two.
    createdBy: uuid('created_by').references(() => users.id),
    createdByApiKeyId: uuid('created_by_api_key_id'),
    createdAt: createdAt(),
    updatedAt: timestamptz('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('projects_tenant_id_id_unique').on(t.tenantId, t.id),
    check('projects_one_creator', sql`num_nonnulls(created_by, created_by_api_key_id) = 1`),
    foreignKey({
      name: 'projects_created_by_api_key_fk',
      columns: [t.tenantId, t.createdByApiKeyId],
      foreignColumns: [apiKeys.tenantId, apiKeys.id],
    }),
    index('projects_tenant_id_created_at_idx').on(t.tenantId, t.createdAt.desc().nullsFirst()),
    tenantIsolation('projects'),
  ],
).enableRLS();

export const usageRollups = pgTable(
  'usage_rollups',
  {
    tenantId: tenantId(),
    apiKeyId: uuid('api_key_id'),
    bucketStart: timestamptz('bucket_start').notNull(),
    allowed: bigint('allowed', { mode: 'number' }).notNull().default(0),
    blocked: bigint('blocked', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    // NULLS NOT DISTINCT: one row per bucket for requests without a key, so upserts work.
    unique('usage_rollups_bucket_unique')
      .on(t.tenantId, t.bucketStart, t.apiKeyId)
      .nullsNotDistinct(),
    foreignKey({
      name: 'usage_rollups_api_key_fk',
      columns: [t.tenantId, t.apiKeyId],
      foreignColumns: [apiKeys.tenantId, apiKeys.id],
    }).onDelete('cascade'),
    tenantIsolation('usage_rollups'),
  ],
).enableRLS();

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantId(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetId: text('target_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_log_tenant_id_created_at_idx').on(t.tenantId, t.createdAt.desc().nullsFirst()),
    tenantIsolation('audit_log'),
  ],
).enableRLS();
