import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { type ApiKeyScope, type Project } from '@tenantforge/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { hashSecretToken } from '../../src/auth/secret-token.js';
import { TenantDb } from '../../src/context/tenant-db.js';
import { apiKeys, projects, tenants } from '../../src/db/schema.js';
import {
  type Agent,
  createApiKey,
  ORIGIN,
  startApp,
  switchTo,
  type TestApp,
} from '../helpers/app.js';
import { addTenant, asMigrator, auditEntries, emptyDatabase, withRedis } from '../helpers/database.js';
import { eventually } from '../helpers/redis-proxy.js';

describe('the public API', () => {
  let t: TestApp;
  let ann: { agent: Agent; userId: string };
  let acme: { id: string };

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await emptyDatabase();
    ann = await t.signUp('ann@example.test');
    acme = await addTenant('Acme', { [ann.userId]: 'OWNER' });
    await switchTo(ann.agent, acme);
  });
  afterAll(() => t.app.close());

  const errorOf = (response: { status: number; body: unknown }) => [
    response.status,
    (response.body as { error?: { code: string } }).error?.code,
  ];
  const INVALID = [401, 'INVALID_API_KEY'];

  // VERIFY 2
  it('serves a valid key, without cookies or an Origin', async () => {
    const { key, id } = await createApiKey(ann.agent);
    const client = t.client(key);
    expect((await client.get('/v1/ping')).body).toEqual({ ok: true });

    const created = await client.post('/v1/projects').send({ name: 'From CI' });
    expect(created.status).toBe(201);
    const project = created.body as Project;
    expect(project).toMatchObject({
      tenantId: acme.id,
      name: 'From CI',
      createdBy: null,
      createdByApiKeyId: id,
    });
    expect((await client.get('/v1/projects')).body).toEqual({ projects: [project] });
    expect((await client.get(`/v1/projects/${project.id}`)).body).toEqual(project);
    expect((await ann.agent.get('/projects')).body).toEqual({ projects: [project] });

    const renamed = await client.patch(`/v1/projects/${project.id}`).send({ name: 'Renamed' });
    expect(renamed.body).toMatchObject({ name: 'Renamed', createdByApiKeyId: id });
    await client.delete(`/v1/projects/${project.id}`).expect(204);
    expect((await client.get('/v1/projects')).body).toEqual({ projects: [] });

    // Project changes are not audited, whoever makes them. Only the key itself was.
    expect((await auditEntries(acme.id)).map((entry) => entry.action)).toEqual(['api_key.created']);
  });

  // VERIFY 2
  it('refuses a revoked, expired or rotated-out key on the next request', async () => {
    const revoked = await createApiKey(ann.agent);
    const expired = await createApiKey(ann.agent);
    const rotated = await createApiKey(ann.agent);
    for (const { key } of [revoked, expired, rotated]) {
      expect((await t.client(key).get('/v1/projects')).status).toBe(200);
    }
    await ann.agent.delete(`/api-keys/${revoked.id}`).expect(204);
    await asMigrator((db) =>
      db.update(apiKeys).set({ expiresAt: new Date() }).where(eq(apiKeys.id, expired.id)),
    );
    const successor = await ann.agent.post(`/api-keys/${rotated.id}/rotate`).expect(201);
    for (const { key } of [revoked, expired, rotated]) {
      expect(errorOf(await t.client(key).get('/v1/projects'))).toEqual(INVALID);
    }
    const { key } = successor.body as { key: string };
    expect((await t.client(key).get('/v1/projects')).status).toBe(200);
  });

  it('accepts a rotated key until its grace period ends', async () => {
    const old = await createApiKey(ann.agent);
    await ann.agent.post(`/api-keys/${old.id}/rotate`).send({ gracePeriodSeconds: 1 }).expect(201);
    expect((await t.client(old.key).get('/v1/ping')).status).toBe(200);
    await eventually(async () =>
      expect(errorOf(await t.client(old.key).get('/v1/ping'))).toEqual(INVALID),
    );
  });

  it('refuses anything that is not exactly a key', async () => {
    const { key, id, prefix } = await createApiKey(ann.agent);
    const send = (authorization?: string) => {
      const pending = request(t.url).get('/v1/ping');
      return authorization === undefined ? pending : pending.set('Authorization', authorization);
    };
    expect((await send(`bearer ${key}`)).status).toBe(200);
    for (const authorization of [
      undefined,
      '',
      key,
      `Basic ${key}`,
      `Bearer ${key}x`,
      `Bearer ${key.slice(0, -1)}`,
      `Bearer ${key.slice(0, -1)}${key.endsWith('0') ? '1' : '0'}`,
      `Bearer ${prefix}`,
      `Bearer ${id}`,
      `Bearer ${hashSecretToken(key)}`,
      `Bearer ${key}, Bearer ${key}`,
    ]) {
      const response = await send(authorization);
      expect([authorization, ...errorOf(response)]).toEqual([authorization, ...INVALID]);
    }
  });

  // VERIFY 2
  it('asks for the right scope on each route', async () => {
    const existing = (await ann.agent.post('/projects').send({ name: 'P' }).expect(201)).body as Project;
    const calls = {
      'projects:read': [
        (a: Agent) => a.get('/v1/projects'),
        (a: Agent) => a.get(`/v1/projects/${existing.id}`),
      ],
      'projects:write': [
        (a: Agent) => a.post('/v1/projects').send({ name: 'New' }),
        (a: Agent) => a.patch(`/v1/projects/${existing.id}`).send({ name: 'New' }),
        (a: Agent) => a.delete(`/v1/projects/${existing.id}`),
      ],
    } satisfies Record<ApiKeyScope, unknown>;
    const read = t.client((await createApiKey(ann.agent, ['projects:read'])).key);
    const write = t.client((await createApiKey(ann.agent, ['projects:write'])).key);

    for (const call of calls['projects:write']) {
      expect(errorOf(await call(read))).toEqual([403, 'MISSING_SCOPE']);
    }
    for (const call of calls['projects:read']) {
      expect(errorOf(await call(write))).toEqual([403, 'MISSING_SCOPE']);
      expect((await call(read)).status).toBe(200);
    }
    expect((await read.get('/v1/projects')).body).toEqual({ projects: [existing] });
    for (const call of calls['projects:write']) {
      expect((await call(write)).status).toBeLessThan(300);
    }
    // No scope needed.
    expect((await write.get('/v1/ping')).status).toBe(200);
  });

  // VERIFY 2
  describe('keeps keys and sessions apart', () => {
    it('refuses a key on every kind of dashboard route', async () => {
      const { key } = await createApiKey(ann.agent);
      const client = t.client(key);
      for (const path of ['/projects', '/auth/me', '/api-keys', '/members', '/workspaces']) {
        expect([path, ...errorOf(await client.get(path))]).toEqual([path, 401, 'UNAUTHENTICATED']);
      }
      const post = await client.post('/projects').set('Origin', ORIGIN).send({ name: 'X' });
      expect(errorOf(post)).toEqual([401, 'UNAUTHENTICATED']);
    });

    it('refuses a session cookie on /v1', async () => {
      for (const response of [
        await ann.agent.get('/v1/ping'),
        await ann.agent.get('/v1/projects'),
        await ann.agent.post('/v1/projects').send({ name: 'X' }),
      ]) {
        expect(errorOf(response)).toEqual(INVALID);
      }
    });

    it('uses only the one that belongs to the route when a request has both', async () => {
      // The session is in Acme, the key belongs to Globex.
      const bob = await t.signUp('bob@example.test');
      const globex = await addTenant('Globex', { [bob.userId]: 'OWNER' });
      await switchTo(bob.agent, globex);
      const { key, id } = await createApiKey(bob.agent);
      const both = (method: 'get' | 'post', path: string, authorization = `Bearer ${key}`) =>
        ann.agent[method](path).set('Authorization', authorization);

      const viaKey = await both('post', '/v1/projects').send({ name: 'By key' });
      expect(viaKey.body).toMatchObject({ tenantId: globex.id, createdByApiKeyId: id });
      const viaSession = await both('post', '/projects').send({ name: 'By session' });
      expect(viaSession.body).toMatchObject({ tenantId: acme.id, createdBy: ann.userId });

      await bob.agent.delete(`/api-keys/${id}`).expect(204);
      expect(errorOf(await both('get', '/v1/ping'))).toEqual(INVALID);
      expect((await both('get', '/projects')).status).toBe(200);
    });

    it('still checks the Origin on dashboard routes when a request has a key', async () => {
      const { key } = await createApiKey(ann.agent);
      const response = await ann.agent
        .post('/projects')
        .set('Origin', 'https://evil.test')
        .set('Authorization', `Bearer ${key}`)
        .send({ name: 'Forged' });
      expect(errorOf(response)).toEqual([403, 'ORIGIN_NOT_ALLOWED']);
    });

    it('gives an API key no user: what needs one fails instead of guessing', async () => {
      const { key } = await createApiKey(ann.agent);
      const tenantDb = t.app.get(TenantDb);
      const original = tenantDb.run.bind(tenantDb);
      // Runs inside the key's request, as a service called from the wrong controller would.
      const attempts: Promise<unknown>[] = [];
      tenantDb.run = (fn) => {
        tenantDb.run = original;
        attempts.push(tenantDb.runAsUser(() => Promise.resolve('reached')).catch(String));
        return original(fn);
      };
      expect((await t.client(key).get('/v1/projects')).status).toBe(200);
      expect(await Promise.all(attempts)).toEqual([expect.stringContaining('has no user')]);
    });
  });

  // VERIFY 3
  it("never shows or changes another tenant's projects", async () => {
    const bob = await t.signUp('bob@example.test');
    // Ann made the key and is in Globex too. What counts is the tenant of the key.
    const globex = await addTenant('Globex', { [bob.userId]: 'OWNER', [ann.userId]: 'OWNER' });
    await switchTo(bob.agent, globex);
    const secret = (await bob.agent.post('/projects').send({ name: 'Secret' }).expect(201)).body as Project;
    const mine = (await ann.agent.post('/projects').send({ name: 'Mine' }).expect(201)).body as Project;
    const client = t.client((await createApiKey(ann.agent)).key);

    expect((await client.get('/v1/projects')).body).toEqual({ projects: [mine] });
    const spoofed = await client
      .get(`/v1/projects?tenantId=${globex.id}`)
      .set('X-Tenant-Id', globex.id);
    expect(spoofed.body).toEqual({ projects: [mine] });

    for (const id of [secret.id, randomUUID()]) {
      for (const response of [
        await client.get(`/v1/projects/${id}`),
        await client.patch(`/v1/projects/${id}`).send({ name: 'Taken over' }),
        await client.delete(`/v1/projects/${id}`),
      ]) {
        expect(response.status).toBe(404);
        expect(response.body).toEqual({
          error: { code: 'PROJECT_NOT_FOUND', message: 'Project not found' },
        });
      }
    }
    expect((await bob.agent.get('/projects')).body).toEqual({ projects: [secret] });
  });

  it('writes last_used_at at most once a minute per key', async () => {
    const { key, id } = await createApiKey(ann.agent);
    const lastUsed = async () =>
      (await asMigrator((db) => db.select().from(apiKeys).where(eq(apiKeys.id, id))))[0]!.lastUsedAt;
    await t.client(key).get('/v1/ping').expect(200);
    const first = await eventually(async () => {
      const value = await lastUsed();
      expect(value).not.toBeNull();
      return value;
    });

    await Promise.all(Array.from({ length: 5 }, () => t.client(key).get('/v1/ping').expect(200)));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await lastUsed()).toEqual(first);

    // The next minute.
    await withRedis(async (redis) => {
      expect(await redis.ttl(`key-used:${id}`)).toBeGreaterThan(50);
      await redis.del(`key-used:${id}`);
    });
    await t.client(key).get('/v1/ping').expect(200);
    await eventually(async () => expect((await lastUsed())!.getTime()).toBeGreaterThan(first!.getTime()));
  });

  it('allows a project one creator, and can still delete a whole tenant', async () => {
    const { key, id } = await createApiKey(ann.agent);
    await t.client(key).post('/v1/projects').send({ name: 'P' }).expect(201);
    for (const creator of [{}, { createdBy: ann.userId, createdByApiKeyId: id }]) {
      await expect(
        asMigrator((db) => db.insert(projects).values({ tenantId: acme.id, name: 'X', ...creator })),
      ).rejects.toMatchObject({ cause: { constraint: 'projects_one_creator' } });
    }
    await asMigrator((db) => db.delete(tenants).where(eq(tenants.id, acme.id)));
    expect(await asMigrator((db) => db.select().from(projects))).toEqual([]);
  });
});
