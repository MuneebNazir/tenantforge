import { expect, type Page, test } from '@playwright/test';
import { createApiKey, SEED_PASSWORD, signUpWithWorkspace } from './support/api';
import { expectAccessible } from './support/accessibility';
import { DEVICES } from './support/devices';

const FULL_KEY = /tf_live_[0-9A-Za-z]{43}/;

async function signInAs(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/projects');
}

/** Everything a script or a person could find in this tab. */
const everythingIn = (page: Page) =>
  page.evaluate(() =>
    [
      document.documentElement.outerHTML,
      ...[...document.querySelectorAll('input')].map((input) => input.value),
      JSON.stringify(localStorage),
      JSON.stringify(sessionStorage),
      location.href,
      document.title,
    ].join('\n'),
  );

const ping = (page: Page, key: string) =>
  page.request.get('/api/v1/ping', { headers: { Authorization: `Bearer ${key}` } });

test('2b: shows a new key in full once, then only its prefix', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signInAs(page, 'owner@acme.test');
  await page.getByRole('link', { name: 'API keys' }).click();
  await page.getByRole('button', { name: 'Create API key' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Name')).toBeFocused();
  await expectAccessible(page);
  await dialog.getByLabel('Name').fill('Nightly import');
  await dialog.getByRole('button', { name: 'Create key' }).click();

  await expect(dialog.getByText('You will not see this key again.')).toBeVisible();
  const key = await dialog.getByLabel('API key').innerText();
  expect(key).toMatch(new RegExp(`^${FULL_KEY.source}$`));
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Copy key' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key);
  // A click beside the dialog does not lose the key.
  await page.mouse.click(5, 5);
  await expect(dialog.getByLabel('API key')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);

  const row = page.getByRole('row', { name: /Nightly import/ });
  await expect(row).toContainText(`${key.slice(0, 12)}…`);
  await expect(row).toContainText('projects:read');
  await expect(row).toContainText('Never');
  await expect(row).toContainText('Active');
  expect(await everythingIn(page)).not.toMatch(FULL_KEY);
  await page.reload();
  await expect(row).toBeVisible();
  expect(await everythingIn(page)).not.toMatch(FULL_KEY);

  // And it works.
  expect((await ping(page, key)).status()).toBe(200);
  await page.reload();
  await expect(row).not.toContainText('Never');
});

test('2d (API keys): a MEMBER has no link and no create button', async ({ page }) => {
  await signInAs(page, 'member@acme.test');
  await expect(page.getByRole('link', { name: 'Members' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'API keys' })).toHaveCount(0);
  await page.goto('/api-keys');
  await expect(page.getByText('Your role cannot see this page')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create API key' })).toHaveCount(0);
  await expectAccessible(page);
});

test('checks the input', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  await page.goto('/api-keys');
  await expect(page.getByText('No API keys yet')).toBeVisible();
  await page.getByRole('button', { name: 'Create API key' }).click();
  await page.getByLabel('Read projects').uncheck();
  await page.getByRole('button', { name: 'Create key' }).click();
  await expect(page.getByText('Fill this in.')).toBeVisible();
  await expect(page.getByRole('group', { name: 'What it may do' })).toHaveAccessibleDescription(
    'Choose at least one.',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Create API key' })).toBeFocused();
});

test('rotates a key with a grace period, and revokes both', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  const old = await createApiKey(page.request, 'Worker');
  await page.goto('/api-keys');
  await page.getByRole('button', { name: 'Rotate Worker' }).click();
  await page.getByLabel(/keeps working/).selectOption({ label: 'For an hour' });
  await page.getByRole('button', { name: 'Rotate key' }).click();
  const key = await page.getByLabel('API key').innerText();
  expect(key).not.toBe(old.key);
  await page.keyboard.press('Escape');

  const oldRow = page.getByRole('row').filter({ hasText: `${old.prefix}…` });
  const newRow = page.getByRole('row').filter({ hasText: `${key.slice(0, 12)}…` });
  await expect(oldRow).toContainText(/Being replaced\s*until/);
  await expect(oldRow.getByRole('button', { name: 'Rotate Worker' })).toHaveCount(0);
  for (const each of [old.key, key]) {
    expect((await ping(page, each)).status()).toBe(200);
  }
  await page.setViewportSize(DEVICES.phone);
  await expectAccessible(page);

  for (const [row, each] of [
    [oldRow, old.key],
    [newRow, key],
  ] as const) {
    await row.getByRole('button', { name: 'Revoke Worker' }).click();
    await page.getByRole('button', { name: 'Revoke key' }).click();
    await expect(row).toContainText('Revoked');
    expect((await ping(page, each)).status()).toBe(401);
  }
  await expect(page.getByRole('button', { name: /^Re|^Ro/ })).toHaveCount(0);
});
