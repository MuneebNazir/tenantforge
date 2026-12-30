import { apiErrorFrom, unreachable } from './api-error';
import { leavePage } from './leave-page';
import { withNext } from './safe-path';
import { ensureSession, withSessionLock } from './session';

/** The session is over and the browser is on its way to the login page. Nothing to report. */
export class SessionEndedError extends Error {
  override readonly name = 'SessionEndedError';
}

interface Options {
  body?: object;
  /** For routes that set the session cookies: sign in, sign out, switch workspace. */
  changesSession?: boolean;
}

/**
 * Calls the API from the browser. If the access token has expired, refreshes the session once and
 * repeats the request; if that does not help, goes to the login page. Throws an ApiError otherwise.
 */
export async function api<T = void>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  { body, changesSession = false }: Options = {},
): Promise<T> {
  const send = async () => {
    try {
      return await fetch(`/api${path}`, {
        method,
        cache: 'no-store',
        ...(body && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      });
    } catch {
      throw unreachable();
    }
  };
  const attempt = () => (changesSession ? withSessionLock(send) : send());

  let response = await attempt();
  if (await needsSession(response)) {
    const state = await ensureSession().catch(() => {
      throw unreachable();
    });
    if (state === 'active') {
      response = await attempt();
    }
    if (state === 'ended' || (await needsSession(response))) {
      const { pathname, search } = window.location;
      void leavePage(withNext('/login', pathname + search));
      throw new SessionEndedError();
    }
  }
  if (!response.ok) {
    throw await apiErrorFrom(response);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** A wrong password is a 401 too, but a new access token would not help there. */
async function needsSession(response: Response): Promise<boolean> {
  return (
    response.status === 401 && (await apiErrorFrom(response.clone())).code === 'UNAUTHENTICATED'
  );
}
