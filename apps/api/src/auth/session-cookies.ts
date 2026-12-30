import { Inject, Injectable } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { ENV, type Env } from '../config/env.js';
import { REFRESH_TOKEN_TTL_SECONDS } from './refresh-token.service.js';

export const ACCESS_COOKIE = 'tf_access';
export const REFRESH_COOKIE = 'tf_refresh';

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class SessionCookies {
  private readonly accessOptions: CookieOptions;
  private readonly refreshOptions: CookieOptions;

  constructor(@Inject(ENV) env: Env) {
    const shared = {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
    } as const;
    this.accessOptions = { ...shared, path: '/' };
    this.refreshOptions = { ...shared, path: env.REFRESH_COOKIE_PATH };
  }

  set(response: Response, { accessToken, refreshToken }: SessionTokens): void {
    this.setAccess(response, accessToken);
    response.cookie(REFRESH_COOKIE, refreshToken, { ...this.refreshOptions, maxAge: MAX_AGE_MS });
  }

  /** The cookie outlives the 15-minute token in it: refreshing reads the active tenant from it. */
  setAccess(response: Response, accessToken: string): void {
    response.cookie(ACCESS_COOKIE, accessToken, { ...this.accessOptions, maxAge: MAX_AGE_MS });
  }

  clear(response: Response): void {
    response.clearCookie(ACCESS_COOKIE, this.accessOptions);
    response.clearCookie(REFRESH_COOKIE, this.refreshOptions);
  }

  accessToken(request: Request): string | undefined {
    return readCookie(request, ACCESS_COOKIE);
  }

  refreshToken(request: Request): string | undefined {
    return readCookie(request, REFRESH_COOKIE);
  }
}

const MAX_AGE_MS = REFRESH_TOKEN_TTL_SECONDS * 1000;

function readCookie(request: Request, name: string): string | undefined {
  // cookie-parser turns values that start with "j:" into objects.
  const value = (request.cookies as Record<string, unknown>)[name];
  return typeof value === 'string' && value !== '' ? value : undefined;
}
