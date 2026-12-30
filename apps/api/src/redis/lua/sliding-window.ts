import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Redis, Result } from 'ioredis';

declare module 'ioredis' {
  interface RedisCommander<Context> {
    /** sliding-window.lua. */
    slidingWindow(
      key: string,
      limit: number,
      windowMs: number,
      requestId: string,
    ): Result<[allowed: 0 | 1, remaining: number, resetMs: number, nowMs: number], Context>;
  }
}

const lua = readFileSync(join(import.meta.dirname, 'sliding-window.lua'), 'utf8');

/** Adds `redis.slidingWindow()`. ioredis sends the script once per connection, then only its SHA. */
export function defineSlidingWindow(redis: Redis): void {
  redis.defineCommand('slidingWindow', { numberOfKeys: 1, lua });
}
