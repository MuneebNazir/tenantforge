import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER } from '@tenantforge/shared';
import type { Request } from 'express';
import { ENV, type Env } from '../config/env.js';

/**
 * Who a request comes from, for limits per address.
 *
 * Browsers reach the API through the web app, so the connection comes from the web server. The web app
 * names the visitor in a header, and proves with WEB_PROXY_SECRET that the header is its own. Trusting
 * X-Forwarded-For for this would not do: the API is public too, for /v1, and there a client could add
 * an entry and pass for the web app.
 *
 * Without the secret it is the address that connected, or what TRUST_PROXY_HOPS makes of it.
 */
@Injectable()
export class ClientAddress {
  private readonly logger = new Logger(ClientAddress.name);
  private readonly secret: Buffer | null;
  private warned = false;

  constructor(@Inject(ENV) env: Env) {
    this.secret = env.WEB_PROXY_SECRET ? digest(env.WEB_PROXY_SECRET) : null;
  }

  of(request: Request): string {
    return this.namedByWebApp(request) ?? network(request.ip ?? '');
  }

  private namedByWebApp({ headers }: Request): string | null {
    const address = headers[CLIENT_IP_HEADER];
    const secret = headers[PROXY_SECRET_HEADER];
    if (typeof address !== 'string' || typeof secret !== 'string') {
      return null;
    }
    if (!this.secret || !timingSafeEqual(digest(secret), this.secret)) {
      if (!this.warned) {
        this.warned = true;
        this.logger.warn('Ignored a client address: WEB_PROXY_SECRET is not the same in the web app');
      }
      return null;
    }
    return isIP(address) ? network(address) : null;
  }
}

/** The same length for every input, which timingSafeEqual needs. */
const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * The address to count by. One customer usually has a whole /64 of IPv6 addresses, so those count as
 * one. An IPv4 address stays as it is, also when it is written as IPv6 (::ffff:192.0.2.1).
 */
export function network(address: string): string {
  if (isIP(address) !== 6) {
    return address;
  }
  // The URL parser writes every address in one way: lower case, hexadecimal, zeros shortened to "::".
  const [head = '', tail] = new URL(`http://[${address.replace(/%.*$/, '')}]`).hostname
    .slice(1, -1)
    .split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const groups = [...start, ...Array<string>(8 - start.length - end.length).fill('0'), ...end];
  const [high = 0, low = 0] = groups.slice(6).map((group) => parseInt(group, 16));
  return groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff'
    ? [high >> 8, high & 255, low >> 8, low & 255].join('.')
    : `${groups.slice(0, 4).join(':')}::/64`;
}
