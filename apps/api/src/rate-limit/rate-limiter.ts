import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { FastRedis } from '../redis/fast-redis.js';

/** At most `limit` requests in any period of `windowMs`. */
export interface RateLimit {
  limit: number;
  windowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  /** When the oldest counted request leaves the window, which frees one place. */
  resetAt: Date;
  /** How long until then. */
  resetMs: number;
}

/** Counts requests in Redis. Rejects if Redis does not answer in time; the caller decides what then. */
@Injectable()
export class RateLimiter {
  constructor(private readonly redis: FastRedis) {}

  async take(key: string, { limit, windowMs }: RateLimit): Promise<RateLimitDecision> {
    const [allowed, remaining, resetMs, nowMs] = await this.redis.run((redis) =>
      redis.slidingWindow(key, limit, windowMs, randomUUID()),
    );
    return { allowed: allowed === 1, remaining, resetMs, resetAt: new Date(nowMs + resetMs) };
  }
}
