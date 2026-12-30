import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { apiKeys, DbService, usageRollups } from '../db/index.js';
import { REDIS } from '../redis/redis.token.js';
import {
  bucketKey,
  minuteOf,
  parseUsageField,
  startOf,
  type UsageCounts,
  USAGE_MINUTES,
} from './usage-buckets.js';

const FLUSH_INTERVAL_MS = 15_000;
/** A minute is over after one; the second is for requests and clocks that run late. */
const MIN_AGE_MINUTES = 2;

type CountsByKey = Map<string, UsageCounts>;

/**
 * Moves finished minutes from Redis to usage_rollups. It writes totals, not increments, and deletes
 * a bucket only after all of it was written. So a flush can be repeated after a failure, and several
 * API instances can flush at the same time.
 */
@Injectable()
export class UsageFlusher implements OnModuleDestroy {
  private readonly logger = new Logger(UsageFlusher.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly db: DbService,
  ) {}

  /** Flushes every 15 seconds from now on. Called by main.ts, so tests have no timer running. */
  start(intervalMs = FLUSH_INTERVAL_MS): void {
    this.timer ??= setInterval(() => {
      // Skips a turn while the previous flush is still busy.
      this.running ??= this.flush(new Date())
        .catch((error: unknown) => this.logger.warn(`Usage flush failed: ${messageOf(error)}`))
        .finally(() => (this.running = undefined));
    }, intervalMs);
  }

  /** Waits for a flush in progress. The connections close later, in onApplicationShutdown. */
  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  /** Writes and removes every bucket that is at least 2 minutes old at `now`. */
  async flush(now: Date): Promise<void> {
    const newest = minuteOf(now) - MIN_AGE_MINUTES;
    const minutes = (await this.redis.smembers(USAGE_MINUTES)).map(Number);
    for (const minute of minutes.filter((minute) => minute <= newest).sort((a, b) => a - b)) {
      await this.flushMinute(minute);
    }
  }

  private async flushMinute(minute: number): Promise<void> {
    const byTenant = this.group(await this.redis.hgetall(bucketKey(minute)));
    let complete = true;
    for (const [tenantId, counts] of byTenant) {
      try {
        await this.write(tenantId, minute, counts);
      } catch (error) {
        // The others go on. The bucket stays, so this tenant is tried again next time.
        complete = false;
        this.logger.warn(`Usage of tenant ${tenantId} not written: ${messageOf(error)}`);
      }
    }
    if (complete) {
      await this.redis.multi().del(bucketKey(minute)).srem(USAGE_MINUTES, minute).exec();
    }
  }

  private group(fields: Record<string, string>): Map<string, CountsByKey> {
    const byTenant = new Map<string, CountsByKey>();
    for (const [field, count] of Object.entries(fields)) {
      const parsed = parseUsageField(field);
      if (!parsed) {
        this.logger.warn('Dropped a usage entry that is not in the expected form');
        continue;
      }
      const { tenantId, apiKeyId, outcome } = parsed;
      const byKey = byTenant.get(tenantId) ?? new Map<string, UsageCounts>();
      byTenant.set(tenantId, byKey);
      const counts = byKey.get(apiKeyId) ?? { allowed: 0, blocked: 0 };
      byKey.set(apiKeyId, counts);
      counts[outcome] = Number(count);
    }
    return byTenant;
  }

  private async write(tenantId: string, minute: number, counts: CountsByKey): Promise<void> {
    await this.db.withTenant(tenantId, null, async (tx) => {
      // A key that is gone, alone or with its tenant, has no row to refer to and no one to show its
      // usage to. Its counts are dropped here; an insert would fail for all keys of the tenant. The
      // lock keeps the others from being deleted meanwhile, and the order prevents deadlocks.
      const existing = await tx
        .select({ id: apiKeys.id })
        .from(apiKeys)
        .where(and(eq(apiKeys.tenantId, tenantId), inArray(apiKeys.id, [...counts.keys()])))
        .orderBy(asc(apiKeys.id))
        .for('key share');
      if (existing.length < counts.size) {
        this.logger.warn(`Dropped usage of deleted API keys of tenant ${tenantId}`);
      }
      if (existing.length === 0) {
        return;
      }
      await tx
        .insert(usageRollups)
        .values(
          existing.map(({ id }) => ({
            tenantId,
            apiKeyId: id,
            bucketStart: startOf(minute),
            ...counts.get(id)!,
          })),
        )
        .onConflictDoUpdate({
          target: [usageRollups.tenantId, usageRollups.bucketStart, usageRollups.apiKeyId],
          set: { allowed: sql`excluded.allowed`, blocked: sql`excluded.blocked` },
        });
    });
  }
}

/** A failed query's own message would contain its parameters; the cause does not. */
function messageOf(error: unknown): string {
  const reason = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return reason instanceof Error ? reason.message : 'unknown error';
}
