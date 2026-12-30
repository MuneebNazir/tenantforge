import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  ApiKey,
  ApiKeyScope,
  ApiKeyStatus,
  CreateApiKeyInput,
  IssuedApiKey,
  RotateApiKeyInput,
} from '@tenantforge/shared';
import { and, desc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { hashSecretToken } from '../auth/secret-token.js';
import { TenantDb } from '../context/tenant-db.js';
import { apiKeys, type Tx } from '../db/index.js';
import { generateApiKey, KEY_PREFIX_LENGTH } from './api-key-token.js';

type ApiKeyRow = typeof apiKeys.$inferSelect;
type NewApiKey = Omit<typeof apiKeys.$inferInsert, 'keyPrefix' | 'keyHash'>;

/** Manages keys from the dashboard. The full key exists only in the answer that issues it. */
@Injectable()
export class ApiKeysService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<ApiKey[]> {
    return this.tenantDb.runAsUser(async (tx, { tenantId }) => {
      const rows = await tx
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.tenantId, tenantId))
        .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id));
      return rows.map(toResponse);
    });
  }

  create({ name, scopes, expiresAt }: CreateApiKeyInput): Promise<IssuedApiKey> {
    return this.tenantDb.runAsUser(async (tx, { tenantId, userId }) => {
      const issued = await issue(tx, {
        tenantId,
        name,
        scopes,
        createdBy: userId,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
      });
      await this.audit.record(tx, {
        tenantId,
        actorUserId: userId,
        action: 'api_key.created',
        targetId: issued.id,
        metadata: { name, prefix: issued.prefix, scopes, expiresAt: issued.expiresAt },
      });
      return issued;
    });
  }

  /** Revoking a key again changes nothing and keeps the first date. */
  revoke(id: string): Promise<void> {
    return this.tenantDb.runAsUser(async (tx, { tenantId, userId }) => {
      const key = await lock(tx, tenantId, id);
      if (key.revokedAt) {
        return;
      }
      await tx.update(apiKeys).set({ revokedAt: new Date() }).where(keyOf(tenantId, id));
      await this.audit.record(tx, {
        tenantId,
        actorUserId: userId,
        action: 'api_key.revoked',
        targetId: id,
        metadata: { name: key.name, prefix: key.keyPrefix },
      });
    });
  }

  /**
   * Replaces a key with a new one that has the same name, scopes and expiry. The old one stops
   * working now, or after the grace period. Its row stays locked until the end, and a key with a
   * successor is refused, so parallel rotations of one key create one new key.
   */
  rotate(id: string, { gracePeriodSeconds }: RotateApiKeyInput): Promise<IssuedApiKey> {
    return this.tenantDb.runAsUser(async (tx, { tenantId, userId }) => {
      const old = await lock(tx, tenantId, id);
      const now = new Date();
      if (statusOf(old, now) !== 'active') {
        throw new ConflictException('This key no longer works. Create a new one instead', {
          errorCode: 'API_KEY_NOT_ACTIVE',
        });
      }
      const [successor] = await tx
        .select({ id: apiKeys.id })
        .from(apiKeys)
        .where(and(eq(apiKeys.tenantId, tenantId), eq(apiKeys.rotatedFrom, id)));
      if (successor) {
        throw new ConflictException('This key was already rotated', {
          errorCode: 'API_KEY_ALREADY_ROTATED',
        });
      }

      const issued = await issue(tx, {
        tenantId,
        name: old.name,
        scopes: old.scopes,
        createdBy: userId,
        expiresAt: old.expiresAt,
        rotatedFrom: id,
      });
      const graceEnd = new Date(now.getTime() + gracePeriodSeconds * 1000);
      await tx
        .update(apiKeys)
        .set(
          gracePeriodSeconds === 0
            ? { revokedAt: now }
            : // An expiry that comes sooner stays.
              { expiresAt: old.expiresAt && old.expiresAt < graceEnd ? old.expiresAt : graceEnd },
        )
        .where(keyOf(tenantId, id));
      await this.audit.record(tx, {
        tenantId,
        actorUserId: userId,
        action: 'api_key.rotated',
        targetId: issued.id,
        metadata: { name: old.name, prefix: issued.prefix, replaces: id, gracePeriodSeconds },
      });
      return issued;
    });
  }
}

const keyOf = (tenantId: string, id: string) =>
  and(eq(apiKeys.tenantId, tenantId), eq(apiKeys.id, id));

/** Reads a key and holds its row until the transaction ends. */
async function lock(tx: Tx, tenantId: string, id: string): Promise<ApiKeyRow> {
  const [key] = await tx.select().from(apiKeys).where(keyOf(tenantId, id)).for('update');
  if (!key) {
    throw new NotFoundException('API key not found', { errorCode: 'API_KEY_NOT_FOUND' });
  }
  return key;
}

async function issue(tx: Tx, values: NewApiKey): Promise<IssuedApiKey> {
  const key = generateApiKey();
  const [row] = await tx
    .insert(apiKeys)
    .values({
      ...values,
      keyPrefix: key.slice(0, KEY_PREFIX_LENGTH),
      keyHash: hashSecretToken(key),
    })
    .returning();
  return { ...toResponse(row!), key };
}

function statusOf({ revokedAt, expiresAt }: ApiKeyRow, now = new Date()): ApiKeyStatus {
  if (revokedAt) {
    return 'revoked';
  }
  return expiresAt && expiresAt <= now ? 'expired' : 'active';
}

/** Names each field, so the hash cannot slip through. */
function toResponse(row: ApiKeyRow): ApiKey {
  return {
    id: row.id,
    name: row.name,
    prefix: row.keyPrefix,
    scopes: row.scopes as ApiKeyScope[],
    status: statusOf(row),
    rotatedFrom: row.rotatedFrom,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}
