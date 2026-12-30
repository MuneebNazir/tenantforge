import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Controller, Get, Module } from '@nestjs/common';
import { SignJWT } from 'jose';
import request from 'supertest';
import { AccessTokenService } from '../../src/auth/access-token.service.js';
import { LoginOnly, MemberOnly, Public, RequirePermission } from '../../src/context/access.js';
import { RequestContext } from '../../src/context/request-context.js';
import { cookiesOf, PASSWORD, startApp, switchTo, type TestApp } from '../helpers/app.js';
import {
  addTenant,
  emptyDatabase,
  removeMembership,
  setRole,
} from '../helpers/database.js';

/** One route per access rule, so the guards are tested apart from any feature. */
@Controller('probe')
class ProbeController {
  constructor(private readonly context: RequestContext) {}

  @Public('none')
  @Get('public')
  open() {
    return { open: true };
  }

  @LoginOnly('none')
  @Get('login')
  login() {
    return this.context.login;
  }

  @MemberOnly()
  @Get('member')
  async member() {
    // Long enough for parallel requests to overlap.
    await new Promise((resolve) => setTimeout(resolve, 20));
    return this.context.principal;
  }

  @RequirePermission('audit_log:read')
  @Get('permission')
  permission() {
    return this.context.principal;
  }

  @Get('undeclared')
  undeclared() {
    return { reached: true };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('authentication and access rules', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp({}, [ProbeModule]);
  });
  beforeEach(emptyDatabase);
  afterAll(() => t.app.close());

  // VERIFY 3a
  it('signup, login and /auth/me work, and both cookies are httpOnly', async () => {
    const { userId } = await t.signUp('ann@example.test');
    const acme = await addTenant('Acme', { [userId]: 'ADMIN' });

    const agent = t.browser();
    const login = await agent
      .post('/auth/login')
      .send({ email: 'ann@example.test', password: PASSWORD });
    expect(login.status).toBe(200);
    expect(cookiesOf(login).tf_access!.attributes).toContain('HttpOnly');
    expect(cookiesOf(login).tf_refresh!.attributes).toContain('HttpOnly');

    const me = await agent.get('/auth/me');
    expect(me.status).toBe(200);
    const tenant = { id: acme.id, name: 'Acme', slug: expect.any(String), plan: 'FREE' };
    expect(me.body).toEqual({
      user: { id: userId, email: 'ann@example.test', name: 'ann@example.test' },
      memberships: [{ tenant, role: 'ADMIN' }],
      activeTenant: tenant,
      role: 'ADMIN',
    });
  });

