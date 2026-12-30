import { expect, test } from '@playwright/test';
import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER } from '@tenantforge/shared';
import { createApiKey, newEmail, PASSWORD, signUp, signUpWithWorkspace } from './support/api';
import { API_PORT, WEB_ENV, WEB_URL } from './support/env';

test.describe('forwarding /api/* to the API', () => {
  test('passes on Origin, which the API checks', async ({ request }) => {
    const signupFrom = (headers: Record<string, string>) =>
      request.post('/api/auth/signup', {
        headers,
        data: { email: newEmail(), password: PASSWORD, name: 'Origin' },
      });
    expect((await signupFrom({ Origin: 'https://evil.example' })).status()).toBe(403);
    expect((await signupFrom({})).status()).toBe(403);
    expect((await signupFrom({ Origin: WEB_URL })).status()).toBe(201);
  });

  test('passes on both cookies, with the refresh cookie limited to /api/auth', async ({
    request,
  }) => {
    await signUp(request);
    const { cookies } = await request.storageState();
    const session = cookies.map(({ name, path, httpOnly, sameSite }) => ({
      name,
      path,
      httpOnly,
      sameSite,
    }));
    expect(session.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'tf_access', path: '/', httpOnly: true, sameSite: 'Lax' },
      { name: 'tf_refresh', path: '/api/auth', httpOnly: true, sameSite: 'Lax' },
    ]);
    const refreshed = await request.post('/api/auth/refresh', { headers: { Origin: WEB_URL } });
    expect(refreshed.status()).toBe(204);
  });

  test('passes on the rate limit headers and Retry-After', async ({ request }) => {
    await signUpWithWorkspace(request);
    const { key } = await createApiKey(request);
    const ping = () =>
      request.get('/api/v1/ping', { headers: { Authorization: `Bearer ${key}` } });
    const first = await ping();
    expect(first.status()).toBe(200);
    expect(first.headers()).toMatchObject({
      'x-ratelimit-limit': '20',
      'x-ratelimit-remaining': '19',
      'x-ratelimit-reset': expect.stringMatching(/^\d{10}$/),
    });
    const rest = await Promise.all(Array.from({ length: 20 }, ping));
    const blocked = rest.filter((response) => response.status() === 429);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]!.headers()).toMatchObject({
      'x-ratelimit-remaining': '0',
      'retry-after': expect.stringMatching(/^\d+$/),
    });
  });

  test('counts logins by the address that the proxy in front saw, not by what a browser claims', async ({
    request,
  }) => {
    const email = newEmail();
    /** `seen` is what that proxy adds after whatever the browser sent. */
    const login = (seen: string, claimed: Record<string, string> = {}) =>
      request.post('/api/auth/login', {
        headers: {
          ...claimed,
          Origin: WEB_URL,
          'X-Forwarded-For': [claimed['X-Forwarded-For'], seen].filter(Boolean).join(', '),
        },
        data: { email, password: PASSWORD },
      });
    const attempts = [];
    for (let i = 1; i <= 6; i++) {
      const fake = `10.0.0.${i}`;
      attempts.push(
        await login('203.0.113.7', {
          'X-Forwarded-For': fake,
          'X-Real-IP': fake,
          Forwarded: `for=${fake}`,
          [CLIENT_IP_HEADER]: fake,
          [PROXY_SECRET_HEADER]: 'a guess',
        }),
      );
    }
    expect(attempts.map((response) => response.status())).toEqual([401, 401, 401, 401, 401, 429]);
    // Someone else can still sign in to that account, so nobody can lock it from afar.
    const elsewhere = await login('203.0.113.8');
    expect(elsewhere.status()).toBe(401);

    for (const response of [...attempts, elsewhere]) {
      const seen = JSON.stringify([response.headersArray(), await response.text()]);
      expect(seen).not.toContain(WEB_ENV.WEB_PROXY_SECRET);
      expect(seen).not.toContain('x-middleware');
      // The address of the API.
      expect(seen).not.toContain(`:${API_PORT}`);
    }
  });

  test('keeps the query, and the body, as they are', async ({ request }) => {
    const { tenant } = await signUpWithWorkspace(request, 'Åäö & Söhne');
    expect(tenant.name).toBe('Åäö & Söhne');
    expect((await request.get('/api/audit-log?limit=101')).status()).toBe(400);
    expect((await request.get('/api/audit-log?limit=100')).status()).toBe(200);
    const token = await request.get('/api/invitations/preview?token=a%2Fb%26c');
    expect(token.status()).toBe(404);
  });

  test('forwards nothing outside /api', async ({ request }) => {
    expect((await request.get('/api/health')).status()).toBe(200);
    for (const path of ['/health', '/v1/ping', '/auth/me', '/apihealth']) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).not.toBe(200);
      expect(response.headers()['content-type'] ?? '', path).not.toContain('json');
    }
  });
});
