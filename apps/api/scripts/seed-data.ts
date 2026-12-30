import { inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { hashPassword } from '../src/auth/password.js';
import { memberships, projects, tenants, users } from '../src/db/schema.js';

/** Every seeded user has this password. Local development only. */
export const SEED_PASSWORD = 'Password123!';

const USERS = [
  { email: 'owner@acme.test', name: 'Acme Owner' },
  { email: 'admin@acme.test', name: 'Acme Admin' },
  { email: 'member@acme.test', name: 'Acme Member' },
  { email: 'owner@globex.test', name: 'Globex Owner' },
];

const TENANTS = [
  { slug: 'acme', name: 'Acme', plan: 'PRO' },
  { slug: 'globex', name: 'Globex', plan: 'FREE' },
] as const;

// In the order they joined. Signing in opens the workspace joined first: Acme for owner@acme.test.
const MEMBERSHIPS = [
  { tenant: 'acme', user: 'owner@acme.test', role: 'OWNER' },
  { tenant: 'acme', user: 'admin@acme.test', role: 'ADMIN' },
  { tenant: 'acme', user: 'member@acme.test', role: 'MEMBER' },
  { tenant: 'globex', user: 'owner@globex.test', role: 'OWNER' },
  { tenant: 'globex', user: 'owner@acme.test', role: 'MEMBER' },
] as const;

// Projects have no natural key, so fixed ids are what makes a second run a no-op.
const PROJECTS = [
  { id: 'a0000000-0000-4000-8000-000000000001', tenant: 'acme', name: 'Rocket Skates' },
  { id: 'a0000000-0000-4000-8000-000000000002', tenant: 'acme', name: 'Portable Hole' },
  { id: 'a0000000-0000-4000-8000-000000000003', tenant: 'acme', name: 'Giant Magnet' },
  { id: 'b0000000-0000-4000-8000-000000000001', tenant: 'globex', name: 'Weather Machine' },
  { id: 'b0000000-0000-4000-8000-000000000002', tenant: 'globex', name: 'Hammock District' },
  { id: 'b0000000-0000-4000-8000-000000000003', tenant: 'globex', name: 'Cypress Creek' },
] as const;

const PROJECT_CREATOR = { acme: 'owner@acme.test', globex: 'owner@globex.test' } as const;

/**
 * Inserts whatever is missing and leaves existing rows alone. Needs the table owner: it writes
 * to several tenants at once, which RLS does not allow for tf_app.
 */
export async function seed(db: NodePgDatabase): Promise<void> {
  const userRows = await Promise.all(
    USERS.map(async (user) => ({ ...user, passwordHash: await hashPassword(SEED_PASSWORD) })),
  );

  const now = Date.now();
  await db.transaction(async (tx) => {
    await tx.insert(users).values(userRows).onConflictDoNothing();
    await tx
      .insert(tenants)
      .values([...TENANTS])
      .onConflictDoNothing();

    // Rows that already existed keep their ids, so look the ids up instead of assuming them.
    const userIds = new Map(
      (
        await tx
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(inArray(users.email, USERS.map((user) => user.email)))
      ).map((row) => [row.email, row.id]),
    );
    const tenantIds = new Map(
      (
        await tx
          .select({ id: tenants.id, slug: tenants.slug })
          .from(tenants)
          .where(inArray(tenants.slug, TENANTS.map((tenant) => tenant.slug)))
      ).map((row) => [row.slug, row.id]),
    );

    await tx
      .insert(memberships)
      .values(
        MEMBERSHIPS.map(({ tenant, user, role }, index) => ({
          tenantId: idOf(tenantIds, tenant),
          userId: idOf(userIds, user),
          role,
          // now() is the same for the whole transaction, which would leave the order to chance.
          createdAt: new Date(now - (MEMBERSHIPS.length - index) * 1000),
        })),
      )
      .onConflictDoNothing();
    await tx
      .insert(projects)
      .values(
        PROJECTS.map(({ id, tenant, name }) => ({
          id,
          name,
          tenantId: idOf(tenantIds, tenant),
          createdBy: idOf(userIds, PROJECT_CREATOR[tenant]),
        })),
      )
      .onConflictDoNothing();
  });
}

function idOf(ids: Map<string, string>, key: string): string {
  const id = ids.get(key);
  if (!id) {
    throw new Error(`Seed row "${key}" is missing`);
  }
  return id;
}
