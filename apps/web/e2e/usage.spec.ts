import { setTimeout as sleep } from 'node:timers/promises';
import { type APIRequestContext, expect, test } from '@playwright/test';
import { createApiKey, SEED_PASSWORD, send, signUpWithWorkspace } from './support/api';
import { expectAccessible } from './support/accessibility';
import { sql } from './support/database';
import { DEVICES } from './support/devices';
import { expireAccessToken, watchRefreshes } from './support/session';

/** FREE allows 20 requests a minute, so this makes 20 allowed and `count - 20` blocked ones. */
async function callApi(request: APIRequestContext, count: number) {
  const { key } = await createApiKey(request);
  // Usage is counted per minute, so all of them have to be in the same one.
  const leftMs = 60_000 - (Date.now() % 60_000);
  if (leftMs < 3000) {
    await sleep(leftMs);
  }
  await Promise.all(
    Array.from({ length: count }, () =>
      request.get('/api/v1/ping', { headers: { Authorization: `Bearer ${key}` } }),
    ),
  );
}

test('shows allowed and blocked requests, in a chart, a table and totals', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  await page.goto('/usage');
  await expect(page.getByText('No requests in the last hour')).toBeVisible();
  await expectAccessible(page);

  await callApi(page.request, 25);
  await page.getByRole('button', { name: 'Refresh' }).click();
  const total = (label: string) => page.locator('dl > div').filter({ hasText: label });
  await expect(total('Allowed')).toHaveText('Allowed20');
  await expect(total('Blocked')).toHaveText('Blocked5');

  const chart = page.getByRole('group', { name: /20 allowed, 5 blocked/ });
  await page.keyboard.press('Tab');
  await expect(chart).toBeFocused();
  // The requests may be in the previous minute by now.
  await expect(async () => {
    await expect(chart).toContainText(/5\s*blocked\s*20\s*allowed/, { timeout: 100 }).catch(
      async (error) => {
        await page.keyboard.press('ArrowLeft');
        throw error;
      },
    );
  }).toPass({ timeout: 3000 });
  await expectAccessible(page);

  await page.getByText('Show as a table').click();
  await expect(page.getByRole('row', { name: /^\d\d:\d\d 20 5$/ })).toHaveCount(1);
  await page.setViewportSize(DEVICES.phone);
  await expectAccessible(page);
});

test('parallel requests with an expired token refresh once, and the user stays signed in', async ({
  page,
  context,
}) => {
  await signUpWithWorkspace(page.request);
  await callApi(page.request, 3);
  await page.goto('/usage');
  const refreshes = watchRefreshes(context);
  let refused = 0;
  page.on('response', (response) => {
    refused += response.url().includes('/api/usage') && response.status() === 401 ? 1 : 0;
  });
  for (let round = 1; round <= 3; round++) {
    await expireAccessToken(context);
    // This sends two requests at once.
    const answered = page.waitForResponse(
      (response) => response.url().includes('/api/usage') && response.ok(),
    );
    await page.getByRole('button', { name: 'Refresh' }).click();
    await answered;
    await expect(page.locator('[aria-busy=true]')).toHaveCount(0);
    expect(refused).toBe(2 * round);
    expect(refreshes).toEqual(Array(round).fill(204));
  }
  await page.getByRole('link', { name: 'Projects' }).click();
  await expect(page).toHaveURL('/projects');
  await expect(page.getByText('No projects yet')).toBeVisible();
});

test('counts only the open workspace', async ({ page }) => {
  await send(page.request, 'POST', '/auth/login', {
    email: 'owner@globex.test',
    password: SEED_PASSWORD,
  });
  await sql(
    `insert into usage_rollups (tenant_id, bucket_start, allowed, blocked)
     select id, date_trunc('minute', now()) - interval '10 minutes', 77, 0 from tenants where slug = 'acme'`,
  );
  await page.goto('/usage');
  await expect(page.getByText('Last 24 hours')).toBeVisible();
  await expect(page.getByText('77')).toHaveCount(0);
});
