import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { apiKeys, tenants, usageRollups } from '../../src/db/schema.js';
import { REDIS } from '../../src/redis/redis.token.js';
import { bucketKey, minuteOf, startOf, USAGE_MINUTES, usageField } from '../../src/usage/usage-buckets.js';
import { UsageFlusher } from '../../src/usage/usage-flusher.js';
import { type Agent, createApiKey, EXACT_COUNTS, startApp, switchTo, type TestApp } from '../helpers/app.js';
import { addTenant, asMigrator, emptyDatabase, withRedis } from '../helpers/database.js';
import { eventually } from '../helpers/redis-proxy.js';

/** Any minute will do, as the tests pass `now` to the flush. */
const MINUTE = 29_000_000;
const LATER = startOf(MINUTE + 2);

describe('usage metering', () => {
  let t: TestApp;
  let other: TestApp;
  let ann: { agent: Agent; userId: string };
  let acme: { id: string };

  beforeAll(async () => {
    t = await startApp(EXACT_COUNTS);
    other = await startApp(EXACT_COUNTS);
  });
  beforeEach(async () => {
    await emptyDatabase();
    ann = await t.signUp('ann@example.test');
    acme = await addTenant('Acme', { [ann.userId]: 'OWNER' });
    await switchTo(ann.agent, acme);
  });
  afterAll(async () => {
    await t.app.close();
    await other.app.close();
  });

  const flush = (now: Date, app = t) => app.app.get(UsageFlusher).flush(now);
  const rollups = () =>
    asMigrator((db) => db.select().from(usageRollups).orderBy(usageRollups.bucketStart));
  const minutesInRedis = () => withRedis((redis) => redis.smembers(USAGE_MINUTES));

  /** Puts counts in Redis as the recorder does: `[allowed, blocked]` per "tenant key". */
  const fill = (minute: number, counts: [string, string, number, number][]) =>
    withRedis(async (redis) => {
      for (const [tenantId, apiKeyId, allowed, blocked] of counts) {
        await redis.hset(bucketKey(minute), {
          [usageField(tenantId, apiKeyId, 'allowed')]: allowed,
          [usageField(tenantId, apiKeyId, 'blocked')]: blocked,
        });
      }
      await redis.sadd(USAGE_MINUTES, minute);
    });

  /** Another tenant with a key. */
  async function globexWithKey() {
    const bob = await t.signUp('bob@example.test');
    const globex = await addTenant('Globex', { [bob.userId]: 'OWNER' });
    await switchTo(bob.agent, globex);
    return { tenantId: globex.id, keyId: (await createApiKey(bob.agent)).id };
  }

  // VERIFY 5
  it('writes exactly the allowed and blocked calls of a minute, however often it is flushed', async () => {
    const { key, id } = await createApiKey(ann.agent);
    const responses = await Promise.all(
      Array.from({ length: 27 }, () => t.client(key).get('/v1/ping').then((r) => r)),
    );
    expect(responses.filter(({ status }) => status === 200)).toHaveLength(20);
    const total = async () =>
      withRedis(async (redis) => {
        let sum = 0;
        for (const minute of await redis.smembers(USAGE_MINUTES)) {
          for (const count of await redis.hvals(bucketKey(Number(minute)))) sum += Number(count);
        }
        return sum;
      });
    // The requests did not wait for their counts.
    await eventually(async () => expect(await total()).toBe(27));

    const now = new Date(Date.now() + 3 * 60_000);
    await flush(now);
    const written = await rollups();
    // The calls may have fallen on both sides of a minute.
    const sum = (outcome: 'allowed' | 'blocked') => written.reduce((n, row) => n + row[outcome], 0);
    expect([sum('allowed'), sum('blocked')]).toEqual([20, 7]);
    for (const row of written) {
      expect(row).toMatchObject({ tenantId: acme.id, apiKeyId: id });
      expect(row.bucketStart.getTime() % 60_000).toBe(0);
    }
    expect(await minutesInRedis()).toEqual([]);

    await flush(now);
    expect(await rollups()).toEqual(written);
  });

  it('counts a call that is refused later, but not one without a valid key', async () => {
    const readOnly = await createApiKey(ann.agent, ['projects:read']);
    const client = t.client(readOnly.key);
    await client.post('/v1/projects').send({ name: 'P' }).expect(403);
    await client.get(`/v1/projects/${randomUUID()}`).expect(404);
    await t.client('tf_live_unknown').get('/v1/ping').expect(401);
    await eventually(async () => {
      await flush(new Date(Date.now() + 3 * 60_000));
      expect((await rollups()).reduce((n, row) => n + row.allowed, 0)).toBe(2);
    });
  });

  it('writes the same totals when a bucket is flushed again after a failed delete', async () => {
    const { id } = await createApiKey(ann.agent);
    await fill(MINUTE, [[acme.id, id, 20, 7]]);
    await flush(LATER);
    await fill(MINUTE, [[acme.id, id, 20, 7]]);
    await flush(LATER);
    expect(await rollups()).toEqual([
      { tenantId: acme.id, apiKeyId: id, bucketStart: startOf(MINUTE), allowed: 20, blocked: 7 },
    ]);
  });

  it('takes a bucket once it is 2 minutes old, not before', async () => {
    const { id } = await createApiKey(ann.agent);
    await fill(MINUTE, [[acme.id, id, 1, 0]]);
    await flush(new Date(LATER.getTime() - 1));
    expect(await rollups()).toEqual([]);
    expect(await minutesInRedis()).toEqual([String(MINUTE)]);
    await flush(LATER);
    expect(await rollups()).toHaveLength(1);
    expect(await minutesInRedis()).toEqual([]);
  });

  it('gives the same result when two API instances flush at once', async () => {
    const globex = await globexWithKey();
    const keys = [await createApiKey(ann.agent), await createApiKey(ann.agent)];
    for (let i = 0; i < 5; i++) {
      await fill(MINUTE + i, [
        ...keys.map(({ id }, n): [string, string, number, number] => [acme.id, id, 10 + n, i]),
        [globex.tenantId, globex.keyId, 5, 1],
      ]);
    }
    const now = startOf(MINUTE + 10);
    await Promise.all([flush(now, t), flush(now, other), flush(now, t), flush(now, other)]);
    const rows = await rollups();
    expect(rows).toHaveLength(15);
    expect(rows.reduce((n, row) => n + row.allowed, 0)).toBe(5 * (10 + 11 + 5));
    expect(rows.reduce((n, row) => n + row.blocked, 0)).toBe((0 + 1 + 2 + 3 + 4) * 2 + 5);
    expect(await minutesInRedis()).toEqual([]);
  });

  it('keeps a bucket until every tenant in it is written, without holding up the others', async () => {
    const { id } = await createApiKey(ann.agent);
    const globex = await globexWithKey();
    await fill(MINUTE, [
      [acme.id, id, 3, 0],
      [globex.tenantId, globex.keyId, 4, 0],
    ]);
    await fill(MINUTE + 1, [[globex.tenantId, globex.keyId, 6, 0]]);
    const refuseAcme = `alter table usage_rollups add constraint test_fail check (tenant_id <> '${acme.id}')`;
    await asMigrator((db) => db.execute(refuseAcme));
    const warn = jest.fn();
    Logger.overrideLogger({ log: warn, warn, error: warn });
    try {
      await flush(startOf(MINUTE + 3));
    } finally {
      Logger.overrideLogger(['error', 'warn', 'log']);
      await asMigrator((db) => db.execute('alter table usage_rollups drop constraint test_fail'));
    }
    expect(JSON.stringify(warn.mock.calls)).toContain('test_fail');
    expect((await rollups()).map((row) => [row.tenantId, row.allowed])).toEqual([
      [globex.tenantId, 4],
      [globex.tenantId, 6],
    ]);
    expect(await minutesInRedis()).toEqual([String(MINUTE)]);

    await flush(startOf(MINUTE + 3));
    expect(await rollups()).toHaveLength(3);
    expect(await minutesInRedis()).toEqual([]);
  });

  it('drops the counts of deleted keys and tenants, and writes the rest', async () => {
    const kept = await createApiKey(ann.agent);
    const deleted = await createApiKey(ann.agent);
    const globex = await globexWithKey();
    await fill(MINUTE, [
      [acme.id, deleted.id, 1, 0],
      [acme.id, kept.id, 2, 0],
      [globex.tenantId, globex.keyId, 3, 0],
      // A key of one tenant under another: never written by the API, and refused here.
      [acme.id, globex.keyId, 9, 9],
    ]);
    await withRedis((redis) => redis.hset(bucketKey(MINUTE), 'not a field', 5));
    await asMigrator(async (db) => {
      await db.delete(apiKeys).where(eq(apiKeys.id, deleted.id));
      await db.delete(tenants).where(eq(tenants.id, globex.tenantId));
    });
    await flush(LATER);
    expect(await rollups()).toMatchObject([{ tenantId: acme.id, apiKeyId: kept.id, allowed: 2 }]);
    expect(await minutesInRedis()).toEqual([]);
    expect(await withRedis((redis) => redis.exists(bucketKey(MINUTE)))).toBe(0);
  });

  it('lets buckets expire after a day, in case nothing flushes them', async () => {
    const { key } = await createApiKey(ann.agent);
    await t.client(key).get('/v1/ping').expect(200);
    const [minute] = await eventually(async () => {
      const minutes = await minutesInRedis();
      expect(minutes).toHaveLength(1);
      return minutes;
    });
    expect(Math.abs(Number(minute) - minuteOf(new Date()))).toBeLessThanOrEqual(1);
    const ttl = await withRedis((redis) => redis.ttl(bucketKey(Number(minute))));
    expect(ttl).toBeGreaterThan(86_300);

    // An expired bucket leaves only its number behind, which the next flush removes.
    await withRedis((redis) => redis.del(bucketKey(Number(minute))));
    await flush(new Date(Date.now() + 3 * 60_000));
    expect(await minutesInRedis()).toEqual([]);
    expect(await rollups()).toEqual([]);
  });

  it('does not fail or delay a request when counting fails', async () => {
    const { key } = await createApiKey(ann.agent);
    const redis = t.app.get<{ multi(): unknown }>(REDIS);
    const multi = jest.spyOn(redis, 'multi').mockImplementation(() => {
      const chain = { hincrby: () => chain, expire: () => chain, sadd: () => chain };
      const exec = () =>
        new Promise((_resolve, reject) => setTimeout(reject, 300, new Error('connection lost')));
      return Object.assign(chain, { exec });
    });
    try {
      const start = performance.now();
      await t.client(key).get('/v1/ping').expect(200);
      expect(performance.now() - start).toBeLessThan(90);
      expect(multi).toHaveBeenCalledTimes(1);
      // The failure comes later and concerns nobody.
      await new Promise((resolve) => setTimeout(resolve, 350));
      await t.client(key).get('/v1/ping').expect(200);
    } finally {
      multi.mockRestore();
    }
  });
});

describe('the flush timer', () => {
  it('flushes at each interval, one flush at a time, and stops on shutdown', async () => {
    const t = await startApp();
    const flusher = t.app.get(UsageFlusher);
    let running = 0;
    let most = 0;
    let finished = 0;
    const flush = jest.spyOn(flusher, 'flush').mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 60));
      running--;
      finished++;
      if (finished === 1) throw new Error('Redis is down');
    });
    // Not started by the app itself, only by main.ts.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(flush).not.toHaveBeenCalled();

    Logger.overrideLogger(false);
    flusher.start(20);
    await eventually(() => Promise.resolve(expect(flush.mock.calls.length).toBeGreaterThan(2)));
    expect(most).toBe(1);
    await eventually(() => Promise.resolve(expect(running).toBe(1)));
    await t.app.close();
    // The flush in progress was finished, and no other one starts.
    expect(finished).toBe(flush.mock.calls.length);
    const calls = flush.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(flush).toHaveBeenCalledTimes(calls);
  });
});
