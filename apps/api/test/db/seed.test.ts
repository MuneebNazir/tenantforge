import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { verify } from '@node-rs/argon2';
import { asc, eq } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import { seed, SEED_PASSWORD } from '../../scripts/seed-data.js';
import { requireEnv } from '../../src/config/env-file.js';
import { memberships, projects, tenants, users } from '../../src/db/schema.js';

describe('seed, run twice as tf_migrator', () => {
  const client = new Client({ connectionString: requireEnv('MIGRATION_DATABASE_URL') });
  let db: NodePgDatabase;

  beforeAll(async () => {
    await client.connect();
    db = drizzle(client);
    await db.execute('truncate table users, tenants cascade');
    await seed(db);
    await seed(db);
  });

  afterAll(() => client.end());

  it('creates the memberships, with owner@acme.test in both tenants', async () => {
    const rows = await db
      .select({
        tenant: tenants.slug,
        plan: tenants.plan,
        user: users.email,
        role: memberships.role,
      })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .orderBy(asc(tenants.slug), asc(users.email));
    expect(rows).toEqual([
      { tenant: 'acme', plan: 'PRO', user: 'admin@acme.test', role: 'ADMIN' },
      { tenant: 'acme', plan: 'PRO', user: 'member@acme.test', role: 'MEMBER' },
      { tenant: 'acme', plan: 'PRO', user: 'owner@acme.test', role: 'OWNER' },
      { tenant: 'globex', plan: 'FREE', user: 'owner@acme.test', role: 'MEMBER' },
      { tenant: 'globex', plan: 'FREE', user: 'owner@globex.test', role: 'OWNER' },
    ]);
  });

  it('makes Acme the workspace owner@acme.test joined first, which is where they sign in', async () => {
    const rows = await db
      .select({ tenant: tenants.slug, joinedAt: memberships.createdAt })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(users.email, 'owner@acme.test'))
      .orderBy(asc(memberships.createdAt));
    expect(rows.map((row) => row.tenant)).toEqual(['acme', 'globex']);
    expect(rows[0]!.joinedAt.getTime()).toBeLessThan(rows[1]!.joinedAt.getTime());
  });

  it('creates three projects per tenant, without duplicates', async () => {
    const rows = await db
      .select({ tenant: tenants.slug })
      .from(projects)
      .innerJoin(tenants, eq(tenants.id, projects.tenantId))
      .orderBy(asc(tenants.slug));
    const slugs = rows.map((row) => row.tenant);
    expect(slugs).toEqual(['acme', 'acme', 'acme', 'globex', 'globex', 'globex']);
  });

  it('stores passwords as argon2id hashes', async () => {
    const rows = await db.select({ hash: users.passwordHash }).from(users);
    expect(rows).toHaveLength(4);
    for (const { hash } of rows) {
      expect(hash).toMatch(/^\$argon2id\$/);
      expect(await verify(hash, SEED_PASSWORD)).toBe(true);
    }
  });
});
