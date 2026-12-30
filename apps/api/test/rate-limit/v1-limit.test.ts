import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { Plan } from '@tenantforge/shared';
import request, { type Response } from 'supertest';
import type { Env } from '../../src/config/env.js';
import { RateLimiter } from '../../src/rate-limit/rate-limiter.js';
import { createApiKey, startApp, switchTo, type TestApp } from '../helpers/app.js';
import {
  addTenant,
  emptyDatabase,
  releaseTogether,
  setPlan,
  withRedis,
} from '../helpers/database.js';
import { eventually, type RedisProxy, startRedisProxy } from '../helpers/redis-proxy.js';

/** A tenant with an owner's session and an API key. */
async function tenantWithKey(t: TestApp, name: string, plan: Plan = 'FREE') {
  const { agent, userId } = await t.signUp(`${name.toLowerCase()}@example.test`);
  const tenant = await addTenant(name, { [userId]: 'OWNER' });
  await setPlan(tenant.id, plan);
  await switchTo(agent, tenant);
  const { key } = await createApiKey(agent);
  return { agent, tenant, key };
}

const ping = (t: TestApp, key: string) => t.client(key).get('/v1/ping');
const header = (response: Response, name: string) => Number(response.headers[name]);
const RATE_HEADERS = ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'];

function countByStatus(responses: Response[]): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const { status } of responses) counts[status] = (counts[status] ?? 0) + 1;
  return counts;
}

/** Sends `count` requests that are all in progress at once. */
async function burst(t: TestApp, key: string, count: number): Promise<Response[]> {
  let peak = 0;
  const responses = await releaseTogether(
    () => Promise.all(Array.from({ length: count }, () => ping(t, key).then((r) => r))),
    () => {
      peak = Math.max(peak, t.inFlight());
      return peak === count;
    },
  );
  expect(peak).toBe(count);
  return responses;
}

