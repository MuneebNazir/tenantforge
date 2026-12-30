import { Injectable, Logger } from '@nestjs/common';
import type { ApiKeyPrincipal } from '../context/request-context.js';
import { FastRedis } from '../redis/fast-redis.js';
import { bucketKey, minuteOf, type Outcome, USAGE_MINUTES, usageField } from './usage-buckets.js';

/** A bucket that is never flushed disappears after a day. */
const BUCKET_TTL_SECONDS = 24 * 60 * 60;

/** Counts /v1 requests in Redis. The flusher moves the counts to Postgres. */
@Injectable()
export class UsageRecorder {
  private readonly logger = new Logger(UsageRecorder.name);

  constructor(private readonly redis: FastRedis) {}

  /** Returns at once. A count that cannot be saved is lost; the request goes on. */
  record({ tenantId, apiKeyId }: ApiKeyPrincipal, outcome: Outcome, now: Date): void {
    const minute = minuteOf(now);
    const key = bucketKey(minute);
    this.redis
      .run((redis) =>
        redis
          .multi()
          .hincrby(key, usageField(tenantId, apiKeyId, outcome), 1)
          .expire(key, BUCKET_TTL_SECONDS)
          .sadd(USAGE_MINUTES, minute)
          .exec(),
      )
      .catch((error: unknown) => {
        this.logger.warn(
          `Usage not counted: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      });
  }
}
