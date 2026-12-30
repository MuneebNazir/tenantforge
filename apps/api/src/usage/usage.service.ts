import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  type LiveUsageResponse,
  type Plan,
  USAGE_RANGES,
  type UsageRange,
  type UsageResponse,
} from '@tenantforge/shared';
import { and, eq, gte, sum } from 'drizzle-orm';
import { TenantDb } from '../context/tenant-db.js';
import { apiKeys, tenants, usageRollups } from '../db/index.js';
import { PlanLimits, tenantLimitKey } from '../rate-limit/plan-limits.js';
import { RateLimiter } from '../rate-limit/rate-limiter.js';
import { FastRedis } from '../redis/fast-redis.js';
import {
  bucketKey,
  MINUTE_MS,
  minuteOf,
  startOf,
  type UsageCounts,
  USAGE_MINUTES,
  usageField,
} from './usage-buckets.js';

type CountsByMinute = Map<number, UsageCounts>;

@Injectable()
export class UsageService {
  private readonly logger = new Logger(UsageService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly redis: FastRedis,
    private readonly planLimits: PlanLimits,
    private readonly rateLimiter: RateLimiter,
  ) {}

  /**
   * Merges the minutes in Postgres with those still in Redis. For a while a minute can be in both.
   * Both hold its total, so it is taken from one of them, never added up.
   */
  async history(range: UsageRange, now = new Date()): Promise<UsageResponse> {
    const { bucketSeconds, bucketCount } = USAGE_RANGES[range];
    const minutesPerBucket = (bucketSeconds * 1000) / MINUTE_MS;
    const lastBucket = Math.floor(minuteOf(now) / minutesPerBucket);
    const firstBucket = lastBucket - bucketCount + 1;
    const firstMinute = firstBucket * minutesPerBucket;

    // Redis first: a minute that is flushed in between is then seen twice instead of not at all.
    const live = await this.liveMinutes(firstMinute);
    const byMinute = new Map([...(await this.rolledUpMinutes(firstMinute)), ...(live ?? [])]);

    const buckets = Array.from({ length: bucketCount }, (_, i) => ({
      start: startOf((firstBucket + i) * minutesPerBucket).toISOString(),
      allowed: 0,
      blocked: 0,
    }));
    const totals = { allowed: 0, blocked: 0 };
    for (const [minute, { allowed, blocked }] of byMinute) {
      const bucket = buckets[Math.floor(minute / minutesPerBucket) - firstBucket];
      if (bucket) {
        bucket.allowed += allowed;
        bucket.blocked += blocked;
        totals.allowed += allowed;
        totals.blocked += blocked;
      }
    }
    return { range, bucketSeconds, buckets, totals, complete: live !== null };
  }

  /** The state of the /v1 rate limit. Looking at it does not count as a request. */
  async live(): Promise<LiveUsageResponse> {
    const { tenantId, plan } = await this.currentPlan();
    const { limit, windowMs } = this.planLimits.of(plan);
    let used: number;
    try {
      used = await this.rateLimiter.used(tenantLimitKey(tenantId), windowMs);
    } catch (error) {
      this.logger.warn(`Live usage failed: ${messageOf(error)}`);
      throw new ServiceUnavailableException('Live usage is not available right now', {
        errorCode: 'USAGE_UNAVAILABLE',
      });
    }
    const remaining = Math.max(limit - used, 0);
    return { plan, limit, used, remaining, windowSeconds: windowMs / 1000 };
  }

  private currentPlan(): Promise<{ tenantId: string; plan: Plan }> {
    return this.tenantDb.runAsUser(async (tx, { tenantId }) => {
      const [tenant] = await tx
        .select({ plan: tenants.plan })
        .from(tenants)
        .where(eq(tenants.id, tenantId));
      return { tenantId, plan: tenant!.plan };
    });
  }

  private rolledUpMinutes(firstMinute: number): Promise<CountsByMinute> {
    return this.tenantDb.runAsUser(async (tx, { tenantId }) => {
      const rows = await tx
        .select({
          bucketStart: usageRollups.bucketStart,
          allowed: sum(usageRollups.allowed).mapWith(Number),
          blocked: sum(usageRollups.blocked).mapWith(Number),
        })
        .from(usageRollups)
        .where(
          and(
            eq(usageRollups.tenantId, tenantId),
            gte(usageRollups.bucketStart, startOf(firstMinute)),
          ),
        )
        .groupBy(usageRollups.bucketStart);
      return new Map(
        rows.map(({ bucketStart, allowed, blocked }) => [
          minuteOf(bucketStart),
          { allowed, blocked },
        ]),
      );
    });
  }

  /** The tenant's counts that are in Redis, or null if it does not answer. */
  private async liveMinutes(firstMinute: number): Promise<CountsByMinute | null> {
    // Asks for the fields of the tenant's own keys: a bucket has the counts of all tenants.
    const fields = await this.tenantDb.runAsUser(async (tx, { tenantId }) => {
      const keys = await tx
        .select({ id: apiKeys.id })
        .from(apiKeys)
        .where(eq(apiKeys.tenantId, tenantId));
      return keys.flatMap(({ id }) => [
        usageField(tenantId, id, 'allowed'),
        usageField(tenantId, id, 'blocked'),
      ]);
    });
    if (fields.length === 0) {
      return new Map();
    }
    try {
      const known = await this.redis.run((redis) => redis.smembers(USAGE_MINUTES));
      const minutes = known.map(Number).filter((minute) => minute >= firstMinute);
      const replies = await this.redis.run((redis) =>
        Promise.all(minutes.map((minute) => redis.hmget(bucketKey(minute), ...fields))),
      );
      const counts: CountsByMinute = new Map();
      replies.forEach((values, i) => {
        // Nothing here: no traffic, or flushed a moment ago. Postgres knows.
        if (values.some((value) => value !== null)) {
          const total = (offset: number) =>
            values.reduce((n, value, field) => (field % 2 === offset ? n + Number(value) : n), 0);
          counts.set(minutes[i]!, { allowed: total(0), blocked: total(1) });
        }
      });
      return counts;
    } catch (error) {
      this.logger.warn(`Usage without the latest minutes: ${messageOf(error)}`);
      return null;
    }
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'unknown error');
