/**
 * The session in the browser. Refresh tokens work once, and using one twice ends the session, so
 * two refreshes must never overlap: not in one tab, and not in two. The refresh cookie is limited to
 * /api/auth, so the Next.js server never has it; refreshing happens here and nowhere else.
 */

const LOCK = 'tf-session';
const CHANNEL = 'tf-session';

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` while no other tab is changing the session cookies. Used for refreshing and for
 * everything else that sets them; otherwise a slow refresh could undo a workspace switch.
 */
export function withSessionLock<T>(fn: () => Promise<T>): Promise<T> {
  if ('locks' in navigator) {
    return navigator.locks.request(LOCK, fn);
  }
  // Web Locks need https or localhost. Without them only this tab takes turns.
  const turn = queue.then(fn, fn);
  queue = turn.catch(() => undefined);
  return turn;
}

export type SessionState = 'active' | 'ended';

let refreshing: Promise<SessionState> | undefined;

/** Call after a 401: refreshes the session if that is still needed. Parallel calls share one run. */
export function ensureSession(): Promise<SessionState> {
  refreshing ??= withSessionLock(refreshIfNeeded).finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}

async function refreshIfNeeded(): Promise<SessionState> {
  // Another tab may have refreshed while this one waited for the lock. Scripts cannot read the
  // cookies, so the API has to say.
  if (await isSignedIn()) {
    return 'active';
  }
  const response = await fetch('/api/auth/refresh', {
    method: 'POST',
    cache: 'no-store',
    // Lets it finish if the page is left meanwhile, so that the new cookies are not lost.
    keepalive: true,
  });
  if (response.ok) {
    return 'active';
  }
  if (response.status === 401) {
    return 'ended';
  }
  throw new Error(`Refreshing failed with ${response.status}`);
}

/** Throws if it cannot tell: a failing API is no reason to use up the refresh token. */
export async function isSignedIn(): Promise<boolean> {
  const response = await fetch('/api/auth/me', { cache: 'no-store' });
  if (response.status === 401) {
    return false;
  }
  // Over the dashboard limit, which only applies to someone who is signed in.
  if (response.ok || response.status === 429) {
    return true;
  }
  throw new Error(`Checking the session failed with ${response.status}`);
}

let channel: BroadcastChannel | undefined;

/** One for the whole page: a second one would receive the messages of the first. */
const sharedChannel = () => (channel ??= new BroadcastChannel(CHANNEL));

/** Tells the other tabs that they show the wrong account or workspace. */
export function announceSessionChange(): void {
  sharedChannel().postMessage('changed');
}

/** Reloads the page when another tab signed in, signed out or switched workspace. */
export function followSessionChanges(): () => void {
  // Waits for its turn, so that it does not cut off a refresh in this tab.
  const reload = () => void withSessionLock(() => Promise.resolve(window.location.reload()));
  sharedChannel().addEventListener('message', reload);
  // A page that the browser kept for the back button may belong to an earlier session.
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      reload();
    }
  };
  window.addEventListener('pageshow', onPageShow);
  return () => {
    sharedChannel().removeEventListener('message', reload);
    window.removeEventListener('pageshow', onPageShow);
  };
}
