import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ACCESS, type Access } from '../context/access.js';
import { RequestContext } from '../context/request-context.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import { ApiKeyAuthenticator } from './api-key-authenticator.js';
import { AccessTokenService } from './access-token.service.js';
import { SessionCookies } from './session-cookies.js';

/**
 * Works out who is calling and puts them in the RequestContext. Applies to every route. The route
 * decides what is accepted, an API key or the session cookie; the other is ignored if it is sent.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly context: RequestContext,
    private readonly cookies: SessionCookies,
    private readonly accessTokens: AccessTokenService,
    private readonly workspaces: WorkspacesService,
    private readonly apiKeys: ApiKeyAuthenticator,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const handler = context.getHandler();
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS, [
      handler,
      context.getClass(),
    ]);
    if (!access) {
      throw new Error(`${context.getClass().name}.${handler.name} does not declare who may call it`);
    }
    if (access.kind === 'public') {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request>();
    if (access.kind === 'api_key') {
      this.context.setPrincipal(await this.apiKeys.authenticate(request.headers.authorization));
      return true;
    }
    await this.authenticateUser(request);
    if (access.kind !== 'login') {
      await this.enterActiveTenant();
    }
    return true;
  }

  private async authenticateUser(request: Request): Promise<void> {
    const token = this.cookies.accessToken(request);
    const claims = token ? await this.accessTokens.verify(token) : null;
    if (!claims) {
      throw new UnauthorizedException('Sign in first', { errorCode: 'UNAUTHENTICATED' });
    }
    this.context.setLogin(claims);
  }

  /**
   * Reads the membership on every request, so removing a member or changing a role takes effect on
   * their next one.
   */
  private async enterActiveTenant(): Promise<void> {
    const { userId, activeTenantId } = this.context.login;
    const membership = activeTenantId
      ? await this.workspaces.findMembership(userId, activeTenantId)
      : null;
    if (!membership) {
      throw new ForbiddenException('You are not a member of the active workspace', {
        errorCode: 'NO_MEMBERSHIP',
      });
    }
    this.context.setPrincipal({ kind: 'user', userId, ...membership });
  }
}
