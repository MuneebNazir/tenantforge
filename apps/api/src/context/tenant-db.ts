import { Injectable } from '@nestjs/common';
import { DbService, type Tx } from '../db/index.js';
import { type Principal, RequestContext, type UserPrincipal } from './request-context.js';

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
    const userId = principal.kind === 'user' ? principal.userId : null;
    return this.db.withTenant(principal.tenantId, userId, (tx) => fn(tx, principal));
  }

  /** As run, for what only a signed-in user may do. Fails if the caller is an API key. */
  async runAsUser<T>(fn: (tx: Tx, user: UserPrincipal) => Promise<T>): Promise<T> {
    const { user } = this.context;
    return this.run((tx) => fn(tx, user));
  }
}
