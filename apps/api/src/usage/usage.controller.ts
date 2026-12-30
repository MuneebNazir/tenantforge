import { Controller, Get, Query } from '@nestjs/common';
import {
  type LiveUsageResponse,
  type UsageQuery,
  usageQuerySchema,
  type UsageResponse,
} from '@tenantforge/shared';
import { RequirePermission } from '../context/access.js';
import { UsageService } from './usage.service.js';

@Controller('usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @RequirePermission('usage:read')
  @Get()
  history(@Query({ schema: usageQuerySchema }) query: UsageQuery): Promise<UsageResponse> {
    return this.usage.history(query.range);
  }

  @RequirePermission('usage:read')
  @Get('live')
  live(): Promise<LiveUsageResponse> {
    return this.usage.live();
  }
}
