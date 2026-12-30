import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { FastRedis } from '../redis/fast-redis.js';

/** At most `limit` requests in any period of `windowMs`. */
export interface RateLimit {
  limit: number;
  windowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  /** The time until the oldest counted request leaves the window, which frees one place. */
  resetMs: number;
  /** When Redis decided, by its clock. */
  now: Date;
}

/** Counts requests in Redis, with sliding-window.lua. */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);
  private skippedCount = 0;

  constructor(private readonly redis: FastRedis) {}

  /** How many requests this process let through uncounted, because Redis did not answer. */
  get skipped(): number {
    return this.skippedCount;
  }

  /** As take, but returns null when Redis does not answer: the request then goes through. */
  async takeOrSkip(key: string, limit: RateLimit): Promise<RateLimitDecision | null> {
    try {
      return await this.take(key, limit);
    } catch (error) {
      this.skippedCount++;
      this.logger.warn(
        `Rate limit skipped: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return null;
    }
  }

  /** Rejects if Redis does not answer in time. */
  async take(key: string, { limit, windowMs }: RateLimit): Promise<RateLimitDecision> {
    const [allowed, remaining, resetMs, nowMs] = await this.redis.run((redis) =>
      redis.slidingWindow(key, limit, windowMs, randomUUID()),
    );
    return { allowed: allowed === 1, remaining, resetMs, now: new Date(nowMs) };
  }

  /** How many requests count at the moment. Adds none. Rejects if Redis does not answer in time. */
  async used(key: string, windowMs: number): Promise<number> {
    const [seconds, microseconds] = await this.redis.run((redis) => redis.time());
    const now = Number(seconds) * 1000 + Math.floor(Number(microseconds) / 1000);
    return this.redis.run((redis) => redis.zcount(key, `(${now - windowMs}`, '+inf'));
  }
}
