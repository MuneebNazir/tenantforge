import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.js';
import { REDIS } from './redis.token.js';

/** The longest a request waits for Redis. Only tests can change it, with the variable of that name. */
export const REDIS_DEADLINE_MS = 100;

/**
 * Redis for use while a request waits: an answer within 100 ms, or an error.
 *
 * A command that missed the deadline cannot be taken back, and Redis may still run it later. To keep
 * those few, nothing more is sent until it settles: by its reply, or when the connection is dropped
 * for not answering (socketTimeout). After that, commands go through again.
 */
@Injectable()
export class FastRedis {
  private overdue = 0;
  private readonly deadlineMs: number;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) env: Pick<Env, 'REDIS_DEADLINE_MS'>,
  ) {
    this.deadlineMs = env.REDIS_DEADLINE_MS ?? REDIS_DEADLINE_MS;
  }

  run<T>(command: (redis: Redis) => Promise<T>): Promise<T> {
    if (this.overdue > 0) {
      return Promise.reject(new Error('Redis is not answering'));
    }
    const reply = command(this.redis);
    return new Promise((resolve, reject) => {
      let settled = false;
      let late = false;
      const giveUp = () => {
        if (!settled) {
          late = true;
          this.overdue++;
          reject(new Error(`Redis did not answer within ${this.deadlineMs} ms`));
        }
      };
      // If this process was too busy to read the reply, the timer fires first even though the reply
      // is there. setImmediate runs after waiting input has been read.
      const timer = setTimeout(() => setImmediate(giveUp), this.deadlineMs);
      const settle = () => {
        settled = true;
        clearTimeout(timer);
        if (late) this.overdue--;
      };
      reply.then(
        (value) => {
          settle();
          resolve(value);
        },
        (error: unknown) => {
          settle();
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
  }
}
