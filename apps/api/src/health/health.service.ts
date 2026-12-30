import { Inject, Injectable, Logger } from '@nestjs/common';
import type { HealthResponse, ServiceStatus } from '@tenantforge/shared';
import type { Redis } from 'ioredis';
import { GlobalDbService } from '../db/index.js';
import { RateLimiter } from '../rate-limit/rate-limiter.js';
import { REDIS } from '../redis/redis.token.js';

const CHECK_TIMEOUT_MS = 2_000;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly globalDb: GlobalDbService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly rateLimiter: RateLimiter,
  ) {}

  async check(): Promise<HealthResponse> {
    const [database, redis] = await Promise.all([
      this.probe('database', () => this.globalDb.ping()),
      this.probe('redis', () => this.redis.ping()),
    ]);
    return {
      status: database === 'down' ? 'error' : redis === 'down' ? 'degraded' : 'ok',
      database,
      redis,
      rate_limit_skipped: this.rateLimiter.skipped,
    };
  }

  private async probe(name: string, run: () => Promise<unknown>): Promise<ServiceStatus> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), CHECK_TIMEOUT_MS);
    });
    try {
      await Promise.race([run(), timeout]);
      return 'up';
    } catch (error) {
      this.logger.warn(`${name} check failed: ${error instanceof Error ? error.message : String(error)}`);
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
