import { expect, test } from '@playwright/test';
import { createApiKey, newEmail, PASSWORD, signUp, signUpWithWorkspace } from './support/api';
import { WEB_URL } from './support/env';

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

  test('forwards nothing outside /api', async ({ request }) => {
    expect((await request.get('/api/health')).status()).toBe(200);
    for (const path of ['/health', '/v1/ping', '/auth/me', '/apihealth']) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).not.toBe(200);
      expect(response.headers()['content-type'] ?? '', path).not.toContain('json');
    }
  });
});
