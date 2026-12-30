import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { ENV, type Env } from '../config/env.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF protection: a request that can change something must come from an allowed origin. Browsers
 * send Origin with every such request, so a missing one is rejected too. This includes login and
 * signup, where the attack is to sign the victim in to the attacker's account.
 *
 * Milestone 3: requests that authenticate with an API key carry no cookies and need no Origin.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly allowed: ReadonlySet<string>;

  constructor(@Inject(ENV) env: Env) {
    this.allowed = new Set(env.ALLOWED_ORIGINS);
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method) || this.allowed.has(request.headers.origin ?? '')) {
      return true;
    }
    throw new ForbiddenException('This origin may not send this request', {
      errorCode: 'ORIGIN_NOT_ALLOWED',
    });
  }
}