  it('serves a user without a workspace on login routes and refuses tenant routes', async () => {
    const { agent, userId } = await t.signUp('ann@example.test');
    expect((await agent.get('/auth/me')).body).toMatchObject({
      memberships: [],
      activeTenant: null,
      role: null,
    });
    expect((await agent.get('/probe/login')).body).toEqual({ userId, activeTenantId: null });
    for (const path of ['/probe/member', '/probe/permission']) {
      const response = await agent.get(path);
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ error: { code: 'NO_MEMBERSHIP' } });
    }
  });

  it('answers 401 without a valid access token, except on public routes', async () => {
    const { userId } = await t.signUp('ann@example.test');
    const acme = await addTenant('Acme', { [userId]: 'OWNER' });
    const forge = (secret: string, expiry: string, alg = 'HS256') =>
      new SignJWT({ active_tenant_id: acme.id })
        .setProtectedHeader({ alg })
        .setSubject(userId)
        .setExpirationTime(expiry)
        .sign(new TextEncoder().encode(secret));
    const secret = process.env.JWT_SECRET!;
    const unsigned = [{ alg: 'none' }, { sub: userId, active_tenant_id: acme.id, exp: 9e9 }]
      .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
      .join('.');
    const get = (path: string, token?: string) =>
      request(t.url).get(path).set('Cookie', token === undefined ? '' : `tf_access=${token}`);

    expect((await get('/probe/public')).status).toBe(200);
    // The forged tokens differ from this accepted one in a single respect each.
    expect((await get('/probe/member', await forge(secret, '15m'))).status).toBe(200);
    const refused = {
      missing: undefined,
      garbage: 'garbage',
      unsigned: `${unsigned}.`,
      'signed with another key': await forge('another-secret-that-is-32-bytes-long', '15m'),
      'signed with another algorithm': await forge(secret, '15m', 'HS512'),
      expired: await forge(secret, '-1s'),
    };
    for (const [name, token] of Object.entries(refused)) {
      for (const path of ['/probe/login', '/probe/member', '/probe/permission', '/auth/me']) {
        const response = await get(path, token);
        // The name and path are only there to tell a failure apart.
        expect([name, path, response.status]).toEqual([name, path, 401]);
        expect(response.body).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
      }
    }
  });

  it('refuses a route that does not declare who may call it', async () => {
    const { agent, userId } = await t.signUp('ann@example.test');
    await switchTo(agent, await addTenant('Acme', { [userId]: 'OWNER' }));
    const response = await agent.get('/probe/undeclared');
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { code: 'INTERNAL_SERVER_ERROR' } });
  });

  it('reads the role on every request: a demotion and a removal apply to the next one', async () => {
    const { agent, userId } = await t.signUp('ann@example.test');
    const acme = await addTenant('Acme', { [userId]: 'ADMIN' });
    await switchTo(agent, acme);
    expect((await agent.get('/probe/permission')).body).toEqual({
      kind: 'user',
      userId,
      tenantId: acme.id,
      role: 'ADMIN',
    });

    await setRole(acme.id, userId, 'MEMBER');
    const demoted = await agent.get('/probe/permission');
    expect(demoted.status).toBe(403);
    expect(demoted.body).toMatchObject({ error: { code: 'PERMISSION_DENIED' } });
    expect((await agent.get('/probe/member')).body).toMatchObject({ role: 'MEMBER' });

    await removeMembership(acme.id, userId);
    const removed = await agent.get('/probe/member');
    expect(removed.status).toBe(403);
    expect(removed.body).toMatchObject({ error: { code: 'NO_MEMBERSHIP' } });
    expect((await agent.get('/auth/me')).body).toMatchObject({ activeTenant: null, role: null });
  });

  it('keeps the context of parallel requests apart', async () => {
    const people = await Promise.all(
      ['ann', 'bob', 'cem'].map(async (name) => {
        const person = await t.signUp(`${name}@example.test`);
        const tenant = await addTenant(name, { [person.userId]: 'OWNER' });
        await switchTo(person.agent, tenant);
        return { ...person, tenant };
      }),
    );
    await Promise.all(
      [...people, ...people].map(async ({ agent, userId, tenant }) => {
        const response = await agent.get('/probe/member');
        expect(response.body).toMatchObject({ userId, tenantId: tenant.id });
      }),
    );
  });

  describe('switch-tenant', () => {
    it('changes the active tenant and the role', async () => {
      const { agent, userId } = await t.signUp('ann@example.test');
      const acme = await addTenant('Acme', { [userId]: 'OWNER' });
      const globex = await addTenant('Globex', { [userId]: 'MEMBER' });
      for (const [tenant, role] of [[globex, 'MEMBER'], [acme, 'OWNER']] as const) {
        const response = await agent.post('/auth/switch-tenant').send({ tenantId: tenant.id });
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ tenant: { id: tenant.id }, role });
        expect((await agent.get('/probe/member')).body).toMatchObject({ tenantId: tenant.id, role });
      }
    });

    // VERIFY 3c
    it('refuses a tenant the user is not in, exactly like one that does not exist', async () => {
      const ann = await t.signUp('ann@example.test');
      const bob = await t.signUp('bob@example.test');
      const acme = await addTenant('Acme', { [ann.userId]: 'OWNER' });
      const globex = await addTenant('Globex', { [bob.userId]: 'OWNER' });
      await switchTo(ann.agent, acme);

      const foreign = await ann.agent.post('/auth/switch-tenant').send({ tenantId: globex.id });
      const unknown = await ann.agent.post('/auth/switch-tenant').send({ tenantId: randomUUID() });
      expect(foreign.status).toBe(404);
      expect(foreign.body).toEqual({
        error: { code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found' },
      });
      expect([unknown.status, unknown.body]).toEqual([foreign.status, foreign.body]);
      expect(cookiesOf(foreign)).toEqual({});
      expect((await ann.agent.get('/probe/member')).body).toMatchObject({ tenantId: acme.id });
    });
  });

  describe('active tenant across a refresh', () => {
    it('is kept, also from an expired access token', async () => {
      const { agent, userId } = await t.signUp('ann@example.test');
      await addTenant('Acme', { [userId]: 'OWNER' });
      const globex = await addTenant('Globex', { [userId]: 'MEMBER' });
      await switchTo(agent, globex);
      await agent.post('/auth/refresh').expect(204);
      expect((await agent.get('/probe/member')).body).toMatchObject({ tenantId: globex.id });

      const expired = await new SignJWT({ active_tenant_id: globex.id })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(userId)
        .setExpirationTime('-1h')
        .sign(new TextEncoder().encode(process.env.JWT_SECRET));
      agent.jar.setCookie(`tf_access=${expired}; Path=/`, '127.0.0.1', '/');
      expect((await agent.get('/probe/member')).status).toBe(401);
      await agent.post('/auth/refresh').expect(204);
      expect((await agent.get('/probe/member')).body).toMatchObject({ tenantId: globex.id });
    });

    it('stays on a tenant the user was removed from, so nothing lands in another one', async () => {
      const { agent, userId } = await t.signUp('ann@example.test');
      const acme = await addTenant('Acme', { [userId]: 'OWNER' });
      const globex = await addTenant('Globex', { [userId]: 'MEMBER' });
      await switchTo(agent, globex);
      await removeMembership(globex.id, userId);
      await agent.post('/auth/refresh').expect(204);
      expect((await agent.get('/probe/member')).status).toBe(403);
      await switchTo(agent, acme);
      expect((await agent.get('/probe/member')).status).toBe(200);
    });

    it("ignores an access token of another user", async () => {
      const ann = await t.signUp('ann@example.test');
      const bob = await t.signUp('bob@example.test');
      const acme = await addTenant('Acme', { [ann.userId]: 'OWNER' });
      const token = await t.app
        .get(AccessTokenService)
        .sign({ userId: ann.userId, activeTenantId: acme.id });
      bob.agent.jar.setCookie(`tf_access=${token}; Path=/`, '127.0.0.1', '/');
      await bob.agent.post('/auth/refresh').expect(204);
      expect((await bob.agent.get('/probe/login')).body).toEqual({
        userId: bob.userId,
        activeTenantId: null,
      });
    });
  });
});
