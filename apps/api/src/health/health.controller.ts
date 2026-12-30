import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { HealthResponse } from '@tenantforge/shared';
import type { Response } from 'express';
import { Public } from '../context/access.js';
import { HealthService } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /**
   * 503 only when Postgres does not answer. Without Redis the API still lets /v1 and the dashboard
   * through, so it says 200 "degraded": with a 503, a host that uses this as its health check would
   * stop sending requests and turn a Redis outage into an outage of the API.
   */
  @Public('none')
  @Get()
  async check(@Res({ passthrough: true }) response: Response): Promise<HealthResponse> {
    const result = await this.health.check();
    if (result.status === 'error') {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}
