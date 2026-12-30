import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { decodeJwt } from 'jose';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { hashSecretToken } from '../../src/auth/secret-token.js';
import { refreshTokens, users } from '../../src/db/schema.js';
import { cookiesOf, ORIGIN, PASSWORD, startApp, type TestApp } from '../helpers/app.js';
import { asMigrator, emptyDatabase, withRedis } from '../helpers/database.js';

const EMAIL = 'ann@example.test';

describe('sessions', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(emptyDatabase);
  afterAll(() => t.app.close());

  const post = (path: string, cookies: Record<string, string> = {}) =>
    request(t.url)
      .post(path)
      .set('Origin', ORIGIN)
      .set('Cookie', Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; '));
  const login = (email: string, password: string) => post('/auth/login').send({ email, password });
  const refresh = (token: string) => post('/auth/refresh', { tf_refresh: token });

  /** Signs up and returns the first refresh token. */
  async function newSession(): Promise<string> {
    const response = await post('/auth/signup').send({ email: EMAIL, password: PASSWORD, name: 'Ann' });
    return cookiesOf(response).tf_refresh!.value;
  }

  describe('signup and login', () => {
    it('creates an account, stores an argon2id hash and never returns it', async () => {
      const response = await post('/auth/signup').send({
        email: ' Ann@Example.TEST ',
        password: PASSWORD,
        name: 'Ann',
      });
      expect(response.status).toBe(201);
      expect(response.body).toEqual({ user: { id: expect.any(String), email: EMAIL, name: 'Ann' } });
      const [row] = await asMigrator((db) => db.select().from(users));
      expect(row?.passwordHash).toMatch(/^\$argon2id\$/);
    });

    it('refuses an email that is taken, whatever its case', async () => {
      await t.signUp(EMAIL);
      const response = await post('/auth/signup').send({
        email: 'ANN@example.test',
        password: PASSWORD,
        name: 'Other',
      });
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ error: { code: 'EMAIL_TAKEN' } });
    });

    it('refuses a short password', async () => {
      const response = await post('/auth/signup').send({ email: EMAIL, password: 'short', name: 'Ann' });
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    });

    it('sets httpOnly cookies, with the refresh cookie scoped to /auth', async () => {
      await t.signUp(EMAIL);
      const response = await login(EMAIL, PASSWORD);
      expect(response.status).toBe(200);
      const cookies = cookiesOf(response);
      expect(Object.keys(cookies).sort()).toEqual(['tf_access', 'tf_refresh']);
      expect(cookies.tf_access!.attributes).toMatch(/Path=\/; .*HttpOnly; SameSite=Lax$/);
      expect(cookies.tf_refresh!.attributes).toMatch(/Path=\/auth; .*HttpOnly; SameSite=Lax$/);
    });

    it('puts only the user and the active tenant in the access token, for 15 minutes', async () => {
      const { userId } = await t.signUp(EMAIL);
      const { exp, ...claims } = decodeJwt(cookiesOf(await login(EMAIL, PASSWORD)).tf_access!.value);
      expect(claims).toEqual({ sub: userId, active_tenant_id: null });
      expect(exp! - Date.now() / 1000).toBeGreaterThan(14 * 60);
      expect(exp! - Date.now() / 1000).toBeLessThanOrEqual(15 * 60);
    });

    it('answers an unknown email and a wrong password alike, in similar time', async () => {
      await t.signUp(EMAIL);
      const times = { unknown: [] as number[], wrong: [] as number[] };
      for (let i = 0; i < 7; i++) {
        // More attempts than the login limit allows, which is not what is measured here.
        await withRedis((redis) => redis.flushdb());
        for (const [kind, email] of [['unknown', 'nobody@example.test'], ['wrong', EMAIL]] as const) {
          const start = performance.now();
          const response = await login(email, 'not the password');
          times[kind].push(performance.now() - start);
          expect(response.status).toBe(401);
          expect(response.body).toEqual({
            error: { code: 'INVALID_CREDENTIALS', message: 'Wrong email or password' },
          });
          expect(cookiesOf(response)).toEqual({});
        }
      }
      const median = (values: number[]) => values.sort((a, b) => a - b)[3]!;
      // Without the dummy hash, an unknown email takes about a tenth of the time.
      expect(median(times.unknown)).toBeGreaterThan(median(times.wrong) * 0.5);
    });
  });

  describe('refresh', () => {
    it('stores only a hash, valid for 7 days', async () => {
      const token = await newSession();
      const [row] = await asMigrator((db) => db.select().from(refreshTokens));
      expect(row?.tokenHash).toBe(hashSecretToken(token));
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
      const days = (row!.expiresAt.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(6.99);
      expect(days).toBeLessThanOrEqual(7);
    });

    // VERIFY 3b
    it('rotates; reusing the old token returns 401 and stops the newer one too', async () => {
      const first = await newSession();
      const rotated = await refresh(first);
      expect(rotated.status).toBe(204);
      const second = cookiesOf(rotated).tf_refresh!.value;
      expect(second).not.toBe(first);

      const reused = await refresh(first);
      expect(reused.status).toBe(401);
      expect(reused.body).toMatchObject({ error: { code: 'INVALID_REFRESH_TOKEN' } });
      expect((await refresh(second)).status).toBe(401);
    });

    it('lets exactly one of two parallel uses succeed, then revokes the family', async () => {
      const token = await newSession();
      const responses = await Promise.all([refresh(token), refresh(token)]);
      expect(responses.map((response) => response.status).sort()).toEqual([204, 401]);
      const rows = await asMigrator((db) => db.select().from(refreshTokens));
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.revokedAt !== null)).toBe(true);
    });

    it('leaves nothing usable when a reuse races with a rotation', async () => {
      for (let i = 0; i < 10; i++) {
        await emptyDatabase();
        const first = await newSession();
        const second = cookiesOf(await refresh(first)).tf_refresh!.value;
        await Promise.all([refresh(second), refresh(first)]);
        const rows = await asMigrator((db) => db.select().from(refreshTokens));
        expect(rows.filter((row) => row.revokedAt === null)).toEqual([]);
      }
    });

    it("leaves the user's other sessions alone when one is revoked", async () => {
      const first = await newSession();
      const other = cookiesOf(await login(EMAIL, PASSWORD)).tf_refresh!.value;
      await refresh(first);
      await refresh(first);
      expect((await refresh(other)).status).toBe(204);
    });

    it('refuses a missing, unknown or expired token and clears the cookies', async () => {
      const token = await newSession();
      await asMigrator((db) =>
        db
          .update(refreshTokens)
          .set({ expiresAt: new Date(Date.now() - 1000) })
          .where(eq(refreshTokens.tokenHash, hashSecretToken(token))),
      );
      for (const response of [await post('/auth/refresh'), await refresh('unknown'), await refresh(token)]) {
        expect(response.status).toBe(401);
        expect(cookiesOf(response).tf_refresh).toMatchObject({ value: '' });
        expect(cookiesOf(response).tf_access).toMatchObject({ value: '' });
      }
    });
  });

  describe('logout', () => {
    it('revokes the session and clears both cookies', async () => {
      const token = await newSession();
      const response = await post('/auth/logout', { tf_refresh: token });
      expect(response.status).toBe(204);
      expect(cookiesOf(response)).toMatchObject({ tf_access: { value: '' }, tf_refresh: { value: '' } });
      expect((await refresh(token)).status).toBe(401);
    });

    it('succeeds without a session', async () => {
      expect((await post('/auth/logout')).status).toBe(204);
    });
  });

  describe('origin check', () => {
    // VERIFY 3j
    it.each([
      ['a foreign Origin', 'https://evil.test'],
      ['the opaque Origin "null"', 'null'],
      ['no Origin', undefined],
    ])('rejects a POST with %s, cookies or not', async (_name, origin) => {
      const token = await newSession();
      for (const cookie of [`tf_refresh=${token}`, '']) {
        const pending = request(t.url).post('/auth/refresh').set('Cookie', cookie);
        const response = await (origin === undefined ? pending : pending.set('Origin', origin));
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
      }
      // The token was not touched.
      expect((await refresh(token)).status).toBe(204);
    });

    it('accepts every origin in the list', async () => {
      const response = await request(t.url).post('/auth/logout').set('Origin', 'http://other-web.test');
      expect(response.status).toBe(204);
    });
  });
});

describe('session cookies in production behind a proxy prefix', () => {
  it('are Secure, and the refresh cookie uses REFRESH_COOKIE_PATH', async () => {
    const t = await startApp({ NODE_ENV: 'production', REFRESH_COOKIE_PATH: '/api/auth' });
    try {
      await emptyDatabase();
      const response = await request(t.url)
        .post('/auth/signup')
        .set('Origin', ORIGIN)
        .send({ email: EMAIL, password: PASSWORD, name: 'Ann' });
      const cookies = cookiesOf(response);
      expect(cookies.tf_access!.attributes).toMatch(/Path=\/; .*HttpOnly; Secure; SameSite=Lax$/);
      expect(cookies.tf_refresh!.attributes).toMatch(/Path=\/api\/auth; .*HttpOnly; Secure; SameSite=Lax$/);
    } finally {
      await t.app.close();
    }
  });
});
