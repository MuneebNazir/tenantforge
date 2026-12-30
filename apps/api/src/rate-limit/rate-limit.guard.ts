import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { ACCESS, type Access } from '../context/access.js';
import { RequestContext } from '../context/request-context.js';
import { PlanLimits, tenantLimitKey } from './plan-limits.js';
import { RateLimitedException } from './rate-limited.exception.js';
import { type RateLimit, RateLimiter } from './rate-limiter.js';

const DASHBOARD_LIMIT: RateLimit = { limit: 300, windowMs: 60_000 };

/**
 * Limits /v1 per tenant, by its plan, and the dashboard per user. Lets requests through when Redis
 * does not answer. Runs between the AuthGuard, which says who is calling, and the PermissionGuard,
 * so a request that is refused for its scope counts too and has the headers.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly context: RequestContext,
    private readonly planLimits: PlanLimits,
    private readonly limiter: RateLimiter,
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
    const { tenantId, plan } = this.context.apiKey;
    const limit = this.planLimits.of(plan);
    const decision = await this.limiter.takeOrSkip(tenantLimitKey(tenantId), limit);
    // Without a decision nothing is counted, so the whole limit is left.
    const { remaining, resetAt } = decision ?? {
      remaining: limit.limit,
      resetAt: new Date(Date.now() + limit.windowMs),
    };
    response.setHeader('X-RateLimit-Limit', limit.limit);
    response.setHeader('X-RateLimit-Remaining', remaining);
    // Unix time in seconds.
    response.setHeader('X-RateLimit-Reset', Math.ceil(resetAt.getTime() / 1000));
    if (decision && !decision.allowed) {
      throw new RateLimitedException(decision.resetMs);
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
