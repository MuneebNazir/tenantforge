import { expect, test } from '@playwright/test';
import { send, signUp } from './support/api';
import { expireAccessToken, watchRefreshes } from './support/session';

test.describe('an expired access token', () => {
  test('is refreshed on the way to a page, and the user notices nothing', async ({
    page,
    context,
  }) => {
    const { email } = await signUp(page.request);
    const refreshes = watchRefreshes(context);
    await expireAccessToken(context);
    await page.goto('/workspaces?tab=1');
    await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
    await expect(page).toHaveURL('/workspaces?tab=1');
    expect(refreshes).toEqual([204]);
  });

  test('is refreshed once by five tabs together, and all stay signed in', async ({
    page,
    context,
  }) => {
    const { email } = await signUp(page.request);
    const refreshes = watchRefreshes(context);
    const tabs = [page, ...(await Promise.all([1, 2, 3, 4].map(() => context.newPage())))];
    for (let round = 1; round <= 3; round++) {
      await expireAccessToken(context);
      await Promise.all(tabs.map((tab) => tab.goto('/workspaces')));
      for (const tab of tabs) {
        await expect(tab.getByText(`Signed in as ${email}`)).toBeVisible();
      }
      // One each round. Reusing a refresh token would have been answered with 401.
      expect(refreshes).toEqual(Array(round).fill(204));
    }
  });

  test('leads to the login page, not in circles, when the session has ended', async ({
    page,
    context,
    playwright,
    baseURL,
  }) => {
    await signUp(page.request);
    // Another device ends the session: this browser still has both cookies.
    const elsewhere = await playwright.request.newContext({
      baseURL,
      storageState: await context.storageState(),
    });
    await send(elsewhere, 'POST', '/auth/logout');
    await elsewhere.dispose();

    const refreshes = watchRefreshes(context);
    await expireAccessToken(context);
    await page.goto('/workspaces');
    await expect(page).toHaveURL('/login?next=%2Fworkspaces');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(refreshes).toEqual([401]);
    expect(await context.cookies()).toEqual([]);
  });

  test('is kept while the API is failing, with a way to try again', async ({ page, context }) => {
    const { email } = await signUp(page.request);
    const refreshes = watchRefreshes(context);
    await expireAccessToken(context);
    await page.route('**/api/auth/me', (route) => route.fulfill({ status: 500 }));
    await page.goto('/workspaces');
    await expect(
      page.getByRole('heading', { name: 'Your session could not be checked' }),
    ).toBeVisible();
    expect(refreshes).toEqual([]);
    await page.unroute('**/api/auth/me');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  });
});
