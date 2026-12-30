import { drizzle } from 'drizzle-orm/node-postgres';
import { Client } from 'pg';
import * as schema from '../../src/db/schema.js';

/**
 * Empties tenantforge_test and inserts two tenants, as tf_migrator (RLS does not apply to the
 * table owner). ownerAcme owns Acme and is also a MEMBER of Globex.
 */
export async function resetFixtures() {
  const client = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await client.connect();
  try {
    const db = drizzle(client, { schema });
    await db.execute('truncate table users, tenants cascade');

    const user = (email: string) => ({ email, name: email, passwordHash: 'not-a-real-hash' });
    const [ownerAcme, ownerGlobex] = await db
      .insert(schema.users)
      .values([user('owner@acme.test'), user('owner@globex.test')])
      .returning();
    const [acme, globex] = await db
      .insert(schema.tenants)
      .values([
        { name: 'Acme', slug: 'acme', plan: 'PRO' },
        { name: 'Globex', slug: 'globex', plan: 'FREE' },
      ])
      .returning();
    if (!ownerAcme || !ownerGlobex || !acme || !globex) {
      throw new Error('Fixture insert returned no rows');
    }

    await db.insert(schema.memberships).values([
      { tenantId: acme.id, userId: ownerAcme.id, role: 'OWNER' },
      { tenantId: globex.id, userId: ownerAcme.id, role: 'MEMBER' },
      { tenantId: globex.id, userId: ownerGlobex.id, role: 'OWNER' },
    ]);
    const acmeProjects = await db
      .insert(schema.projects)
      .values(['A1', 'A2'].map((name) => ({ tenantId: acme.id, name, createdBy: ownerAcme.id })))
      .returning();
    const globexProjects = await db
      .insert(schema.projects)
      .values(
        ['G1', 'G2', 'G3'].map((name) => ({ tenantId: globex.id, name, createdBy: ownerGlobex.id })),
      )
      .returning();
    await db.insert(schema.apiKeys).values({
      tenantId: acme.id,
      name: 'Acme key',
      keyPrefix: 'tf_live_abcd',
      keyHash: 'acme-key-hash',
      scopes: ['projects:read'],
      createdBy: ownerAcme.id,
    });
    await db.insert(schema.invitations).values({
      tenantId: globex.id,
      email: 'Invitee@Example.test',
      role: 'ADMIN',
      tokenHash: 'globex-invite-hash',
      invitedBy: ownerGlobex.id,
      expiresAt: new Date('2030-01-01T00:00:00Z'),
    });

    return { ownerAcme, ownerGlobex, acme, globex, acmeProjects, globexProjects };
  } finally {
    await client.end();
  }
}

export type Fixtures = Awaited<ReturnType<typeof resetFixtures>>;
