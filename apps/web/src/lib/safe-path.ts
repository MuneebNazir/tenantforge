/** Any base works: it only serves to notice a value that leaves it. */
const BASE = 'http://same-site.invalid';

/** Pages it makes no sense to be sent back to. */
const NEVER = /^\/(?:api|_next|login|signup|session)(?:[/?#]|$)/i;

/**
 * The path to return to after signing in, or `fallback` if the value is not a path on this site.
 * The value comes from the address bar, so it may try to lead elsewhere: `//evil.example` and
 * `/\evil.example` look like paths, but a browser reads them as another host.
 */
export function safePath(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string' || !value.startsWith('/') || !URL.canParse(value, BASE)) {
    return fallback;
  }
  const url = new URL(value, BASE);
  const path = url.pathname + url.search + url.hash;
  // Checked on the result as well: "/.//evil.example" becomes "//evil.example".
  const leaves = url.origin !== BASE || path.startsWith('//');
  return leaves || value.includes('\\') || NEVER.test(path) ? fallback : path;
}

/** `/login?next=...`, and the same for other pages that lead back to where the user was. */
export function withNext(page: string, next: string): string {
  const path = safePath(next);
  return path === '/' ? page : `${page}?${new URLSearchParams({ next: path }).toString()}`;
}
