import { type BrowserContext, expect } from '@playwright/test';
import { decodeJwt, SignJWT } from 'jose';
import { API_ENV, WEB_URL } from './env';

/** Replaces the access token by one that has expired, as if 15 minutes had gone by. */
export async function expireAccessToken(context: BrowserContext): Promise<void> {
  const cookie = (await context.cookies()).find(({ name }) => name === 'tf_access');
  expect(cookie, 'signed in').toBeDefined();
  const expired = await new SignJWT(decodeJwt(cookie!.value))
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
    .sign(new TextEncoder().encode(API_ENV.JWT_SECRET));
  await context.addCookies([{ ...cookie!, value: expired }]);
}

/** Collects the statuses of all refreshes in this browser. Two at once would end the session. */
export function watchRefreshes(context: BrowserContext): number[] {
  const statuses: number[] = [];
  context.on('response', (response) => {
    if (response.url() === `${WEB_URL}/api/auth/refresh`) {
      statuses.push(response.status());
    }
  });
  return statuses;
}
