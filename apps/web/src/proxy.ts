import { type NextRequest, NextResponse } from 'next/server';
import { PATH_HEADER, SESSION_COOKIE } from './lib/constants';
import { withNext } from './lib/safe-path';

const PUBLIC = /^\/(?:login|signup|session\/refresh|invite\/[^/]+)$/;

/**
 * Runs before every page. Sends visitors without a session cookie to the login page. It does not
 * judge the cookie: the API does that when the page asks for its data, and src/lib/server/api.ts
 * deals with the answer.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, searchParams } = request.nextUrl;
  const query = new URLSearchParams(searchParams);
  query.delete('_rsc');
  const path = query.size > 0 ? `${pathname}?${query.toString()}` : pathname;

  if (!PUBLIC.test(pathname) && !request.cookies.has(SESSION_COOKIE)) {
    return NextResponse.redirect(new URL(withNext('/login', path), request.nextUrl));
  }
  // Replaces whatever the browser may have sent under this name.
  const headers = new Headers(request.headers);
  headers.set(PATH_HEADER, path);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Everything except /api, which is forwarded as it is, and files.
  matcher: ['/((?!api/|api$|_next/|icon.svg|favicon.ico).*)'],
};
