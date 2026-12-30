import { Inject, Injectable } from '@nestjs/common';
import type { Plan, Role } from '@tenantforge/shared';
import { sql } from 'drizzle-orm';
import { RAW_DB, type RawDb, type Tx } from './client.js';
import type { refreshTokens, users } from './schema.js';

type GlobalTable = typeof users | typeof refreshTokens;

export interface ApiKeyLookup {
  id: string;
  tenantId: string;
  scopes: string[];
  expiresAt: Date | null;
  revokedAt: Date | null;
  plan: Plan;
}

export interface InvitationLookup {
  id: string;
  tenantId: string;
  tenantName: string;
  email: string;
  role: Role;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
}

/** Query methods limited, by type, to the tables without a tenant: users and refresh_tokens. */
export class GlobalDb {
  constructor(private readonly client: RawDb | Tx) {}

  get query(): Pick<RawDb['query'], 'users' | 'refreshTokens'> {
    return this.client.query;
  }

  insert<T extends GlobalTable>(table: T) {
    return this.client.insert(table);
  }

  update<T extends GlobalTable>(table: T) {
    return this.client.update(table);
  }

  delete<T extends GlobalTable>(table: T) {
    return this.client.delete(table);
  }

  /**
   * Waits for, then holds until the transaction ends, a lock on one family of refresh tokens. Row
   * locks would not do: they miss a token that a concurrent rotation is about to add.
   */
  async lockTokenFamily(familyId: string): Promise<void> {
    await this.client.execute(sql`select pg_advisory_xact_lock(hashtextextended(${familyId}, 0))`);
  }
}

/** Access to the global tables and to the two lookups that run before a tenant is known. */
@Injectable()
export class GlobalDbService extends GlobalDb {
  constructor(@Inject(RAW_DB) private readonly db: RawDb) {
    super(db);
  }

  /** Resolves if Postgres answers. */
  async ping(): Promise<void> {
    await this.db.execute(sql`select 1`);
  }

  async transaction<T>(fn: (tx: GlobalDb) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => fn(new GlobalDb(tx)));
  }

  async findApiKeyByHash(hash: string): Promise<ApiKeyLookup | null> {
    const { rows } = await this.db.execute<{
      id: string;
      tenant_id: string;
      scopes: string[];
      expires_at: string | null;
      revoked_at: string | null;
      plan: Plan;
    }>(sql`select * from auth_find_api_key(${hash})`);
    const row = rows[0];
    return row
      ? {
          id: row.id,
          tenantId: row.tenant_id,
          scopes: row.scopes,
          expiresAt: toDate(row.expires_at),
          revokedAt: toDate(row.revoked_at),
          plan: row.plan,
        }
      : null;
  }

  async findInvitationByHash(hash: string): Promise<InvitationLookup | null> {
    const { rows } = await this.db.execute<{
      id: string;
      tenant_id: string;
      tenant_name: string;
      email: string;
      role: Role;
      expires_at: string;
      accepted_at: string | null;
      revoked_at: string | null;
    }>(sql`select * from auth_find_invitation(${hash})`);
    const row = rows[0];
    return row
      ? {
          id: row.id,
          tenantId: row.tenant_id,
          tenantName: row.tenant_name,
          email: row.email,
          role: row.role,
          expiresAt: new Date(row.expires_at),
          acceptedAt: toDate(row.accepted_at),
          revokedAt: toDate(row.revoked_at),
        }
      : null;
  }
}

/** Drizzle's execute() returns timestamps as strings. */
function toDate(value: string | null): Date | null {
  return value === null ? null : new Date(value);
}
