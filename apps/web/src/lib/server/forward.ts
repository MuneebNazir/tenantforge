import { isIP } from 'node:net';
import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER } from '@tenantforge/shared';

/** What a browser may claim about its own address. None of it is passed on. */
const ADDRESS_CLAIMS = [
  'forwarded',
  'x-forwarded-for',
  'x-real-ip',
  CLIENT_IP_HEADER,
  PROXY_SECRET_HEADER,
];

export interface ForwardingConfig {
  /** Shared with the API. Without it, the API is not told who is calling. */
  secret: string | undefined;
  /** How many proxies in front of this server add an address to X-Forwarded-For. */
  trustedHops: number;
}

export function forwardingConfig(env: Record<string, string | undefined>): ForwardingConfig {
  const hops = env.WEB_TRUSTED_PROXY_HOPS || '0';
  if (!/^\d$/.test(hops)) {
    throw new Error('WEB_TRUSTED_PROXY_HOPS must be a number from 0 to 9');
  }
  return { secret: env.WEB_PROXY_SECRET || undefined, trustedHops: Number(hops) };
}

/** The headers of a request to /api/*, as the API should get them. */
export function forwardedHeaders(
  received: Headers,
  { secret, trustedHops }: ForwardingConfig,
): Headers {
  const headers = new Headers(received);
  for (const name of ADDRESS_CLAIMS) headers.delete(name);
  const address = clientAddress(received.get('x-forwarded-for'), trustedHops);
  if (secret && address) {
    headers.set(CLIENT_IP_HEADER, address);
    headers.set(PROXY_SECRET_HEADER, secret);
  }
  return headers;
}

/**
 * The address that the outermost trusted proxy saw. Each proxy adds the address it was called from to
 * the end, so only the last `trustedHops` entries are theirs. What comes before is up to the client.
 */
export function clientAddress(forwardedFor: string | null, trustedHops: number): string | null {
  if (trustedHops === 0) return null;
  const entry = forwardedFor?.split(',').at(-trustedHops)?.trim() ?? '';
  // Some proxies add the port: 192.0.2.1:4711 or [2001:db8::1]:4711.
  const address = /^\[(.+)\](?::\d+)?$/.exec(entry)?.[1] ?? entry.replace(/^([\d.]+):\d+$/, '$1');
  return isIP(address) ? address : null;
}
