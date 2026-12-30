import { Inject, Injectable } from '@nestjs/common';
import { errors, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { REFRESH_TOKEN_TTL_SECONDS } from './refresh-token.service.js';

const ACCESS_TOKEN_TTL = '15m';
const ALGORITHM = 'HS256';

const claimsSchema = z.object({ sub: z.guid(), active_tenant_id: z.guid().nullable() });

export interface AccessTokenClaims {
  userId: string;
  /** Null for a user without a workspace. Says which tenant was chosen, not that access is allowed. */
  activeTenantId: string | null;
}

/** Signs and verifies the access token. It never holds the role, which is looked up per request. */
@Injectable()
export class AccessTokenService {
  private readonly key: Uint8Array;

  constructor(@Inject(ENV) env: Env) {
    this.key = new TextEncoder().encode(env.JWT_SECRET);
  }

  sign({ userId, activeTenantId }: AccessTokenClaims): Promise<string> {
    return new SignJWT({ active_tenant_id: activeTenantId })
      .setProtectedHeader({ alg: ALGORITHM })
      .setSubject(userId)
      .setExpirationTime(ACCESS_TOKEN_TTL)
      .sign(this.key);
  }

  /** The claims of a valid token, or null. */
  verify(token: string): Promise<AccessTokenClaims | null> {
    return this.read(token, 0);
  }

  /**
   * As verify, but accepts a token that has expired. Only for refreshing, to keep the active
   * tenant; the refresh token is what proves the session.
   */
  verifyIgnoringExpiry(token: string): Promise<AccessTokenClaims | null> {
    return this.read(token, REFRESH_TOKEN_TTL_SECONDS);
  }

  private async read(token: string, clockTolerance: number): Promise<AccessTokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: [ALGORITHM],
        requiredClaims: ['exp'],
        clockTolerance,
      });
      const claims = claimsSchema.safeParse(payload);
      return claims.success
        ? { userId: claims.data.sub, activeTenantId: claims.data.active_tenant_id }
        : null;
    } catch (error) {
      if (error instanceof errors.JOSEError) {
        return null;
      }
      throw error;
    }
  }
}
