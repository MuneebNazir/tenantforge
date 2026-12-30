import { Injectable } from '@nestjs/common';
import type { AuditAction } from '@tenantforge/shared';
import { auditLog, type Tx } from '../db/index.js';

export interface AuditEntry {
  tenantId: string;
  actorUserId: string;
  action: AuditAction;
  /** The id of what the action was done to: a user, an invitation or the tenant. */
  targetId: string;
  /** Shown in the log. Never put a token or a password here. */
  metadata?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  /** Takes the transaction of the action it records, so both are saved or neither is. */
  async record(tx: Tx, entry: AuditEntry): Promise<void> {
    await tx.insert(auditLog).values(entry);
  }
}
