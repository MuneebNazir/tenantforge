import { Injectable } from '@nestjs/common';
import { DbService, type Tx } from '../db/index.js';
import { type Principal, RequestContext } from './request-context.js';

/** How feature services reach tenant data: the tenant always comes from the request context. */
@Injectable()
export class TenantDb {
  constructor(
    private readonly db: DbService,
    private readonly context: RequestContext,
  ) {}

  /**
   * Runs `fn` in a transaction limited to the current tenant. RLS enforces the limit; queries name
   * the tenant as well.
   */
  run<T>(fn: (tx: Tx, principal: Principal) => Promise<T>): Promise<T> {
    const { principal } = this.context;
    return this.db.withTenant(principal.tenantId, principal.userId, (tx) => fn(tx, principal));
  }
}
