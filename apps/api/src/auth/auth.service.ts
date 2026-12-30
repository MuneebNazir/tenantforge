import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { LoginInput, SignupInput, User } from '@tenantforge/shared';
import { asc, eq } from 'drizzle-orm';
import { DbService, GlobalDbService, memberships, users } from '../db/index.js';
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
    private readonly db: DbService,
    private readonly globalDb: GlobalDbService,
    private readonly accessTokens: AccessTokenService,
    private readonly refreshTokens: RefreshTokenService,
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
    const [first] = await this.db.withUser(userId, (tx) =>
      tx
        .select({ tenantId: memberships.tenantId })
        .from(memberships)
        .where(eq(memberships.userId, userId))
        .orderBy(asc(memberships.createdAt), asc(memberships.tenantId))
        .limit(1),
    );
    return first?.tenantId ?? null;
  }
}
