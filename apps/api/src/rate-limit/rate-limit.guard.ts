import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { ACCESS, type Access } from '../context/access.js';
import { RequestContext } from '../context/request-context.js';
import { UsageRecorder } from '../usage/usage-recorder.js';
import { PlanLimits, tenantLimitKey } from './plan-limits.js';
import { RateLimitedException } from './rate-limited.exception.js';
import { type RateLimit, RateLimiter } from './rate-limiter.js';

const DASHBOARD_LIMIT: RateLimit = { limit: 300, windowMs: 60_000 };

/**
 * Limits /v1 per tenant, by its plan, and the dashboard per user. Lets requests through when Redis
 * does not answer. Runs between the AuthGuard, which says who is calling, and the PermissionGuard,
 * so a request that is refused for its scope counts too and has the headers. Each decision about a
 * /v1 request is also counted as usage.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly context: RequestContext,
    private readonly planLimits: PlanLimits,
    private readonly limiter: RateLimiter,
    private readonly usage: UsageRecorder,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<Access>(ACCESS, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (access.kind === 'api_key') {
      await this.limitTenant(context.switchToHttp().getResponse<Response>());
    } else if (access.kind !== 'public') {
      await this.limitUser();
    }
    return true;
  }

  private async limitTenant(response: Response): Promise<void> {
    const { apiKey } = this.context;
    const limit = this.planLimits.of(apiKey.plan);
    const decision = await this.limiter.takeOrSkip(tenantLimitKey(apiKey.tenantId), limit);
    const allowed = decision?.allowed ?? true;
    const now = decision?.now ?? new Date();
    this.usage.record(apiKey, allowed ? 'allowed' : 'blocked', now);

    // Without a decision nothing is counted, so the whole limit is left.
    const { remaining, resetMs } = decision ?? { remaining: limit.limit, resetMs: limit.windowMs };
    response.setHeader('X-RateLimit-Limit', limit.limit);
    response.setHeader('X-RateLimit-Remaining', remaining);
    // Unix time in seconds.
    response.setHeader('X-RateLimit-Reset', Math.ceil((now.getTime() + resetMs) / 1000));
    if (!allowed) {
      throw new RateLimitedException(resetMs);
    }
  }

  private async limitUser(): Promise<void> {
    const decision = await this.limiter.takeOrSkip(
      `rl:user:${this.context.login.userId}`,
      DASHBOARD_LIMIT,
    );
    if (decision && !decision.allowed) {
      throw new RateLimitedException(decision.resetMs);
    }
  }
}
