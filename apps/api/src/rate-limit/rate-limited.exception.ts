import { HttpException, HttpStatus } from '@nestjs/common';

/** 429. The error filter adds the Retry-After header. */
export class RateLimitedException extends HttpException {
  /** Whole seconds, rounded up, so a client that waits this long is not refused again. */
  readonly retryAfterSeconds: number;

  constructor(waitMs: number) {
    const seconds = Math.ceil(waitMs / 1000);
    super(`Too many requests. Try again in ${seconds} s`, HttpStatus.TOO_MANY_REQUESTS, {
      errorCode: 'rate_limited',
    });
    this.retryAfterSeconds = seconds;
  }
}
