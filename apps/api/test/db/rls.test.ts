import { afterAll, beforeEach, describe, expect, it } from '@jest/globals';
import { eq, sql } from 'drizzle-orm';
import { createPool, createRawDb } from '../../src/db/client.js';
import { DbService } from '../../src/db/db.service.js';
import { GlobalDbService } from '../../src/db/global-db.service.js';
import { memberships, projects, tenants, users } from '../../src/db/schema.js';
import { type Fixtures, resetFixtures } from '../helpers/fixtures.js';
import { requireEnv } from '../../src/config/env-file.js';

const RLS_VIOLATION = {
  cause: { code: '42501', message: expect.stringContaining('row-level security') },
};

describe('row-level security, as tf_app', () => {
  // One connection, so consecutive queries are guaranteed to reuse it.
  const pool = createPool(requireEnv('DATABASE_URL'), 1);
  const raw = createRawDb(pool);
  const db = new DbService(raw);
  const globalDb = new GlobalDbService(raw);
  let f: Fixtures;

  beforeEach(async () => {
    f = await resetFixtures();
  });

  afterAll(() => pool.end());

  it('runs these tests as tf_app', async () => {
    const { rows } = await raw.execute(sql`select current_user, current_database()`);
    const database = new URL(requireEnv('DATABASE_URL')).pathname.slice(1);
    expect(database).toMatch(/_test$/);
    expect(rows).toEqual([{ current_user: 'tf_app', current_database: database }]);
  });

  describe('without a tenant', () => {
    // VERIFY 4a
    it('returns 0 projects', async () => {
      expect(await raw.select().from(projects)).toEqual([]);
    });

    it('returns 0 memberships and 0 tenants when no user is set either', async () => {
      expect(await raw.select().from(memberships)).toEqual([]);
      expect(await raw.select().from(tenants)).toEqual([]);
    });
  });

  describe('withTenant', () => {
    // VERIFY 4b
    it('returns only Acme projects from a select with no WHERE', async () => {
      const rows = await db.withTenant(f.acme.id, f.ownerAcme.id, (tx) =>
        tx.select().from(projects),
      );
      expect(rows.map((row) => row.id).sort()).toEqual(f.acmeProjects.map((p) => p.id).sort());
    });

    // VERIFY 4c
    it("rejects inserting a project with Globex's tenant_id", async () => {
      await expect(
        db.withTenant(f.acme.id, f.ownerAcme.id, (tx) =>
          tx
            .insert(projects)
            .values({ tenantId: f.globex.id, name: 'Smuggled', createdBy: f.ownerAcme.id }),
        ),
      ).rejects.toMatchObject(RLS_VIOLATION);
    });

    it('rejects moving an Acme project to Globex', async () => {
      await expect(
        db.withTenant(f.acme.id, f.ownerAcme.id, (tx) =>
          tx.update(projects).set({ tenantId: f.globex.id }),
        ),
      ).rejects.toMatchObject(RLS_VIOLATION);
    });

    // VERIFY 4d
    it('affects 0 rows when updating or deleting a Globex project', async () => {
      const target = eq(projects.id, f.globexProjects[0]?.id ?? '');
      await db.withTenant(f.acme.id, f.ownerAcme.id, async (tx) => {
        const updated = await tx.update(projects).set({ name: 'Hijacked' }).where(target);
        const deleted = await tx.delete(projects).where(target);
        expect([updated.rowCount, deleted.rowCount]).toEqual([0, 0]);
      });

      // The same statements do work for the owning tenant, so the 0s above come from RLS.
      await db.withTenant(f.globex.id, f.ownerGlobex.id, async (tx) => {
        expect(await tx.select({ name: projects.name }).from(projects).where(target)).toEqual([
          { name: 'G1' },
        ]);
        expect((await tx.delete(projects).where(target)).rowCount).toBe(1);
      });
    });

    // VERIFY 4e
    it('leaves no tenant behind on the pooled connection', async () => {
      const backend = sql<number>`pg_backend_pid()`;
      const inside = await db.withTenant(f.acme.id, f.ownerAcme.id, (tx) =>
        tx.select({ pid: backend, id: projects.id }).from(projects),
      );
      expect(inside).toHaveLength(2);

      expect(await raw.select().from(projects)).toEqual([]);
      const { rows } = await raw.execute(sql`
        select pg_backend_pid() as pid, current_setting('app.tenant_id', true) as tenant,
               current_setting('app.user_id', true) as user`);
      expect(rows).toEqual([{ pid: inside[0]?.pid, tenant: '', user: '' }]);
    });

    it('leaves no tenant behind when the callback throws, and rolls back', async () => {
      await expect(
        db.withTenant(f.acme.id, f.ownerAcme.id, async (tx) => {
          await tx.delete(projects);
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');

      expect(await raw.select().from(projects)).toEqual([]);
      const rows = await db.withTenant(f.acme.id, null, (tx) => tx.select().from(projects));
      expect(rows).toHaveLength(2);
    });

    // Amendment 2: ownerAcme is also a member of Globex, which must stay invisible here.
    it("hides the user's other workspaces in memberships and tenants", async () => {
      await db.withTenant(f.acme.id, f.ownerAcme.id, async (tx) => {
        const seenMemberships = await tx.select().from(memberships);
        const seenTenants = await tx.select().from(tenants);
        expect(seenMemberships.map((row) => row.tenantId)).toEqual([f.acme.id]);
        expect(seenTenants.map((row) => row.id)).toEqual([f.acme.id]);
      });
    });

    it('lets a tenant create, rename and delete only itself', async () => {
      const newId = crypto.randomUUID();
      await db.withTenant(newId, f.ownerAcme.id, async (tx) => {
        await tx.insert(tenants).values({ id: newId, name: 'Initech', slug: 'initech' });
        const renamed = await tx.update(tenants).set({ name: 'Renamed' });
        const deleted = await tx.delete(tenants);
        expect([renamed.rowCount, deleted.rowCount]).toEqual([1, 1]);
      });
      await expect(
        db.withTenant(f.acme.id, f.ownerAcme.id, (tx) =>
          tx.insert(tenants).values({ name: 'Other', slug: 'other' }),
        ),
      ).rejects.toMatchObject(RLS_VIOLATION);
    });

    it.each(['', 'not-a-uuid'])('refuses the tenant id "%s"', async (tenantId) => {
      const run = db.withTenant(tenantId, f.ownerAcme.id, (tx) => tx.select().from(tenants));
      await expect(run).rejects.toThrow('Invalid');
    });
  });

  describe('withUser', () => {
    // Amendment 2: the "my workspaces" list.
    it("returns the user's own memberships and tenants in both workspaces", async () => {
      await db.withUser(f.ownerAcme.id, async (tx) => {
        const seenMemberships = await tx.select().from(memberships);
        expect(seenMemberships.every((row) => row.userId === f.ownerAcme.id)).toBe(true);
        expect(seenMemberships.map((row) => row.tenantId).sort()).toEqual(
          [f.acme.id, f.globex.id].sort(),
        );
        const seenTenants = await tx.select({ slug: tenants.slug }).from(tenants);
        expect(seenTenants.map((row) => row.slug).sort()).toEqual(['acme', 'globex']);
      });
    });

    it('returns only Globex for a user who belongs only to Globex', async () => {
      const rows = await db.withUser(f.ownerGlobex.id, (tx) => tx.select().from(tenants));
      expect(rows.map((row) => row.id)).toEqual([f.globex.id]);
    });

    it('shows no projects and cannot write memberships or tenants', async () => {
      await db.withUser(f.ownerAcme.id, async (tx) => {
        expect(await tx.select().from(projects)).toEqual([]);
        const promoted = await tx.update(memberships).set({ role: 'OWNER' });
        const renamed = await tx.update(tenants).set({ name: 'Hijacked' });
        expect([promoted.rowCount, renamed.rowCount]).toEqual([0, 0]);
      });
      await expect(
        db.withUser(f.ownerGlobex.id, (tx) =>
          tx
            .insert(memberships)
            .values({ tenantId: f.acme.id, userId: f.ownerGlobex.id, role: 'OWNER' }),
        ),
      ).rejects.toMatchObject(RLS_VIOLATION);
    });
  });

  describe('GlobalDbService', () => {
    it('finds an API key by hash, with its tenant and plan, before a tenant is set', async () => {
      expect(await globalDb.findApiKeyByHash('acme-key-hash')).toEqual({
        id: expect.any(String),
        tenantId: f.acme.id,
        scopes: ['projects:read'],
        expiresAt: null,
        revokedAt: null,
        plan: 'PRO',
      });
      expect(await globalDb.findApiKeyByHash('unknown')).toBeNull();
    });

    it('finds an invitation by hash before a tenant is set', async () => {
      expect(await globalDb.findInvitationByHash('globex-invite-hash')).toEqual({
        id: expect.any(String),
        tenantId: f.globex.id,
        tenantName: 'Globex',
        email: 'Invitee@Example.test',
        role: 'ADMIN',
        expiresAt: new Date('2030-01-01T00:00:00Z'),
        acceptedAt: null,
        revokedAt: null,
      });
      expect(await globalDb.findInvitationByHash('unknown')).toBeNull();
    });

    it('reads and writes users, matching emails case-insensitively', async () => {
      await globalDb.transaction(async (tx) => {
        await tx
          .insert(users)
          .values({ email: 'new@acme.test', name: 'New', passwordHash: 'not-a-real-hash' });
      });
      const found = await globalDb.query.users.findFirst({
        where: eq(users.email, 'NEW@Acme.Test'),
      });
      expect(found?.name).toBe('New');
    });
  });
});
