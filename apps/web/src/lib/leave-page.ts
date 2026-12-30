/**
 * Goes to a page of this site with a full page load, which empties the router's cache. Never
 * resolves, so whatever waits for it stays busy until the browser has left. `path` must be a constant
 * or come from safePath.
 */
export function leavePage(path: string, { replace = false } = {}): Promise<never> {
  const url = new URL(path, window.location.origin);
  if (replace) {
    window.location.replace(url);
  } else {
    window.location.assign(url);
  }
  return new Promise<never>(() => undefined);
}
