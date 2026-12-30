import { Injectable } from '@nestjs/common';
import type { Role, WorkspaceMembership } from '@tenantforge/shared';
import { and, asc, eq } from 'drizzle-orm';
import { DbService, memberships, tenants } from '../db/index.js';

@Injectable()
export class WorkspacesService {
  constructor(private readonly db: DbService) {}

  /** The user's workspaces, the one they joined first at the top. */
  listFor(userId: string): Promise<WorkspaceMembership[]> {
    return this.db.withUser(userId, (tx) =>
      tx
        .select({
          tenant: { id: tenants.id, name: tenants.name, slug: tenants.slug, plan: tenants.plan },
          role: memberships.role,
        })
        .from(memberships)
        .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
        .where(eq(memberships.userId, userId))
        .orderBy(asc(memberships.createdAt), asc(memberships.tenantId)),
    );
  }

  /** The user's membership in a tenant, or null. This is what turns a requested id into a tenant. */
  async findMembership(
    userId: string,
    tenantId: string,
  ): Promise<{ tenantId: string; role: Role } | null> {
    const [membership] = await this.db.withUser(userId, (tx) =>
      tx
        .select({ tenantId: memberships.tenantId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.userId, userId), eq(memberships.tenantId, tenantId))),
    );
    return membership ?? null;
  }
}
