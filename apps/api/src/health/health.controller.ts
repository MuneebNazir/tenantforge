import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { HealthResponse } from '@tenantforge/shared';
import type { Response } from 'express';
import { Public } from '../context/access.js';
import { HealthService } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** 200 when Postgres and Redis both answer, otherwise 503 with the same body: a report, not an error. */
  @Public('none')
  @Get()
  async check(@Res({ passthrough: true }) response: Response): Promise<HealthResponse> {
    const result = await this.health.check();
    if (result.status !== 'ok') {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}
