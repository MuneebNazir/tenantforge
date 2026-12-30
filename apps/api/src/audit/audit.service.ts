import { Injectable } from '@nestjs/common';
import type { AuditAction, AuditLogPage, AuditLogQuery } from '@tenantforge/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import { TenantDb } from '../context/tenant-db.js';
import { auditLog, type Tx, users } from '../db/index.js';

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
  constructor(private readonly tenantDb: TenantDb) {}

  /** Takes the transaction of the action it records, so both are saved or neither is. */
  async record(tx: Tx, entry: AuditEntry): Promise<void> {
    await tx.insert(auditLog).values(entry);
  }

  list({ limit, cursor }: AuditLogQuery): Promise<AuditLogPage> {
    return this.tenantDb.runAsUser(async (tx, { tenantId }) => {
      const rows = await tx
        .select({
          id: auditLog.id,
          action: auditLog.action,
          actor: { id: users.id, email: users.email, name: users.name },
          targetId: auditLog.targetId,
          metadata: auditLog.metadata,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.actorUserId))
        .where(
          and(
            eq(auditLog.tenantId, tenantId),
            // Compared in SQL, because a JavaScript Date would lose the microseconds. A cursor from
            // another tenant finds no row here, so the page is empty.
            cursor
              ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (select c.created_at, c.id from audit_log c where c.id = ${cursor} and c.tenant_id = ${tenantId})`
              : undefined,
          ),
        )
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        // One more than asked, to learn whether there is another page.
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        entries: page.map((row) => ({
          ...row,
          action: row.action as AuditAction,
          createdAt: row.createdAt.toISOString(),
        })),
        nextCursor: rows.length > limit ? page.at(-1)!.id : null,
      };
    });
  }
}
