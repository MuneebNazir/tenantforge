import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  LoginInput,
  MeResponse,
  SignupInput,
  User,
  WorkspaceMembership,
} from '@tenantforge/shared';
import { eq } from 'drizzle-orm';
import type { Login } from '../context/request-context.js';
import { GlobalDbService, users } from '../db/index.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import { AccessTokenService } from './access-token.service.js';
import { hashPassword, verifyPassword } from './password.js';
import { RefreshTokenService } from './refresh-token.service.js';
import type { SessionTokens } from './session-cookies.js';

export interface Session {
  user: User;
  tokens: SessionTokens;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly globalDb: GlobalDbService,
    private readonly accessTokens: AccessTokenService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /** Creates the account and signs it in. It has no workspace yet. */
  async signup({ email, password, name }: SignupInput): Promise<Session> {
    const passwordHash = await hashPassword(password);
    const [user] = await this.globalDb
      .insert(users)
      .values({ email, passwordHash, name })
      .onConflictDoNothing()
      .returning();
    if (!user) {
      throw new ConflictException('An account with this email already exists', {
        errorCode: 'EMAIL_TAKEN',
      });
    }
    return this.startSession(user);
  }

  async login({ email, password }: LoginInput): Promise<Session> {
    const user = await this.globalDb.query.users.findFirst({ where: eq(users.email, email) });
    const passwordMatches = await verifyPassword(user?.passwordHash, password);
    if (!user || !passwordMatches) {
      throw new UnauthorizedException('Wrong email or password', {
        errorCode: 'INVALID_CREDENTIALS',
      });
    }
    return this.startSession(user);
  }

  /** Exchanges a refresh token for new tokens, or returns null if it cannot be used. */
  async refresh(
    refreshToken: string,
    accessToken: string | undefined,
  ): Promise<SessionTokens | null> {
    const rotated = await this.refreshTokens.rotate(refreshToken);
    if (!rotated) {
      return null;
    }
    // Keep the active tenant even if the membership is gone. Requests then fail with 403 until the
    // user switches, rather than silently landing in another workspace.
    const previous = accessToken
      ? await this.accessTokens.verifyIgnoringExpiry(accessToken)
      : null;
    const activeTenantId =
      previous?.userId === rotated.userId && previous.activeTenantId
        ? previous.activeTenantId
        : await this.defaultTenantId(rotated.userId);
    return {
      accessToken: await this.accessTokens.sign({ userId: rotated.userId, activeTenantId }),
      refreshToken: rotated.token,
    };
  }

  logout(refreshToken: string): Promise<void> {
    return this.refreshTokens.revoke(refreshToken);
  }

  /** `activeTenant` and `role` are null without a workspace, or if the user has left the active one. */
  async me({ userId, activeTenantId }: Login): Promise<MeResponse> {
    const [user, memberships] = await Promise.all([
      this.globalDb.query.users.findFirst({
        columns: { id: true, email: true, name: true },
        where: eq(users.id, userId),
      }),
      this.workspaces.listFor(userId),
    ]);
    if (!user) {
      throw new UnauthorizedException('Sign in first', { errorCode: 'UNAUTHENTICATED' });
    }
    const active = memberships.find(({ tenant }) => tenant.id === activeTenantId);
    return {
      user,
      memberships,
      activeTenant: active?.tenant ?? null,
      role: active?.role ?? null,
    };
  }

  /** Someone else's tenant gets the same 404 as one that does not exist. */
  async switchTenant(
    userId: string,
    tenantId: string,
  ): Promise<{ workspace: WorkspaceMembership; accessToken: string }> {
    const workspace = (await this.workspaces.listFor(userId)).find(
      ({ tenant }) => tenant.id === tenantId,
    );
    if (!workspace) {
      throw new NotFoundException('Workspace not found', { errorCode: 'WORKSPACE_NOT_FOUND' });
    }
    return {
      workspace,
      accessToken: await this.accessTokens.sign({ userId, activeTenantId: workspace.tenant.id }),
    };
  }

  private async startSession({ id, email, name }: User): Promise<Session> {
    const activeTenantId = await this.defaultTenantId(id);
    return {
      user: { id, email, name },
      tokens: {
        accessToken: await this.accessTokens.sign({ userId: id, activeTenantId }),
        refreshToken: await this.refreshTokens.issue(id),
      },
    };
  }

  /** The workspace the user joined first, or null if they have none. */
  private async defaultTenantId(userId: string): Promise<string | null> {
    const [first] = await this.workspaces.listFor(userId);
    return first?.tenant.id ?? null;
  }
}
