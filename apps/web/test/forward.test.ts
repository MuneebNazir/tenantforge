import { describe, expect, it } from '@jest/globals';
import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER } from '@tenantforge/shared';
import { clientAddress, forwardedHeaders, forwardingConfig } from '../src/lib/server/forward';

const SECRET = 'a-secret-that-only-the-two-servers-know';

describe('the address of the visitor', () => {
  it.each([
    // One proxy: the last entry is the address it was called from. The rest came from the visitor.
    ['203.0.113.7', 1, '203.0.113.7'],
    ['10.9.9.9, 203.0.113.7', 1, '203.0.113.7'],
    ['1.1.1.1, 2.2.2.2, 203.0.113.7', 1, '203.0.113.7'],
    // Two, such as a CDN and the host's edge: the last entry is the address of the CDN.
    ['10.9.9.9, 203.0.113.7, 198.51.100.1', 2, '203.0.113.7'],
    ['203.0.113.7:4711', 1, '203.0.113.7'],
    ['2001:db8::7', 1, '2001:db8::7'],
    ['[2001:db8::7]:4711', 1, '2001:db8::7'],
    // No trusted proxy: nothing in the header means anything.
    ['203.0.113.7', 0, null],
    // Fewer entries than proxies, or something else than an address: better none than a guess.
    ['203.0.113.7', 2, null],
    ['unknown', 1, null],
    ['203.0.113.7, ', 1, null],
    ['', 1, null],
    [null, 1, null],
  ])('in "%s" with %d trusted proxies is %s', (header, hops, address) => {
    expect(clientAddress(header, hops)).toBe(address);
  });
});

describe('the headers of a forwarded request', () => {
  const received = new Headers({
    cookie: 'tf_access=x',
    origin: 'https://app.example.com',
    'x-forwarded-for': '10.9.9.9, 203.0.113.7',
    forwarded: 'for=10.9.9.9',
    'x-real-ip': '10.9.9.9',
    [CLIENT_IP_HEADER]: '10.9.9.9',
    [PROXY_SECRET_HEADER]: 'a guess',
  });
  const kept = { cookie: 'tf_access=x', origin: 'https://app.example.com' };

  it('name the visitor, with the secret, and drop what the visitor claimed', () => {
    const headers = forwardedHeaders(received, { secret: SECRET, trustedHops: 1 });
    expect(Object.fromEntries(headers)).toEqual({
      ...kept,
      [CLIENT_IP_HEADER]: '203.0.113.7',
      [PROXY_SECRET_HEADER]: SECRET,
    });
  });

  it('name nobody unless both the secret and the proxies are configured', () => {
    for (const env of [{}, { WEB_PROXY_SECRET: SECRET }, { WEB_TRUSTED_PROXY_HOPS: '1' }]) {
      const headers = forwardedHeaders(received, forwardingConfig(env));
      expect(Object.fromEntries(headers)).toEqual(kept);
    }
  });

  it.each(['true', '-1', '1.5', 'all'])('refuse "%s" as a number of proxies', (hops) => {
    expect(() => forwardingConfig({ WEB_TRUSTED_PROXY_HOPS: hops })).toThrow(/WEB_TRUSTED_PROXY_HOPS/);
  });
});