describe('the /v1 rate limit, with the limits of the plans', () => {
  let t: TestApp;
  let other: TestApp;

  beforeAll(async () => {
    t = await startApp();
    other = await startApp();
  });
  const skipped = () => [t, other].map(({ app }) => app.get(RateLimiter).skipped);
  let skippedBefore: number[];
  beforeEach(async () => {
    skippedBefore = skipped();
    await emptyDatabase();
  });
  // A skipped request would explain a wrong count: Redis took longer than 100 ms.
  afterEach(() => expect(skipped()).toEqual(skippedBefore));
  afterAll(async () => {
    await t.app.close();
    await other.app.close();
  });

  // VERIFY 4a
  it.each(Array.from({ length: 10 }, (_, i) => i + 1))(
    'allows exactly 20 of 50 parallel requests on FREE (run %d of 10)',
    async () => {
      const { key } = await tenantWithKey(t, 'Acme');
      expect(countByStatus(await burst(t, key, 50))).toEqual({ 200: 20, 429: 30 });
    },
  );

  // VERIFY 4b
  it('allows exactly 100 of 120 parallel requests on PRO', async () => {
    const { key } = await tenantWithKey(t, 'Acme', 'PRO');
    expect(countByStatus(await burst(t, key, 120))).toEqual({ 200: 100, 429: 20 });
  });

  it('counts exactly across two API instances and two keys of one tenant', async () => {
    const { agent, key } = await tenantWithKey(t, 'Acme');
    const second = await createApiKey(agent);
    const responses = await releaseTogether(
      () =>
        Promise.all(
          Array.from({ length: 50 }, (_, i) =>
            ping(i % 2 ? t : other, i % 4 < 2 ? key : second.key).then((r) => r),
          ),
        ),
      () => t.inFlight() + other.inFlight() === 50,
    );
    expect(countByStatus(responses)).toEqual({ 200: 20, 429: 30 });
  });

  // VERIFY 4c
  it('counts X-RateLimit-Remaining down to 0, then answers 429 with Retry-After', async () => {
    const { key } = await tenantWithKey(t, 'Acme');
    const started = Date.now();
    for (let remaining = 19; remaining >= 0; remaining--) {
      const response = await ping(t, key);
      expect(response.status).toBe(200);
      expect(header(response, 'x-ratelimit-limit')).toBe(20);
      expect(header(response, 'x-ratelimit-remaining')).toBe(remaining);
      expect(response.headers).not.toHaveProperty('retry-after');
    }
    const blocked = await ping(t, key);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: { code: 'rate_limited', message: expect.stringMatching(/^Too many requests/) },
    });
    expect(header(blocked, 'x-ratelimit-limit')).toBe(20);
    expect(header(blocked, 'x-ratelimit-remaining')).toBe(0);
    expect(blocked.headers['retry-after']).toMatch(/^[1-9]\d*$/);
    expect(header(blocked, 'retry-after')).toBeLessThanOrEqual(60);
    // When the first request leaves the window. The clocks of Redis and this process may differ.
    const reset = header(blocked, 'x-ratelimit-reset') * 1000;
    expect(Math.abs(reset - (started + 60_000))).toBeLessThan(3_000);
  });

  it('sends the headers on every response once the key is accepted, also on errors', async () => {
    const { agent, key } = await tenantWithKey(t, 'Acme');
    const readOnly = t.client((await createApiKey(agent, ['projects:read'])).key);
    const client = t.client(key);
    const responses = [
      [200, await client.get('/v1/projects')],
      [201, await client.post('/v1/projects').send({ name: 'P' })],
      [400, await client.post('/v1/projects').send({ name: '' })],
      [400, await client.get('/v1/projects/not-an-id')],
      [404, await client.get(`/v1/projects/${randomUUID()}`)],
      [403, await readOnly.post('/v1/projects').send({ name: 'P' })],
    ] as const;
    responses.forEach(([status, response], i) => {
      expect(response.status).toBe(status);
      expect(header(response, 'x-ratelimit-limit')).toBe(20);
      expect(header(response, 'x-ratelimit-remaining')).toBe(19 - i);
      expect(header(response, 'x-ratelimit-reset')).toBeGreaterThan(Date.now() / 1000);
    });

    const refused = await ping(t, 'tf_live_unknown');
    expect(refused.status).toBe(401);
    for (const name of RATE_HEADERS) expect(refused.headers).not.toHaveProperty(name);
  });

  // VERIFY 4f
  it("leaves Globex alone when Acme's limit is used up", async () => {
    const acme = await tenantWithKey(t, 'Acme');
    const globex = await tenantWithKey(t, 'Globex');
    await burst(t, acme.key, 30);
    expect((await ping(t, acme.key)).status).toBe(429);
    const response = await ping(t, globex.key);
    expect(response.status).toBe(200);
    expect(header(response, 'x-ratelimit-remaining')).toBe(19);
  });

  it('applies a changed plan to the next request', async () => {
    const { key, tenant } = await tenantWithKey(t, 'Acme');
    await burst(t, key, 21);
    await setPlan(tenant.id, 'PRO');
    const response = await ping(t, key);
    expect(response.status).toBe(200);
    expect(header(response, 'x-ratelimit-remaining')).toBe(79);
  });

  it('keeps the counts in one key per tenant', async () => {
    const { key, tenant } = await tenantWithKey(t, 'Acme');
    await ping(t, key).expect(200);
    await withRedis(async (redis) => expect(await redis.zcard(`rl:{${tenant.id}}`)).toBe(1));
  });
});

