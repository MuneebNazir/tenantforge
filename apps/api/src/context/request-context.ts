import { Injectable } from '@nestjs/common';
import type { Role } from '@tenantforge/shared';
import { type ClsStore, ClsService } from 'nestjs-cls';

/** A signed-in user acting in a tenant, with the role read from the database for this request. */
export interface UserPrincipal {
  kind: 'user';
  userId: string;
  tenantId: string;
  role: Role;
}

/** Milestone 3 adds { kind: 'api_key', ... } here. */
export type Principal = UserPrincipal;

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

  /** Available on every route that is not public. */
  get login(): Login {
    return this.cls.get('login') ?? missing('login');
  }

  /** Available on routes that need a membership. */
  get principal(): Principal {
    return this.cls.get('principal') ?? missing('principal');
  }
}

function missing(what: string): never {
  throw new Error(`This route has no ${what}. Check its access decorator.`);
}
