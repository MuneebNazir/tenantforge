import { Inject, Injectable } from '@nestjs/common';
import { type Plan, PLAN_LIMITS } from '@tenantforge/shared';
import { ENV, type Env } from '../config/env.js';
import type { RateLimit } from './rate-limiter.js';

/** The /v1 limit of each plan, and where a tenant's requests are counted. */
@Injectable()
export class PlanLimits {
  private readonly limits: Record<Plan, RateLimit>;

  constructor(@Inject(ENV) env: Env) {
    const windowMs = env.RATE_LIMIT_WINDOW_MS ?? 60_000;
    this.limits = {
      FREE: { limit: env.RATE_LIMIT_FREE ?? PLAN_LIMITS.FREE.requestsPerMinute, windowMs },
      PRO: { limit: env.RATE_LIMIT_PRO ?? PLAN_LIMITS.PRO.requestsPerMinute, windowMs },
    };
  }

  of(plan: Plan): RateLimit {
    return this.limits[plan];
  }
}

/** The braces make a Redis Cluster keep all keys of a tenant on one node. */
export const tenantLimitKey = (tenantId: string): string => `rl:{${tenantId}}`;