describe('the /v1 rate limit, with a window of 2 seconds', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp({ RATE_LIMIT_FREE: 5, RATE_LIMIT_WINDOW_MS: 2_000 });
  });
  beforeEach(emptyDatabase);
  afterAll(() => t.app.close());

  // VERIFY 4d
  it('allows requests again once the window has passed', async () => {
    const { key } = await tenantWithKey(t, 'Acme');
    expect(countByStatus(await burst(t, key, 8))).toEqual({ 200: 5, 429: 3 });
    const blocked = await ping(t, key);
    expect(blocked.status).toBe(429);
    expect([1, 2]).toContain(header(blocked, 'retry-after'));
    // Doing what Retry-After says is enough.
    await sleep(header(blocked, 'retry-after') * 1000);
    expect((await ping(t, key)).status).toBe(200);
  });

  // VERIFY 4e
  it('recovers on time while it is hammered', async () => {
    const { key } = await tenantWithKey(t, 'Acme');
    const first = performance.now();
    for (let i = 0; i < 5; i++) expect((await ping(t, key)).status).toBe(200);
    let blocked = 0;
    for (;;) {
      const { status } = await ping(t, key);
      if (status === 200) break;
      expect(status).toBe(429);
      blocked++;
      expect(performance.now() - first).toBeLessThan(4_000);
    }
    // Had the blocked calls counted, there would be no recovery until they stopped.
    expect(blocked).toBeGreaterThan(20);
    expect(performance.now() - first).toBeGreaterThan(1_900);
    expect(performance.now() - first).toBeLessThan(2_600);
  });
});

// VERIFY 4h
describe('when Redis is not there', () => {
  // Tenants and keys are made through an app that works.
  let healthy: TestApp;
  let t: TestApp;
  let proxy: RedisProxy | undefined;

  beforeAll(async () => {
    healthy = await startApp();
  });
  beforeEach(emptyDatabase);
  afterEach(async () => {
    await t.app.close();
    await proxy?.stop();
    proxy = undefined;
  });
  afterAll(() => healthy.app.close());

  async function start(env: Partial<Env>) {
    t = await startApp(env);
    Logger.overrideLogger(false);
  }
  const skipped = async () =>
    ((await request(t.url).get('/health')).body as { rate_limit_skipped: number }).rate_limit_skipped;
  const login = () =>
    t.browser().post('/auth/login').send({ email: 'acme@example.test', password: 'wrong password' });

  it('lets /v1 and the dashboard through and counts them, and refuses to sign anyone in', async () => {
    await start({ REDIS_URL: 'redis://127.0.0.1:1' });
    const { key } = await tenantWithKey(healthy, 'Acme');
    expect(await skipped()).toBe(0);
    for (let i = 1; i <= 25; i++) {
      const response = await ping(t, key);
      expect(response.status).toBe(200);
      expect(header(response, 'x-ratelimit-limit')).toBe(20);
      expect(header(response, 'x-ratelimit-remaining')).toBe(20);
      expect(await skipped()).toBe(i);
    }

    const refused = await login();
    expect(refused.status).toBe(503);
    expect(refused.body).toMatchObject({ error: { code: 'LOGIN_UNAVAILABLE' } });
    expect(await skipped()).toBe(25);

    // Signing up is not limited, so it gives a session to try the dashboard with.
    const { agent } = await t.signUp('new@example.test');
    expect((await agent.get('/auth/me')).status).toBe(200);
    expect(await skipped()).toBe(26);
  });

  it('waits no longer than 100 ms for a Redis that hangs, and recovers by itself', async () => {
    proxy = await startRedisProxy();
    await start({ REDIS_URL: proxy.url });
    const { key } = await tenantWithKey(healthy, 'Acme');
    await ping(t, key).expect(200);

    proxy.hang();
    const times: number[] = [];
    for (let i = 0; i < 30; i++) {
      const start = performance.now();
      const response = await ping(t, key);
      times.push(performance.now() - start);
      expect(response.status).toBe(200);
    }
    // The rest is the time the request itself takes.
    expect(Math.max(...times)).toBeLessThan(250);
    expect(await skipped()).toBe(30);
    const refused = await login();
    expect(refused.status).toBe(503);

    await proxy.resume();
    const remaining = await eventually(async () => {
      const value = header(await ping(t, key), 'x-ratelimit-remaining');
      expect(value).toBeLessThan(19);
      return value;
    });
    // At most one of the 30 reached Redis late, so the outage did not use up the limit.
    expect(remaining).toBeGreaterThanOrEqual(17);
    expect((await login()).status).toBe(401);
  });
});
