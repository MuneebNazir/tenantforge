import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { type Project, ROLES } from '@tenantforge/shared';
import { eq } from 'drizzle-orm';
import { projects } from '../../src/db/schema.js';
import { type Agent, startApp, switchTo, type TestApp } from '../helpers/app.js';
import { addTenant, asMigrator, emptyDatabase } from '../helpers/database.js';

describe('projects', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(emptyDatabase);
  afterAll(() => t.app.close());

  async function create(agent: Agent, name: string): Promise<Project> {
    return (await agent.post('/projects').send({ name }).expect(201)).body as Project;
  }

  it.each(ROLES)('gives %s full access', async (role) => {
    const { agent, userId } = await t.signUp('ann@example.test');
    const acme = await addTenant('Acme', { [userId]: role });
    await switchTo(agent, acme);

    const first = await create(agent, 'First');
    expect(first).toEqual({
      id: expect.any(String),
      tenantId: acme.id,
      name: 'First',
      createdBy: userId,
      createdByApiKeyId: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    const second = await create(agent, 'Second');
    expect((await agent.get('/projects')).body).toEqual({ projects: [second, first] });
    expect((await agent.get(`/projects/${first.id}`)).body).toEqual(first);

    const renamed = await agent.patch(`/projects/${first.id}`).send({ name: 'Renamed' });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toEqual({ ...first, name: 'Renamed', updatedAt: expect.any(String) });
    expect(Date.parse((renamed.body as Project).updatedAt)).toBeGreaterThan(Date.parse(first.updatedAt));

    await agent.delete(`/projects/${first.id}`).expect(204);
    expect((await agent.get(`/projects/${first.id}`)).status).toBe(404);
  });

  // VERIFY 3i
  it("answers 404 for a Globex project while Acme is active, and leaves it unchanged", async () => {
    const ann = await t.signUp('ann@example.test');
    const bob = await t.signUp('bob@example.test');
    // Ann is a member of Globex too: what counts is the active tenant.
    const globex = await addTenant('Globex', { [bob.userId]: 'OWNER', [ann.userId]: 'ADMIN' });
    const acme = await addTenant('Acme', { [ann.userId]: 'OWNER' });
    await switchTo(ann.agent, acme);
    await switchTo(bob.agent, globex);
    const { id } = await create(bob.agent, 'Secret');
    const row = () => asMigrator((db) => db.select().from(projects).where(eq(projects.id, id)));
    const before = await row();
    expect(before).toHaveLength(1);

    const requests = (projectId: string) => [
      () => ann.agent.get(`/projects/${projectId}`),
      () => ann.agent.patch(`/projects/${projectId}`).send({ name: 'Taken over' }),
      () => ann.agent.delete(`/projects/${projectId}`),
    ];
    // The same answer as for an id that does not exist.
    for (const send of [...requests(id), ...requests(randomUUID())]) {
      const response = await send();
      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: { code: 'PROJECT_NOT_FOUND', message: 'Project not found' },
      });
    }
    expect(await row()).toEqual(before);
    expect((await ann.agent.get('/projects')).body).toEqual({ projects: [] });
  });

  it('ignores a tenant id sent by the client', async () => {
    const { agent, userId } = await t.signUp('ann@example.test');
    const acme = await addTenant('Acme', { [userId]: 'OWNER' });
    const globex = await addTenant('Globex', { [userId]: 'OWNER' });
    await switchTo(agent, acme);
    const response = await agent
      .post(`/projects?tenantId=${globex.id}`)
      .set('X-Tenant-Id', globex.id)
      .send({ name: 'Mine', tenantId: globex.id, tenant_id: globex.id });
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ tenantId: acme.id });
  });

  it('refuses an empty name and a malformed id', async () => {
    const { agent, userId } = await t.signUp('ann@example.test');
    await switchTo(agent, await addTenant('Acme', { [userId]: 'OWNER' }));
    expect((await agent.post('/projects').send({ name: '  ' })).status).toBe(400);
    expect((await agent.get('/projects/1')).status).toBe(400);
  });
});
