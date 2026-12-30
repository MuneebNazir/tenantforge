import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { slugFromName } from '../../src/workspaces/slug.js';
import { startApp, switchTo, type TestApp } from '../helpers/app.js';
import { addTenant, auditEntries, emptyDatabase } from '../helpers/database.js';

interface Workspace {
  tenant: { id: string; name: string; slug: string };
  role: string;
}

describe('workspaces', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(emptyDatabase);
  afterAll(() => t.app.close());

  it('lets a user without a workspace create one, own it and switch to it', async () => {
    const { agent } = await t.signUp('ann@example.test');
    const created = await agent.post('/workspaces').send({ name: 'Acme Rockets' });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      tenant: { id: expect.any(String), name: 'Acme Rockets', slug: 'acme-rockets', plan: 'FREE' },
      role: 'OWNER',
    });
    await switchTo(agent, (created.body as Workspace).tenant);
    expect((await agent.get('/auth/me')).body).toMatchObject({
      activeTenant: { name: 'Acme Rockets' },
      role: 'OWNER',
    });
  });

  it('refuses a requested slug that is taken, and avoids it when it picks one', async () => {
    const ann = await t.signUp('ann@example.test');
    const bob = await t.signUp('bob@example.test');
    await ann.agent.post('/workspaces').send({ name: 'Acme', slug: 'acme' }).expect(201);

    const taken = await bob.agent.post('/workspaces').send({ name: 'Mine', slug: 'ACME' });
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ error: { code: 'SLUG_TAKEN' } });

    const picked = await bob.agent.post('/workspaces').send({ name: 'Acme' });
    expect(picked.status).toBe(201);
    expect((picked.body as Workspace).tenant.slug).toMatch(/^acme-[0-9a-f]{6}$/);
  });

  it("lists only the user's own workspaces, whichever is active", async () => {
    const ann = await t.signUp('ann@example.test');
    const bob = await t.signUp('bob@example.test');
    const acme = await addTenant('Acme', { [ann.userId]: 'OWNER', [bob.userId]: 'MEMBER' });
    const globex = await addTenant('Globex', { [ann.userId]: 'MEMBER' });
    await addTenant('Initech', { [bob.userId]: 'OWNER' });
    await switchTo(ann.agent, globex);

    const response = await ann.agent.get('/workspaces');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      workspaces: [
        { tenant: expect.objectContaining({ id: acme.id }), role: 'OWNER' },
        { tenant: expect.objectContaining({ id: globex.id }), role: 'MEMBER' },
      ],
    });
  });

  it.each([
    ['OWNER', 200],
    ['ADMIN', 200],
    ['MEMBER', 403],
  ] as const)('answers a rename by %s with %d', async (role, status) => {
    const { agent, userId } = await t.signUp('ann@example.test');
    const acme = await addTenant('Acme', { [userId]: role });
    await switchTo(agent, acme);
    const response = await agent.patch('/workspaces/current').send({ name: 'Acme 2' });
    expect(response.status).toBe(status);
    expect(await auditEntries(acme.id)).toEqual(
      status === 200
        ? [
            {
              action: 'workspace.renamed',
              actorUserId: userId,
              targetId: acme.id,
              metadata: { from: 'Acme', to: 'Acme 2' },
            },
          ]
        : [],
    );
  });

  it('ignores a tenant id sent by the client and renames only the active workspace', async () => {
    const { agent, userId } = await t.signUp('ann@example.test');
    const acme = await addTenant('Acme', { [userId]: 'OWNER' });
    const globex = await addTenant('Globex', { [userId]: 'OWNER' });
    await switchTo(agent, acme);
    await agent
      .patch(`/workspaces/current?tenantId=${globex.id}`)
      .send({ name: 'New', id: globex.id, tenantId: globex.id })
      .expect(200);
    expect((await agent.get('/workspaces')).body).toMatchObject({
      workspaces: [{ tenant: { name: 'New' } }, { tenant: { name: 'Globex' } }],
    });
  });
});

it.each([
  ['Müller & Söhne', 'muller-sohne'],
  ['  --Acme--  ', 'acme'],
  ['日本', 'workspace'],
  ['x'.repeat(39) + ' y', 'x'.repeat(39)],
])('makes a slug from "%s"', (name, slug) => {
  expect(slugFromName(name)).toBe(slug);
});
