import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { Response } from 'supertest';
import { LoginLimiter } from '../../src/auth/login-limiter.js';
import { RateLimiter } from '../../src/rate-limit/rate-limiter.js';
import { PASSWORD, startApp, type TestApp } from '../helpers/app.js';
import { emptyDatabase, withRedis } from '../helpers/database.js';

const EMAIL = 'ann@example.test';

describe('limits for people', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(emptyDatabase);
  afterAll(() => t.app.close());

  const login = (email: string, password: string) =>
    t.browser().post('/auth/login').send({ email, password });
  const statuses = (responses: Response[]) => responses.map(({ status }) => status);

  describe('login', () => {
    it('allows 5 attempts per email, then refuses even the right password', async () => {
      await t.signUp(EMAIL);
      await t.signUp('bob@example.test');
      // The same email to the users table, so the same attempts here.
      const spellings = [EMAIL, 'ANN@example.test', ' Ann@Example.Test ', EMAIL, 'ann@EXAMPLE.test'];
      for (const email of spellings) {
        expect((await login(email, 'wrong password')).status).toBe(401);
      }
      const refused = await login(EMAIL, PASSWORD);
      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ error: { code: 'rate_limited' } });
      const wait = Number(refused.headers['retry-after']);
      expect(wait).toBeGreaterThan(14 * 60);
      expect(wait).toBeLessThanOrEqual(15 * 60);

      expect((await login('bob@example.test', PASSWORD)).status).toBe(200);
    });

    it('lets exactly 5 of 12 parallel attempts reach the password check', async () => {
      await t.signUp(EMAIL);
      const responses = await Promise.all(
        Array.from({ length: 12 }, () => login(EMAIL, 'wrong password').then((r) => r)),
      );
      expect(statuses(responses).sort()).toEqual([
        ...Array<number>(5).fill(401),
        ...Array<number>(7).fill(429),
      ]);
    });

    it('limits an email that has no account in the same way', async () => {
      const responses = [];
      for (let i = 0; i < 6; i++) responses.push(await login('nobody@example.test', 'x'));
      expect(statuses(responses)).toEqual([401, 401, 401, 401, 401, 429]);
    });

    it('counts each IP address apart', async () => {
      const limiter = t.app.get(LoginLimiter);
      for (let i = 0; i < 5; i++) await limiter.check('192.0.2.1', EMAIL);
      await expect(limiter.check('192.0.2.1', EMAIL)).rejects.toThrow('Too many requests');
      await limiter.check('192.0.2.2', EMAIL);
    });

    it('puts no email in Redis or in the logs', async () => {
      const log = jest.fn();
      Logger.overrideLogger({ log, warn: log, error: log });
      const take = jest.spyOn(t.app.get(RateLimiter), 'take');
      try {
        await login(EMAIL, 'x').expect(401);
        take.mockRejectedValueOnce(new Error('Redis is not answering'));
        await login(EMAIL, 'x').expect(503);
      } finally {
        take.mockRestore();
        Logger.overrideLogger(['error', 'warn', 'log']);
      }
      expect(JSON.stringify(log.mock.calls)).toContain('Redis is not answering');
      expect(JSON.stringify(log.mock.calls)).not.toContain('ann@');
      const keys = await withRedis((redis) => redis.keys('*'));
      expect(keys).toEqual([expect.stringMatching(/^rl:login:[0-9a-f]{64}$/)]);
    });
  });

  describe('dashboard', () => {
    it('allows 300 requests a minute per user, and counts each user apart', async () => {
      const ann = await t.signUp(EMAIL);
      const bob = await t.signUp('bob@example.test');
      const responses: Response[] = [];
      for (let i = 0; i < 8; i++) {
        responses.push(
          ...(await Promise.all(
            Array.from({ length: 40 }, () => ann.agent.get('/auth/me').then((r) => r)),
          )),
        );
      }
      const refused = responses.filter(({ status }) => status === 429);
      expect(responses.filter(({ status }) => status === 200)).toHaveLength(300);
      expect(refused).toHaveLength(20);
      expect(refused[0]!.body).toMatchObject({ error: { code: 'rate_limited' } });
      expect(refused[0]!.headers['retry-after']).toMatch(/^[1-9]\d?$/);
      expect((await bob.agent.get('/auth/me')).status).toBe(200);
    });
  });
});
