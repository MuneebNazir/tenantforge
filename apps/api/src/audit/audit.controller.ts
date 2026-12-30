import { Controller, Get, Query } from '@nestjs/common';
import { type AuditLogPage, type AuditLogQuery, auditLogQuerySchema } from '@tenantforge/shared';
import { RequirePermission } from '../context/access.js';
import { AuditService } from './audit.service.js';

@Controller('audit-log')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @RequirePermission('audit_log:read')
  @Get()
  list(@Query({ schema: auditLogQuerySchema }) query: AuditLogQuery): Promise<AuditLogPage> {
    return this.audit.list(query);
  }
}
