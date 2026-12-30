import 'server-only';
import type { MeResponse } from '@tenantforge/shared';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { type ApiError, apiErrorFrom, unreachable } from '../api-error';
import { API_INTERNAL_URL } from '../api-url';
import { PATH_HEADER, SESSION_COOKIE } from '../constants';
import { withNext } from '../safe-path';

const TIMEOUT_MS = 10_000;

/** GET from a server component, as the user whose request is being answered. Never cached. */
async function get<T>(path: string): Promise<{ data: T } | { error: ApiError }> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  let response: Response;
  try {
    response = await fetch(API_INTERNAL_URL + path, {
      cache: 'no-store',
      headers: token ? { Cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` } : {},
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { error: unreachable() };
  }
  return response.ok
    ? { data: (await response.json()) as T }
    : { error: await apiErrorFrom(response) };
}

/**
 * Data for a page. Without a valid session it leads to a refresh or to the login page, and without a
 * membership in the active workspace to the list of workspaces. Other errors go to the error page.
 */
export async function getData<T>(path: string): Promise<T> {
  const result = await get<T>(path);
  if ('data' in result) {
    return result.data;
  }
  if (result.error.status === 401) {
    return refreshSession();
  }
  if (result.error.code === 'NO_MEMBERSHIP') {
    redirect('/workspaces');
  }
  throw result.error;
}

/** As getData, but hands over the API's own errors, for pages that explain them. */
export async function tryData<T>(path: string): Promise<{ data: T } | { error: ApiError }> {
  const result = await get<T>(path);
  if ('error' in result && result.error.status === 401) {
    return refreshSession();
  }
  return result;
}

/** Who is signed in, or null. Read once per request, however many components ask. */
export const getSession = cache(async (): Promise<MeResponse | null> =>
  (await cookies()).has(SESSION_COOKIE) ? getData<MeResponse>('/auth/me') : null,
);

/** For the login page: an expired session counts as none, so nobody is sent in circles. */
export async function getLiveSession(): Promise<MeResponse | null> {
  const result = await get<MeResponse>('/auth/me');
  return 'data' in result ? result.data : null;
}

export async function requireSession(): Promise<MeResponse> {
  return (await getSession()) ?? redirect(withNext('/login', await currentPath()));
}

/** The signed-in user in their active workspace. Without one, leads to the list of workspaces. */
export async function requireWorkspace() {
  const { user, memberships, activeTenant, role } = await requireSession();
  if (!activeTenant || !role) {
    redirect('/workspaces');
  }
  return { user, memberships, tenant: activeTenant, role };
}

/**
 * Only the browser can refresh: the refresh cookie is not sent to pages, and tabs have to take
 * turns. So the page is left for one that refreshes and comes back.
 */
async function refreshSession(): Promise<never> {
  redirect(withNext('/session/refresh', await currentPath()));
}

/** Set by src/proxy.ts, since server components cannot see their own address. */
async function currentPath(): Promise<string> {
  return (await headers()).get(PATH_HEADER) ?? '/';
}
