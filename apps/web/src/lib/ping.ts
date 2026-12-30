import type { Outcome } from './load-run';

/** One request to the public API with an API key, as a program would send it: without cookies. */
export async function ping(key: string, signal: AbortSignal): Promise<Outcome> {
  try {
    const response = await fetch('/api/v1/ping', {
      headers: { Authorization: `Bearer ${key}` },
      credentials: 'omit',
      cache: 'no-store',
      signal,
    });
    await response.text();
    const header = (name: string) => {
      const value = response.headers.get(name);
      return value !== null && /^\d+$/.test(value) ? Number(value) : null;
    };
    return {
      status: response.status,
      limit: header('X-RateLimit-Limit'),
      remaining: header('X-RateLimit-Remaining'),
      retryAfterSeconds: header('Retry-After'),
    };
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return { status: null, limit: null, remaining: null, retryAfterSeconds: null };
  }
}
