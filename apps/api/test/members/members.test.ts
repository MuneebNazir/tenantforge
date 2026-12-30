import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { Role } from '@tenantforge/shared';
import { and, eq } from 'drizzle-orm';
import { memberships, tenants } from '../../src/db/schema.js';
import { startApp, switchTo, type TestApp } from '../helpers/app.js';
import {
  addTenant,
  auditEntries,
  emptyDatabase,
  type MigratorTx,
  raceForLock,
  rolesIn,
  setRole,
} from '../helpers/database.js';

describe('members', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(emptyDatabase);
  afterAll(() => t.app.close());

  /** One tenant with a signed-in person per name, all with it active. */
  async function team<N extends string>(roles: Record<N, Role>) {
    const names = Object.keys(roles) as N[];
    const people = await Promise.all(names.map((name) => t.signUp(`${name}@example.test`)));
    const tenant = await addTenant(
      'Acme',
      Object.fromEntries(people.map(({ userId }, i) => [userId, roles[names[i]!]])),
    );
    await Promise.all(people.map(({ agent }) => switchTo(agent, tenant)));
    const byName = Object.fromEntries(names.map((name, i) => [name, people[i]!]));
    return { tenant, ...(byName as Record<N, (typeof people)[number]>) };
  }

  it('lists the members of the active tenant only', async () => {
    const { owner, member } = await team({ owner: 'OWNER', member: 'MEMBER' });
    const outsider = await t.signUp('outsider@example.test');
    await addTenant('Globex', { [outsider.userId]: 'OWNER', [member.userId]: 'ADMIN' });

    const response = await member.agent.get('/members');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      members: [
        {
          userId: owner.userId,
          email: 'owner@example.test',
          name: 'owner@example.test',
          role: 'OWNER',
          joinedAt: expect.any(String),
        },
        expect.objectContaining({ userId: member.userId, role: 'MEMBER' }),
      ],
    });
  });

  it('changes a role and removes a member, with an audit entry for each', async () => {
    const { tenant, owner, member } = await team({ owner: 'OWNER', member: 'MEMBER' });
    const path = `/members/${member.userId}`;
    const changed = await owner.agent.patch(path).send({ role: 'ADMIN' });
    expect(changed.status).toBe(200);
    expect(changed.body).toEqual({ userId: member.userId, role: 'ADMIN' });
    // The same role again changes nothing, so it is not logged.
    await owner.agent.patch(path).send({ role: 'ADMIN' }).expect(200);
    await owner.agent.delete(path).expect(204);

    expect(await rolesIn(tenant.id)).toEqual({ [owner.userId]: 'OWNER' });
    const by = { actorUserId: owner.userId, targetId: member.userId };
    expect(await auditEntries(tenant.id)).toEqual([
      { ...by, action: 'member.role_changed', metadata: { from: 'MEMBER', to: 'ADMIN' } },
      { ...by, action: 'member.removed', metadata: { role: 'ADMIN' } },
    ]);
  });

  // VERIFY 3d, together with the invitation test
  it('refuses role changes and removals by a MEMBER', async () => {
    const { tenant, member, other } = await team({ owner: 'OWNER', member: 'MEMBER', other: 'MEMBER' });
    const before = await rolesIn(tenant.id);
    const responses = [
      await member.agent.patch(`/members/${other.userId}`).send({ role: 'ADMIN' }),
      await member.agent.delete(`/members/${other.userId}`),
    ];
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    }
    expect(await rolesIn(tenant.id)).toEqual(before);
    expect(await auditEntries(tenant.id)).toEqual([]);
  });

  it('keeps an ADMIN away from owners and from granting OWNER', async () => {
    const { tenant, owner, admin, member } = await team({
      owner: 'OWNER',
      second: 'OWNER',
      admin: 'ADMIN',
      member: 'MEMBER',
    });
    const before = await rolesIn(tenant.id);
    const responses = [
      await admin.agent.patch(`/members/${owner.userId}`).send({ role: 'MEMBER' }),
      await admin.agent.delete(`/members/${owner.userId}`),
      await admin.agent.patch(`/members/${member.userId}`).send({ role: 'OWNER' }),
    ];
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    }
    expect(await rolesIn(tenant.id)).toEqual(before);
    // Other members are the ADMIN's to manage.
    await admin.agent.patch(`/members/${member.userId}`).send({ role: 'ADMIN' }).expect(200);
    await admin.agent.delete(`/members/${member.userId}`).expect(204);
  });

  it('lets nobody change their own role', async () => {
    const people = await team({ owner: 'OWNER', second: 'OWNER', admin: 'ADMIN' });
    for (const { agent, userId } of [people.owner, people.admin]) {
      const response = await agent.patch(`/members/${userId}`).send({ role: 'MEMBER' });
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ error: { code: 'OWN_ROLE' } });
    }
  });

  it('never lets the last OWNER be demoted, removed or leave', async () => {
    const { tenant, owner, admin } = await team({ owner: 'OWNER', admin: 'ADMIN' });
    const path = `/members/${owner.userId}`;
    const responses = {
      demotedBySelf: [await owner.agent.patch(path).send({ role: 'MEMBER' }), 403, 'OWN_ROLE'],
      demotedByAdmin: [await admin.agent.patch(path).send({ role: 'MEMBER' }), 403, 'PERMISSION_DENIED'],
      removedByAdmin: [await admin.agent.delete(path), 403, 'PERMISSION_DENIED'],
      removedBySelf: [await owner.agent.delete(path), 409, 'LAST_OWNER'],
      leaves: [await owner.agent.post('/members/leave'), 409, 'LAST_OWNER'],
    } as const;
    for (const [name, [response, status, code]] of Object.entries(responses)) {
      expect([name, response.status]).toEqual([name, status]);
      expect(response.body).toMatchObject({ error: { code } });
    }
    expect((await rolesIn(tenant.id))[owner.userId]).toBe('OWNER');
  });

  it('lets anyone else leave, including an OWNER who is not the last', async () => {
    const { tenant, owner, second, member } = await team({
      owner: 'OWNER',
      second: 'OWNER',
      member: 'MEMBER',
    });
    await member.agent.post('/members/leave').expect(204);
    await second.agent.post('/members/leave').expect(204);
    expect(await rolesIn(tenant.id)).toEqual({ [owner.userId]: 'OWNER' });
    expect((await auditEntries(tenant.id)).map((entry) => entry.action)).toEqual([
      'member.left',
      'member.left',
    ]);
    // With no workspace left, login routes still work.
    expect((await member.agent.get('/members')).status).toBe(403);
    expect((await member.agent.get('/workspaces')).body).toEqual({ workspaces: [] });
    await member.agent.post('/workspaces').send({ name: 'Fresh start' }).expect(201);
  });

  it('answers 404 for a user who is not in the tenant, whether they exist or not', async () => {
    const { owner } = await team({ owner: 'OWNER' });
    const outsider = await t.signUp('outsider@example.test');
    const globex = await addTenant('Globex', { [outsider.userId]: 'MEMBER' });
    for (const id of [outsider.userId, randomUUID()]) {
      const responses = [
        await owner.agent.patch(`/members/${id}`).send({ role: 'ADMIN' }),
        await owner.agent.delete(`/members/${id}`),
      ];
      for (const response of responses) {
        expect(response.status).toBe(404);
        expect(response.body).toMatchObject({ error: { code: 'MEMBER_NOT_FOUND' } });
      }
    }
    expect(await rolesIn(globex.id)).toEqual({ [outsider.userId]: 'MEMBER' });
  });

  it('refuses an unknown role and a malformed id', async () => {
    const { owner, member } = await team({ owner: 'OWNER', member: 'MEMBER' });
    expect((await owner.agent.patch(`/members/${member.userId}`).send({ role: 'ROOT' })).status).toBe(400);
    expect((await owner.agent.delete('/members/not-an-id')).status).toBe(400);
  });

  // VERIFY 3e
  it('answers 403 to a member removed mid-session on their next request', async () => {
    const { owner, member } = await team({ owner: 'OWNER', member: 'MEMBER' });
    await member.agent.get('/members').expect(200);
    await owner.agent.delete(`/members/${member.userId}`).expect(204);
    const response = await member.agent.get('/members');
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: 'NO_MEMBERSHIP' } });
    // The access token itself is still valid.
    await member.agent.get('/auth/me').expect(200);
  });

  // VERIFY 3f
  it('takes admin actions away from a demoted ADMIN on the next request', async () => {
    const { tenant, owner, admin, member } = await team({
      owner: 'OWNER',
      admin: 'ADMIN',
      member: 'MEMBER',
    });
    await admin.agent.patch(`/members/${member.userId}`).send({ role: 'ADMIN' }).expect(200);
    await owner.agent.patch(`/members/${admin.userId}`).send({ role: 'MEMBER' }).expect(200);
    const response = await admin.agent.patch(`/members/${member.userId}`).send({ role: 'MEMBER' });
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    expect((await rolesIn(tenant.id))[member.userId]).toBe('ADMIN');
    await admin.agent.get('/members').expect(200);
  });

  describe('two OWNERs acting on each other in parallel', () => {
    const ownerRows = (tenantId: string) => (tx: MigratorTx) =>
      tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.tenantId, tenantId), eq(memberships.role, 'OWNER')))
        .for('update');

    // VERIFY 3g
    it('leaves exactly one OWNER when they demote each other, 20 times out of 20', async () => {
      const { tenant, ann, bob } = await team({ ann: 'OWNER', bob: 'OWNER' });
      for (let run = 1; run <= 20; run++) {
        await setRole(tenant.id, ann.userId, 'OWNER');
        await setRole(tenant.id, bob.userId, 'OWNER');
        const demote = (actor: typeof ann, target: typeof ann) => () =>
          actor.agent.patch(`/members/${target.userId}`).send({ role: 'MEMBER' });
        const responses = await raceForLock(ownerRows(tenant.id), [
          demote(ann, bob),
          demote(bob, ann),
        ]);
        expect([run, ...responses.map((response) => response.status).sort()]).toEqual([run, 200, 403]);
        expect(Object.values(await rolesIn(tenant.id)).sort()).toEqual(['MEMBER', 'OWNER']);
      }
      expect(await auditEntries(tenant.id)).toHaveLength(20);
    });

    it('leaves exactly one OWNER when they both leave', async () => {
      const { tenant, ann, bob } = await team({ ann: 'OWNER', bob: 'OWNER' });
      const responses = await raceForLock(
        ownerRows(tenant.id),
        [ann, bob].map(({ agent }) => () => agent.post('/members/leave')),
      );
      expect(responses.map((response) => response.status).sort()).toEqual([204, 409]);
      expect(Object.values(await rolesIn(tenant.id))).toEqual(['OWNER']);
    });
  });

  it('uses the role from inside the transaction, not the one the guard read', async () => {
    const { tenant, admin, member } = await team({ owner: 'OWNER', admin: 'ADMIN', member: 'MEMBER' });
    const adminRow = eq(memberships.userId, admin.userId);
    const changes: ((tx: MigratorTx) => Promise<unknown>)[] = [
      (tx) => tx.update(memberships).set({ role: 'MEMBER' }).where(adminRow),
      (tx) => tx.delete(memberships).where(adminRow),
    ];
    for (const change of changes) {
      await setRole(tenant.id, admin.userId, 'ADMIN');
      // The guard lets the ADMIN through, because the change is not committed until later.
      const [response] = await raceForLock(
        async (tx) => {
          await tx.select().from(tenants).where(eq(tenants.id, tenant.id)).for('no key update');
          await change(tx);
        },
        [() => admin.agent.delete(`/members/${member.userId}`)],
      );
      expect(response!.status).toBe(403);
    }
    expect((await rolesIn(tenant.id))[member.userId]).toBe('MEMBER');
  });
});
