import { type NextRequest, NextResponse } from 'next/server';
import { PATH_HEADER, SESSION_COOKIE } from './lib/constants';
import { withNext } from './lib/safe-path';
import { forwardedHeaders, forwardingConfig } from './lib/server/forward';

const PUBLIC = /^\/(?:login|signup|session\/refresh|invite\/[^/]+)$/;
const API = /^\/api(?=\/|$)/;

const forwarding = forwardingConfig(process.env);

/**
 * Runs before every page and every /api request.
 *
 * /api/*: next.config.ts forwards it to the API. This tells the API who is calling, and drops what
 * the browser claims about that.
 *
 * Pages: sends visitors without a session cookie to the login page. It does not judge the cookie: the
 * API does that when the page asks for its data, and src/lib/server/api.ts deals with the answer.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, searchParams } = request.nextUrl;
  if (API.test(pathname)) {
    const headers = forwardedHeaders(request.headers, forwarding);
    return NextResponse.next({ request: { headers } });
  }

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
  // Everything except files.
  matcher: ['/((?!_next/|icon.svg|favicon.ico).*)'],
};
