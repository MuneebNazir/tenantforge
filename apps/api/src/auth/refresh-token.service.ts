import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { type GlobalDb, GlobalDbService, refreshTokens } from '../db/index.js';
import { generateSecretToken, hashSecretToken } from './secret-token.js';

export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Refresh tokens work once: using one revokes it and issues the next in its family. A family is one
 * login. Changes to a family hold its lock, so they happen one after another.
 */
@Injectable()
export class RefreshTokenService {
  private readonly logger = new Logger(RefreshTokenService.name);

  constructor(private readonly globalDb: GlobalDbService) {}

  /** Starts a new family. */
  issue(userId: string): Promise<string> {
    return this.insert(this.globalDb, userId, randomUUID());
  }

  /**
   * Exchanges a token for the next one, or returns null if it is not usable. A token that was
   * already used or revoked may be stolen, so it also revokes its whole family. That has to be
   * committed, which is why this returns null instead of throwing inside the transaction.
   */
  async rotate(token: string): Promise<{ userId: string; token: string } | null> {
    return this.withFamilyOf(token, async (tx, current) => {
      if (current.revokedAt) {
        await this.revokeFamily(tx, current.familyId);
        this.logger.warn(`Refresh token reused by user ${current.userId}; session revoked`);
        return null;
      }
      if (current.expiresAt <= new Date()) {
        return null;
      }
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.id, current.id));
      return {
        userId: current.userId,
        token: await this.insert(tx, current.userId, current.familyId),
      };
    });
  }

  /** Ends the session the token belongs to. Unknown tokens are ignored. */
  async revoke(token: string): Promise<void> {
    await this.withFamilyOf(token, (tx, current) => this.revokeFamily(tx, current.familyId));
  }

  /** Runs `fn` in a transaction that holds the family's lock, with the token as it is then. */
  private async withFamilyOf<T>(
    token: string,
    fn: (tx: GlobalDb, current: typeof refreshTokens.$inferSelect) => Promise<T>,
  ): Promise<T | null> {
    const where = eq(refreshTokens.tokenHash, hashSecretToken(token));
    const found = await this.globalDb.query.refreshTokens.findFirst({ where });
    if (!found) {
      return null;
    }
    return this.globalDb.transaction(async (tx) => {
      await tx.lockTokenFamily(found.familyId);
      const current = await tx.query.refreshTokens.findFirst({ where });
      return current ? fn(tx, current) : null;
    });
  }

  private async insert(db: GlobalDb, userId: string, familyId: string): Promise<string> {
    const token = generateSecretToken();
    await db.insert(refreshTokens).values({
      userId,
      familyId,
      tokenHash: hashSecretToken(token),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
    });
    return token;
  }

  private async revokeFamily(db: GlobalDb, familyId: string): Promise<void> {
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
  }
}
