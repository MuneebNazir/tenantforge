import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { FastRedis } from './fast-redis.js';
import { defineSlidingWindow } from './lua/sliding-window.js';
import { REDIS } from './redis.token.js';

const logger = new Logger('Redis');

/**
 * A command is sent now or fails now. ioredis would otherwise keep commands while Redis is away and
 * send them once it is back, when nobody is waiting for them any more.
 */
async function connect(url: string): Promise<Redis> {
  const redis = new Redis(url, {
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    // With 0, a lost connection fails the commands that were waiting for a reply.
    maxRetriesPerRequest: 0,
    connectTimeout: 2_000,
    // Drops a connection that has stopped answering, so that a new one can be tried.
    socketTimeout: 2_000,
    // Reconnects forever, at least once a second.
    retryStrategy: (attempt) => Math.min(attempt * 100, 1_000),
    // Maintenance messages from a managed Redis would raise the timeouts to 10 seconds.
    maintNotifications: 'disabled',
    lazyConnect: true,
  });
  defineSlidingWindow(redis);
  redis.on('error', (error: Error) => logger.error(error.message || error.name));
  // Waits for the first attempt, so the first request finds a connection. The API starts either way.
  await redis.connect().catch(() => undefined);
  return redis;
}

@Global()
@Module({
  providers: [
    { provide: REDIS, inject: [ENV], useFactory: (env: Env) => connect(env.REDIS_URL) },
    FastRedis,
  ],
  exports: [REDIS, FastRedis],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Runs after the last request has been answered. */
  onApplicationShutdown(): void {
    this.redis.disconnect();
  }
}
