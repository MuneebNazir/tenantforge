import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Controller, Get, Inject, Logger, Module } from '@nestjs/common';
import { Redis } from 'ioredis';
import request from 'supertest';
import { requireEnv } from '../../src/config/env-file.js';
import { Public } from '../../src/context/access.js';
import { GlobalDbService } from '../../src/db/index.js';
import { FastRedis } from '../../src/redis/fast-redis.js';
import { REDIS } from '../../src/redis/redis.token.js';
import { startApp, type TestApp } from '../helpers/app.js';
import { eventually, type RedisProxy, startRedisProxy } from '../helpers/redis-proxy.js';

/** Answers after a while, and needs both databases to do so. */
@Controller('slow')
class SlowController {
  static entered: () => void;

  constructor(
    private readonly globalDb: GlobalDbService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Public('none')
  @Get()
  async get() {
    SlowController.entered();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await this.globalDb.ping();
    return { redis: await this.redis.ping() };
  }
}

@Module({ controllers: [SlowController] })
class SlowModule {}

describe('FastRedis', () => {
  // Connected directly, to see what reached Redis.
  let direct: Redis;
  let proxy: RedisProxy;
  let t: TestApp;
  let fast: FastRedis;

  beforeEach(async () => {
    direct = new Redis(requireEnv('REDIS_URL'));
    await direct.flushdb();
    proxy = await startRedisProxy();
    t = await startApp({ REDIS_URL: proxy.url });
    // Lost connections are the point of these tests; keep them out of the output.
    Logger.overrideLogger(false);
    fast = t.app.get(FastRedis);
  });
  afterEach(async () => {
    await t.app.close();
    await proxy.stop();
    direct.disconnect();
  });

  const incr = () => fast.run((redis) => redis.incr('n'));
  /** Rejections and the time each took. */
  async function failure(): Promise<{ message: string; ms: number }> {
    const start = performance.now();
    const message = await incr().then(
      () => 'no failure',
      (error: Error) => error.message,
    );
    return { message, ms: performance.now() - start };
  }

  it('has a connection as soon as the app has started', async () => {
    expect(await incr()).toBe(1);
  });

  it('gives up after 100 ms when Redis hangs, then sends nothing more until it answers', async () => {
    proxy.hang();
    const first = await failure();
    expect(first.message).toBe('Redis did not answer within 100 ms');
    expect(first.ms).toBeGreaterThan(95);
    expect(first.ms).toBeLessThan(200);
    for (let i = 0; i < 5; i++) {
      const next = await failure();
      expect(next.message).toBe('Redis is not answering');
      expect(next.ms).toBeLessThan(20);
    }

    await proxy.resume();
    // The first command ran late, the five after it never did, and new ones work.
    await eventually(async () => expect(await incr()).toBe(2));
  });

  it('recovers from a hang that is long enough to lose the connection', async () => {
    proxy.hang();
    await failure();
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    const during = await failure();
    expect(during.message).not.toBe('no failure');
    expect(during.ms).toBeLessThan(200);
    await proxy.resume();
    await eventually(incr);
  });

  it('fails at once when Redis is down, and never runs those commands later', async () => {
    await proxy.stop();
    await eventually(async () => expect((await failure()).ms).toBeLessThan(20));
    for (let i = 0; i < 5; i++) {
      expect((await failure()).message).toMatch(/enableOfflineQueue|Connection is closed/);
    }
    await direct.del('n');
    await proxy.resume();
    await eventually(async () => expect(await incr()).toBe(1));
  });

  it.each(['stop', 'hang'] as const)(
    'starts the API without Redis (%s) and connects once it is there',
    async (failure) => {
      await proxy[failure]();
      const start = performance.now();
      const late = await startApp({ REDIS_URL: proxy.url });
      Logger.overrideLogger(false);
      try {
        expect(performance.now() - start).toBeLessThan(4_000);
        const lateRedis = late.app.get(FastRedis);
        await expect(lateRedis.run((redis) => redis.incr('n'))).rejects.toThrow();
        await proxy.resume();
        await eventually(() => lateRedis.run((redis) => redis.incr('n')));
      } finally {
        await late.app.close();
      }
    },
  );

  it('does not mistake a busy process for a slow Redis', async () => {
    // Without the proxy, which runs in this process and would be held up too.
    const reply = new FastRedis(direct, {}).run((redis) => redis.incr('n'));
    const end = performance.now() + 250;
    while (performance.now() < end);
    expect(await reply).toBe(1);
  });
});

describe('shutdown', () => {
  it('answers the requests in progress before it closes the connections', async () => {
    const t = await startApp({}, [SlowModule]);
    const entered = new Promise<void>((resolve) => (SlowController.entered = resolve));
    const response = request(t.url).get('/slow').then((answer) => answer);
    await entered;
    await t.app.close();
    expect((await response).body).toEqual({ redis: 'PONG' });
  });
});
