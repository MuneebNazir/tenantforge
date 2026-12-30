import { createHmac } from 'node:crypto';
import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { RateLimitedException } from '../rate-limit/rate-limited.exception.js';
import { type RateLimit, type RateLimitDecision, RateLimiter } from '../rate-limit/rate-limiter.js';

const LOGIN_LIMIT: RateLimit = { limit: 5, windowMs: 15 * 60_000 };

/**
 * Slows down password guessing: 5 attempts in 15 minutes per IP address and email, successful ones
 * included. Without Redis nobody can sign in, because guessing would then be unlimited.
 */
@Injectable()
export class LoginLimiter {
  private readonly logger = new Logger(LoginLimiter.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly limiter: RateLimiter,
  ) {}

  /** `email` has been through emailSchema, which lower-cases it, as citext does to compare. */
  async check(ip: string, email: string): Promise<void> {
    let decision: RateLimitDecision;
    try {
      decision = await this.limiter.take(this.keyFor(ip, email), LOGIN_LIMIT);
    } catch (error) {
      this.logger.warn(`Login refused: ${error instanceof Error ? error.message : 'unknown error'}`);
      throw new ServiceUnavailableException('Signing in is not possible right now. Try again soon', {
        errorCode: 'LOGIN_UNAVAILABLE',
      });
    }
    if (!decision.allowed) {
      throw new RateLimitedException(decision.resetMs);
    }
  }

  /** Keyed with a secret: a plain hash of an email can be found by hashing likely addresses. */
  private keyFor(ip: string, email: string): string {
    const digest = createHmac('sha256', this.env.JWT_SECRET)
      .update(JSON.stringify(['login', ip, email]))
      .digest('hex');
    return `rl:login:${digest}`;
  }
}
