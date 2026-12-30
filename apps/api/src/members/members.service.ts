import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Member, Role } from '@tenantforge/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { assertPermission } from '../context/assert-permission.js';
import type { UserPrincipal } from '../context/request-context.js';
import { TenantDb } from '../context/tenant-db.js';
import { memberships, tenants, type Tx, users } from '../db/index.js';

@Injectable()
export class MembersService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<Member[]> {
    return this.tenantDb.runAsUser(async (tx, { tenantId }) => {
      const rows = await tx
        .select({
          userId: memberships.userId,
          email: users.email,
          name: users.name,
          role: memberships.role,
          joinedAt: memberships.createdAt,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.tenantId, tenantId))
        .orderBy(asc(memberships.createdAt), asc(memberships.userId));
      return rows.map((row) => ({ ...row, joinedAt: row.joinedAt.toISOString() }));
    });
  }

  changeRole(targetId: string, role: Role): Promise<{ userId: string; role: Role }> {
    return this.tenantDb.runAsUser(async (tx, principal) => {
      if (targetId === principal.userId) {
        throw new ForbiddenException('You cannot change your own role', {
          errorCode: 'OWN_ROLE',
        });
      }
      const { actorRole, targetRole, ownerCount } = await this.lockRoles(tx, principal, targetId);
      assertPermission(actorRole, 'members:update');
      if (targetRole === 'OWNER' || role === 'OWNER') {
        assertPermission(actorRole, 'owners:manage');
      }
      if (targetRole === 'OWNER' && role !== 'OWNER') {
        refuseLastOwner(ownerCount);
      }
      if (targetRole !== role) {
        await tx
          .update(memberships)
          .set({ role })
          .where(membershipOf(principal.tenantId, targetId));
        await this.audit.record(tx, {
          tenantId: principal.tenantId,
          actorUserId: principal.userId,
          action: 'member.role_changed',
          targetId,
          metadata: { from: targetRole, to: role },
        });
      }
      return { userId: targetId, role };
    });
  }

  /** Removes someone. Naming yourself is the same as leaving. */
  remove(targetId: string): Promise<void> {
    return this.tenantDb.runAsUser(async (tx, principal) => {
      const { actorRole, targetRole, ownerCount } = await this.lockRoles(tx, principal, targetId);
      const leaving = targetId === principal.userId;
      if (!leaving) {
        assertPermission(actorRole, 'members:remove');
        if (targetRole === 'OWNER') {
          assertPermission(actorRole, 'owners:manage');
        }
      }
      if (targetRole === 'OWNER') {
        refuseLastOwner(ownerCount);
      }
      await tx.delete(memberships).where(membershipOf(principal.tenantId, targetId));
      await this.audit.record(tx, {
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: leaving ? 'member.left' : 'member.removed',
        targetId,
        metadata: { role: targetRole },
      });
    });
  }

  /**
   * Locks out other role changes in the tenant, then reads the roles involved. The guard read the
   * actor's role before the lock, so it may have changed since; decide with the one returned here.
   *
   * The OWNER rows alone are not enough: a request that waited for them continues with the set of
   * owners from before the wait, and misses one added meanwhile. So the tenant row is locked first,
   * and always in that order. NO KEY UPDATE does not block inserts that reference the tenant.
   */
  private async lockRoles(
    tx: Tx,
    { tenantId, userId }: UserPrincipal,
    targetId: string,
  ): Promise<{ actorRole: Role; targetRole: Role; ownerCount: number }> {
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for('no key update');
    const owners = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.role, 'OWNER')))
      .orderBy(asc(memberships.userId))
      .for('update');
    const rows = await tx
      .select({ userId: memberships.userId, role: memberships.role })
      .from(memberships)
      .where(
        and(eq(memberships.tenantId, tenantId), inArray(memberships.userId, [userId, targetId])),
      );
    const roleOf = (id: string) => rows.find((row) => row.userId === id)?.role;

    const actorRole = roleOf(userId);
    if (!actorRole) {
      throw new ForbiddenException('You are not a member of the active workspace', {
        errorCode: 'NO_MEMBERSHIP',
      });
    }
    const targetRole = roleOf(targetId);
    if (!targetRole) {
      throw new NotFoundException('Member not found', { errorCode: 'MEMBER_NOT_FOUND' });
    }
    return { actorRole, targetRole, ownerCount: owners.length };
  }
}

const membershipOf = (tenantId: string, userId: string) =>
  and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId));

function refuseLastOwner(ownerCount: number): void {
  if (ownerCount <= 1) {
    throw new ConflictException('A workspace needs at least one owner', { errorCode: 'LAST_OWNER' });
  }
}
