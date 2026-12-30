import { expect, type Page, test } from '@playwright/test';
import { newEmail, PASSWORD, signUp, signUpWithWorkspace } from './support/api';
import { expectAccessible } from './support/accessibility';
import { WEB_URL } from './support/env';

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** An account whose browser is signed out again. */
async function signedOutUser(page: Page) {
  const user = await signUp(page.request);
  await page.context().clearCookies();
  return user;
}

test.describe('signing in', () => {
  test('sends visitors to the login page, and the demo account back to where they were', async ({
    page,
  }) => {
    await page.goto('/workspaces?from=mail');
    await expect(page).toHaveURL('/login?next=%2Fworkspaces%3Ffrom%3Dmail');
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Use demo account' }).click();
    await expect(page.getByLabel('Email')).toHaveValue('owner@acme.test');
    await page.getByRole('button', { name: 'Sign in' }).press('Enter');
    await expect(page).toHaveURL('/workspaces?from=mail');
    await expect(page.getByText('Signed in as owner@acme.test')).toBeVisible();
  });

  for (const next of ['//evil.example/x', '/\\evil.example', 'https://evil.example']) {
    test(`does not lead to another site: ${next}`, async ({ page }) => {
      const { email } = await signedOutUser(page);
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      await signIn(page, email);
      await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
      expect(new URL(page.url()).origin).toBe(WEB_URL);
      // Also for someone who is signed in already.
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      expect(new URL(page.url()).origin).toBe(WEB_URL);
    });
  }

  test('says what is wrong with the input, the password and too many attempts', async ({ page }) => {
    const { email } = await signedOutUser(page);
    await page.goto('/login');
    await signIn(page, 'ann', '');
    await expect(page.getByLabel('Email')).toBeFocused();
    await expect(page.getByLabel('Email')).toHaveAccessibleDescription(/Enter an email address/);
    await expect(page.getByLabel('Password')).toHaveAccessibleDescription('Fill this in.');
    await expectAccessible(page);

    // The limit is 5 attempts in 15 minutes.
    for (let attempt = 1; attempt <= 5; attempt++) {
      const answered = page.waitForResponse('**/api/auth/login');
      await signIn(page, email, 'wrong password');
      await answered;
      await expect(page.getByText('Wrong email or password.')).toBeVisible();
    }
    await signIn(page, email);
    await expect(page.getByText(/Too many requests\. Try again in \d+ s\./)).toBeVisible();
  });

  test('reports a server that cannot be reached', async ({ page }) => {
    await page.goto('/login');
    await page.route('**/api/auth/login', (route) => route.abort());
    await signIn(page, newEmail());
    await expect(page.getByText(/could not be reached/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });
});

test.describe('a new account', () => {
  test('signs up and creates its first workspace', async ({ page }) => {
    const email = newEmail('new');
    await page.goto('/login');
    await page.getByRole('link', { name: 'Create one' }).click();
    await expect(page).toHaveTitle(/Create an account/);
    await page.getByLabel('Name').fill('New Person');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('short');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByLabel('Password')).toHaveAccessibleDescription(
      /Use at least 8 characters/,
    );
    await expectAccessible(page);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page.getByRole('heading', { name: 'Create your first workspace' })).toBeVisible();
    await expectAccessible(page);
    await page.getByLabel('Workspace name').fill('Initech');
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await expect(page.getByText('Initech was created.')).toBeVisible();
  });

  test('is told when the email is taken', async ({ page }) => {
    const { email } = await signedOutUser(page);
    await page.goto('/signup');
    await page.getByLabel('Name').fill('Copy');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('An account with this email already exists.')).toBeVisible();
  });
});

test('signing out in one tab signs out the others', async ({ page, context }) => {
  await signUpWithWorkspace(page.request);
  await page.goto('/workspaces');
  const other = await context.newPage();
  await other.goto('/workspaces');
  await expect(other.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/login');
  await expect(other).toHaveURL('/login?next=%2Fworkspaces');
});
