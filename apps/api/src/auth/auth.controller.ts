import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type LoginInput,
  loginSchema,
  type SignupInput,
  signupSchema,
  type UserResponse,
} from '@tenantforge/shared';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { SessionCookies } from './session-cookies.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: SessionCookies,
  ) {}

  @Post('signup')
  async signup(
    @Body({ schema: signupSchema }) body: SignupInput,
    @Res({ passthrough: true }) response: Response,
  ): Promise<UserResponse> {
    const { user, tokens } = await this.auth.signup(body);
    this.cookies.set(response, tokens);
    return { user };
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body({ schema: loginSchema }) body: LoginInput,
    @Res({ passthrough: true }) response: Response,
  ): Promise<UserResponse> {
    const { user, tokens } = await this.auth.login(body);
    this.cookies.set(response, tokens);
    return { user };
  }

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
}
