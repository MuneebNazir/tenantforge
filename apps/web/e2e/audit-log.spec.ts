import { expect, test } from '@playwright/test';
import type { IssuedApiKey } from '@tenantforge/shared';
import { createApiKey, SEED_PASSWORD, send, signUpWithWorkspace } from './support/api';
import { expectAccessible } from './support/accessibility';
import { sql } from './support/database';
import { DEVICES } from './support/devices';

test('shows who did what, page by page', async ({ page }) => {
  const { user, tenant } = await signUpWithWorkspace(page.request);
  await page.goto('/audit-log');
  await expect(page.getByText('Nothing has happened yet')).toBeVisible();

  const key: IssuedApiKey = await createApiKey(page.request, 'Nightly import');
  await send(page.request, 'POST', '/invitations', { email: 'ann@example.test', role: 'ADMIN' });
  await page.reload();
  const rows = page.getByRole('row');
  await expect(rows.nth(1)).toContainText('Invited someone');
  await expect(rows.nth(1)).toContainText('ann@example.test, Admin');
  await expect(rows.nth(1)).toContainText(user.email);
  await expect(rows.nth(2)).toContainText(`Nightly import, ${key.prefix}…`);
  await expect(page.locator('body')).not.toContainText(key.key);
  await expectAccessible(page);
  await page.setViewportSize(DEVICES.phone);
  await expectAccessible(page);

  await sql(
    `insert into audit_log (tenant_id, action, target_id, metadata, created_at)
     select $1::uuid, 'workspace.renamed', $1::uuid::text, jsonb_build_object('from', 'Old', 'to', 'Name ' || n),
            now() - n * interval '1 hour' from generate_series(1, 60) n`,
    [tenant.id],
  );
  await page.reload();
  // 50 entries a page, and the header.
  await expect(rows).toHaveCount(51);
  await page.getByRole('button', { name: 'Load older entries' }).click();
  await expect(rows).toHaveCount(63);
  await expect(page.getByText('Old → Name 60', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load older entries' })).toHaveCount(0);
});

test('is only for owners and admins', async ({ page }) => {
  await send(page.request, 'POST', '/auth/login', {
    email: 'member@acme.test',
    password: SEED_PASSWORD,
  });
  await page.goto('/audit-log');
  await expect(page.getByText('Your role cannot see this page')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
});
