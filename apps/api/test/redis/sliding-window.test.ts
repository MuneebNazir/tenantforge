import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Redis } from 'ioredis';
import { requireEnv } from '../../src/config/env-file.js';
import { defineSlidingWindow } from '../../src/redis/lua/sliding-window.js';

describe('sliding-window.lua', () => {
  const KEY = 'rl:{test}';
  let redis: Redis;
  let id = 0;

  beforeAll(() => {
    redis = new Redis(requireEnv('REDIS_URL'));
    defineSlidingWindow(redis);
  });
  beforeEach(() => redis.flushdb());
  afterAll(() => redis.disconnect());

  const take = async (limit: number, windowMs: number) => {
    const [allowed, remaining, resetMs, nowMs] = await redis.slidingWindow(
      KEY,
      limit,
      windowMs,
      `request-${id++}`,
    );
    return { allowed: allowed === 1, remaining, resetMs, nowMs };
  };

  // VERIFY 4g
  it('counts every call made in the same millisecond', async () => {
    // One transaction, so Redis runs the calls back to back. Its clock stands still meanwhile.
    const transaction = redis.multi();
    for (let i = 0; i < 200; i++) transaction.slidingWindow(KEY, 150, 60_000, `same-${i}`);
    const replies = (await transaction.exec())!.map(([error, reply]) => {
      expect(error).toBeNull();
      return reply as [number, number, number, number];
    });
    expect(new Set(replies.map(([, , , now]) => now)).size).toBe(1);
    expect(replies.filter(([allowed]) => allowed === 1)).toHaveLength(150);
    expect(replies.map(([, remaining]) => remaining)).toEqual([
      ...Array.from({ length: 150 }, (_, i) => 149 - i),
      ...Array<number>(50).fill(0),
    ]);
    expect(await redis.zcard(KEY)).toBe(150);
  });

  it('counts parallel calls from several connections exactly', async () => {
    const others = Array.from({ length: 4 }, () => redis.duplicate());
    others.forEach(defineSlidingWindow);
    const replies = await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        others[i % others.length]!.slidingWindow(KEY, 50, 60_000, `parallel-${i}`),
      ),
    );
    others.forEach((other) => other.disconnect());
    expect(replies.filter(([allowed]) => allowed === 1)).toHaveLength(50);
  });

  it('allows a request as soon as the oldest one leaves the window, not all at once', async () => {
    const first = await take(2, 400);
    expect(first).toMatchObject({ allowed: true, remaining: 1, resetMs: 400 });
    await sleep(200);
    expect(await take(2, 400)).toMatchObject({ allowed: true, remaining: 0 });
    const blocked = await take(2, 400);
    expect(blocked).toMatchObject({ allowed: false, remaining: 0 });
    expect(blocked.nowMs + blocked.resetMs).toBe(first.nowMs + 400);

    await sleep(blocked.resetMs + 2);
    // Only the first has left: one place, not two.
    expect(await take(2, 400)).toMatchObject({ allowed: true, remaining: 0 });
    expect(await take(2, 400)).toMatchObject({ allowed: false });
  });

  it('adds nothing and extends nothing for a blocked call', async () => {
    await take(1, 60_000);
    const before = { entries: await redis.zrange(KEY, 0, -1), expiry: await redis.pexpiretime(KEY) };
    for (let i = 0; i < 20; i++) expect((await take(1, 60_000)).allowed).toBe(false);
    expect(await redis.zrange(KEY, 0, -1)).toEqual(before.entries);
    expect(await redis.pexpiretime(KEY)).toBe(before.expiry);
  });

  it('uses the clock of Redis, whatever the caller thinks the time is', async () => {
    const { nowMs } = await take(5, 60_000);
    const [seconds] = await redis.time();
    expect(Math.abs(nowMs - Number(seconds) * 1000)).toBeLessThan(2_000);
    const [, score] = await redis.zrange(KEY, 0, -1, 'WITHSCORES');
    expect(Number(score)).toBe(nowMs);
  });

  it('expires the key with the window', async () => {
    await take(5, 60_000);
    const ttl = await redis.pttl(KEY);
    expect(ttl).toBeGreaterThan(59_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it('blocks when the limit was lowered below the current count', async () => {
    for (let i = 0; i < 5; i++) await take(5, 60_000);
    expect(await take(2, 60_000)).toMatchObject({ allowed: false, remaining: 0 });
  });

  it('runs by SHA after the first call, and survives a flushed script cache', async () => {
    const connection = await redis.client('ID');
    const observer = redis.duplicate();
    const lastCommand = async () =>
      /cmd=(\S+)/.exec((await observer.client('LIST', 'ID', connection)) as string)?.[1];
    try {
      await take(5, 60_000);
      await take(5, 60_000);
      expect(await lastCommand()).toBe('evalsha');
      await redis.script('FLUSH');
      expect(await take(5, 60_000)).toMatchObject({ allowed: true, remaining: 2 });
    } finally {
      observer.disconnect();
    }
  });
});
