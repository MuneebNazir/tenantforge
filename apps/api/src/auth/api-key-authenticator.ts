import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { API_KEY_SCOPES } from '@tenantforge/shared';
import { eq } from 'drizzle-orm';
import type { ApiKeyPrincipal } from '../context/request-context.js';
import { apiKeys, DbService, GlobalDbService } from '../db/index.js';
import { FastRedis } from '../redis/fast-redis.js';
import { hashSecretToken } from './secret-token.js';

const BEARER_API_KEY = /^Bearer +(tf_live_[0-9A-Za-z]{43})$/i;
const LAST_USED_INTERVAL_SECONDS = 60;

/** Turns an Authorization header into the API key behind it. The tenant comes from the key's row. */
@Injectable()
export class ApiKeyAuthenticator {
  private readonly logger = new Logger(ApiKeyAuthenticator.name);

  constructor(
    private readonly globalDb: GlobalDbService,
    private readonly db: DbService,
    private readonly redis: FastRedis,
  ) {}

  /** Unknown, revoked and expired keys get the same answer. */
  async authenticate(authorization: string | undefined): Promise<ApiKeyPrincipal> {
    const key = BEARER_API_KEY.exec(authorization ?? '')?.[1];
    const found = key ? await this.globalDb.findApiKeyByHash(hashSecretToken(key)) : null;
    if (!found || found.revokedAt || (found.expiresAt && found.expiresAt <= new Date())) {
      throw new UnauthorizedException('Send a valid API key as "Authorization: Bearer <key>"', {
        errorCode: 'INVALID_API_KEY',
      });
    }
    const { id: apiKeyId, tenantId, plan } = found;
    void this.recordUse(tenantId, apiKeyId);
    return {
      kind: 'api_key',
      apiKeyId,
      tenantId,
      plan,
      scopes: API_KEY_SCOPES.filter((scope) => found.scopes.includes(scope)),
    };
  }

  /** Writes last_used_at at most once a minute per key. The request does not wait for it. */
  private async recordUse(tenantId: string, apiKeyId: string): Promise<void> {
    try {
      const first = await this.redis.run((redis) =>
        redis.set(`key-used:${apiKeyId}`, '1', 'EX', LAST_USED_INTERVAL_SECONDS, 'NX'),
      );
      if (first) {
        await this.db.withTenant(tenantId, null, (tx) =>
          tx.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, apiKeyId)),
        );
      }
    } catch (error) {
      this.logger.warn(
        `Could not record the use of key ${apiKeyId}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }
}
