import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateInvitationInput,
  Invitation,
  InvitationPreview,
  IssuedInvitation,
  Role,
  WorkspaceMembership,
} from '@tenantforge/shared';
import { and, desc, eq, isNull, lte } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { generateSecretToken, hashSecretToken } from '../auth/secret-token.js';
import { ENV, type Env } from '../config/env.js';
import { assertPermission } from '../context/assert-permission.js';
import type { UserPrincipal } from '../context/request-context.js';
import { TenantDb } from '../context/tenant-db.js';
import {
  DbService,
  GlobalDbService,
  type InvitationLookup,
  invitations,
  memberships,
  tenants,
  type Tx,
  users,
} from '../db/index.js';
import { Mailer } from '../mail/mailer.js';
import { invitationMail } from './invitation-mail.js';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type InvitationRow = typeof invitations.$inferSelect;

/** An invitation that was just saved, with what the email needs. Only this holds the token. */
interface Issued {
  invitation: InvitationRow;
  tenantName: string;
  token: string;
}

@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly db: DbService,
    private readonly globalDb: GlobalDbService,
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly mailer: Mailer,
  ) {}

  /** Includes invitations that have expired, so they can be sent again. */
  listPending(): Promise<Invitation[]> {
    return this.tenantDb.runAsUser(async (tx, { tenantId }) => {
      const rows = await tx
        .select()
        .from(invitations)
        .where(and(eq(invitations.tenantId, tenantId), isPending))
        .orderBy(desc(invitations.createdAt), desc(invitations.id));
      return rows.map(toResponse);
    });
  }

  async create({ email, role }: CreateInvitationInput): Promise<IssuedInvitation> {
    const issued = await this.tenantDb.runAsUser(async (tx, principal) => {
      const { tenantId, userId } = principal;
      assertMayInvite(principal, role);
      const [member] = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.tenantId, tenantId), eq(users.email, email)));
      if (member) {
        throw alreadyMember();
      }
      // An expired invitation must not stand in the way of a new one.
      await tx
        .update(invitations)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(invitations.tenantId, tenantId),
            eq(invitations.email, email),
            isPending,
            lte(invitations.expiresAt, new Date()),
          ),
        );
      const issued = await this.issue(tx, principal, email, role);
      if (!issued) {
        throw new ConflictException('This email already has a pending invitation', {
          errorCode: 'INVITATION_PENDING',
        });
      }
      await this.audit.record(tx, {
        tenantId,
        actorUserId: userId,
        action: 'invitation.created',
        targetId: issued.invitation.id,
        metadata: { email, role },
      });
      return issued;
    });
    return this.deliver(issued);
  }

  /** Replaces the invitation with a new one, so the old link stops working. */
  async resend(id: string): Promise<IssuedInvitation> {
    const issued = await this.tenantDb.runAsUser(async (tx, principal) => {
      const { email, role } = await this.closePending(tx, principal, id);
      const issued = await this.issue(tx, principal, email, role);
      if (!issued) {
        throw new Error('The replaced invitation is still pending');
      }
      await this.audit.record(tx, {
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: 'invitation.resent',
        targetId: issued.invitation.id,
        metadata: { email, role, replaces: id },
      });
      return issued;
    });
    return this.deliver(issued);
  }

  revoke(id: string): Promise<void> {
    return this.tenantDb.runAsUser(async (tx, principal) => {
      const { email, role } = await this.closePending(tx, principal, id);
      await this.audit.record(tx, {
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: 'invitation.revoked',
        targetId: id,
        metadata: { email, role },
      });
    });
  }

  async preview(token: string): Promise<InvitationPreview> {
    const { tenantName, role, email } = await this.findOpen(token);
    return { tenantName, role, email: maskEmail(email) };
  }

  /**
   * Adds the user to the tenant the token names. They are not a member yet, so the tenant comes
   * from the invitation, never from the request. The first check gives quick answers; the one that
   * counts is repeated with the invitation locked, so parallel accepts cannot both pass.
   */
  async accept(userId: string, token: string): Promise<WorkspaceMembership> {
    const found = await this.findOpen(token);
    const user = await this.globalDb.query.users.findFirst({ where: eq(users.id, userId) });
    if (user?.email.toLowerCase() !== found.email.toLowerCase()) {
      throw new ForbiddenException('This invitation is for another email address', {
        errorCode: 'INVITATION_EMAIL_MISMATCH',
      });
    }
    const { tenantId } = found;
    return this.db.withTenant(tenantId, userId, async (tx) => {
      const thisInvitation = and(eq(invitations.tenantId, tenantId), eq(invitations.id, found.id));
      const [invitation] = await tx.select().from(invitations).where(thisInvitation).for('update');
      const { role, email } = assertOpen(invitation);

      const [membership] = await tx
        .insert(memberships)
        .values({ tenantId, userId, role })
        .onConflictDoNothing()
        .returning();
      if (!membership) {
        // Rolls back: the invitation stays as it was and the member keeps their role.
        throw alreadyMember();
      }
      await tx.update(invitations).set({ acceptedAt: new Date() }).where(thisInvitation);
      await this.audit.record(tx, {
        tenantId,
        actorUserId: userId,
        action: 'invitation.accepted',
        targetId: found.id,
        metadata: { email, role },
      });
      const [tenant] = await tx
        .select({ id: tenants.id, name: tenants.name, slug: tenants.slug, plan: tenants.plan })
        .from(tenants)
        .where(eq(tenants.id, tenantId));
      return { tenant: tenant!, role };
    });
  }

  private async findOpen(token: string): Promise<InvitationLookup> {
    return assertOpen(await this.globalDb.findInvitationByHash(hashSecretToken(token)));
  }

  /** Inserts an invitation with a new token, or returns null if one is pending for the email. */
  private async issue(
    tx: Tx,
    { tenantId, userId }: UserPrincipal,
    email: string,
    role: Role,
  ): Promise<Issued | null> {
    const token = generateSecretToken();
    const [invitation] = await tx
      .insert(invitations)
      .values({
        tenantId,
        email,
        role,
        tokenHash: hashSecretToken(token),
        invitedBy: userId,
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
      })
      .onConflictDoNothing()
      .returning();
    if (!invitation) {
      return null;
    }
    const [tenant] = await tx
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    return { invitation, tenantName: tenant!.name, token };
  }

  /** Locks a pending invitation of the current tenant and revokes it. */
  private async closePending(tx: Tx, principal: UserPrincipal, id: string): Promise<InvitationRow> {
    const thisInvitation = and(
      eq(invitations.tenantId, principal.tenantId),
      eq(invitations.id, id),
    );
    const [invitation] = await tx.select().from(invitations).where(thisInvitation).for('update');
    if (!invitation) {
      throw notFound();
    }
    assertMayInvite(principal, invitation.role);
    if (invitation.acceptedAt || invitation.revokedAt) {
      throw new ConflictException('This invitation is no longer pending', {
        errorCode: 'INVITATION_NOT_PENDING',
      });
    }
    await tx.update(invitations).set({ revokedAt: new Date() }).where(thisInvitation);
    return invitation;
  }

  /**
   * Runs after the commit: a slow mail server must not hold a transaction open. The caller gets the
   * link too, this once, to pass it on in another way.
   */
  private async deliver({ invitation, tenantName, token }: Issued): Promise<IssuedInvitation> {
    const { email: to, role, expiresAt } = invitation;
    const link = `${this.env.WEB_URL}/invite/${token}`;
    try {
      await this.mailer.send(invitationMail({ to, tenantName, role, link, expiresAt }));
    } catch (error) {
      this.logger.error(
        `Could not email invitation ${invitation.id}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw new BadGatewayException(
        'The invitation was saved, but the email could not be sent. Resend it from the list.',
        { errorCode: 'EMAIL_NOT_SENT' },
      );
    }
    return { ...toResponse(invitation), link };
  }
}

const isPending = and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt));

/** An ADMIN handles invitations, except those that would make someone an OWNER. */
function assertMayInvite(principal: UserPrincipal, role: Role): void {
  if (role === 'OWNER') {
    assertPermission(principal.role, 'owners:manage');
  }
}

type Closable = Pick<InvitationRow, 'acceptedAt' | 'revokedAt' | 'expiresAt'>;

/** 404 for a token that never existed, 410 for one that no longer works. */
function assertOpen<T extends Closable>(invitation: T | null | undefined): T {
  if (!invitation) {
    throw notFound();
  }
  if (invitation.acceptedAt) {
    throw new GoneException('This invitation was already used', { errorCode: 'INVITATION_USED' });
  }
  if (invitation.revokedAt) {
    throw new GoneException('This invitation was withdrawn or replaced by a newer one', {
      errorCode: 'INVITATION_REVOKED',
    });
  }
  if (invitation.expiresAt <= new Date()) {
    throw new GoneException('This invitation has expired', { errorCode: 'INVITATION_EXPIRED' });
  }
  return invitation;
}

const notFound = () =>
  new NotFoundException('Invitation not found', { errorCode: 'INVITATION_NOT_FOUND' });

const alreadyMember = () =>
  new ConflictException('This person is already a member', { errorCode: 'ALREADY_MEMBER' });

/** ann@example.com becomes a***@example.com. */
function maskEmail(email: string): string {
  return email.replace(/^(.).*(@[^@]*)$/, '$1***$2');
}

function toResponse(row: InvitationRow): Invitation {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    invitedBy: row.invitedBy,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}
