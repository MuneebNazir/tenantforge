import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  liveUsageResponseSchema,
  type UsageRange,
  type UsageResponse,
  usageResponseSchema,
} from '@tenantforge/shared';
import { usageRollups } from '../../src/db/schema.js';
import { FastRedis } from '../../src/redis/fast-redis.js';
import { bucketKey, minuteOf, startOf, USAGE_MINUTES, usageField } from '../../src/usage/usage-buckets.js';
import { UsageFlusher } from '../../src/usage/usage-flusher.js';
import { type Agent, createApiKey, EXACT_COUNTS, startApp, switchTo, type TestApp } from '../helpers/app.js';
import { addTenant, asMigrator, emptyDatabase, setPlan, withRedis } from '../helpers/database.js';

const MINUTE_MS = 60_000;

describe('usage', () => {
  let t: TestApp;
  let ann: { agent: Agent; userId: string };
  let acme: { id: string };
  let keyId: string;
  let key: string;
  /** Read once per test. The tests allow for the clock moving on to the next minute. */
  let thisMinute: number;

  beforeAll(async () => {
    t = await startApp(EXACT_COUNTS);
  });
  beforeEach(async () => {
    await emptyDatabase();
    ann = await t.signUp('ann@example.test');
    acme = await addTenant('Acme', { [ann.userId]: 'OWNER' });
    await switchTo(ann.agent, acme);
    ({ id: keyId, key } = await createApiKey(ann.agent));
    thisMinute = minuteOf(new Date());
  });
  afterAll(() => t.app.close());

  async function read(range?: UsageRange, agent = ann.agent): Promise<UsageResponse> {
    const response = await agent.get('/usage').query(range ? { range } : {});
    expect(response.status).toBe(200);
    return usageResponseSchema.strict().parse(response.body);
  }
  const at = (usage: UsageResponse, minute: number) => {
    const size = usage.bucketSeconds * 1000;
    const start = Math.floor((minute * MINUTE_MS) / size) * size;
    return usage.buckets.find((bucket) => Date.parse(bucket.start) === start);
  };

  const inPostgres = (minute: number, allowed: number, blocked: number, apiKeyId = keyId, tenantId = acme.id) =>
    asMigrator((db) =>
      db
        .insert(usageRollups)
        .values({ tenantId, apiKeyId, bucketStart: startOf(minute), allowed, blocked }),
    );
  const inRedis = (minute: number, allowed: number, blocked: number, apiKeyId = keyId, tenantId = acme.id) =>
    withRedis(async (redis) => {
      await redis.hset(bucketKey(minute), {
        [usageField(tenantId, apiKeyId, 'allowed')]: allowed,
        [usageField(tenantId, apiKeyId, 'blocked')]: blocked,
      });
      await redis.sadd(USAGE_MINUTES, minute);
    });

  it.each([
    ['1h', 60, 60],
    ['24h', 900, 96],
  ] as const)('returns every bucket of %s in order, zeros included', async (range, seconds, count) => {
    const usage = await read(range);
    expect(usage).toMatchObject({ range, bucketSeconds: seconds, complete: true });
    expect(usage.totals).toEqual({ allowed: 0, blocked: 0 });
    expect(usage.buckets).toHaveLength(count);
    const starts = usage.buckets.map(({ start }) => Date.parse(start));
    starts.forEach((start, i) => {
      expect(start % (seconds * 1000)).toBe(0);
      if (i > 0) expect(start - starts[i - 1]!).toBe(seconds * 1000);
    });
    // The last one is the bucket of now.
    expect(starts.at(-1)!).toBeLessThanOrEqual(Date.now());
    expect(starts.at(-1)! + seconds * 1000).toBeGreaterThan(thisMinute * MINUTE_MS);
    for (const { allowed, blocked } of usage.buckets) expect([allowed, blocked]).toEqual([0, 0]);
  });

  it('merges Postgres and Redis, adds up keys, and counts a minute in both only once', async () => {
    const second = await createApiKey(ann.agent);
    // Flushed and gone from Redis.
    await inPostgres(thisMinute - 10, 5, 1);
    await inPostgres(thisMinute - 10, 7, 0, second.id);
    // Flushed, but not deleted yet.
    await inPostgres(thisMinute - 3, 20, 4);
    await inRedis(thisMinute - 3, 20, 4);
    // Not flushed yet.
    await inRedis(thisMinute - 1, 3, 2);
    await inRedis(thisMinute - 1, 1, 0, second.id);

    for (const range of ['1h', '24h'] as const) {
      const usage = await read(range);
      expect(usage.totals).toEqual({ allowed: 5 + 7 + 20 + 3 + 1, blocked: 1 + 4 + 2 });
      const sum = (outcome: 'allowed' | 'blocked') =>
        usage.buckets.reduce((n, bucket) => n + bucket[outcome], 0);
      expect({ allowed: sum('allowed'), blocked: sum('blocked') }).toEqual(usage.totals);
    }
    const hour = await read();
    expect(hour.range).toBe('1h');
    expect(at(hour, thisMinute - 10)).toMatchObject({ allowed: 12, blocked: 1 });
    expect(at(hour, thisMinute - 3)).toMatchObject({ allowed: 20, blocked: 4 });
    expect(at(hour, thisMinute - 1)).toMatchObject({ allowed: 4, blocked: 2 });
  });

  it('gives the same answer before, during and after a flush', async () => {
    for (let i = 3; i < 13; i++) await inRedis(thisMinute - i, 10, 1);
    const flusher = t.app.get(UsageFlusher);
    let flushing = true;
    const flush = flusher.flush(new Date()).finally(() => (flushing = false));
    do {
      expect((await read()).totals).toEqual({ allowed: 100, blocked: 10 });
    } while (flushing);
    await flush;
    expect((await read()).totals).toEqual({ allowed: 100, blocked: 10 });
    expect(await withRedis((redis) => redis.scard(USAGE_MINUTES))).toBe(0);
  });

  it('leaves out what is older than the range', async () => {
    await inPostgres(thisMinute - 58, 1, 0);
    await inPostgres(thisMinute - 61, 10, 0);
    await inRedis(thisMinute - 62, 10, 0);
    await inPostgres(thisMinute - 23 * 60, 100, 0);
    await inPostgres(thisMinute - 24 * 60 - 1, 1000, 0);
    expect((await read('1h')).totals.allowed).toBe(1);
    expect((await read('24h')).totals.allowed).toBe(121);
  });

  it("never includes another tenant's usage", async () => {
    const bob = await t.signUp('bob@example.test');
    const globex = await addTenant('Globex', { [bob.userId]: 'OWNER', [ann.userId]: 'ADMIN' });
    await switchTo(bob.agent, globex);
    const other = await createApiKey(bob.agent);
    await inPostgres(thisMinute - 5, 50, 5, other.id, globex.id);
    await inRedis(thisMinute - 1, 60, 6, other.id, globex.id);
    await inRedis(thisMinute - 1, 2, 0);
    expect((await read('1h')).totals).toEqual({ allowed: 2, blocked: 0 });
    expect((await read('1h', bob.agent)).totals).toEqual({ allowed: 110, blocked: 11 });
  });

  it('shows real calls right away, and the limit without using it', async () => {
    const client = t.client(key);
    const live = async () =>
      liveUsageResponseSchema.strict().parse((await ann.agent.get('/usage/live').expect(200)).body);
    const free = { plan: 'FREE', limit: 20, windowSeconds: 60 };
    expect(await live()).toEqual({ ...free, used: 0, remaining: 20 });
    for (let i = 0; i < 23; i++) await client.get('/v1/ping');
    for (let i = 0; i < 3; i++) expect(await live()).toEqual({ ...free, used: 20, remaining: 0 });
    expect((await read()).totals).toEqual({ allowed: 20, blocked: 3 });

    await setPlan(acme.id, 'PRO');
    expect(await live()).toMatchObject({ plan: 'PRO', limit: 100, used: 20, remaining: 80 });
  });

  it('is open to a MEMBER, and refuses an unknown range', async () => {
    const bob = await t.signUp('bob@example.test');
    const globex = await addTenant('Globex', { [bob.userId]: 'MEMBER' });
    await switchTo(bob.agent, globex);
    expect((await read('24h', bob.agent)).totals).toEqual({ allowed: 0, blocked: 0 });
    expect((await bob.agent.get('/usage/live')).status).toBe(200);
    expect((await bob.agent.get('/usage?range=7d')).status).toBe(400);
  });

  it('says so when Redis does not answer: older minutes only, and no live count', async () => {
    await inPostgres(thisMinute - 10, 5, 1);
    await inRedis(thisMinute - 1, 3, 2);
    const run = jest
      .spyOn(t.app.get(FastRedis), 'run')
      .mockRejectedValue(new Error('Redis is not answering'));
    try {
      const usage = await read();
      expect(usage.complete).toBe(false);
      expect(usage.totals).toEqual({ allowed: 5, blocked: 1 });
      const live = await ann.agent.get('/usage/live');
      expect(live.status).toBe(503);
      expect(live.body).toMatchObject({ error: { code: 'USAGE_UNAVAILABLE' } });
    } finally {
      run.mockRestore();
    }
  });
});
