import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Plan, Role } from '@tenantforge/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import { Client } from 'pg';
import { requireEnv } from '../../src/config/env-file.js';
import { auditLog, memberships, tenants } from '../../src/db/schema.js';

export type MigratorTx = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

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

/** Empties the test database, and the test Redis with its counters and rate limits. */
export async function emptyDatabase(): Promise<void> {
  await Promise.all([
    // Everything else goes with these two. TRUNCATE would make new files for every table each time,
    // and waiting for the disk took seconds now and then.
    asMigrator((db) => db.execute('delete from tenants; delete from users')),
    withRedis((redis) => redis.flushdb()),
  ]);
}

/** Runs `fn` with a connection of its own to the test Redis. */
export async function withRedis<T>(fn: (redis: Redis) => Promise<T>): Promise<T> {
  const redis = new Redis(requireEnv('REDIS_URL'));
  try {
    return await fn(redis);
  } finally {
    redis.disconnect();
  }
}

export interface TenantTable {
  name: string;
  rls: boolean;
  policies: number;
}

/** `tenants` and every table with a tenant_id, from the Postgres catalogs, as tf_app sees them. */
export async function tenantTables(): Promise<TenantTable[]> {
  const client = new Client({ connectionString: requireEnv('DATABASE_URL') });
  await client.connect();
  try {
    const { rows } = await client.query<TenantTable>(`
      SELECT c.oid::regclass::text AS name,
             c.relrowsecurity AS rls,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p')
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND (
          (n.nspname = 'public' AND c.relname = 'tenants')
          OR EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
          )
        )
      ORDER BY 1`);
    return rows;
  } finally {
    await client.end();
  }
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

export async function setPlan(tenantId: string, plan: Plan): Promise<void> {
  await asMigrator((db) => db.update(tenants).set({ plan }).where(eq(tenants.id, tenantId)));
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

/** Each user's role in a tenant. */
export async function rolesIn(tenantId: string): Promise<Record<string, Role>> {
  const rows = await asMigrator((db) =>
    db
      .select({ userId: memberships.userId, role: memberships.role })
      .from(memberships)
      .where(eq(memberships.tenantId, tenantId)),
  );
  return Object.fromEntries(rows.map((row) => [row.userId, row.role]));
}

/**
 * Makes requests race for certain. Holds a lock on the rows `lock` selects, starts the requests,
 * waits until each one is blocked in its own database connection, then lets them all go at once.
 */
export async function raceForLock<T>(
  lock: (tx: MigratorTx) => Promise<unknown>,
  requests: (() => PromiseLike<T>)[],
): Promise<T[]> {
  // tf_app may read the wait state of its own sessions only, so this looks as tf_app.
  const observer = new Client({ connectionString: requireEnv('DATABASE_URL') });
  await observer.connect();
  try {
    return await asMigrator(async (db) => {
      const running = await db.transaction(async (tx) => {
        await lock(tx);
        const started = Promise.all(requests.map((send) => send()));
        started.catch(() => undefined); // Reported by the await below.
        const deadline = Date.now() + 5_000;
        for (;;) {
          const { rows } = await drizzle(observer).execute(sql`
            select pid from pg_stat_activity
            where datname = current_database() and usename = 'tf_app' and wait_event_type = 'Lock'`);
          if (rows.length === requests.length) break;
          if (Date.now() > deadline) {
            throw new Error(`Only ${rows.length} of ${requests.length} requests were blocked`);
          }
          await sleep(5);
        }
        // Wrapped, because returning the promise itself would wait for it before the commit.
        return { started };
      });
      return running.started;
    });
  } finally {
    await observer.end();
  }
}

/**
 * Has requests with an API key in progress at the same time for certain. They are held where the API
 * looks up the key, until `allArrived` says so; then they are let go together.
 */
export async function releaseTogether<T>(
  send: () => Promise<T>,
  allArrived: () => boolean,
): Promise<T> {
  return asMigrator(async (db) => {
    const running = await db.transaction(async (tx) => {
      await tx.execute('lock table api_keys in access exclusive mode');
      const responses = send();
      responses.catch(() => undefined); // Reported by the await below.
      const deadline = Date.now() + 4_000;
      while (!allArrived()) {
        if (Date.now() > deadline) throw new Error('Not all requests arrived');
        await sleep(2);
      }
      return { responses };
    });
    return running.responses;
  });
}
