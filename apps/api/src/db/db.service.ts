import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { RAW_DB, type RawDb, type Tx } from './client.js';

// An empty or malformed id must never reach set_config: the policies treat '' as "no tenant set",
// which would turn withTenant('', userId) into withUser(userId).
const contextId = z.guid();

/** The only way to query tenant tables. RLS policies read the settings made here. */
@Injectable()
export class DbService {
  constructor(@Inject(RAW_DB) private readonly db: RawDb) {}

  /**
   * Runs `fn` in a transaction that sees and writes only this tenant's rows.
   * `userId` is the acting user, or null when there is none (API key requests).
   */
  async withTenant<T>(
    tenantId: string,
    userId: string | null,
    fn: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    contextId.parse(tenantId);
    contextId.nullable().parse(userId);
    return this.db.transaction(async (tx) => {
      // The third argument makes a setting transaction-local, so it cannot leak to the next
      // user of the pooled connection.
      await tx.execute(
        sql`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.user_id', ${userId ?? ''}, true)`,
      );
      return fn(tx);
    });
  }

  /**
   * Runs `fn` in a transaction with a user but no tenant. Shows that user's memberships and the
   * tenants they belong to; every other tenant table is empty and nothing tenant-owned is writable.
   */
  async withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    contextId.parse(userId);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      return fn(tx);
    });
  }
}
