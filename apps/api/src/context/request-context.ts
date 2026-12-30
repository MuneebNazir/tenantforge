import { Injectable } from '@nestjs/common';
import type { ApiKeyScope, Plan, Role } from '@tenantforge/shared';
import { type ClsStore, ClsService } from 'nestjs-cls';

/** A signed-in user acting in a tenant, with the role read from the database for this request. */
export interface UserPrincipal {
  kind: 'user';
  userId: string;
  tenantId: string;
  role: Role;
}

/** A program calling /v1 with an API key. There is no user behind it and it has no role. */
export interface ApiKeyPrincipal {
  kind: 'api_key';
  apiKeyId: string;
  tenantId: string;
  scopes: readonly ApiKeyScope[];
  plan: Plan;
}

export type Principal = UserPrincipal | ApiKeyPrincipal;

/** A verified login. `activeTenantId` is only what the token asks for: nothing has checked it. */
export interface Login {
  userId: string;
  activeTenantId: string | null;
}

interface RequestStore extends ClsStore {
  login?: Login;
  principal?: Principal;
}

/** Who is making the current request. The AuthGuard fills it in; it lives in AsyncLocalStorage. */
@Injectable()
export class RequestContext {
  constructor(private readonly cls: ClsService<RequestStore>) {}

  setLogin(login: Login): void {
    this.cls.set('login', login);
  }

  setPrincipal(principal: Principal): void {
    this.cls.set('principal', principal);
  }

  /** Available on every route for signed-in users. */
  get login(): Login {
    return this.cls.get('login') ?? missing('login');
  }

  /** Available on routes that need a membership or an API key. */
  get principal(): Principal {
    return this.cls.get('principal') ?? missing('principal');
  }

  /** The principal of a route for members of a tenant. */
  get user(): UserPrincipal {
    const { principal } = this;
    return principal.kind === 'user' ? principal : missing('user');
  }

  /** The principal of a /v1 route. */
  get apiKey(): ApiKeyPrincipal {
    const { principal } = this;
    return principal.kind === 'api_key' ? principal : missing('API key');
  }
}

function missing(what: string): never {
  throw new Error(`This route has no ${what}. Check its access decorator.`);
}
