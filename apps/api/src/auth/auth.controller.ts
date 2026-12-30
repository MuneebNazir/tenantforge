import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type LoginInput,
  loginSchema,
  type MeResponse,
  type SignupInput,
  signupSchema,
  type SwitchTenantInput,
  switchTenantSchema,
  type UserResponse,
  type WorkspaceMembership,
} from '@tenantforge/shared';
import type { Request, Response } from 'express';
import { LoginOnly, Public } from '../context/access.js';
import { RequestContext } from '../context/request-context.js';
import { AuthService } from './auth.service.js';
import { ClientAddress } from './client-address.js';
import { LoginLimiter } from './login-limiter.js';
import { SessionCookies } from './session-cookies.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly loginLimiter: LoginLimiter,
    private readonly clientAddress: ClientAddress,
    private readonly cookies: SessionCookies,
    private readonly context: RequestContext,
  ) {}

  @Public('none')
  @Post('signup')
  async signup(
    @Body({ schema: signupSchema }) body: SignupInput,
    @Res({ passthrough: true }) response: Response,
  ): Promise<UserResponse> {
    const { user, tokens } = await this.auth.signup(body);
    this.cookies.set(response, tokens);
    return { user };
  }

  @Public('own_memberships')
  @Post('login')
  @HttpCode(200)
  async login(
    @Req() request: Request,
    @Body({ schema: loginSchema }) body: LoginInput,
    @Res({ passthrough: true }) response: Response,
  ): Promise<UserResponse> {
    await this.loginLimiter.check(this.clientAddress.of(request), body.email);
    const { user, tokens } = await this.auth.login(body);
    this.cookies.set(response, tokens);
    return { user };
  }

  @Public('own_memberships')
  @Post('refresh')
  @HttpCode(204)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const refreshToken = this.cookies.refreshToken(request);
    const tokens = refreshToken
      ? await this.auth.refresh(refreshToken, this.cookies.accessToken(request))
      : null;
    if (!tokens) {
      this.cookies.clear(response);
      throw new UnauthorizedException('Sign in again', { errorCode: 'INVALID_REFRESH_TOKEN' });
    }
    this.cookies.set(response, tokens);
  }

  /** Works from the refresh token alone, so it succeeds after the access token has expired. */
  @Public('none')
  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const refreshToken = this.cookies.refreshToken(request);
    if (refreshToken) {
      await this.auth.logout(refreshToken);
    }
    this.cookies.clear(response);
  }

  @LoginOnly('own_memberships')
  @Get('me')
  me(): Promise<MeResponse> {
    return this.auth.me(this.context.login);
  }

  /** The id in the body only selects one of the user's own memberships. */
  @LoginOnly('requested_membership')
  @Post('switch-tenant')
  @HttpCode(200)
  async switchTenant(
    @Body({ schema: switchTenantSchema }) body: SwitchTenantInput,
    @Res({ passthrough: true }) response: Response,
  ): Promise<WorkspaceMembership> {
    const { workspace, accessToken } = await this.auth.switchTenant(
      this.context.login.userId,
      body.tenantId,
    );
    this.cookies.setAccess(response, accessToken);
    return workspace;
  }
}
