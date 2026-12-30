import { randomUUID } from 'node:crypto';
import type { Role } from '@tenantforge/shared';
import { and, asc, eq } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import { requireEnv } from '../../src/config/env-file.js';
import { auditLog, memberships, tenants } from '../../src/db/schema.js';

/** Runs `fn` as tf_migrator, which sees every tenant: for arranging data and checking results. */
export async function asMigrator<T>(fn: (db: NodePgDatabase) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: requireEnv('MIGRATION_DATABASE_URL') });
  await client.connect();
  try {
    return await fn(drizzle(client));
  } finally {
    await client.end();
  }
}

export async function emptyDatabase(): Promise<void> {
  await asMigrator((db) => db.execute('truncate table users, tenants cascade'));
}

/** Creates a tenant with these members, given as user id to role. The first member joined first. */
export async function addTenant(
  name: string,
  members: Record<string, Role>,
): Promise<{ id: string; name: string }> {
  return asMigrator(async (db) => {
    const [tenant] = await db
      .insert(tenants)
      .values({ name, slug: `${name.toLowerCase()}-${randomUUID().slice(0, 8)}` })
      .returning({ id: tenants.id, name: tenants.name });
    for (const [userId, role] of Object.entries(members)) {
      await db.insert(memberships).values({ tenantId: tenant!.id, userId, role });
    }
    return tenant!;
  });
}

export async function setRole(tenantId: string, userId: string, role: Role): Promise<void> {
  await asMigrator((db) =>
    db.update(memberships).set({ role }).where(membership(tenantId, userId)),
  );
}

export async function removeMembership(tenantId: string, userId: string): Promise<void> {
  await asMigrator((db) => db.delete(memberships).where(membership(tenantId, userId)));
}

const membership = (tenantId: string, userId: string) =>
  and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId));

/** A tenant's audit entries, oldest first. */
export async function auditEntries(tenantId: string) {
  return asMigrator((db) =>
    db
      .select({
        action: auditLog.action,
        actorUserId: auditLog.actorUserId,
        targetId: auditLog.targetId,
        metadata: auditLog.metadata,
      })
      .from(auditLog)
      .where(eq(auditLog.tenantId, tenantId))
      .orderBy(asc(auditLog.createdAt)),
  );
}
