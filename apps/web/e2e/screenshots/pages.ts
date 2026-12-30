import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import type { IssuedInvitation } from '@tenantforge/shared';
import { createApiKey, SEED_PASSWORD, send, signUp } from '../support/api';
import { sql } from '../support/database';
import { DEVICES } from '../support/devices';
import { SCREENSHOT_DIR } from '../support/env';

/**
 * Saves a picture of every page to docs/screenshots: `pnpm screenshots`. No picture may show a full
 * key or an invitation link.
 */

async function save(page: Page, name: string) {
  // Toasts and the pointer would cover something.
  await page.mouse.move(0, 0);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator('[aria-busy=true]')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.locator('body').innerText()).not.toMatch(/tf_live_\w{20}|\/invite\/\w/);
  await page.screenshot({
    path: `${SCREENSHOT_DIR}/${name}.png`,
    fullPage: true,
    animations: 'disabled',
    caret: 'hide',
  });
}

async function open(page: Page, path: string, title: string) {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

const logIn = (request: APIRequestContext, email: string) =>
  send(request, 'POST', '/auth/login', { email, password: SEED_PASSWORD });

test.use({ viewport: DEVICES.desktop });

test('signed out', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  await save(page, 'login');
  await page.goto('/signup');
  await expect(page.getByLabel('Name')).toBeVisible();
  await save(page, 'signup');
});

test('without a workspace', async ({ page }) => {
  await signUp(page.request, 'ada@example.test', 'Ada Example');
  await page.goto('/workspaces');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await save(page, 'workspaces');
});

test('signed in', async ({ page, browser }) => {
  await logIn(page.request, 'owner@acme.test');
  await open(page, '/projects', 'Projects');
  await save(page, 'projects');

  await createApiKey(page.request, 'Nightly import');
  const old = await createApiKey(page.request, 'Old laptop');
  await send(page.request, 'DELETE', `/api-keys/${old.id}`);
  await open(page, '/api-keys', 'API keys');
  await save(page, 'api-keys');

  const { link } = await send<IssuedInvitation>(page.request, 'POST', '/invitations', {
    email: 'grace@example.test',
    role: 'ADMIN',
  });
  const visitor = await browser.newContext({ viewport: DEVICES.desktop });
  const invited = await visitor.newPage();
  await invited.goto(link);
  await expect(invited.getByText('Acme').first()).toBeVisible();
  await save(invited, 'invite');
  await visitor.close();
  await open(page, '/members', 'Members');
  await save(page, 'members');
  await open(page, '/audit-log', 'Audit log');
  await save(page, 'audit-log');

  // A day of made-up traffic. PRO allows 100 requests a minute.
  await sql(
    `insert into usage_rollups (tenant_id, bucket_start, allowed, blocked)
     select t.id, date_trunc('minute', now()) - n * interval '1 minute', least(v, 100), greatest(v - 100, 0)
     from tenants t, generate_series(1, 1400) n,
          lateral (select (50 + 25 * sin(n / 7.0) + 10 * sin(n * 1.7)
                           + case when n % 45 between 20 and 23 then 75 else 0 end)::int as v) x
     where t.slug = 'acme'`,
  );
  await open(page, '/usage', 'Usage');
  await save(page, 'usage');
  await page.setViewportSize(DEVICES.phone);
  await save(page, 'usage-phone');
});

test('playground', async ({ page }) => {
  await logIn(page.request, 'owner@globex.test');
  const { key } = await createApiKey(page.request, 'Playground');
  // Tall enough for the whole page, or the sidebar would end above the bottom of the picture.
  await page.setViewportSize({ ...DEVICES.desktop, height: 950 });
  await open(page, '/playground', 'Playground');
  await page.getByRole('textbox', { name: 'API key' }).fill(key);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('status')).toHaveText('Finished: 30 sent, 20 allowed, 10 blocked.');
  await save(page, 'playground');
  await page.setViewportSize(DEVICES.phone);
  await save(page, 'playground-phone');
});
