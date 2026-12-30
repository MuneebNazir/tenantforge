import { Module } from '@nestjs/common';
import { PlanLimits } from './plan-limits.js';
import { RateLimiter } from './rate-limiter.js';

@Module({ providers: [PlanLimits, RateLimiter], exports: [PlanLimits, RateLimiter] })
export class RateLimitModule {}
