import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER } from '@tenantforge/shared';
import type { Env } from '../../src/config/env.js';
import { network } from '../../src/auth/client-address.js';
import { EXACT_COUNTS, startApp, type TestApp } from '../helpers/app.js';
import { emptyDatabase } from '../helpers/database.js';

const SECRET = 'web-proxy-secret-for-tests-only-0123456789';
const EMAIL = 'ann@example.test';

/** Five attempts per address are allowed, so the sixth shows which address was counted. */
describe('the address that logins are counted by', () => {
  let t: TestApp;
  beforeEach(emptyDatabase);
  afterEach(() => t.app.close());

  const start = async (env: Partial<Env> = {}) => {
    t = await startApp({ ...EXACT_COUNTS, ...env });
  };
  const login = async (headers: Record<string, string> = {}) =>
    (await t.browser().post('/auth/login').set(headers).send({ email: EMAIL, password: 'wrong' }))
      .status;
  /** The statuses of six logins, each with other headers. */
  async function six(headers: (i: number) => Record<string, string>): Promise<number[]> {
    const statuses = [];
    for (let i = 1; i <= 6; i++) statuses.push(await login(headers(i)));
    return statuses;
  }
  const ALL_ONE = [401, 401, 401, 401, 401, 429];
  const ALL_APART = [401, 401, 401, 401, 401, 401];
  const named = (address: string, secret = SECRET) => ({
    [CLIENT_IP_HEADER]: address,
    [PROXY_SECRET_HEADER]: secret,
  });

  it('is the connection, whatever the headers say, when nothing is configured', async () => {
    await start();
    expect(
      await six((i) => ({
        'X-Forwarded-For': `203.0.113.${i}`,
        Forwarded: `for=203.0.113.${i}`,
        'X-Real-IP': `203.0.113.${i}`,
        ...named(`203.0.113.${i}`),
      })),
    ).toEqual(ALL_ONE);
  });

  it('is what the web app says, next to the right secret', async () => {
    await start({ WEB_PROXY_SECRET: SECRET });
    expect(await six((i) => named(`203.0.113.${i}`))).toEqual(ALL_APART);
    await emptyDatabase();
    // X-Forwarded-For counts for nothing, also beside the address from the web app.
    expect(
      await six((i) => ({ ...named('203.0.113.7'), 'X-Forwarded-For': `10.0.0.${i}` })),
    ).toEqual(ALL_ONE);
    expect(await login(named('203.0.113.8'))).toBe(401);
  });

  it.each([
    ['a wrong secret', (i: number) => named(`203.0.113.${i}`, `${SECRET}x`)],
    ['an empty secret', (i: number) => named(`203.0.113.${i}`, '')],
    ['no secret', (i: number) => ({ [CLIENT_IP_HEADER]: `203.0.113.${i}` })],
    ['something else than an address', (i: number) => named(`visitor-${i}`)],
    ['two addresses', (i: number) => named(`203.0.113.${i}, 203.0.113.9`)],
  ])('is not what the header says with %s', async (_name, headers) => {
    await start({ WEB_PROXY_SECRET: SECRET });
    expect(await six(headers)).toEqual(ALL_ONE);
  });

  it('is the entry of the trusted proxy in X-Forwarded-For, not one the client added', async () => {
    await start({ TRUST_PROXY_HOPS: 1 });
    expect(await six((i) => ({ 'X-Forwarded-For': `10.0.0.${i}, 203.0.113.7` }))).toEqual(ALL_ONE);
    expect(await login({ 'X-Forwarded-For': '10.0.0.1, 203.0.113.8' })).toBe(401);
  });

  it('cannot be claimed by calling the API directly, behind the same proxy as the web app', async () => {
    await start({ TRUST_PROXY_HOPS: 1, WEB_PROXY_SECRET: SECRET });
    // The proxy adds the address of whoever called it: the attacker, or the web server.
    const attacker = (i: number) => ({
      ...named(`203.0.113.${i}`, 'a guess'),
      'X-Forwarded-For': `203.0.113.${i}, 198.51.100.66`,
    });
    expect(await six(attacker)).toEqual(ALL_ONE);
    const visitor = { ...named('203.0.113.7'), 'X-Forwarded-For': '192.0.2.10' };
    expect(await login(visitor)).toBe(401);
  });
});

it.each([
  ['192.0.2.1', '192.0.2.1'],
  ['::ffff:192.0.2.1', '192.0.2.1'],
  ['::FFFF:c000:201', '192.0.2.1'],
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
  ['2001:DB8:1:2::9', '2001:db8:1:2::/64'],
  ['2001:db8::1', '2001:db8:0:0::/64'],
  ['fe80::1%en0', 'fe80:0:0:0::/64'],
  ['::1', '0:0:0:0::/64'],
  ['', ''],
])('counts "%s" as %s', (address, expected) => {
  expect(network(address)).toBe(expected);
});
