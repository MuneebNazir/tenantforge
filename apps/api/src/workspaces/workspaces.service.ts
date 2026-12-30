import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import type { CreateWorkspaceInput, Role, WorkspaceMembership } from '@tenantforge/shared';
import { and, asc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { TenantDb } from '../context/tenant-db.js';
import { DbService, memberships, tenants } from '../db/index.js';
import { slugFromName, withRandomSuffix } from './slug.js';

const tenantColumns = {
  id: tenants.id,
  name: tenants.name,
  slug: tenants.slug,
  plan: tenants.plan,
};

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly db: DbService,
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  /** The user's workspaces, the one they joined first at the top. */
  listFor(userId: string): Promise<WorkspaceMembership[]> {
    return this.db.withUser(userId, (tx) =>
      tx
        .select({ tenant: tenantColumns, role: memberships.role })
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

  /** Creates a tenant with the user as its OWNER. */
  async create(
    userId: string,
    { name, slug }: CreateWorkspaceInput,
  ): Promise<WorkspaceMembership> {
    // The policies only let a tenant be inserted from inside its own context, so its id comes first.
    const id = randomUUID();
    const base = slugFromName(name);
    const candidates = slug ? [slug] : [base, withRandomSuffix(base)];
    return this.db.withTenant(id, userId, async (tx) => {
      for (const candidate of candidates) {
        const [tenant] = await tx
          .insert(tenants)
          .values({ id, name, slug: candidate })
          .onConflictDoNothing()
          .returning(tenantColumns);
        if (tenant) {
          await tx.insert(memberships).values({ tenantId: id, userId, role: 'OWNER' });
          return { tenant, role: 'OWNER' };
        }
      }
      throw new ConflictException('This workspace address is taken', { errorCode: 'SLUG_TAKEN' });
    });
  }

  rename(name: string): Promise<WorkspaceMembership['tenant']> {
    return this.tenantDb.runAsUser(async (tx, { tenantId, userId }) => {
      const current = eq(tenants.id, tenantId);
      const [before] = await tx
        .select({ name: tenants.name })
        .from(tenants)
        .where(current)
        .for('no key update');
      const [tenant] = await tx.update(tenants).set({ name }).where(current).returning(tenantColumns);
      if (!before || !tenant) {
        throw new Error('The active tenant is missing');
      }
      if (before.name !== name) {
        await this.audit.record(tx, {
          tenantId,
          actorUserId: userId,
          action: 'workspace.renamed',
          targetId: tenantId,
          metadata: { from: before.name, to: name },
        });
      }
      return tenant;
    });
  }
}
